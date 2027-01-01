from __future__ import annotations

import math
import re
import subprocess
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from .animation import evaluate_clip_state, evaluate_track, sample, samples_to_expr
from .audio_effects import denoise, with_audio_effects
from .effect_ops import TimedOp, build_effects, clip_ops, escape_filter_path, timed_ops
from .gl_streams import GlStage, get_stream, gl_stage, hide_mattes
from .matting import get_matte_file
from .media import EXPORT_DIR, detect_gpu_and_encoders, display_size, find_binary, load_asset_meta, probe_file
from .models import AudioMasterSettings, ExportRequest, TimelineClip, TlalneProject
from .overlays import render_overlay_png
from .subtitle_layout import FONTS_DIR, generate_burn_ass


@dataclass
class ExportJob:
    job_id: str
    status: Literal["queued", "running", "completed", "failed"] = "queued"
    progress: float = 0.0
    encoder_used: str = ""
    output_path: str | None = None
    download_url: str | None = None
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    finished_at: float | None = None
    command_preview: list[str] = field(default_factory=list)


_JOBS: dict[str, ExportJob] = {}
_JOBS_LOCK = threading.Lock()


def get_job(job_id: str) -> ExportJob | None:
    with _JOBS_LOCK:
        return _JOBS.get(job_id)


def _select_encoder(requested: str) -> str:
    hw = detect_gpu_and_encoders()
    nvenc = hw["nvencEncoders"]
    if requested == "auto":
        if "h264_nvenc" in nvenc:
            return "h264_nvenc"
        return "libx264"
    if requested in ("h264_nvenc", "hevc_nvenc") and requested not in nvenc:
        return "libx264"
    return requested


def _resolve_asset_path(project: TlalneProject, asset_id: str) -> Path:
    meta = load_asset_meta(asset_id)
    if meta and Path(meta.sourcePath).exists():
        return Path(meta.sourcePath)
    for asset in project.assets:
        if asset.id == asset_id and Path(asset.sourcePath).exists():
            return Path(asset.sourcePath)
    raise FileNotFoundError(f"No se encontró el archivo fuente para assetId={asset_id}")


@dataclass(frozen=True)
class SourceInfo:
    width: int
    height: int
    matrix: str


def _probe_source(path: Path) -> SourceInfo:
    """Tamaño y matriz de color. Sin etiqueta se asume lo mismo que un navegador: HD es BT.709."""
    stream = next((s for s in probe_file(path).get("streams", []) if s.get("codec_type") == "video"), {})
    w, h = display_size(stream)
    space = stream.get("color_space", "unknown")
    if space in ("smpte170m", "bt470bg"):
        matrix = "bt601"
    elif space in ("bt709", "fcc", "smpte240m"):
        matrix = space
    elif space in ("bt2020nc", "bt2020c"):
        matrix = "bt2020"
    else:
        matrix = "bt709" if h >= 720 else "bt601"
    return SourceInfo(w, h, matrix)


def join_graph(parts: list[str]) -> str:
    """
    Une el grafo del final al principio. FFmpeg 8 atiende antes a los filtros escritos primero: en el orden natural,
    cada división de la imagen (una máscara, un modo de fusión) duplica las peticiones de todo lo anterior y con unas
    25 el tiempo se dispara. Al revés, cada filtro se atiende una sola vez.
    """
    return ";".join(reversed(parts))


def _filter_graph_args(ffmpeg: str, parts: list[str], work_dir: Path | None) -> list[str]:
    """Pasa el grafo por archivo si es largo: Windows limita la línea de comandos a 32 767 caracteres."""
    graph = join_graph(parts)
    if work_dir is None or len(graph) < 8000:
        return ["-filter_complex", graph]
    script = work_dir / "filter_graph.txt"
    script.write_text(graph, encoding="utf-8")
    ver = subprocess.run([ffmpeg, "-version"], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=10, check=False).stdout
    match = re.match(r"ffmpeg version n?(\d+)\.", ver)
    legacy = match is not None and int(match.group(1)) < 7
    return ["-filter_complex_script" if legacy else "-/filter_complex", str(script)]


def _volume_filter(clip: TimelineClip) -> str:
    kfs = clip.keyframes.get("volumeDb")
    if not kfs:
        return f"volume={math.pow(10.0, clip.audio.volumeDb / 20.0):.4f}"
    steps = max(1, int(math.ceil(clip.durationSec * 50)))
    times = [min(clip.durationSec, n / 50) for n in range(steps + 1)]
    points = sample(lambda t: evaluate_track(kfs, t, clip.audio.volumeDb), sorted(set(times)))
    return f"volume=volume='pow(10,({samples_to_expr(points, 0.02)})/20)':eval=frame"


# Fórmulas de CSS para una tabla de 8 bits: `x` es el fondo e `y` la capa.
_BLEND_FORMULAS = {
    "darken": "min(x,y)",
    "lighten": "max(x,y)",
    "color-dodge": "if(eq(x,0),0,if(eq(y,255),255,min(255,x*255/(255-y))))",
    "color-burn": "if(eq(x,255),255,if(eq(y,0),0,255-min(255,(255-x)*255/y)))",
    "hard-light": "if(lte(y,127.5),2*x*y/255,255-2*(255-x)*(255-y)/255)",
    "soft-light": (
        "if(lte(y,127.5),x-(1-2*y/255)*x*(1-x/255),"
        "x+(2*y/255-1)*(if(lte(x,63.75),((16*x/255-12)*x/255+4)*x,255*sqrt(x/255))-x))"
    ),
    "difference": "abs(x-y)",
    "exclusion": "x+y-2*x*y/255",
}


@dataclass(frozen=True)
class ClipInputs:
    image: list[str]
    alpha: list[str]  # máscara del recorte IA; vacía si no lleva
    source: SourceInfo
    has_alpha: bool


def _clip_inputs(project: TlalneProject, clip: TimelineClip, fps: float) -> ClipInputs:
    stream = get_stream(clip.assetId)
    if stream is not None:
        return ClipInputs(stream.input_args, [], SourceInfo(*stream.size, "bt709"), True)
    src = _resolve_asset_path(project, clip.assetId)
    still = ["-loop", "1", "-framerate", f"{fps:.3f}", "-t", f"{clip.durationSec:.3f}"]
    seek = ["-ss", f"{clip.seekSec:.3f}"] if clip.seekSec > 0 else []
    alpha_file = get_matte_file(clip.matting.matteId, "alpha") if (clip.matting.enabled and clip.matting.matteId) else None
    alpha = [*(still if alpha_file.suffix == ".png" else seek), "-i", str(alpha_file)] if alpha_file is not None else []
    has_alpha = any(a.id == clip.assetId and a.sequenceId for a in project.assets)
    return ClipInputs([*(still if clip.kind == "image" else seek), "-i", str(src)], alpha, _probe_source(src), has_alpha)


def _clip_frames(clip: TimelineClip, fps: float) -> tuple[float, float, int, int]:
    """Instantes entre los que se ve el clip, y su primer y último cuadro de salida."""
    begin = max(0.0, clip.startSec if clip.visibleFromSec is None else clip.visibleFromSec)
    end = clip.startSec + clip.durationSec if clip.visibleToSec is None else clip.visibleToSec
    first = int(math.ceil(begin * fps - 1e-6))
    return begin, end, first, max(first, int(math.ceil(end * fps - 1e-6)) - 1)


def _content_size(source: SourceInfo, box_w: int, box_h: int) -> tuple[int, int]:
    if not (source.width and source.height):
        return box_w, box_h
    k = min(box_w / source.width, box_h / source.height)
    return min(box_w, max(2, int(round(source.width * k)))), min(box_h, max(2, int(round(source.height * k))))


def _layer_quality(scales: list[float], source: SourceInfo, frame: tuple[int, int], pixelated: bool) -> float:
    """Tamaño al que se prepara la imagen: el mayor que se ve, sin ampliar por encima de la fuente."""
    fit = min(frame[0] / source.width, frame[1] / source.height) if source.width and source.height else 1.0
    if pixelated:
        fit = 1.0
    moves = max(scales) - min(scales) > 1e-4
    return min(max(scales), max(1.0, 1.0 / fit)) if moves else scales[0]


def _clip_image(
    clip: TimelineClip,
    i: int,
    ops: list[TimedOp],
    *,
    rgb_input: str,
    alpha_input: int | None,
    source: SourceInfo,
    size: tuple[int, int],
    px: float,
    fps: float,
    work_dir: Path,
    has_alpha: bool,
    first_frame: float,
) -> tuple[list[str], bool]:
    """Imagen del clip con sus tiempos, sus efectos y su recorte, en la etiqueta `src{i}`. Devuelve también si es opaca."""
    content_w, content_h = size
    start = clip.startSec
    end = start + clip.durationSec
    speed = clip.speed if clip.speed > 0 else 1.0

    # --- Tiempo: cuadro congelado o recorte + reversa + velocidad, en la rejilla de cuadros de salida
    def timing() -> list[str]:
        if clip.freezeFrameSec is not None and clip.kind == "video":
            ft = max(0.0, clip.freezeFrameSec - clip.seekSec)
            chain = [
                f"trim=start={ft:.3f}:end={ft + 0.08:.3f}",
                "setpts=PTS-STARTPTS",
                "trim=end_frame=1",
                f"tpad=stop_mode=clone:stop_duration={clip.durationSec:.3f}",
                f"setpts=PTS-STARTPTS+{start - 0.001:.6f}/TB",
            ]
        else:
            src_in = max(0.0, clip.sourceInSec)
            src_out = max(src_in + 0.05, clip.sourceOutSec)
            hold = clip.holdStartSec if clip.kind == "video" else 0.0
            chain = [] if clip.kind == "image" else [f"trim=start={src_in - clip.seekSec:.3f}:end={src_out - clip.seekSec:.3f}"]
            if get_stream(clip.assetId):
                # Los cuadros sin comprimir cuentan el tiempo de cuadro en cuadro: el milisegundo de abajo se perdería.
                chain.append("settb=AVTB")
            chain.append("setpts=PTS-STARTPTS")
            if clip.reversed and clip.kind == "video":
                chain.append("reverse")
            rate = 1.0 if clip.kind == "image" else speed
            shift = f"PTS/{rate:.4f}+{start + hold - 0.001:.6f}/TB"
            # Con el inicio congelado, el primer cuadro se adelanta y dura hasta que llega el segundo.
            chain.append(f"setpts='if(eq(N,0),{start - 0.001:.6f}/TB,{shift})'" if hold > 0.0005 else f"setpts={shift}")
        # Cada cuadro de salida muestra el último cuadro fuente ya empezado, como un reproductor.
        # El milisegundo restado evita saltar un cuadro por redondeo.
        chain.append(f"fps={fps:.3f}:round=up")
        # fps puede terminar un cuadro antes: así las animaciones llegan completas al último.
        tail = clip.holdEndSec if clip.kind == "video" else 0.0
        chain.append(f"tpad=stop={2 + math.ceil(tail * fps)}:stop_mode=clone")
        return chain

    parts: list[str] = []
    chain = timing()
    chain.append(f"scale={content_w}:{content_h}:in_color_matrix={source.matrix}")
    chain.append("format=gbrap,setsar=1")
    has_alpha = has_alpha or clip.kind == "image"
    if not has_alpha:
        chain = [c.replace("gbrap", "gbrp") for c in chain]
    if clip.adjustment:
        has_alpha = False
        parts.append(f"[{rgb_input}]scale={content_w}:{content_h},setsar=1,format=gbrp[raw{i}]")
    else:
        parts.append(f"[{rgb_input}]{','.join(chain)}[raw{i}]")
    effect_parts, image, has_alpha = build_effects(
        ops, f"raw{i}", f"c{i}", (content_w, content_h), px, has_alpha, work_dir, fps=fps, start=first_frame,
    )
    parts.extend(effect_parts)

    if alpha_input is None:
        parts.append(f"[{image}]null[src{i}]")
    else:
        # Recorte IA: sujeto con su máscara, sobre fondo transparente, desenfocado o de color.
        mode = clip.matting.backgroundMode
        # Pasar por RGB expande el rango 16-235 de la máscara: el fondo queda en alfa 0, no en 16.
        # El recorte se hizo sobre el original: si un efecto voltea la imagen, también lo voltea a él.
        turns = "".join(f"{name}," for kind, name in (("flipH", "hflip"), ("flipV", "vflip")) if sum(op.type == kind and not op.mask for op in ops) % 2)
        parts.append(f"[{alpha_input}:v]{','.join(timing())},{turns}scale={content_w}:{content_h},format=gbrp,extractplanes=g[al{i}]")
        mask = f"al{i}"
        if mode == "blur":
            parts.append(f"[{image}]split=2[fg{i}][bg{i}]")
            image = f"fg{i}"
        if has_alpha:
            parts.append(f"[{image}]split=2[fk{i}][fa{i}]")
            parts.append(f"[fa{i}]format=gbrap,alphaextract[ka{i}]")
            parts.append(f"[ka{i}][{mask}]blend=all_mode=multiply,format=gray[am{i}]")
            image, mask = f"fk{i}", f"am{i}"
        parts.append(f"[{image}]format=gbrap[fr{i}]")
        parts.append(f"[fr{i}][{mask}]alphamerge[cut{i}]")
        subject = f"cut{i}"
        if mode == "blur":
            sigma = max(2, clip.matting.blurStrength) * px
            parts.append(f"[bg{i}]format=gbrp,gblur=sigma={sigma:.2f}:steps=3,format=gbrap[bgf{i}]")
        elif mode == "color":
            hex_color = clip.matting.backgroundColor if clip.matting.backgroundColor.startswith("#") else "#0F0912"
            parts.append(
                f"color=c={hex_color}:s={content_w}x{content_h}:r={fps:.3f}:d={end + 1:.3f},format=gbrap[bgf{i}]"
            )
        if mode in ("blur", "color"):
            parts.append(f"[bgf{i}][{subject}]overlay=format=gbrp:shortest=1,format=gbrap[comp{i}]")
            subject = f"comp{i}"
        parts.append(f"[{subject}]null[src{i}]")
    return parts, alpha_input is None and not has_alpha


def _build_layer(
    clip: TimelineClip,
    i: int,
    *,
    backdrop: str,
    rgb_input: int | None,
    alpha_input: int | None,
    source: SourceInfo,
    frame: tuple[int, int],
    project_size: tuple[int, int],
    fps: float,
    work_dir: Path | None,
    has_alpha: bool = False,
    ground: str = "black",
    alone: bool = False,
) -> tuple[list[str], str]:
    """
    Compone un clip sobre `backdrop` igual que una capa del monitor.

    El clip se ajusta a una caja del tamaño del encuadre, se le aplican filtros,
    recorte y opacidad, y al final se rota, escala y desplaza. Con `alone` no se mezcla con nada:
    devuelve el encuadre con transparencia, con el color ya multiplicado por ella.
    """
    width, height = frame
    # Tamaño de un píxel del proyecto en la salida.
    unit = min(width / project_size[0], height / project_size[1])
    start, end, first, last = _clip_frames(clip, fps)
    frames = [n / fps for n in range(first, last + 1)]
    origin = clip.startSec - clip.localOffsetSec
    states = [evaluate_clip_state(clip, max(0.0, t - origin), width / unit) for t in frames]

    def expr(values: list[float], tol: float) -> str:
        return samples_to_expr(list(zip(frames, values)), tol)

    def varies(values: list[float]) -> bool:
        return max(values) - min(values) > 1e-4

    ops = timed_ops(clip, origin, frames, fps)

    # La caja se prepara al mayor tamaño visible, sin ampliar por encima de la fuente.
    scales = [max(0.01, s.scale) for s in states]
    scales_y = [max(0.01, s.scale_y) for s in states]
    stretched = any(abs(a - b) > 1e-4 for a, b in zip(scales, scales_y))
    largest = [max(pair) for pair in zip(scales, scales_y)]
    quality = _layer_quality(largest, source, frame, any(op.type in ("pixelArt", "mosaic") for op in ops))
    box_w = max(2, int(round(width * quality)))
    box_h = max(2, int(round(height * quality)))
    content_w, content_h = _content_size(source, box_w, box_h)
    px = unit * quality

    parts: list[str] = []
    if clip.adjustment:
        # Su imagen es lo que ya se compuso debajo, en los mismos tiempos.
        parts.append(f"[{backdrop}]split=2[under{i}][below{i}]")
        backdrop = f"under{i}"
    image_parts, opaque = _clip_image(
        clip, i, ops, rgb_input=f"below{i}" if clip.adjustment else f"{rgb_input}:v", alpha_input=alpha_input, source=source,
        size=(content_w, content_h), px=px, fps=fps, work_dir=work_dir or Path(tempfile.mkdtemp(prefix="tlalne_fx_")),
        has_alpha=has_alpha, first_frame=frames[0],
    )  # fmt: skip
    parts.extend(image_parts)

    # --- Caja del encuadre: desenfoque, recorte, wipe y opacidad (alfa premultiplicado)
    blurs = [(clip.effects.blurPx + s.blur) * px for s in states]
    crops = [s.crop for s in states]
    has_crop = any(max(c) > 0 for c in crops)
    crop_moves = any(c != crops[0] for c in crops)
    has_wipe = any(s.hide_left > 0 or s.hide_right > 0 for s in states)
    has_blur = max(blurs) > 0.1
    margin = int(math.ceil(3 * max(blurs))) if has_blur and not (has_crop or has_wipe) else 0

    cur_w, cur_h = content_w, content_h
    chain = []
    if has_crop or has_wipe or margin:
        cur_w, cur_h = box_w + 2 * margin, box_h + 2 * margin
        chain.append(f"pad={cur_w}:{cur_h}:(ow-iw)/2:(oh-ih)/2:color=black@0")
    fades = any(s.opacity * s.brightness < 0.9995 for s in states)
    rotates = any(abs(s.rotation) > 0.03 for s in states)
    # Un clip opaco, sin recorte, giro ni opacidad no necesita canal alfa: es el caso común y el más rápido.
    plain = opaque and not (chain or fades or rotates or has_blur)
    if not plain:
        chain.insert(0, "format=gbrap")
        chain.append("premultiply=inplace=1")

    commands: list[tuple[float, str]] = []

    def animate(target: str, option: str, values: list[float]) -> None:
        previous: float | None = None
        for t, v in zip(frames, values):
            if previous is None or abs(v - previous) > 1e-4:
                commands.append((max(0.0, t - 0.4 / fps), f"{target} {option} {v:.4f}"))
                previous = v

    if has_blur:
        # Con un solo paso gblur no se parece a la campana de Gauss del monitor.
        chain.append(f"gblur@blur{i}=sigma={blurs[0]:.3f}:steps=3")
        if varies(blurs):
            animate(f"gblur@blur{i}", "sigma", blurs)

    alphas = [s.opacity for s in states]
    lights = [s.opacity * s.brightness for s in states]
    if fades:
        name = f"colorchannelmixer@op{i}"
        chain.append(f"{name}=rr={lights[0]:.4f}:gg={lights[0]:.4f}:bb={lights[0]:.4f}:aa={alphas[0]:.4f}")
        if varies(alphas) or varies(lights):
            for option in ("rr", "gg", "bb"):
                animate(name, option, lights)
            animate(name, "aa", alphas)
    if commands:
        chain.insert(0, _sendcmd_filter(commands, i, work_dir))

    if has_crop or has_wipe:
        parts.append(f"[src{i}]{','.join(chain)}[box{i}]")
        # Máscara: blanco donde se ve y negro donde lo tapan el recorte o el wipe.
        # El recorte se mide sobre la imagen del clip, no sobre las franjas vacías de la caja.
        source_opts = f"r={fps:.3f}:d={end + 1:.3f}"
        bar_x, bar_y = (box_w - content_w) / 2, (box_h - content_h) / 2

        def covered(percent: float, bar: float, content: int, hidden: float, box: int) -> float:
            return max(bar + content * percent / 100 if percent > 0 else 0.0, hidden * box)

        left = [covered(s.crop[0], bar_x, content_w, s.hide_left, box_w) for s in states]
        top = [covered(s.crop[1], bar_y, content_h, 0.0, box_h) for s in states]
        right = [covered(s.crop[2], bar_x, content_w, s.hide_right, box_w) for s in states]
        bottom = [covered(s.crop[3], bar_y, content_h, 0.0, box_h) for s in states]
        if crop_moves or has_wipe:
            covers = [
                (x, y)
                for side, x, y in (
                    (left, f"round({expr(left, 0.05)})-W", "0"),
                    (right, f"W-round({expr(right, 0.05)})", "0"),
                    (top, "0", f"round({expr(top, 0.05)})-H"),
                    (bottom, "0", f"H-round({expr(bottom, 0.05)})"),
                )
                if max(side) > 0
            ]
            parts.append(f"color=c=white:s={box_w}x{box_h}:{source_opts},format=gbrp[ma{i}_0]")
            for n, (x, y) in enumerate(covers):
                parts.append(f"color=c=black:s={box_w}x{box_h}:{source_opts},format=gbrp[mb{i}_{n}]")
                parts.append(f"[ma{i}_{n}][mb{i}_{n}]overlay=x='{x}':y='{y}':format=gbrp[ma{i}_{n + 1}]")
            parts.append(f"[ma{i}_{len(covers)}]split=2[mc{i}][md{i}]")
            parts.append(f"[md{i}]extractplanes=g[me{i}]")
            parts.append(f"[mc{i}]format=gbrap[mf{i}]")
            parts.append(f"[mf{i}][me{i}]alphamerge[mask{i}]")
        else:
            x0, y0 = min(box_w - 1, round(left[0])), min(box_h - 1, round(top[0]))
            vis_w, vis_h = max(1, round(box_w - right[0]) - x0), max(1, round(box_h - bottom[0]) - y0)
            parts.append(
                f"color=c=white:s={vis_w}x{vis_h}:{source_opts},format=gbrap,"
                f"pad={box_w}:{box_h}:{x0}:{y0}:color=black@0,premultiply=inplace=1[mask{i}]"
            )
        parts.append(f"[box{i}][mask{i}]blend=all_mode=multiply:shortest=1[lay{i}]")
        chain = []
        head = f"[lay{i}]"
    else:
        head = f"[src{i}]"

    # --- Escala y rotación
    rotations = [math.radians(s.rotation) for s in states]

    def resize(w: int, h: int) -> None:
        ratios_x, ratios_y = [v / quality for v in scales], [v / quality for v in scales_y]
        if max(abs(r - 1.0) for r in ratios_x + ratios_y) > 0.0005:
            rx, ry = expr(ratios_x, 2e-4), expr(ratios_y, 2e-4)
            chain.append(f"scale=w='max(2,round({w}*({rx})))':h='max(2,round({h}*({ry})))':eval=frame")

    def rotate(w: int, h: int) -> int:
        side = int(math.ceil(math.hypot(w, h))) + 2
        chain.append(f"rotate=a='{expr(rotations, 1e-4)}':ow={side}:oh={side}:fillcolor=black@0")
        return side

    if stretched:
        # Con escalas distintas el orden importa: primero se estira y luego se gira.
        resize(cur_w, cur_h)
        if rotates:
            big_w = int(math.ceil(cur_w * max(scales) / quality)) + 2
            big_h = int(math.ceil(cur_h * max(scales_y) / quality)) + 2
            # rotate necesita cuadros de tamaño fijo.
            chain.append(f"pad={big_w}:{big_h}:(ow-iw)/2:(oh-ih)/2:color=black@0:eval=frame")
            rotate(big_w, big_h)
    else:
        if rotates:
            cur_w = cur_h = rotate(cur_w, cur_h)
        resize(cur_w, cur_h)
    if plain:
        # Antes de escalar: un `format` que no convierte nada deja fijo el tamaño del primer cuadro, y un acercamiento no se movía.
        chain.insert(0, "format=gbrp")
    else:
        chain.append("format=rgba")
    parts.append(f"{head}{','.join(chain)}[v{i}]")

    # --- Posición y fusión
    ox = f"(W-w)/2+({expr([s.center[0] * unit for s in states], 0.05)})"
    oy = f"(H-h)/2+({expr([s.center[1] * unit for s in states], 0.05)})"
    enable = f"enable='gte(t,{start - 0.001:.6f})*lt(t,{end - 0.001:.6f})'"
    # format=rgb y no gbrp: FFmpeg 6 oscurece las capas gbrp con alfa premultiplicado.
    pixels = "format=gbrp" if plain else "format=rgb:alpha=premultiplied"
    place = f"overlay=x='{ox}':y='{oy}':{pixels}:eof_action=repeat"
    out = f"base{i + 1}"
    mode = clip.effects.blendMode
    if alone or mode in _BLEND_FORMULAS:
        # Color y opacidad de la capa por separado.
        parts.append(f"color=c=black:s={width}x{height}:r={fps:.3f}:d={end + 1:.3f},format=gbrp,split=2[dark{i}][clear{i}]")
        parts.append(f"[v{i}]format=rgba,split=2[va{i}][vb{i}]")
        parts.append(f"[vb{i}]format=rgba,alphaextract,format=gbrp[vm{i}]")
        parts.append(f"[dark{i}][va{i}]{place}:{enable},format=gbrp[pre{i}]")
        parts.append(f"[clear{i}][vm{i}]overlay=x='{ox}':y='{oy}':format=gbrp:eof_action=repeat:{enable},format=gbrp[cover{i}]")
    if alone:
        parts.append(f"[cover{i}]extractplanes=g[coverg{i}]")
        parts.append(f"[pre{i}]format=gbrap[prea{i}]")
        parts.append(f"[prea{i}][coverg{i}]alphamerge[{out}]")
    elif mode == "normal":
        # Sin canal alfa en el fondo: las versiones nuevas de FFmpeg oscurecen el video si lo conserva.
        parts.append(f"[{backdrop}][v{i}]{place}:{enable},format=gbrp[{out}]")
    elif mode == "plus-lighter":
        # La capa sobre negro ya lleva su opacidad: basta con sumarla. Sobre un fondo blanco se descuenta el fondo tapado.
        parts.append(f"color=c={ground}:s={width}x{height}:r={fps:.3f}:d={end + 1:.3f},format=gbrp[dark{i}]")
        parts.append(f"[dark{i}][v{i}]{place}:{enable},format=gbrp[mix{i}]")
        if ground == "white":
            total = "clip(x+y-255,0,255)"
            parts.append(f"[{backdrop}][mix{i}]lut2=c0='{total}':c1='{total}':c2='{total}':eof_action=pass:{enable}[{out}]")
        else:
            parts.append(f"[{backdrop}][mix{i}]blend=all_mode=addition:eof_action=pass:{enable}[{out}]")
    elif mode in _BLEND_FORMULAS:
        # Estas fórmulas no admiten un color neutro.
        parts.append(f"[cover{i}]split=2[ma{i}][mb{i}]")
        color = "if(y,min(255,x*255/y),0)"
        parts.append(f"[pre{i}][ma{i}]lut2=c0='{color}':c1='{color}':c2='{color}'[tone{i}]")
        formula = f"clip(round({_BLEND_FORMULAS[mode]}),0,255)"
        parts.append(f"[{backdrop}]split=2[bk{i}][bs{i}]")
        parts.append(f"[bs{i}][tone{i}]lut2=c0='{formula}':c1='{formula}':c2='{formula}':eof_action=pass[mix{i}]")
        parts.append(f"[bk{i}][mix{i}][mb{i}]maskedmerge,format=gbrp[{out}]")
    else:
        # Sobre el color neutro del modo, la mezcla respeta la opacidad de la capa:
        # negro no cambia nada en screen, blanco en multiply y gris medio en overlay.
        neutral = {"screen": "black", "multiply": "white", "overlay": "0x808080"}[mode]
        parts.append(f"color=c={neutral}:s={width}x{height}:r={fps:.3f}:d={end + 1:.3f},format=gbrp[neutral{i}]")
        parts.append(f"[neutral{i}][v{i}]{place}:{enable},format=gbrp[mix{i}]")
        parts.append(f"[{backdrop}][mix{i}]blend=all_mode={mode}:eof_action=pass:{enable}[{out}]")
    return parts, out


def _sendcmd_filter(commands: list[tuple[float, str]], i: int, work_dir: Path | None) -> str:
    """Cambia opciones de filtros cuadro a cuadro (opacidad y desenfoque no aceptan expresiones)."""
    by_time: dict[float, list[str]] = {}
    for t, command in commands:
        by_time.setdefault(t, []).append(command)
    lines = [f"{t:.6f} {', '.join(cmds)}" for t, cmds in sorted(by_time.items())]
    if work_dir is None:
        return "sendcmd=c='" + ";".join(lines) + "'"
    path = work_dir / f"commands_{i}.txt"
    path.write_text(";\n".join(lines) + ";\n", encoding="utf-8")
    return f"sendcmd=f='{escape_filter_path(path)}'"


def build_ffmpeg_command(
    req: ExportRequest,
    output_path: Path,
    encoder: str,
    ass_path: Path | None = None,
    overlay_items: list[tuple[Path, float, float, float]] | None = None,
    work_dir: Path | None = None,
    raw_background: str | None = None,
    min_duration: float = 0.2,
) -> tuple[list[str], float]:
    """
    Con `raw_background` escribe solo imagen, sin pérdida y sobre ese color: sirve para las secuencias anidadas.
    Si además `output_path` es "-", entrega los cuadros RGBA sin comprimir por la salida estándar.
    """
    ffmpeg = find_binary("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg no encontrado en el sistema.")

    if not raw_background:
        original = req.project
        req = with_audio_effects(req, lambda asset_id: _resolve_asset_path(original, asset_id))
    project = req.project
    width = req.width or project.settings.width
    height = req.height or project.settings.height
    fps = req.fps or project.settings.fps

    track_map = {t.id: t for t in project.tracks}
    any_solo = any(t.kind == "audio" and t.solo for t in project.tracks)

    video_clips: list[TimelineClip] = []
    audio_clips: list[TimelineClip] = []

    for clip in project.clips:
        track = track_map.get(clip.trackId)
        if not track:
            continue
        if track.kind == "video" and track.visible and clip.kind in ("video", "image"):
            video_clips.append(clip)
        elif track.kind == "audio" and not track.muted and not clip.audio.muted:
            if any_solo and not track.solo:
                continue
            audio_clips.append(clip)

    video_clips.sort(key=lambda c: (track_map[c.trackId].order, c.startSec))
    audio_clips.sort(key=lambda c: c.startSec)

    ends = [c.startSec + c.durationSec for c in (*video_clips, *audio_clips)]
    # Los cierres, títulos y subtítulos quemados pueden durar más que el último clip.
    ends.extend(o.startSec + o.durationSec for o in project.overlays)
    if req.burnSubtitles:
        ends.extend(cue.endSec for cue in project.subtitleCues)
    total_duration = max(max(ends, default=1.0), min_duration)
    audio_only = req.format in ("wav", "mp3")
    if audio_only:
        video_clips, overlay_items, ass_path = [], None, None
        width, height = 16, 16

    cmd: list[str] = [ffmpeg, "-y", "-nostats", "-progress", "pipe:1"]
    filter_parts: list[str] = []

    # Se compone en RGB, como el monitor: mezclas y opacidades dan el mismo color.
    filter_parts.append(
        f"color=c={raw_background or 'black'}:s={width}x{height}:r={fps:.3f}:d={total_duration:.3f},format=gbrp[base0]"
    )
    current_v = "base0"
    input_idx = 0

    # Gráficos y clips comparten el orden de las pistas; un gráfico sin pista va encima de todo.
    pending = sorted(enumerate(overlay_items or []), key=lambda item: item[1][3])

    def place_graphics(below: float) -> None:
        nonlocal current_v, input_idx
        while pending and (pending[0][1][3] < below or below == math.inf):
            ov_i, (ov_path, ov_start, ov_end, _) = pending.pop(0)
            cmd.extend(["-loop", "1", "-t", f"{total_duration:.3f}", "-i", str(ov_path)])
            filter_parts.append(
                f"[{current_v}][{input_idx}:v]overlay=0:0:format=gbrp:eof_action=pass:enable='between(t,{ov_start:.3f},{ov_end:.3f})',format=gbrp[v_ov_{ov_i}]"
            )
            input_idx += 1
            current_v = f"v_ov_{ov_i}"

    for i, clip in enumerate(video_clips):
        place_graphics(track_map[clip.trackId].order)
        if clip.adjustment:
            parts, current_v = _build_layer(
                clip,
                i,
                backdrop=current_v,
                rgb_input=None,
                alpha_input=None,
                source=SourceInfo(width=width, height=height, matrix="bt709"),
                frame=(width, height),
                project_size=(project.settings.width, project.settings.height),
                fps=fps,
                work_dir=work_dir,
            )
            filter_parts.extend(parts)
            continue
        inputs = _clip_inputs(project, clip, fps)
        rgb_input = input_idx
        alpha_input = input_idx + 1 if inputs.alpha else None
        cmd.extend([*inputs.image, *inputs.alpha])
        input_idx += 2 if inputs.alpha else 1

        parts, current_v = _build_layer(
            clip,
            i,
            backdrop=current_v,
            rgb_input=rgb_input,
            alpha_input=alpha_input,
            source=inputs.source,
            frame=(width, height),
            project_size=(project.settings.width, project.settings.height),
            fps=fps,
            work_dir=work_dir,
            has_alpha=inputs.has_alpha,
            ground=raw_background or "black",
        )
        filter_parts.extend(parts)

    place_graphics(math.inf)

    # Quemado de subtítulos (.ass)
    if ass_path is not None and ass_path.exists():
        escaped = escape_filter_path(ass_path)
        sub_v = "v_sub_out"
        filter_parts.append(f"[{current_v}]ass=filename='{escaped}':fontsdir='{escape_filter_path(FONTS_DIR)}'[{sub_v}]")
        current_v = sub_v

    if raw_background:
        cmd.extend(_filter_graph_args(ffmpeg, [*filter_parts, f"[{current_v}]format=gbrp[vout]"], work_dir))
        raw = str(output_path) == "-"
        codec = ["-f", "rawvideo", "-pix_fmt", "rgba"] if raw else ["-c:v", "ffv1", "-g", "1"]
        if raw:
            cmd = [c for c in cmd if c not in ("-progress", "pipe:1")]
        return [*cmd, "-map", "[vout]", "-t", f"{total_duration:.3f}", *codec, str(output_path)], total_duration

    # Un GIF se queda en RGB; el video pasa a YUV BT.709.
    to_yuv = f"scale=out_color_matrix=bt709:out_range=tv,format={'yuv422p10le' if req.format == 'mov' else 'yuv420p'}"
    filter_parts.append(f"[{current_v}]{'null' if req.format == 'gif' else to_yuv}[vout]")
    current_v = "vout"

    audio_labels: list[str] = []
    for j, clip in enumerate(audio_clips):
        src = _resolve_asset_path(project, clip.assetId)
        cmd.extend(["-i", str(src)])
        src_in = max(0.0, clip.sourceInSec)
        src_out = max(src_in + 0.05, clip.sourceOutSec)
        delay_ms = max(0, int(round(clip.startSec * 1000)))
        speed = clip.speed if clip.speed > 0 else 1.0

        a_chain = [
            f"atrim=start={src_in:.3f}:end={src_out:.3f}",
            "asetpts=PTS-STARTPTS",
        ]
        if clip.reversed:
            a_chain.append("areverse")

        rem_speed = speed
        while rem_speed > 2.0:
            a_chain.append("atempo=2.0")
            rem_speed /= 2.0
        while rem_speed < 0.5:
            a_chain.append("atempo=0.5")
            rem_speed /= 0.5
        if abs(rem_speed - 1.0) > 0.001:
            a_chain.append(f"atempo={rem_speed:.4f}")

        # Procesamiento profesional de audio (Fase 3)
        if clip.audio.denoise and clip.audio.denoiseStrength > 0.1:
            a_chain.append(denoise(clip.audio.denoiseStrength, -25))
        if abs(clip.audio.eqLowDb) > 0.1:
            a_chain.append(f"equalizer=f=100:t=q:w=1.0:g={clip.audio.eqLowDb:.1f}")
        if abs(clip.audio.eqMidDb) > 0.1:
            a_chain.append(f"equalizer=f=1000:t=q:w=1.0:g={clip.audio.eqMidDb:.1f}")
        if abs(clip.audio.eqHighDb) > 0.1:
            a_chain.append(f"equalizer=f=8000:t=q:w=1.0:g={clip.audio.eqHighDb:.1f}")
        if clip.audio.compressor:
            a_chain.append("acompressor=threshold=-18dB:ratio=3:attack=20:release=200")

        # Fundidos de audio (Constant Power qsin / Exponential exp / Linear tri)
        curve = clip.audio.fadeCurve
        if clip.audio.fadeInSec > 0.02:
            d = min(clip.audio.fadeInSec, clip.durationSec * 0.5)
            a_chain.append(f"afade=t=in:st=0:d={d:.3f}:curve={curve}")
        if clip.audio.fadeOutSec > 0.02:
            d = min(clip.audio.fadeOutSec, clip.durationSec * 0.5)
            st_out = max(0.0, clip.durationSec - d)
            a_chain.append(f"afade=t=out:st={st_out:.3f}:d={d:.3f}:curve={curve}")

        a_chain.append(_volume_filter(clip))
        track = next((t for t in project.tracks if t.id == clip.trackId), None)
        if track and abs(track.volumeDb) > 0.01:
            a_chain.append(f"volume={math.pow(10.0, track.volumeDb / 20.0):.4f}")
        pans = [clip.audio.pan, track.pan if track else 0.0]
        if any(abs(p) > 0.004 for p in pans):
            left, right = math.prod(min(1.0, 1 - p) for p in pans), math.prod(min(1.0, 1 + p) for p in pans)
            a_chain.append(f"aformat=channel_layouts=stereo,pan=stereo|c0={left:.4f}*c0|c1={right:.4f}*c1")
        if delay_ms > 0:
            a_chain.append(f"adelay={delay_ms}|{delay_ms}")

        a_label = f"a{j}"
        filter_parts.append(f"[{input_idx}:a]{','.join(a_chain)}[{a_label}]")
        audio_labels.append(f"[{a_label}]")
        input_idx += 1

    master_tail: list[str] = []
    if abs(project.audioMaster.volumeDb) > 0.1:
        master_vol = math.pow(10.0, project.audioMaster.volumeDb / 20.0)
        master_tail.append(f"volume={master_vol:.4f}")
    if project.audioMaster.normalizeLufs:
        master_tail.append(f"loudnorm=I={project.audioMaster.targetLufs:.1f}:TP=-1.5:LRA=11")
    tail_str = ("," + ",".join(master_tail)) if master_tail else ""

    if audio_labels:
        if len(audio_labels) == 1:
            filter_parts.append(f"{audio_labels[0]}apad=whole_dur={total_duration:.3f}{tail_str}[aout]")
        else:
            joined = "".join(audio_labels)
            filter_parts.append(
                f"{joined}amix=inputs={len(audio_labels)}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur={total_duration:.3f}{tail_str}[aout]"
            )
        audio_map = "[aout]"
    else:
        filter_parts.append(f"anullsrc=channel_layout=stereo:sample_rate=48000:d={total_duration:.3f}[aout]")
        audio_map = "[aout]"

    length = ["-t", f"{total_duration:.3f}"]
    if audio_only:
        filter_parts.append(f"[{current_v}]nullsink")
    elif req.format == "gif":
        filter_parts.append(f"{audio_map}anullsink")
        filter_parts.append(
            f"[{current_v}]fps={min(fps, 15):.3f},scale='min(640,iw)':-2:flags=lanczos,split=2[ga][gb];"
            "[ga]palettegen[gp];[gb][gp]paletteuse=dither=sierra2_4a[gif]"
        )
    cmd.extend(_filter_graph_args(ffmpeg, filter_parts, work_dir))
    if audio_only:
        sound = ["-c:a", "pcm_s16le"] if req.format == "wav" else ["-c:a", "libmp3lame", "-b:a", "320k"]
        return [*cmd, "-map", audio_map, *length, "-ar", "48000", *sound, str(output_path)], total_duration
    if req.format == "gif":
        return [*cmd, "-map", "[gif]", *length, "-loop", "0", str(output_path)], total_duration
    cmd.extend([
        "-map",
        f"[{current_v}]",
        "-map",
        audio_map,
        "-t",
        f"{total_duration:.3f}",
        "-r",
        f"{fps:.3f}",
        "-pix_fmt",
        "yuv422p10le" if req.format == "mov" else "yuv420p",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-color_range",
        "tv",
    ])

    if req.format == "mov":
        cmd.extend(["-c:v", "prores_ks", "-profile:v", "3", "-vendor", "apl0", "-c:a", "pcm_s16le", str(output_path)])
        return cmd, total_duration
    if encoder in ("h264_nvenc", "hevc_nvenc"):
        cmd.extend(["-c:v", encoder, "-preset", "p4", "-cq", str(req.crf)])
    else:
        cmd.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", str(req.crf)])

    cmd.extend([
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        str(output_path),
    ])
    return cmd, total_duration


_RAW_OUTPUT = ["-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgba", "-"]


def image_size(req: ExportRequest, clip: TimelineClip, first: int, count: int) -> tuple[tuple[int, int], float]:
    """Tamaño al que conviene preparar la imagen de un clip, y cuánto mide en ella un píxel del proyecto."""
    settings = req.project.settings
    frame = (req.width or settings.width, req.height or settings.height)
    fps = req.fps or settings.fps
    unit = min(frame[0] / settings.width, frame[1] / settings.height)
    source = SourceInfo(*frame, "bt709") if clip.adjustment else _clip_inputs(req.project, clip, fps).source
    origin = clip.startSec - clip.localOffsetSec
    states = [evaluate_clip_state(clip, max(0.0, n / fps - origin), frame[0] / unit) for n in range(first, first + count)]
    quality = _layer_quality([max(0.01, s.scale, s.scale_y) for s in states], source, frame, any(op.type in ("pixelArt", "mosaic") for op in clip_ops(clip)))
    return _content_size(source, max(2, round(frame[0] * quality)), max(2, round(frame[1] * quality))), unit * quality


def build_image_command(req: ExportRequest, clip: TimelineClip, size: tuple[int, int], px: float, work_dir: Path, first: int, count: int) -> list[str]:
    """Entrega por la salida estándar la imagen de un clip con sus efectos, sin colocarla en el encuadre."""
    fps = req.fps or req.project.settings.fps
    inputs = _clip_inputs(req.project, clip, fps)
    frames = [n / fps for n in range(first, first + count)]
    parts, _ = _clip_image(
        clip, 0, timed_ops(clip, clip.startSec - clip.localOffsetSec, frames, fps), rgb_input="0:v", alpha_input=1 if inputs.alpha else None,
        source=inputs.source, size=size, px=px, fps=fps, work_dir=work_dir, has_alpha=inputs.has_alpha, first_frame=frames[0],
    )  # fmt: skip
    parts.append(f"[src0]trim=start={frames[0] - 0.5 / fps:.6f},format=rgba[vout]")
    ffmpeg = find_binary("ffmpeg") or "ffmpeg"
    return [ffmpeg, "-v", "error", *inputs.image, *inputs.alpha, *_filter_graph_args(ffmpeg, parts, work_dir), "-map", "[vout]", "-frames:v", str(count), *_RAW_OUTPUT]


def build_layer_command(req: ExportRequest, work_dir: Path, count: int) -> list[str]:
    """Entrega por la salida estándar el encuadre con un solo clip y sin fondo, con el color multiplicado por la opacidad."""
    settings = req.project.settings
    fps = req.fps or settings.fps
    frame = (req.width or settings.width, req.height or settings.height)
    ffmpeg = find_binary("ffmpeg") or "ffmpeg"
    clip = next(iter(req.project.clips), None)
    if clip is None:
        source = f"color=c=black@0:s={frame[0]}x{frame[1]}:r={fps:.3f},format=rgba"
        return [ffmpeg, "-v", "error", "-f", "lavfi", "-i", source, "-frames:v", str(count), *_RAW_OUTPUT]
    inputs = _clip_inputs(req.project, clip, fps)
    parts, out = _build_layer(
        clip, 0, backdrop="", rgb_input=0, alpha_input=1 if inputs.alpha else None, source=inputs.source, frame=frame,
        project_size=(settings.width, settings.height), fps=fps, work_dir=work_dir, has_alpha=inputs.has_alpha, alone=True,
    )  # fmt: skip
    parts.append(f"[{out}]format=rgba[vout]")
    return [ffmpeg, "-v", "error", *inputs.image, *inputs.alpha, *_filter_graph_args(ffmpeg, parts, work_dir), "-map", "[vout]", "-frames:v", str(count), *_RAW_OUTPUT]


def _execute_ffmpeg(cmd: list[str], job: ExportJob, total_duration: float) -> tuple[int, str]:
    proc = subprocess.Popen(
        cmd, stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    stderr_chunks: list[str] = []

    def _drain_stderr() -> None:
        if proc.stderr is not None:
            stderr_chunks.append(proc.stderr.read())

    err_thread = threading.Thread(target=_drain_stderr, daemon=True)
    err_thread.start()

    assert proc.stdout is not None
    for line in proc.stdout:
        line = line.strip()
        if line.startswith("out_time_ms=") or line.startswith("out_time_us="):
            try:
                us = int(line.split("=", 1)[1])
                job.progress = round(min(0.99, (us / 1_000_000.0) / total_duration), 3)
            except ValueError:
                pass
    ret = proc.wait(timeout=600)
    err_thread.join(timeout=5)
    return ret, "".join(stderr_chunks)


def _prepare_graphics(req: ExportRequest, work_dir: Path) -> tuple[Path | None, list[tuple[Path, float, float, float]]]:
    """Dibuja los gráficos visibles y escribe los subtítulos quemados."""
    project = req.project
    w = req.width or project.settings.width
    h = req.height or project.settings.height
    tracks = {t.id: t for t in project.tracks}
    items: list[tuple[Path, float, float, float]] = []
    for idx, ov in enumerate(project.overlays):
        track = tracks.get(ov.trackId or "")
        if track and not track.visible:
            continue
        png = work_dir / f"overlay_{idx}.png"
        render_overlay_png(ov, w, h, png, offset_scale=min(w / project.settings.width, h / project.settings.height))
        items.append((png, ov.startSec, ov.startSec + ov.durationSec, track.order if track else math.inf))
    ass_path: Path | None = None
    if req.burnSubtitles and project.subtitleCues:
        ass_path = work_dir / "subtitles.ass"
        size = (project.settings.width, project.settings.height)
        ass_path.write_text(generate_burn_ass(project.subtitleCues, project.subtitleStyle, w, h, size), encoding="utf-8")
    return ass_path, items


def _render_nested(req: ExportRequest, work_dir: Path, stage: GlStage) -> ExportRequest:
    """Renderiza cada secuencia anidada a un archivo sin pérdida, con transparencia, y la deja como un medio normal."""
    sequences = {s.id: s for s in req.project.sequences}
    if not sequences:
        return req
    ffmpeg = find_binary("ffmpeg") or "ffmpeg"
    files: dict[str, Path] = {}

    def run(cmd: list[str]) -> None:
        done = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace", check=False)
        if done.returncode != 0:
            raise RuntimeError(f"FFmpeg falló en una secuencia anidada: {done.stderr[-800:]}")

    def with_files(project: TlalneProject, chain: tuple[str, ...]) -> TlalneProject:
        used = {c.assetId for c in project.clips}
        assets = []
        for asset in project.assets:
            if asset.sequenceId and asset.id in used:
                asset = asset.model_copy(update={"sourcePath": str(render(asset.sequenceId, asset.durationSec, chain))})
            assets.append(asset)
        return project.model_copy(update={"assets": assets})

    def render(seq_id: str, duration: float, chain: tuple[str, ...]) -> Path:
        if seq_id in chain:
            raise RuntimeError("Una secuencia no puede contenerse a sí misma.")
        if seq_id in files:
            return files[seq_id]
        seq = sequences.get(seq_id)
        if seq is None:
            raise RuntimeError("Falta una secuencia anidada en el proyecto.")
        folder = work_dir / f"seq_{len(files)}_{len(chain)}"
        folder.mkdir()
        content = {"tracks": seq.tracks, "clips": seq.clips, "subtitleCues": seq.subtitleCues, "overlays": seq.overlays}
        project = with_files(
            req.project.model_copy(update={**content, "audioMaster": AudioMasterSettings()}), (*chain, seq_id)
        )
        inner = hide_mattes(req.model_copy(update={"project": project}))
        ass_path, items = _prepare_graphics(inner, folder)
        # Sobre negro y sobre blanco: la diferencia entre ambas da la transparencia exacta.
        layers = []
        for color in ("black", "white"):
            path = folder / f"{color}.mkv"
            cmd, _ = build_ffmpeg_command(stage.expand(inner, color), path, "ffv1", ass_path=ass_path, overlay_items=items, work_dir=folder, raw_background=color)
            run(cmd)
            layers.append(path)
        sound = folder / "audio.wav"
        cmd, _ = build_ffmpeg_command(req.model_copy(update={"project": project, "format": "wav"}), sound, "pcm_s16le", work_dir=folder)
        run(cmd)
        out = folder / "sequence.mkv"
        # Se divide entre la transparencia con lut2: `unpremultiply` cambia según cómo cada versión marque el alfa.
        color = "if(y,min(255,round(x*255/y)),0)"
        graph = join_graph([
            "[0:v]format=gbrp,split=2[b1][b2]", "[1:v]format=gbrp[w]",
            "[w][b1]blend=all_mode=difference,negate,extractplanes=g,format=gray,split=2[a1][a2]", "[a2]format=gbrp[a3]",
            f"[b2][a3]lut2=c0='{color}':c1='{color}':c2='{color}',format=gbrap[c]", "[c][a1]alphamerge,format=bgra[v]",
        ])  # fmt: skip
        run([ffmpeg, "-y", "-v", "error", "-i", str(layers[0]), "-i", str(layers[1]), "-i", str(sound), "-filter_complex", graph,
             "-map", "[v]", "-map", "2:a", "-c:v", "ffv1", "-g", "1", "-c:a", "pcm_s16le", str(out)])  # fmt: skip
        for path in (*layers, sound):
            path.unlink()
        files[seq_id] = out
        return out

    return req.model_copy(update={"project": with_files(req.project, ())})


def _run_job(job: ExportJob, req: ExportRequest, output_path: Path, encoder: str) -> None:
    job.status = "running"
    job.encoder_used = encoder
    tmp_dir: tempfile.TemporaryDirectory[str] | None = None
    ass_path: Path | None = None
    overlay_items: list[tuple[Path, float, float, float]] = []
    try:
        tmp_dir = tempfile.TemporaryDirectory(prefix="tlalne_render_")
        work_dir = Path(tmp_dir.name)
        with gl_stage(req, work_dir) as stage:
            req = _render_nested(req, work_dir, stage)
            req = hide_mattes(req)
            ass_path, overlay_items = _prepare_graphics(req, work_dir)
            req = stage.expand(req)

            cmd, total_duration = build_ffmpeg_command(req, output_path, encoder, ass_path=ass_path, overlay_items=overlay_items, work_dir=work_dir)
            job.command_preview = cmd
            ret, stderr_out = _execute_ffmpeg(cmd, job, total_duration)

            if ret != 0 and req.format == "mp4" and encoder != "libx264":
                fallback_cmd, total_duration = build_ffmpeg_command(req, output_path, "libx264", ass_path=ass_path, overlay_items=overlay_items, work_dir=work_dir)
                job.encoder_used = "libx264 (fallback)"
                job.command_preview = fallback_cmd
                ret2, stderr2 = _execute_ffmpeg(fallback_cmd, job, total_duration)
                if ret2 != 0:
                    raise RuntimeError(f"FFmpeg falló (NVENC y libx264): {stderr2[-800:]}")
            elif ret != 0:
                raise RuntimeError(f"FFmpeg falló: {stderr_out[-800:]}")
            if stage.errors:
                raise RuntimeError(f"No se pudieron dibujar los efectos: {stage.errors[0]}")

        job.progress = 1.0
        job.status = "completed"
        job.output_path = str(output_path)
        job.download_url = f"/api/export/download/{job.job_id}"
        job.finished_at = time.time()
    except Exception as exc:  # noqa: BLE001
        job.status = "failed"
        job.error = str(exc)
        job.finished_at = time.time()
    finally:
        if tmp_dir is not None:
            tmp_dir.cleanup()


def start_export_job(req: ExportRequest, sync: bool = False) -> ExportJob:
    job_id = uuid.uuid4().hex[:12]
    safe_base = "".join(c if c.isalnum() or c in "-_" else "_" for c in (req.outputName or req.project.name)).strip("_") or "tlalnestudio_export"
    output_path = EXPORT_DIR / f"{safe_base}_{job_id}.{req.format}"
    encoder = _select_encoder(req.codec) if req.format == "mp4" else {"mov": "prores_ks", "gif": "gif", "wav": "pcm_s16le", "mp3": "libmp3lame"}[req.format]

    job = ExportJob(job_id=job_id, encoder_used=encoder)
    with _JOBS_LOCK:
        _JOBS[job_id] = job

    if sync:
        _run_job(job, req, output_path, encoder)
    else:
        t = threading.Thread(target=_run_job, args=(job, req, output_path, encoder), daemon=True)
        t.start()
    return job
