from __future__ import annotations

import math
import subprocess
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from .luts import get_lut_path
from .matting import get_matte_file
from .media import EXPORT_DIR, detect_gpu_and_encoders, find_binary, load_asset_meta
from .models import ExportRequest, Keyframe, TimelineClip, TlalneProject
from .overlays import render_overlay_png
from .subtitles import generate_ass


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


def _escape_ffmpeg_filter_path(path: Path) -> str:
    """Escapa rutas de Windows para filtros ass=/lut3d= de FFmpeg."""
    return str(path.resolve()).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def _build_keyframe_expr(kfs: list[Keyframe], start_sec: float, fallback: float) -> str:
    """Genera una expresión FFmpeg lineal por tramos en función de t (tiempo global del timeline)."""
    if not kfs:
        return f"{fallback:.3f}"
    ordered = sorted(kfs, key=lambda k: k.timeSec)
    if len(ordered) == 1:
        return f"{ordered[0].value:.3f}"

    # Construir de derecha a izquierda: if(lt(t, t0), v0, if(lt(t, t1), interp, ...))
    expr = f"{ordered[-1].value:.3f}"
    for i in range(len(ordered) - 2, -1, -1):
        k0 = ordered[i]
        k1 = ordered[i + 1]
        t0 = start_sec + k0.timeSec
        t1 = start_sec + k1.timeSec
        dt = max(0.001, t1 - t0)
        if k0.easing == "hold":
            seg_expr = f"{k0.value:.3f}"
        else:
            dv = k1.value - k0.value
            seg_expr = f"({k0.value:.3f}+{dv:.3f}*(t-{t0:.3f})/{dt:.3f})"
        expr = f"if(lt(t\\,{t1:.3f})\\,{seg_expr}\\,{expr})"

    t_first = start_sec + ordered[0].timeSec
    return f"if(lt(t\\,{t_first:.3f})\\,{ordered[0].value:.3f}\\,{expr})"


def _build_chroma_key_filter(hex_color: str, similarity: float, blend: float) -> str:
    clean = hex_color.lstrip("#")
    if len(clean) != 6:
        clean = "00FF00"
    return f"chromakey=0x{clean}:{similarity:.3f}:{blend:.3f}"


def build_ffmpeg_command(
    req: ExportRequest,
    output_path: Path,
    encoder: str,
    ass_path: Path | None = None,
    overlay_items: list[tuple[Path, float, float]] | None = None,
) -> tuple[list[str], float]:
    ffmpeg = find_binary("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg no encontrado en el sistema.")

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

    total_duration = max(
        (c.startSec + c.durationSec for c in (*video_clips, *audio_clips)),
        default=1.0,
    )
    total_duration = max(total_duration, 0.2)

    cmd: list[str] = [ffmpeg, "-y", "-nostats", "-progress", "pipe:1"]
    filter_parts: list[str] = []

    filter_parts.append(
        f"color=c=#0F0912:s={width}x{height}:r={fps:.3f}:d={total_duration:.3f},format=yuv420p[base0]"
    )
    current_v = "base0"
    input_idx = 0

    for i, clip in enumerate(video_clips):
        src = _resolve_asset_path(project, clip.assetId)
        if clip.kind == "image":
            cmd.extend(["-loop", "1", "-t", f"{clip.durationSec:.3f}", "-i", str(src)])
        else:
            cmd.extend(["-i", str(src)])
        rgb_input = input_idx
        input_idx += 1

        src_in = max(0.0, clip.sourceInSec)
        src_out = max(src_in + 0.05, clip.sourceOutSec)
        start = max(0.0, clip.startSec)
        end = start + clip.durationSec
        speed = clip.speed if clip.speed > 0 else 1.0

        scaled_w = max(2, int(round(width * max(0.05, clip.transform.scale) / 2)) * 2)
        scaled_h = max(2, int(round(height * max(0.05, clip.transform.scale) / 2)) * 2)

        alpha_file = get_matte_file(clip.matting.matteId, "alpha") if (clip.matting.enabled and clip.matting.matteId) else None

        chain: list[str] = []
        # Control de tiempo: Freeze Frame o Trim + Reverse + Speed
        if clip.freezeFrameSec is not None and clip.kind == "video":
            ft = max(0.0, clip.freezeFrameSec)
            chain.append(f"trim=start={ft:.3f}:end={ft + 0.08:.3f}")
            chain.append("setpts=PTS-STARTPTS")
            chain.append(f"tpad=stop_mode=clone:stop_duration={clip.durationSec:.3f}")
            chain.append(f"trim=duration={clip.durationSec:.3f}")
            chain.append(f"setpts=PTS-STARTPTS+{start:.3f}/TB")
        else:
            chain.append(f"trim=start={src_in:.3f}:end={src_out:.3f}")
            chain.append("setpts=PTS-STARTPTS")
            if clip.reversed and clip.kind == "video":
                chain.append("reverse")
            chain.append(f"setpts=PTS/{speed:.4f}+{start:.3f}/TB")

        # Recorte (Crop)
        crop = clip.effects.crop
        if crop.top > 0.01 or crop.bottom > 0.01 or crop.left > 0.01 or crop.right > 0.01:
            cw_ratio = max(0.1, (100.0 - crop.left - crop.right) / 100.0)
            ch_ratio = max(0.1, (100.0 - crop.top - crop.bottom) / 100.0)
            cx_ratio = crop.left / 100.0
            cy_ratio = crop.top / 100.0
            chain.append(f"crop=iw*{cw_ratio:.3f}:ih*{ch_ratio:.3f}:iw*{cx_ratio:.3f}:ih*{cy_ratio:.3f}")

        chain.append(f"scale={scaled_w}:{scaled_h}:force_original_aspect_ratio=decrease")

        # Color tipo Lumetri
        if (
            abs(clip.color.exposure) > 0.001
            or abs(clip.color.contrast - 1.0) > 0.001
            or abs(clip.color.saturation - 1.0) > 0.001
        ):
            chain.append(
                f"eq=brightness={clip.color.exposure:.3f}:contrast={clip.color.contrast:.3f}:saturation={clip.color.saturation:.3f}"
            )

        if (
            abs(clip.color.temperature) > 0.001
            or abs(clip.color.tint) > 0.001
            or abs(clip.color.highlights) > 0.001
            or abs(clip.color.shadows) > 0.001
        ):
            rs = max(-1.0, min(1.0, clip.color.shadows * 0.3 + clip.color.temperature * 0.25))
            bs = max(-1.0, min(1.0, clip.color.shadows * 0.3 - clip.color.temperature * 0.25))
            gs = max(-1.0, min(1.0, clip.color.shadows * 0.25 - clip.color.tint * 0.25))
            rh = max(-1.0, min(1.0, clip.color.highlights * 0.3 + clip.color.temperature * 0.25))
            bh = max(-1.0, min(1.0, clip.color.highlights * 0.3 - clip.color.temperature * 0.25))
            gh = max(-1.0, min(1.0, clip.color.highlights * 0.25 - clip.color.tint * 0.25))
            chain.append(
                f"colorbalance=rs={rs:.3f}:gs={gs:.3f}:bs={bs:.3f}:rh={rh:.3f}:gh={gh:.3f}:bh={bh:.3f}"
            )

        # LUT .cube 3D
        if clip.color.lutId:
            lut_path = get_lut_path(clip.color.lutId)
            if lut_path is not None:
                chain.append(f"lut3d=file='{_escape_ffmpeg_filter_path(lut_path)}'")

        # Efectos de video (FX)
        fx = clip.effects
        if fx.pixelArt.enabled:
            tw = max(180, min(720, int(fx.pixelArt.targetWidth)))
            levels = max(4, min(32, int(fx.pixelArt.colorLevels)))
            step = max(1, int(round(255.0 / (levels - 1))))
            chain.append(f"scale={tw}:-2:flags=neighbor")
            chain.append(f"scale={scaled_w}:{scaled_h}:force_original_aspect_ratio=decrease:flags=neighbor")
            chain.append(f"lutrgb=r='floor(val/{step})*{step}':g='floor(val/{step})*{step}':b='floor(val/{step})*{step}'")

        if fx.blurPx > 0.1:
            chain.append(f"gblur=sigma={fx.blurPx:.2f}")
        if fx.sharpen > 0.05:
            chain.append(f"unsharp=5:5:{fx.sharpen:.2f}:5:5:0.0")
        if fx.chromaticAberration > 0.2:
            shift = int(round(fx.chromaticAberration))
            chain.append(f"rgbashift=rh={shift}:bh=-{shift}")
        if fx.vignette > 0.05:
            angle = max(0.1, min(1.4, fx.vignette * 1.1))
            chain.append(f"vignette=angle={angle:.3f}")
        if fx.chromaKey.enabled:
            chain.append(_build_chroma_key_filter(fx.chromaKey.color, fx.chromaKey.similarity, fx.chromaKey.blend))

        if abs(clip.transform.rotation) > 0.1:
            rad = clip.transform.rotation * math.pi / 180.0
            chain.append(f"rotate={rad:.4f}:fillcolor=none:ow=rotw({rad:.4f}):oh=roth({rad:.4f})")

        chain.append("format=yuva420p")

        # Transiciones de entrada / salida via fade alfa o a negro
        tin = clip.transitionIn
        tout = clip.transitionOut
        if tin.type != "none" and tin.durationSec > 0.02:
            d = min(tin.durationSec, clip.durationSec * 0.5)
            if tin.type == "dip-to-black":
                chain.append(f"fade=t=in:st={start:.3f}:d={d:.3f}")
            else:
                chain.append(f"fade=t=in:st={start:.3f}:d={d:.3f}:alpha=1")
        if tout.type != "none" and tout.durationSec > 0.02:
            d = min(tout.durationSec, clip.durationSec * 0.5)
            st_out = max(start, end - d)
            if tout.type == "dip-to-black":
                chain.append(f"fade=t=out:st={st_out:.3f}:d={d:.3f}")
            else:
                chain.append(f"fade=t=out:st={st_out:.3f}:d={d:.3f}:alpha=1")

        # Keyframes de posición X / Y
        kf_x = clip.keyframes.get("x", [])
        kf_y = clip.keyframes.get("y", [])
        x_expr = _build_keyframe_expr(kf_x, start, clip.transform.x)
        y_expr = _build_keyframe_expr(kf_y, start, clip.transform.y)

        # Slide-left entrada opcional en overlay
        if tin.type == "slide-left" and tin.durationSec > 0.02:
            d = min(tin.durationSec, clip.durationSec * 0.5)
            ox = f"(W-w)/2+{x_expr}+if(lt(t\\,{start + d:.3f})\\,W*(1-(t-{start:.3f})/{d:.3f})\\,0)"
        else:
            ox = f"(W-w)/2+{x_expr}"
        oy = f"(H-h)/2+{y_expr}"

        v_label = f"v{i}"

        if alpha_file is not None:
            cmd.extend(["-i", str(alpha_file)])
            alpha_input = input_idx
            input_idx += 1

            alpha_chain = [
                f"trim=start={src_in:.3f}:end={src_out:.3f}",
                "setpts=PTS-STARTPTS",
                *([ "reverse" ] if (clip.reversed and clip.kind == "video") else []),
                f"setpts=PTS/{speed:.4f}+{start:.3f}/TB",
                f"scale={scaled_w}:{scaled_h}:force_original_aspect_ratio=decrease",
                "format=gray",
            ]
            if clip.matting.backgroundMode == "blur":
                filter_parts.append(f"[{rgb_input}:v]{','.join(chain)},split=2[vfg_raw{i}][vbg_raw{i}]")
                blur_sigma = max(1, min(30, clip.matting.blurStrength))
                filter_parts.append(
                    f"[vbg_raw{i}]boxblur=luma_radius={blur_sigma}:chroma_radius={max(1, blur_sigma // 2)}[vbg{i}]"
                )
                next_bg = f"basebg{i + 1}"
                filter_parts.append(
                    f"[{current_v}][vbg{i}]overlay=x='{ox}':y='{oy}':eof_action=pass:enable='between(t,{start:.3f},{end:.3f})'[{next_bg}]"
                )
                current_v = next_bg
                rgb_src_lbl = f"vfg_raw{i}"
            elif clip.matting.backgroundMode == "color":
                filter_parts.append(f"[{rgb_input}:v]{','.join(chain)}[vfg_raw{i}]")
                bg_hex = clip.matting.backgroundColor if clip.matting.backgroundColor.startswith("#") else "#0F0912"
                filter_parts.append(
                    f"color=c={bg_hex}:s={scaled_w}x{scaled_h}:r={fps:.3f}:d={total_duration:.3f},format=yuva420p[vbgc{i}]"
                )
                next_bg = f"basebg{i + 1}"
                filter_parts.append(
                    f"[{current_v}][vbgc{i}]overlay=x='{ox}':y='{oy}':eof_action=pass:enable='between(t,{start:.3f},{end:.3f})'[{next_bg}]"
                )
                current_v = next_bg
                rgb_src_lbl = f"vfg_raw{i}"
            else:
                filter_parts.append(f"[{rgb_input}:v]{','.join(chain)}[vfg_raw{i}]")
                rgb_src_lbl = f"vfg_raw{i}"

            filter_parts.append(f"[{alpha_input}:v]{','.join(alpha_chain)}[valpha{i}]")
            merge_lbl = f"vmerge{i}"
            filter_parts.append(f"[{rgb_src_lbl}][valpha{i}]alphamerge[{merge_lbl}]")
            if clip.transform.opacity < 0.999:
                filter_parts.append(f"[{merge_lbl}]colorchannelmixer=aa={clip.transform.opacity:.3f}[{v_label}]")
            else:
                v_label = merge_lbl
        else:
            kf_op = clip.keyframes.get("opacity", [])
            if len(kf_op) >= 2:
                # Opacidad animada simple con promedio si no hay transición conflictiva, o fade
                op_first = max(0.0, min(1.0, kf_op[0].value))
                op_last = max(0.0, min(1.0, kf_op[-1].value))
                if op_first < op_last:
                    d_op = max(0.1, kf_op[-1].timeSec - kf_op[0].timeSec)
                    chain.append(f"fade=t=in:st={start + kf_op[0].timeSec:.3f}:d={d_op:.3f}:alpha=1")
                elif op_first > op_last:
                    d_op = max(0.1, kf_op[-1].timeSec - kf_op[0].timeSec)
                    chain.append(f"fade=t=out:st={start + kf_op[0].timeSec:.3f}:d={d_op:.3f}:alpha=1")
            elif clip.transform.opacity < 0.999:
                chain.append(f"colorchannelmixer=aa={clip.transform.opacity:.3f}")
            filter_parts.append(f"[{rgb_input}:v]{','.join(chain)}[{v_label}]")

        next_v = f"base{i + 1}"
        filter_parts.append(
            f"[{current_v}][{v_label}]overlay=x='{ox}':y='{oy}':eof_action=pass:enable='between(t,{start:.3f},{end:.3f})'[{next_v}]"
        )
        current_v = next_v

    # Plantillas gráficas Códice Pixel (Fase 6)
    if overlay_items:
        for ov_i, (ov_path, ov_start, ov_end) in enumerate(overlay_items):
            cmd.extend(["-loop", "1", "-t", f"{total_duration:.3f}", "-i", str(ov_path)])
            ov_input = input_idx
            input_idx += 1
            next_v = f"v_ov_{ov_i}"
            filter_parts.append(
                f"[{current_v}][{ov_input}:v]overlay=0:0:eof_action=pass:enable='between(t,{ov_start:.3f},{ov_end:.3f})'[{next_v}]"
            )
            current_v = next_v

    # Quemado de subtítulos (.ass)
    if ass_path is not None and ass_path.exists():
        escaped = _escape_ffmpeg_filter_path(ass_path)
        sub_v = "v_sub_out"
        filter_parts.append(f"[{current_v}]ass=filename='{escaped}'[{sub_v}]")
        current_v = sub_v

    audio_labels: list[str] = []
    for j, clip in enumerate(audio_clips):
        src = _resolve_asset_path(project, clip.assetId)
        cmd.extend(["-i", str(src)])
        src_in = max(0.0, clip.sourceInSec)
        src_out = max(src_in + 0.05, clip.sourceOutSec)
        delay_ms = max(0, int(round(clip.startSec * 1000)))
        vol_linear = math.pow(10.0, clip.audio.volumeDb / 20.0)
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
            a_chain.append(f"afftdn=nr={clip.audio.denoiseStrength:.1f}:nf=-25")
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

        a_chain.append(f"volume={vol_linear:.4f}")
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

    cmd.extend([
        "-filter_complex",
        ";".join(filter_parts),
        "-map",
        f"[{current_v}]",
        "-map",
        audio_map,
        "-t",
        f"{total_duration:.3f}",
        "-r",
        f"{fps:.3f}",
        "-pix_fmt",
        "yuv420p",
    ])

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


def _execute_ffmpeg(cmd: list[str], job: ExportJob, total_duration: float) -> tuple[int, str]:
    proc = subprocess.Popen(
        cmd,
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


def _run_job(job: ExportJob, req: ExportRequest, output_path: Path, encoder: str) -> None:
    job.status = "running"
    job.encoder_used = encoder
    tmp_dir: tempfile.TemporaryDirectory[str] | None = None
    ass_path: Path | None = None
    overlay_items: list[tuple[Path, float, float]] = []
    try:
        w = req.width or req.project.settings.width
        h = req.height or req.project.settings.height
        if (req.burnSubtitles and req.project.subtitleCues) or req.project.overlays:
            tmp_dir = tempfile.TemporaryDirectory(prefix="tlalne_render_")
        if req.project.overlays and tmp_dir is not None:
            for idx, ov in enumerate(req.project.overlays):
                ov_png = Path(tmp_dir.name) / f"overlay_{idx}.png"
                render_overlay_png(ov, w, h, ov_png)
                overlay_items.append((ov_png, ov.startSec, ov.startSec + ov.durationSec))
        if req.burnSubtitles and req.project.subtitleCues and tmp_dir is not None:
            ass_path = Path(tmp_dir.name) / "subtitles.ass"
            ass_content = generate_ass(req.project.subtitleCues, req.project.subtitleStyle, w, h)
            ass_path.write_text(ass_content, encoding="utf-8")

        cmd, total_duration = build_ffmpeg_command(req, output_path, encoder, ass_path=ass_path, overlay_items=overlay_items)
        job.command_preview = cmd
        ret, stderr_out = _execute_ffmpeg(cmd, job, total_duration)

        if ret != 0 and encoder != "libx264":
            fallback_cmd, total_duration = build_ffmpeg_command(req, output_path, "libx264", ass_path=ass_path, overlay_items=overlay_items)
            job.encoder_used = "libx264 (fallback)"
            job.command_preview = fallback_cmd
            ret2, stderr2 = _execute_ffmpeg(fallback_cmd, job, total_duration)
            if ret2 != 0:
                raise RuntimeError(f"FFmpeg falló (NVENC y libx264): {stderr2[-800:]}")
        elif ret != 0:
            raise RuntimeError(f"FFmpeg falló: {stderr_out[-800:]}")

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
    output_path = EXPORT_DIR / f"{safe_base}_{job_id}.mp4"
    encoder = _select_encoder(req.codec)

    job = ExportJob(job_id=job_id, encoder_used=encoder)
    with _JOBS_LOCK:
        _JOBS[job_id] = job

    if sync:
        _run_job(job, req, output_path, encoder)
    else:
        t = threading.Thread(target=_run_job, args=(job, req, output_path, encoder), daemon=True)
        t.start()
    return job
