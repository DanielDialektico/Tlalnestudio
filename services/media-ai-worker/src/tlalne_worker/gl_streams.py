"""
Exportación de los efectos y transiciones escritos en GLSL.

Lo que FFmpeg no sabe hacer se dibuja aquí cuadro por cuadro y se le entrega como un medio más: cada clip con esos
efectos, y cada transición, se cambia por un clip cuya imagen llega por una conexión local. Así no se escriben
archivos intermedios, que con video sin comprimir llenarían el disco, y el resto de la exportación no cambia.
"""
from __future__ import annotations

import math
import socket
import subprocess
import threading
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterator

import numpy as np

from .effect_ops import EFFECT_DEFAULTS, active_effects, clip_ops, held_times
from .gl_render import render_effects, render_transition
from .media import probe_file
from .models import ClipMatting, ClipTransition, EffectEntry, ExportRequest, GraphicOverlay, MediaAsset, TimelineClip, TlalneProject, Track
from .shaders import effects, transitions

# Cuánto crece la imagen cuando un efecto dibuja fuera de ella. Igual que `GROW` en shaders.ts.
GROW = 1.5
PREFIX = "gl:"


@dataclass
class FrameStream:
    """Cuadros RGBA servidos por una conexión local. Cada lectura los vuelve a generar desde el principio."""

    size: tuple[int, int]
    fps: float
    count: int
    frames: Callable[[], Iterator[bytes]]
    errors: list[str]
    server: socket.socket = field(init=False)

    def __post_init__(self) -> None:
        self.server = socket.create_server(("127.0.0.1", 0))
        threading.Thread(target=self._serve, daemon=True).start()

    @property
    def input_args(self) -> list[str]:
        port = self.server.getsockname()[1]
        return [
            "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{self.size[0]}x{self.size[1]}", "-framerate", f"{self.fps:.3f}",
            "-i", f"tcp://127.0.0.1:{port}",
        ]  # fmt: skip

    def _serve(self) -> None:
        while True:
            try:
                client, _ = self.server.accept()
            except OSError:
                return
            threading.Thread(target=self._send, args=(client,), daemon=True).start()

    def _send(self, client: socket.socket) -> None:
        frames = self.frames()
        try:
            with client:
                for frame in frames:
                    client.sendall(frame)
        except OSError:
            pass  # FFmpeg ya no necesita más cuadros.
        except Exception as exc:  # noqa: BLE001
            self.errors.append(str(exc))
        finally:
            frames.close()  # type: ignore[attr-defined]


_STREAMS: dict[str, FrameStream] = {}


def get_stream(asset_id: str) -> FrameStream | None:
    return _STREAMS.get(asset_id)


class GlStage:
    """Conexiones abiertas durante una exportación."""

    def __init__(self, req: ExportRequest, work_dir: Path) -> None:
        self.req, self.work_dir = req, work_dir
        self.names: list[str] = []
        self.errors: list[str] = []
        self.lock = threading.Lock()

    def folder(self, kind: str) -> Path:
        with self.lock:
            path = self.work_dir / f"{kind}_{sum(1 for _ in self.work_dir.iterdir())}"
            path.mkdir()
        return path

    def close(self) -> None:
        for name in self.names:
            _STREAMS.pop(name).server.close()
        self.names.clear()

    def _open(self, size: tuple[int, int], fps: float, count: int, frames: Callable[[], Iterator[bytes]]) -> MediaAsset:
        with self.lock:
            name = f"{PREFIX}{id(self)}:{len(self.names)}"
            self.names.append(name)
            _STREAMS[name] = FrameStream(size, fps, count, frames, self.errors)
        return MediaAsset(id=name, name=name, kind="video", sourcePath="", durationSec=count / fps, width=size[0], height=size[1])

    # --- Cambio del proyecto

    def expand(self, req: ExportRequest, ground: str = "black") -> ExportRequest:
        """Proyecto equivalente sin efectos ni transiciones GLSL. `ground` es el color bajo la pista más baja."""
        project = req.project
        if req.format in ("wav", "mp3") or not any(self._needs_gl(c, project) for c in project.clips):
            return req
        tracks = {t.id: t for t in project.tracks}
        shown = [c for c in project.clips if c.kind != "audio" and c.trackId in tracks and tracks[c.trackId].kind == "video" and tracks[c.trackId].visible]
        originals = {c.id: c for c in project.clips}
        assets, out, extra = list(project.assets), dict(originals), []
        fps = req.fps or project.settings.fps

        for clip in shown:
            if clip.adjustment:
                continue
            for side, transition in (("in", clip.transitionIn), ("out", clip.transitionOut)):
                if transition.type not in transitions():
                    continue
                span = self._span(clip, side, transition, fps)
                if span is None:
                    continue
                before = originals.get(transition.fromClipId or "") if side == "in" else clip
                after = clip if side == "in" else None
                assets.append(asset := self._transition(req, transition, before, after, span, fps, clip, side))
                first, count, begin, end = span
                extra.append(_stream_clip(clip, asset, first / fps, count / fps, begin, end))
                for other in (before, after):
                    if other is not None:
                        cur = out[other.id]
                        start, stop = _visible(cur)
                        enters = other is after
                        out[other.id] = cur.model_copy(update={
                            "visibleFromSec": max(start, end) if enters else start, "visibleToSec": stop if enters else min(stop, begin),
                        })  # fmt: skip

        for clip in shown:
            cur = out[clip.id]
            if _visible(cur)[1] - _visible(cur)[0] < 0.5 / fps:
                # Las transiciones ocupan el clip entero.
                del out[clip.id]
                continue
            mattes = clip_mattes(clip, project)
            if clip.adjustment and (_gl_entries(clip) or mattes):
                cur = self._adjustment(req, cur, [c for c in shown if tracks[c.trackId].order < tracks[clip.trackId].order], assets, fps, ground)
            while _gl_entries(cur):
                cur = self._effects(req, cur, assets, fps)
            if mattes:
                cur = self._matted(req, cur, mattes, assets, fps)
            out[clip.id] = cur

        clips = [out[c.id] for c in project.clips if c.id in out] + extra
        return req.model_copy(update={"project": project.model_copy(update={"clips": clips, "assets": assets})})

    def _needs_gl(self, clip: TimelineClip, project: TlalneProject) -> bool:
        return bool(_gl_entries(clip) or clip_mattes(clip, project)) or any(t.type in transitions() for t in (clip.transitionIn, clip.transitionOut))

    def _span(self, clip: TimelineClip, side: str, transition: ClipTransition, fps: float) -> tuple[int, int, float, float] | None:
        """Primer cuadro, cantidad de cuadros e instantes en que la transición está en marcha."""
        origin, full = clip.startSec - clip.localOffsetSec, clip.fullDurationSec or clip.durationSec
        d = min(transition.durationSec, full * 0.5)
        begin, end = (origin, origin + d) if side == "in" else (origin + full - d, origin + full)
        shown = _visible(clip)
        begin, end = max(begin, shown[0]), min(end, shown[1])
        first = math.ceil(begin * fps - 1e-6)
        count = math.ceil(end * fps - 1e-6) - first
        return (first, count, begin, end) if d > 0.02 and count > 0 else None

    # --- Generadores de cuadros

    def _transition(
        self, req: ExportRequest, transition: ClipTransition, before: TimelineClip | None, after: TimelineClip | None,
        span: tuple[int, int, float, float], fps: float, owner: TimelineClip, side: str,
    ) -> MediaAsset:  # fmt: skip
        first, count, _, _ = span
        size = _frame_size(req)
        settings = req.project.settings
        origin, full = owner.startSec - owner.localOffsetSec, owner.fullDurationSec or owner.durationSec
        d = min(transition.durationSec, full * 0.5)

        def frames() -> Iterator[bytes]:
            sides = [self._layer_frames(req, clip, side_, first, count, fps) if clip else None for clip, side_ in ((before, "out"), (after, "in"))]
            try:
                for n in range(count):
                    local = (first + n) / fps - origin
                    p = min(1.0, max(0.0, local / d if side == "in" else 1 - (full - local) / d))
                    a, b = (next(s) if s else None for s in sides)
                    yield render_transition(transition.type, transition.params, p, a, b, size, (settings.width, settings.height), p * d, d)
            finally:
                for s in sides:
                    if s:
                        s.close()  # type: ignore[attr-defined]

        return self._open(size, fps, count, frames)

    def _layer_frames(self, req: ExportRequest, clip: TimelineClip, side: str, first: int, count: int, fps: float) -> Iterator[bytes]:
        """Un clip solo, colocado en el encuadre, con la opacidad multiplicada."""
        from .renderer import build_layer_command

        cleared = {"in": {"transitionIn": ClipTransition()}, "out": {"transitionOut": ClipTransition()}}.get(side, {})
        clip = clip.model_copy(update={**cleared, "visibleFromSec": None, "visibleToSec": None})
        piece = slice_clip(clip, first / fps, (first + count) / fps, _source_fps(req.project, clip, fps))
        track = next(t for t in req.project.tracks if t.id == clip.trackId)
        tracks, clips, overlays = _matte_items(req.project, [clip], first / fps, (first + count) / fps, fps)
        project = req.project.model_copy(update={
            "clips": [piece, *clips] if piece else [], "overlays": overlays, "subtitleCues": [], "tracks": [track.model_copy(update={"visible": True}), *tracks],
        })  # fmt: skip
        inner = self.expand(req.model_copy(update={"project": project}))
        folder = self.folder("layer")
        # Lo que queda de las pistas mate ya se usó: la capa es solo el clip.
        inner = inner.model_copy(update={"project": inner.project.model_copy(update={"clips": [c for c in inner.project.clips if c.trackId == track.id]})})
        return _read_frames(lambda: build_layer_command(inner, folder, count), _frame_size(req), count, folder, self.errors)

    def _scene_frames(self, req: ExportRequest, clips: list[TimelineClip], overlays: list[GraphicOverlay], first: int, count: int, fps: float, ground: str) -> Iterator[bytes]:
        """Varios clips y gráficos compuestos sobre un color."""
        from .renderer import _prepare_graphics, build_ffmpeg_command

        t0, t1 = first / fps, (first + count) / fps
        tracks, mattes, matte_overlays = _matte_items(req.project, clips, t0, t1, fps)
        hidden = {t.id: t for t in tracks}
        pieces = [slice_clip(c, t0, t1, _source_fps(req.project, c, fps)) for c in clips]
        project = req.project.model_copy(update={
            "clips": [*(p for p in pieces if p), *mattes], "overlays": [*_shift_overlays(overlays, t0, t1), *matte_overlays], "subtitleCues": [],
            "tracks": [hidden.get(t.id, t) for t in req.project.tracks],
        })  # fmt: skip
        folder = self.folder("scene")
        inner = self.expand(req.model_copy(update={"project": project, "burnSubtitles": False}), ground)

        def command() -> list[str]:
            _, items = _prepare_graphics(inner, folder)
            return build_ffmpeg_command(inner, Path("-"), "rawvideo", overlay_items=items, work_dir=folder, raw_background=ground, min_duration=t1 - t0)[0]

        return _read_frames(command, _frame_size(req), count, folder, self.errors)

    def _matte_frames(self, req: ExportRequest, matte: Matte, first: int, count: int, fps: float) -> Iterator[bytes]:
        """Imagen de una pista mate, con la opacidad multiplicada. Sobre negro y sobre blanco: la diferencia da la transparencia."""
        clips = [_without_matte(c) for c in req.project.clips if c.trackId == matte.track_id]
        overlays = [o for o in req.project.overlays if o.trackId == matte.track_id]
        tracks = [t.model_copy(update={"visible": True}) if t.id == matte.track_id else t for t in req.project.tracks]
        req = req.model_copy(update={"project": req.project.model_copy(update={"tracks": tracks})})
        sides = [self._scene_frames(req, clips, overlays, first, count, fps, ground) for ground in ("black", "white")]
        try:
            for _ in range(count):
                black, white = (np.frombuffer(next(s), np.uint8).reshape(-1, 4) for s in sides)
                out = black.copy()
                out[:, 3] = 255 - np.clip(white[:, 1].astype(np.int16) - black[:, 1], 0, 255)
                yield out.tobytes()
        finally:
            for s in sides:
                s.close()  # type: ignore[attr-defined]

    def _matted(self, req: ExportRequest, clip: TimelineClip, mattes: list[Matte], assets: list[MediaAsset], fps: float) -> TimelineClip:
        """Cambia el clip por su encuadre recortado con las pistas mate. Espejo de `drawTransition` en programFrame.ts."""
        begin, end = _visible(clip)
        first = math.ceil(max(0.0, begin) * fps - 1e-6)
        count = max(1, math.ceil(end * fps - 1e-6) - first)
        size, settings = _frame_size(req), req.project.settings
        plain = ClipTransition()
        # Las transiciones GLSL ya tienen su propio tramo.
        alone = _without_matte(clip).model_copy(update={n: plain for n in ("transitionIn", "transitionOut") if getattr(clip, n).type in transitions()})
        source = req.model_copy(update={"project": req.project.model_copy(update={"assets": list(assets)})})

        def frames() -> Iterator[bytes]:
            layer = self._layer_frames(source, alone, "", first, count, fps)
            keys = [self._matte_frames(req, m, first, count, fps) for m in mattes]
            try:
                for _ in range(count):
                    image = next(layer)
                    for matte, key in zip(mattes, keys):
                        image = render_transition("trackMatte", matte.params, 0.0, image, next(key), size, (settings.width, settings.height), 0.0, 1.0)
                    yield image
            finally:
                for s in (layer, *keys):
                    s.close()  # type: ignore[attr-defined]

        assets.append(asset := self._open(size, fps, count, frames))
        return _stream_clip(clip, asset, first / fps, count / fps, begin, end)

    def _effects(self, req: ExportRequest, clip: TimelineClip, assets: list[MediaAsset], fps: float) -> TimelineClip:
        """Cambia el clip por uno con sus primeros efectos ya aplicados, hasta el último GLSL seguido."""
        from .renderer import build_image_command, image_size

        entries = active_effects(clip)
        plain, run = _next_run(clip)
        if clip.matting.enabled and clip.matting.matteId:
            # Con efectos de la tarjeta gráfica, el recorte IA va primero y los efectos actúan sobre el resultado.
            plain, run = [], []
        project, catalog = req.project, effects()
        begin, end = _visible(clip)
        begin = max(0.0, begin)
        first = math.ceil(begin * fps - 1e-6)
        count = max(1, math.ceil(end * fps - 1e-6) - first)
        size, px = image_size(req, clip, first, count)
        grow = GROW if any("pad" in catalog[e.type].flags for e in run) else 1.0
        out_size = (round(size[0] * grow), round(size[1] * grow))
        origin, full = clip.startSec - clip.localOffsetSec, clip.fullDurationSec or clip.durationSec
        head = clip.model_copy(update={"effectStack": plain})
        assets_now = list(assets)

        def frames() -> Iterator[bytes]:
            folder = self.folder("effects")
            source = req.model_copy(update={"project": project.model_copy(update={"assets": assets_now})})
            raw = _read_frames(lambda: build_image_command(source, head, size, px, folder, first, count), size, count, folder, self.errors)
            held, held_at = b"", None
            try:
                for n in range(count):
                    frame = next(raw)
                    local = max(0.0, (first + n) / fps - origin)
                    at = held_times(clip, local)[1]
                    if at != held_at or not held:
                        held, held_at = (bytes(frame) if at != local else frame), at
                    ops = clip_ops(clip, local)[len(plain) : len(plain) + len(run)] if run else []
                    yield render_effects(held, size, out_size, (size[0] / px, size[1] / px), grow, [(o.type, o.params, o.time) for o in ops], full)
            finally:
                raw.close()  # type: ignore[attr-defined]

        assets.append(asset := self._open(out_size, fps, count, frames))
        rest = entries[len(plain) + len(run) :] if run else entries
        return grow_clip(_stream_clip(clip, asset, first / fps, count / fps, begin, end, effectStack=rest), grow)

    def _adjustment(self, req: ExportRequest, clip: TimelineClip, below: list[TimelineClip], assets: list[MediaAsset], fps: float, ground: str) -> TimelineClip:
        """Convierte una capa de ajuste en un clip normal cuya imagen es todo lo que tiene debajo."""
        begin, end = _visible(clip)
        first = math.ceil(max(0.0, begin) * fps - 1e-6)
        count = max(1, math.ceil(end * fps - 1e-6) - first)
        size = _frame_size(req)
        order = next(t.order for t in req.project.tracks if t.id == clip.trackId)
        under = {t.id for t in req.project.tracks if t.order < order}
        overlays = [o for o in req.project.overlays if o.trackId in under]
        assets.append(asset := self._open(size, fps, count, lambda: self._scene_frames(req, below, overlays, first, count, fps, ground)))
        return _stream_clip(clip, asset, first / fps, count / fps, begin, end, adjustment=False, effectStack=active_effects(clip))


@contextmanager
def gl_stage(req: ExportRequest, work_dir: Path) -> Iterator[GlStage]:
    stage = GlStage(req, work_dir)
    try:
        yield stage
    finally:
        stage.close()


# --- Pistas mate


@dataclass(frozen=True)
class Matte:
    track_id: str
    params: dict[str, Any]


def clip_mattes(clip: TimelineClip, project: TlalneProject) -> list[Matte]:
    """Mates activas de un clip. Una pista no puede ser la mate de sus propios clips. Espejo de `clipMattes` en trackMatte.ts."""
    out = []
    for e in clip.effectStack or []:
        if not e.enabled or e.type != "trackMatte":
            continue
        params = {**EFFECT_DEFAULTS["trackMatte"], **e.params}
        if any(t.id == params["matteTrack"] and t.id != clip.trackId and t.kind in ("video", "graphic") for t in project.tracks):
            out.append(Matte(params["matteTrack"], {"luma_key": 1.0 if params["channel"] == "luma" else 0.0, "flip_key": bool(params["invert"])}))
    return out


def _without_matte(clip: TimelineClip) -> TimelineClip:
    if not any(e.type == "trackMatte" for e in clip.effectStack or []):
        return clip
    return clip.model_copy(update={"effectStack": [e for e in clip.effectStack or [] if e.type != "trackMatte"]})


def _shift_overlays(overlays: list[GraphicOverlay], t0: float, t1: float) -> list[GraphicOverlay]:
    return [o.model_copy(update={"startSec": o.startSec - t0}) for o in overlays if o.startSec < t1 and o.startSec + o.durationSec > t0]


def _matte_items(project: TlalneProject, clips: list[TimelineClip], t0: float, t1: float, fps: float) -> tuple[list[Track], list[TimelineClip], list[GraphicOverlay]]:
    """Lo que hace falta de las pistas mate de `clips` para dibujar un trozo de la línea de tiempo, en pistas ocultas."""
    used = {m.track_id for c in clips for m in clip_mattes(c, project)} - {c.trackId for c in clips}
    tracks = [t.model_copy(update={"visible": False}) for t in project.tracks if t.id in used]
    pieces = [slice_clip(_without_matte(c), t0, t1, _source_fps(project, c, fps)) for c in project.clips if c.trackId in used]
    return tracks, [p for p in pieces if p], _shift_overlays([o for o in project.overlays if o.trackId in used], t0, t1)


def hide_mattes(req: ExportRequest) -> ExportRequest:
    """
    Pasa a pistas ocultas lo que solo sirve de mate: no se ve por sí mismo si coincide en el tiempo con el clip que lo usa.
    Espejo de `hiddenByMatte` en trackMatte.ts.
    """
    project = req.project
    shown = {t.id for t in project.tracks if t.kind == "video" and t.visible}
    users = [(c, {m.track_id for m in clip_mattes(c, project)}) for c in project.clips if c.trackId in shown]
    used = {t for _, ids in users for t in ids}
    if not used:
        return req

    def moved(item: Any) -> Any:
        end = item.startSec + item.durationSec
        meets = any(item.trackId in ids and item.startSec < c.startSec + c.durationSec - 1e-3 and end > c.startSec + 1e-3 for c, ids in users)
        return item.model_copy(update={"trackId": f"{item.trackId}~mate"}) if meets else item

    def pointed(clip: TimelineClip) -> TimelineClip:
        stack = [
            e.model_copy(update={"params": {**e.params, "matteTrack": f"{e.params['matteTrack']}~mate"}}) if e.type == "trackMatte" and e.params.get("matteTrack") in used else e
            for e in clip.effectStack or []
        ]
        return clip.model_copy(update={"effectStack": stack}) if clip.effectStack is not None else clip

    return req.model_copy(update={"project": project.model_copy(update={
        "tracks": [*project.tracks, *(t.model_copy(update={"id": f"{t.id}~mate", "visible": False}) for t in project.tracks if t.id in used)],
        "clips": [moved(pointed(c)) for c in project.clips], "overlays": [moved(o) for o in project.overlays],
    })})  # fmt: skip


# --- Clips


def _visible(clip: TimelineClip) -> tuple[float, float]:
    return (
        clip.startSec if clip.visibleFromSec is None else clip.visibleFromSec,
        clip.startSec + clip.durationSec if clip.visibleToSec is None else clip.visibleToSec,
    )


def _gl_entries(clip: TimelineClip) -> list[EffectEntry]:
    return [e for e in active_effects(clip) if e.type in effects()]


def _next_run(clip: TimelineClip) -> tuple[list[EffectEntry], list[EffectEntry]]:
    """Efectos de FFmpeg que van antes y la primera tanda seguida de GLSL. El primero que sale del cuadro abre otra tanda."""
    entries, catalog = active_effects(clip), effects()
    start = next(i for i, e in enumerate(entries) if e.type in catalog)
    stop = start + 1
    grown = "pad" in catalog[entries[start].type].flags
    while stop < len(entries) and entries[stop].type in catalog and (grown or "pad" not in catalog[entries[stop].type].flags):
        stop += 1
    return entries[:start], entries[start:stop]


def _stream_clip(clip: TimelineClip, asset: MediaAsset, start: float, duration: float, begin: float, end: float, **more: Any) -> TimelineClip:
    """El mismo clip, con la imagen de `asset`. Su movimiento sigue contando desde el inicio del original."""
    update: dict[str, Any] = {
        "assetId": asset.id, "kind": "video", "startSec": start, "durationSec": duration, "sourceInSec": 0.0, "sourceOutSec": duration,
        "speed": 1.0, "reversed": False, "freezeFrameSec": None, "holdStartSec": 0.0, "holdEndSec": 0.0, "matting": ClipMatting(),
        "localOffsetSec": start - clip.startSec + clip.localOffsetSec, "fullDurationSec": clip.fullDurationSec or clip.durationSec,
        "visibleFromSec": begin, "visibleToSec": end, "seekSec": 0.0, **more,
    }  # fmt: skip
    if "effectStack" not in more:
        # Una transición ya trae colocados y con sus efectos a los dos clips.
        blank = TimelineClip(id=f"{clip.id}:{asset.id}", assetId=asset.id, trackId=clip.trackId, kind="video", name=clip.name, startSec=max(0.0, start), durationSec=duration, sourceOutSec=duration)
        blank.effects.blendMode = clip.effects.blendMode
        return blank.model_copy(update={**update, "localOffsetSec": 0.0, "fullDurationSec": None})
    return clip.model_copy(update=update)


def grow_clip(clip: TimelineClip, k: float) -> TimelineClip:
    """Compensa una imagen `k` veces más grande que el clip. Espejo de `growClip` en shaders.ts."""
    if k == 1:
        return clip
    tr, crop = clip.transform, clip.effects.crop

    def scaled(name: str, f: Callable[[float], float]) -> dict[str, Any]:
        track = clip.keyframes.get(name)
        return {name: [key.model_copy(update={"value": f(key.value)}) for key in track]} if track else {}

    def inset(v: float) -> float:
        return ((k - 1) / 2 + v / 100) / k * 100 if v > 0 else 0.0

    def mask(e: EffectEntry) -> EffectEntry:
        if not e.params.get("maskShape") or e.type in effects():
            return e
        fix = {"maskX": lambda v: (v - 50) / k + 50, "maskY": lambda v: (v - 50) / k + 50, "maskW": lambda v: v / k, "maskH": lambda v: v / k}
        params = {**e.params, **{n: f(float(e.params.get(n, 50.0))) for n, f in fix.items()}}
        keys = {n: [key.model_copy(update={"value": fix[n](key.value)}) for key in track] if n in fix else track for n, track in e.keyframes.items()}
        return e.model_copy(update={"params": params, "keyframes": keys})

    return clip.model_copy(update={
        "transform": tr.model_copy(update={
            "scale": tr.scale * k, "scaleY": None if tr.scaleY is None else tr.scaleY * k, "anchorX": tr.anchorX / k, "anchorY": tr.anchorY / k,
        }),
        "effects": clip.effects.model_copy(update={"crop": crop.model_copy(update={s: inset(getattr(crop, s)) for s in ("left", "top", "right", "bottom")})}),
        "keyframes": {
            **clip.keyframes,
            **{k_: v for n in ("scale", "scaleY") for k_, v in scaled(n, lambda v: v * k).items()},
            **{k_: v for n in ("anchorX", "anchorY") for k_, v in scaled(n, lambda v: v / k).items()},
            **{k_: v for n in ("cropLeft", "cropTop", "cropRight", "cropBottom") for k_, v in scaled(n, inset).items()},
        },
        "effectStack": [mask(e) for e in clip.effectStack or []],
    })  # fmt: skip


def slice_clip(clip: TimelineClip, t0: float, t1: float, rate: float) -> TimelineClip | None:
    """Trozo del clip entre `t0` y `t1`, movido a una línea de tiempo que empieza en `t0`. Muestra los mismos cuadros."""
    shown = _visible(clip)
    if shown[1] <= t0 or shown[0] >= t1:
        return None
    start, end = clip.startSec, min(clip.startSec + clip.durationSec, t1)
    update: dict[str, Any] = {"startSec": start - t0}
    cut = t0 - start
    duration = end - max(start, t0)
    if cut > 0:
        update["startSec"] = 0.0
        moving = clip.kind == "video" and clip.freezeFrameSec is None
        if moving:
            held = max(0.0, clip.holdStartSec - cut)
            update["holdStartSec"] = held
            if held == 0:
                # El trozo empieza en el cuadro que ya se estaba viendo, adelantado lo que llevaba en pantalla.
                advance = (cut - clip.holdStartSec) * clip.speed
                steps = math.floor(advance * rate + 1e-3)
                update["startSec"] = (steps / rate - advance) / clip.speed
                if clip.reversed:
                    last = (math.ceil(clip.sourceOutSec * rate - 1e-3) - 1 - steps) / rate
                    update["sourceOutSec"] = last + 0.5 / rate
                    update["sourceInSec"] = max(clip.sourceInSec, last - duration * clip.speed - 2 / rate)
                else:
                    now = (math.ceil(clip.sourceInSec * rate - 1e-3) + steps) / rate
                    update["sourceInSec"] = max(0.0, now - 0.25 / rate)
                    update["sourceOutSec"] = min(clip.sourceOutSec, now + duration * clip.speed + 3 / rate)
    source = update.get("sourceInSec", clip.sourceInSec) if clip.freezeFrameSec is None else clip.freezeFrameSec
    if clip.kind == "video" and source > 3 and not clip.assetId.startswith(PREFIX):
        update["seekSec"] = math.floor(source) - 2.0
    begin = update["startSec"]
    update |= {
        "durationSec": end - t0 - begin, "localOffsetSec": begin + t0 - start + clip.localOffsetSec, "fullDurationSec": clip.fullDurationSec or clip.durationSec,
        "visibleFromSec": max(0.0, shown[0] - t0), "visibleToSec": min(shown[1], t1) - t0,
    }  # fmt: skip
    return clip.model_copy(update=update)


def _source_fps(project: TlalneProject, clip: TimelineClip, fallback: float) -> float:
    from .renderer import _resolve_asset_path

    if clip.kind != "video" or clip.adjustment or clip.assetId.startswith(PREFIX):
        return fallback
    stream = next((s for s in probe_file(_resolve_asset_path(project, clip.assetId)).get("streams", []) if s.get("codec_type") == "video"), {})
    top, _, bottom = str(stream.get("avg_frame_rate", "0/1")).partition("/")
    try:
        return float(top) / float(bottom or 1) or fallback
    except (ValueError, ZeroDivisionError):
        return fallback


# --- FFmpeg hacia Python


def _frame_size(req: ExportRequest) -> tuple[int, int]:
    return req.width or req.project.settings.width, req.height or req.project.settings.height


def _read_frames(command: Callable[[], list[str]], size: tuple[int, int], count: int, folder: Path, errors: list[str]) -> Iterator[bytes]:
    """Lee `count` cuadros RGBA de FFmpeg. Si entrega menos, repite el último."""
    log = folder / "ffmpeg.log"
    with log.open("wb") as err:
        proc = subprocess.Popen(command(), stdout=subprocess.PIPE, stderr=err, stdin=subprocess.DEVNULL)
    assert proc.stdout
    length = size[0] * size[1] * 4
    last = bytes(length)
    try:
        for n in range(count):
            data = proc.stdout.read(length)
            if len(data) == length:
                last = data
            elif n == 0 and proc.wait() != 0:
                errors.append(log.read_text(encoding="utf-8", errors="replace")[-800:])
            yield last
    finally:
        proc.kill()
        proc.stdout.close()
        proc.wait()
