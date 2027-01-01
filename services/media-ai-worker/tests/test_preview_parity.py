"""La exportación debe coincidir con el monitor: cada prueba lee píxeles o volumen del MP4 real."""
from __future__ import annotations

import subprocess
from pathlib import Path

import cv2
import numpy as np
import pytest

from tlalne_worker.animation import apply_easing, evaluate_clip_state, samples_to_expr
from tlalne_worker.media import display_size, find_binary, probe_file
from tlalne_worker.models import ExportRequest, SubtitleCue, SubtitleStyle, TimelineClip, TlalneProject
from tlalne_worker.renderer import _filter_graph_args, start_export_job
from tlalne_worker.subtitle_layout import LOOKS, cue_words, font_metrics, layout_cue

W, H, FPS = 320, 180, 30
RED, BLUE = (230, 40, 30), (40, 60, 200)
FFMPEG = find_binary("ffmpeg") or "ffmpeg"


@pytest.fixture()
def assets(tmp_path: Path) -> list[dict]:
    out = []
    for name, rgb in (("red", RED), ("blue", BLUE)):
        path = tmp_path / f"{name}.png"
        cv2.imwrite(str(path), np.full((H, W, 3), rgb[::-1], np.uint8))
        out.append({"id": name, "name": name, "kind": "image", "sourcePath": str(path)})
    tone = tmp_path / "tone.wav"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "sine=440:r=48000:d=2", str(tone)], check=True)
    out.append({"id": "tone", "name": "tone", "kind": "audio", "sourcePath": str(tone)})
    return out


def _clip(asset: str, track: str, **extra) -> dict:
    return {
        "id": f"{asset}_{track}", "assetId": asset, "trackId": track, "name": asset,
        "kind": "audio" if track == "a1" else "image",
        "startSec": 0, "durationSec": 2, "sourceOutSec": 2, **extra,
    }  # fmt: skip


def _kf(*points) -> list[dict]:
    return [
        {"id": str(i), "timeSec": p[0], "value": p[1], "easing": p[2] if len(p) > 2 else "linear", "bezier": p[3] if len(p) > 3 else None}
        for i, p in enumerate(points)
    ]


def _export(assets: list[dict], clips: list[dict], size=(W, H), **project) -> Path:
    data = {
        "id": "p", "name": "parity", "settings": {"width": W, "height": H, "fps": FPS}, "assets": assets,
        "tracks": [
            {"id": "v1", "name": "V1", "kind": "video", "order": 1},
            {"id": "v3", "name": "V3", "kind": "video", "order": 3},
            {"id": "v2", "name": "V2", "kind": "video", "order": 2},
            {"id": "a1", "name": "A1", "kind": "audio", "order": 1},
        ],
        "clips": clips, **project,
    }  # fmt: skip
    fmt = data.pop("format", "mp4")
    req = ExportRequest(project=TlalneProject(**data), codec="libx264", crf=10, width=size[0], height=size[1], format=fmt)
    job = start_export_job(req, sync=True)
    assert job.status == "completed", job.error
    return Path(job.output_path)


def _frame(video: Path, n: int, size=(W, H)) -> np.ndarray:
    cmd = [FFMPEG, "-v", "error", "-i", str(video), "-vf", f"select=eq(n\\,{n})", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(size[1], size[0], 3).astype(int)


def _near(pixel, rgb, tol=9) -> bool:
    return bool(np.abs(np.asarray(pixel) - np.asarray(rgb)).max() <= tol)


def _render(assets, n, top: dict, size=(W, H)) -> np.ndarray:
    video = _export(assets, [_clip("blue", "v1"), _clip("red", "v2", **top)], size)
    try:
        return _frame(video, n, size)
    finally:
        video.unlink(missing_ok=True)


def _red_box(img: np.ndarray) -> tuple[int, int, int, int]:
    ys, xs = np.where(img[:, :, 0] > 135)
    return xs.min(), ys.min(), xs.max() + 1, ys.max() + 1


def test_still_image_has_a_thumbnail_and_timeline_duration(tmp_path, monkeypatch):
    from tlalne_worker import media

    monkeypatch.setattr(media, "THUMB_DIR", tmp_path)
    monkeypatch.setattr(media, "MEDIA_DIR", tmp_path)
    image = tmp_path / "fija.png"
    cv2.imwrite(str(image), np.full((H, W, 3), RED[::-1], np.uint8))
    asset = media.ingest_media_file(image)
    assert asset.durationSec == 5
    assert asset.thumbnailUrl == f"/api/media/thumbnail/{asset.id}"
    assert cv2.imread(str(tmp_path / f"{asset.id}.png")).shape[:2] == (180, 320)


def test_easing_matches_monitor_reference_values():
    assert apply_easing(0.5, "ease-in-out") == pytest.approx(0.5, abs=1e-4)
    assert apply_easing(0.5, "ease-in") == pytest.approx(0.3154, abs=1e-3)
    assert apply_easing(0.5, "ease-out") == pytest.approx(0.6846, abs=1e-3)
    assert apply_easing(0.9, "hold") == 0


def test_expression_stays_compact_and_nested_logarithmically():
    points = [(n / 30, float(n % 7)) for n in range(900)]
    text = samples_to_expr(points, 0.01)
    depth = peak = 0
    for ch in text:
        depth += (ch == "(") - (ch == ")")
        peak = max(peak, depth)
    assert peak < 30


def test_scale_keyframes(assets):
    x0, y0, x1, y1 = _red_box(_render(assets, 30, {"keyframes": {"scale": _kf((0, 0.25), (2, 0.75))}}))
    assert abs((x1 - x0) - W / 2) <= 3 and abs((y1 - y0) - H / 2) <= 3


def test_keyframes_left_before_the_clip_start_still_shape_the_curve(assets):
    # Al recortar el inicio, el primer keyframe queda antes de cero y la animación sigue sobre la misma imagen.
    whole = _red_box(_render(assets, 30, {"keyframes": {"scale": _kf((0, 0.25), (2, 0.75))}}))
    cut = _red_box(_render(assets, 0, {"keyframes": {"scale": _kf((-1, 0.25), (1, 0.75))}}))
    assert all(abs(a - b) <= 2 for a, b in zip(whole, cut)), (whole, cut)


def test_rotation_keyframes(assets):
    img = _render(assets, 30, {"transform": {"scale": 0.5}, "keyframes": {"rotation": _kf((0, 0), (2, 180))}})
    x0, y0, x1, y1 = _red_box(img)
    assert abs((x1 - x0) - H / 2) <= 3 and abs((y1 - y0) - W / 2) <= 3


def test_bezier_position_and_output_resolution(assets):
    curve = [0.9, 0, 1, 0.1]
    top = {"transform": {"scale": 0.25}, "keyframes": {"x": _kf((0, -80, "cubic-bezier", curve), (2, 80))}}
    x = -80 + 160 * apply_easing(0.5, "cubic-bezier", curve)
    for k in (1, 2):
        x0, _, x1, _ = _red_box(_render(assets, 30, top, (W * k, H * k)))
        assert (x0 + x1) / 2 == pytest.approx((W / 2 + x) * k, abs=2 * k)


def test_opacity_keyframes(assets):
    top = {"keyframes": {"opacity": _kf((0, 0), (0.5, 1), (1.5, 1), (2, 0))}}
    for n, op in ((6, 0.4), (30, 1.0), (54, 0.4)):
        expected = np.array(RED) * op + np.array(BLUE) * (1 - op)
        assert _near(_render(assets, n, top)[H // 2, W // 2], expected)


@pytest.mark.parametrize(
    "mode",
    ["screen", "multiply", "overlay", "darken", "lighten", "color-dodge", "color-burn", "hard-light", "soft-light", "difference", "exclusion", "plus-lighter"],
)
def test_blend_modes_respect_opacity(assets, mode):
    cb, cs = np.array(BLUE) / 255, np.array(RED) / 255
    mixed = {
        "screen": cb + cs - cb * cs,
        "multiply": cb * cs,
        "overlay": np.where(cb <= 0.5, 2 * cb * cs, 1 - 2 * (1 - cb) * (1 - cs)),
        "darken": np.minimum(cb, cs),
        "lighten": np.maximum(cb, cs),
        "color-dodge": np.minimum(1, cb / (1 - cs)),
        "color-burn": 1 - np.minimum(1, (1 - cb) / cs),
        "hard-light": np.where(cs <= 0.5, 2 * cb * cs, 1 - 2 * (1 - cb) * (1 - cs)),
        "soft-light": np.where(
            cs <= 0.5,
            cb - (1 - 2 * cs) * cb * (1 - cb),
            cb + (2 * cs - 1) * (np.where(cb <= 0.25, ((16 * cb - 12) * cb + 4) * cb, np.sqrt(cb)) - cb),
        ),
        "difference": np.abs(cb - cs),
        "exclusion": cb + cs - 2 * cb * cs,
        "plus-lighter": cb + cs,
    }[mode]
    img = _render(assets, 30, {"effects": {"blendMode": mode}, "transform": {"opacity": 0.5, "scale": 0.5}})
    assert _near(img[H // 2, W // 2], (mixed * 0.5 + cb * 0.5) * 255)
    assert _near(img[5, 5], BLUE)


@pytest.mark.parametrize(
    ("kind", "side", "red_left"),
    [("wipe-left", "In", True), ("wipe-right", "In", False), ("wipe-left", "Out", False), ("wipe-right", "Out", True)],
)
def test_wipes_reveal_without_fading(assets, kind, side, red_left):
    n = 15 if side == "In" else 45
    img = _render(assets, n, {f"transition{side}": {"type": kind, "durationSec": 1}})
    left, right = img[H // 2, W // 4], img[H // 2, 3 * W // 4]
    assert _near(left, RED if red_left else BLUE) and _near(right, BLUE if red_left else RED)


def test_slide_zoom_glitch_pixelize_and_dip(assets):
    def at(kind, n=12, **extra):
        return _render(assets, n, {"transform": {"scale": 0.5}, "transitionIn": {"type": kind, "durationSec": 1}, **extra})

    def state(kind):
        clip = TimelineClip(**_clip("red", "v2", transform={"scale": 0.5}, transitionIn={"type": kind, "durationSec": 1}))
        return evaluate_clip_state(clip, 0.4, W)

    slide = _red_box(at("slide-left"))
    assert slide[0] == pytest.approx(W / 4 + 0.6 * W, abs=2)

    zoom = np.where(np.abs(at("zoom-in") - np.array(BLUE)).max(axis=2) > 30)[1]
    assert zoom.max() - zoom.min() == pytest.approx(W * 0.5 * (0.65 + 0.35 * 0.4), abs=3)

    glitch = _red_box(at("glitch"))
    assert (glitch[0] + glitch[2]) / 2 == pytest.approx(W / 2 + state("glitch").x, abs=2)

    # pixelize difumina el borde; un fundido simple lo deja nítido (un salto de más de 90).
    # A 4x el desenfoque abarca varios píxeles y el submuestreo de color no estorba.
    top = {"transform": {"scale": 0.5}, "transitionIn": {"type": "pixelize", "durationSec": 1}}
    row = _render(assets, 12, top, (W * 4, H * 4))[H * 2, W - 24 : W + 24, 0]
    assert row.max() - row.min() > 80 and np.abs(np.diff(row)).max() < 40

    dip = at("dip-to-black")
    assert _near(dip[H // 2, W // 2], np.array(RED) * 0.4) and _near(dip[5, 5], BLUE)


def test_crop_keeps_position_and_size(assets):
    box = _red_box(_render(assets, 30, {"effects": {"crop": {"left": 25, "top": 10}}}))
    assert np.abs(np.array(box) - (W * 0.25, H * 0.1, W, H)).max() <= 2


def test_crop_is_measured_on_the_picture_not_on_the_empty_bars(assets, tmp_path):
    tall = tmp_path / "tall.png"
    cv2.imwrite(str(tall), np.full((H, H // 2, 3), RED[::-1], np.uint8))
    assets.append({"id": "tall", "name": "tall", "kind": "image", "sourcePath": str(tall)})
    left = (W - H // 2) / 2
    for crop, expected in (
        ({"left": 50}, (W / 2, 0, W - left, H)),
        ({"left": 60, "right": 30, "bottom": 80}, (left + 54, 0, W - left - 27, H * 0.2)),
    ):
        video = _export(assets, [_clip("blue", "v1"), _clip("tall", "v2", effects={"crop": crop})])
        assert np.abs(np.array(_red_box(_frame(video, 30))) - expected).max() <= 2
        video.unlink(missing_ok=True)


def test_full_crop_exports_without_errors(assets):
    img = _render(assets, 30, {"effects": {"crop": {"left": 100, "top": 100}}})
    assert _near(img[H // 2, W // 2], BLUE)


def test_phone_video_keeps_its_upright_shape(assets, tmp_path):
    flat, phone = tmp_path / "flat.mp4", tmp_path / "phone.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "color=0xE6281E:s=320x160:r=30:d=2", "-pix_fmt", "yuv420p", str(flat)], check=True)
    subprocess.run([FFMPEG, "-v", "error", "-y", "-display_rotation", "90", "-i", str(flat), "-c", "copy", str(phone)], check=True)
    stream = probe_file(phone)["streams"][0]
    assert display_size(stream) == (160, 320)
    assets.append({"id": "phone", "name": "phone", "kind": "video", "sourcePath": str(phone)})
    video = _export(assets, [_clip("blue", "v1"), _clip("phone", "v2", kind="video")])
    x0, y0, x1, y1 = _red_box(_frame(video, 30))
    assert (x1 - x0, y1 - y0) == pytest.approx((H / 2, H), abs=3)
    video.unlink(missing_ok=True)


def test_exposure_multiplies_like_the_monitor(assets):
    img = _render(assets, 30, {"color": {"exposure": -0.5}})
    assert _near(img[H // 2, W // 2], np.array(RED) * 0.5)


def test_untouched_clip_keeps_its_color_and_cut_is_frame_exact(assets):
    clips = [_clip("red", "v1", durationSec=1), _clip("blue", "v1", startSec=1, durationSec=1)]
    clips[1]["id"] = "second"
    video = _export(assets, clips)
    assert _near(_frame(video, 29)[H // 2, W // 2], RED, 4)
    assert _near(_frame(video, 30)[H // 2, W // 2], BLUE, 4)
    video.unlink(missing_ok=True)


def test_outro_and_subtitles_after_last_clip_are_not_cut(assets):
    outro = {"id": "o", "kind": "outro-dialektico", "title": "Año", "accentColor": "#730303", "startSec": 2, "durationSec": 1.5}
    cue = {"id": "c", "trackId": "s1", "startSec": 3.5, "endSec": 4, "text": "Fin"}
    video = _export(assets, [_clip("red", "v1")], overlays=[outro], subtitleCues=[cue])
    assert float(probe_file(video)["format"]["duration"]) == pytest.approx(4.0, abs=0.1)
    assert _frame(video, 80).max() > 100
    assert _frame(video, 112).max() > 100
    video.unlink(missing_ok=True)


def test_volume_keyframes(assets):
    video = _export(assets, [_clip("tone", "a1", keyframes={"volumeDb": _kf((0, -30), (2, 0))})])
    raw = subprocess.run([FFMPEG, "-v", "error", "-i", str(video), "-ac", "1", "-ar", "48000", "-f", "f32le", "-"], capture_output=True, check=True).stdout
    audio = np.frombuffer(raw, np.float32)

    def db(t: float) -> float:
        part = audio[int((t - 0.05) * 48000) : int((t + 0.05) * 48000)]
        return 20 * np.log10(np.sqrt((part**2).mean()))

    assert db(1.5) - db(0.5) == pytest.approx(15, abs=1)
    video.unlink(missing_ok=True)


def test_track_fader_and_balance(assets):
    def levels(audio=None, **track) -> list[float]:
        tracks = [{"id": "a1", "name": "A1", "kind": "audio", "order": 1, **track}]
        video = _export(assets, [_clip("tone", "a1", audio=audio or {})], tracks=tracks)
        raw = subprocess.run([FFMPEG, "-v", "error", "-i", str(video), "-ac", "2", "-f", "f32le", "-"], capture_output=True, check=True).stdout
        video.unlink(missing_ok=True)
        part = np.frombuffer(raw, np.float32).reshape(-1, 2)[24000:48000]
        return list(20 * np.log10(np.sqrt((part**2).mean(axis=0)) + 1e-6))

    flat = levels()
    assert levels(volumeDb=-6) == pytest.approx([v - 6 for v in flat], abs=0.3)
    # Cada balance atenúa el lado contrario: clip a la derecha y pista algo a la izquierda.
    assert levels({"pan": 0.5}, pan=-0.2) == pytest.approx([flat[0] - 6.02, flat[1] - 1.94], abs=0.3)


def test_long_filter_graph_goes_to_a_file(assets, tmp_path):
    """Windows no admite comandos de más de 32 767 caracteres."""
    assert _filter_graph_args(FFMPEG, ["x"] * 50, tmp_path)[0] == "-filter_complex"
    shake = _kf(*[(n * 0.05, 20 * (-1) ** n, "ease-in-out") for n in range(40)])
    clips = [_clip("blue", "v1"), _clip("red", "v2", keyframes={"x": shake, "y": shake, "rotation": shake, "scale": _kf((0, 0.3), (2, 0.5))})]
    video = _export(assets, clips)
    from tlalne_worker.renderer import _JOBS

    job = next(j for j in _JOBS.values() if j.output_path == str(video))
    assert sum(len(a) + 3 for a in job.command_preview) < 30000
    assert "-filter_complex" not in job.command_preview
    video.unlink(missing_ok=True)


def test_free_text_uses_the_monitor_position_and_layers(tmp_path):
    from tlalne_worker.models import GraphicOverlay
    from tlalne_worker.overlays import render_overlay_png

    style = {"size": 80, "align": "left", "strokeColor": "#FF0000", "strokeWidth": 6, "shadowOpacity": 0.5, "shadowDistance": 200, "shadowAngle": 180}

    def ink(k: float, **extra):
        ov = GraphicOverlay(id="t", kind="text", title="Año\nIII", x=20, y=-10, textStyle={**style, **extra})
        img = cv2.imread(str(render_overlay_png(ov, int(1280 * k), int(720 * k), tmp_path / "t.png", offset_scale=k)), cv2.IMREAD_UNCHANGED).astype(int)
        b, g, r, a = np.moveaxis(img, 2, 0)
        fill = np.nonzero((a > 200) & (np.minimum(np.minimum(b, g), r) > 200))
        stroke = np.nonzero((a > 200) & (r > 200) & (g < 60))
        shadow = np.nonzero((a > 100) & (a < 150) & (r < 20))
        return [(int(x.min()), int(y.min()), int(x.max()), int(y.max())) if len(x) else None for y, x in (fill, stroke, shadow)]

    fill, stroke, shadow = ink(1)
    # computeTextLayout: ancla en x = 660; última línea base en 350 + 48 + 28 = 426.
    assert 660 <= fill[0] <= 670 and abs(fill[3] - 426) <= 3
    assert 4 <= fill[0] - stroke[0] <= 8 and 4 <= stroke[3] - fill[3] <= 8
    assert abs(shadow[3] - stroke[3] - 200) <= 3
    # La misma composición al exportar al doble de tamaño.
    assert all(abs(a * 2 - b) <= 5 for a, b in zip(fill, ink(2)[0]))
    assert ink(1, strokeWidth=0, shadowOpacity=0)[1:] == [None, None]


# --- Efectos: cada valor esperado sale de la fórmula del sombreador del monitor (clipRenderer.ts)


def _stack(kind: str, keyframes: dict | None = None, **params) -> dict:
    return {"effectStack": [{"id": kind, "type": kind, "params": params, "keyframes": keyframes or {}}]}


def _graded(rgb, temperature=0.0, tint=0.0, exposure=0.0, contrast=1.0, highlights=0.0, shadows=0.0, saturation=1.0):
    gain = np.array([1 + 0.25 * temperature, 1 - 0.25 * tint, 1 - 0.25 * temperature]) * (1 + exposure)
    c = np.clip((np.clip(np.array(rgb) / 255 * gain, 0, 1) - 0.5) * contrast + 0.5, 0, 1)
    y = c @ (0.2126, 0.7152, 0.0722)
    c = np.clip(c + 1.6875 * (shadows * y * (1 - y) ** 2 + highlights * y * y * (1 - y)), 0, 1)
    gray = c @ (0.213, 0.715, 0.072)
    return np.clip(gray + (c - gray) * saturation, 0, 1) * 255


@pytest.mark.parametrize(
    "color",
    [
        {"temperature": 0.8}, {"tint": -0.7}, {"highlights": 0.9}, {"shadows": 0.9},
        {"temperature": -0.4, "contrast": 1.3, "shadows": 0.5, "saturation": 1.5},
    ],
)  # fmt: skip
def test_color_controls_follow_the_monitor_formula(assets, color):
    assert _near(_render(assets, 20, {"color": color})[H // 2, W // 2], _graded(RED, **color), 5)


def test_lut_intensity_blends_with_the_original(assets):
    pixel = lambda k: _render(assets, 20, {"color": {"lutId": "dialektico_noche", "lutIntensity": k}})[90, 160]  # noqa: E731
    assert _near(pixel(0.5), (np.array(RED) + pixel(1.0)) / 2, 4)


def test_chroma_key_shows_the_layer_below(assets):
    img = _render(assets, 20, {"effects": {"chromaKey": {"enabled": True, "color": "#E6281E"}}})
    assert _near(img[90, 160], BLUE)


def test_vignette_darkens_the_corners_of_the_picture(assets):
    img = _render(assets, 20, {"effects": {"vignette": 0.8}})
    assert _near(img[90, 160], RED)
    assert _near(img[4, 4], np.array(RED) * np.cos(0.88 * np.hypot(156, 86) / np.hypot(160, 90)) ** 4, 5)


def test_effect_stack_runs_in_order_and_skips_disabled_entries(assets):
    dark, gray = {"exposure": -0.5}, {"saturation": 0.0}
    stack = [
        {"id": "a", "type": "chromaKey", "enabled": False, "params": {"color": "#E6281E"}},
        {"id": "b", "type": "grade", "params": dark},
        {"id": "c", "type": "grade", "params": gray},
    ]
    assert _near(_render(assets, 20, {"effectStack": stack})[90, 160], _graded(_graded(RED, **dark), **gray), 5)


def test_animated_effect_parameters(assets):
    clip = _clip("red", "v2", **_stack("grade", {"exposure": _kf((0, 0), (1, -1), (2, 0))}))
    video = _export(assets, [_clip("blue", "v1"), clip])
    for n in (0, 9, 15, 24, 30, 45, 59):
        t = n / FPS
        assert _near(_frame(video, n)[90, 160], _graded(RED, exposure=-(t if t < 1 else 2 - t)), 7), n
    video.unlink(missing_ok=True)
    key = _stack("chromaKey", {"similarity": _kf((0, 0.01, "hold"), (1, 0.3))}, color="#A0281E", blend=0.0)
    assert _near(_render(assets, 20, key)[90, 160], RED)
    assert _near(_render(assets, 40, key)[90, 160], BLUE)


# --- Escala por eje, ancla y recorte animado


def test_separate_scale_and_anchor_with_rotation(assets):
    box = _red_box(_render(assets, 20, {"transform": {"scale": 0.5, "scaleY": 0.25}}))
    assert np.abs(np.array(box) - (80, 67.5, 240, 112.5)).max() <= 2
    # Ancla en la esquina superior izquierda: esa esquina queda en (x, y) y gira sobre ella.
    pose = {"scale": 0.5, "scaleY": 0.25, "anchorX": -W / 2, "anchorY": -H / 2, "x": 20, "y": -30}
    box = _red_box(_render(assets, 20, {"transform": pose}))
    assert np.abs(np.array(box) - (180, 60, 340, 105)).clip(0)[[0, 1, 3]].max() <= 2
    box = _red_box(_render(assets, 20, {"transform": {**pose, "rotation": 90}}))
    assert np.abs(np.array(box)[:3] - (135, 60, 180)).max() <= 2


def test_animated_separate_scale_keeps_the_center_while_rotating(assets):
    video = _export(assets, [_clip("blue", "v1"), _clip("red", "v2", transform={"rotation": 90}, keyframes={
        "scale": _kf((0, 0.2), (1, 0.4)), "scaleY": _kf((0, 0.8), (1, 0.4)),
    })])  # fmt: skip
    for n, sx, sy in ((0, 0.2, 0.8), (15, 0.3, 0.6), (45, 0.4, 0.4)):
        expected = (160 - H * sy / 2, 90 - W * sx / 2, 160 + H * sy / 2, 90 + W * sx / 2)
        assert np.abs(np.array(_red_box(_frame(video, n))) - expected).max() <= 2.5, n
    video.unlink(missing_ok=True)


def test_crop_keyframes(assets):
    keyframes = {"cropLeft": _kf((0, 0), (1, 50)), "cropBottom": _kf((0, 40), (1, 0))}
    video = _export(assets, [_clip("blue", "v1"), _clip("red", "v2", keyframes=keyframes)])
    for n, expected in ((0, (0, 0, W, 108)), (15, (80, 0, W, 144)), (45, (160, 0, W, H))):
        assert np.abs(np.array(_red_box(_frame(video, n))) - expected).max() <= 2, n
    video.unlink(missing_ok=True)


# --- Subtítulos quemados


@pytest.mark.parametrize("preset", ["dialektico-classic", "dialektico-karaoke", "dialektico-pixel"])
def test_burned_subtitle_box_matches_the_shared_layout(assets, preset):
    style = {"preset": preset, "fontSize": 24, "position": "bottom", "highlightColor": "#3FE0D0"}
    words = [{"word": w, "startSec": i, "endSec": i + 0.8} for i, w in enumerate(("Hola,", "Tlalne"))]
    cue = {"id": "s", "trackId": "s1", "startSec": 0, "endSec": 2, "text": "Hola, Tlalne", "words": words}
    video = _export(assets, [_clip("red", "v1")], subtitleCues=[cue], subtitleStyle=style, exportSubtitlesBurned=True)
    img = _frame(video, 20)
    video.unlink(missing_ok=True)
    look = LOOKS[preset]
    model, face = SubtitleStyle(**style), font_metrics(look.file)
    box = layout_cue(cue_words(SubtitleCue(**cue), model), model, W, H, face.width)
    ys, xs = np.where(np.abs(img - np.array(RED)).max(axis=2) > 40)
    assert np.abs(np.array([xs.min(), ys.min(), xs.max() + 1, ys.max() + 1]) - (box.x, box.y, box.x + box.width, box.y + box.height)).max() <= 2


def test_white_stays_white_in_video_layers_and_subtitles(assets, tmp_path):
    clip = tmp_path / "white.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", f"color=white:s={W}x{H}:r=30:d=2", "-pix_fmt", "yuv420p", str(clip)], check=True)
    assets.append({"id": "white", "name": "white", "kind": "video", "sourcePath": str(clip)})
    cue = {"id": "s", "trackId": "s1", "startSec": 0, "endSec": 2, "text": "HOLA"}
    top = {**_clip("white", "v2", transform={"scale": 0.5}), "kind": "video"}
    video = _export(assets, [_clip("blue", "v1"), top], subtitleCues=[cue], subtitleStyle={"fontSize": 40})
    img = _frame(video, 20)
    video.unlink(missing_ok=True)
    assert _near(img[90, 160], (255, 255, 255), 4)
    assert img[140:].min(axis=2).max() >= 250


def _effects(*effects) -> list[dict]:
    return [{"id": f"e{i}", "type": t, "enabled": True, "params": p, "keyframes": k} for i, (t, p, k) in enumerate(effects)]


def test_every_effect_exports_with_and_without_mask(tmp_path):
    """Todos los tipos juntos arman un grafo válido, con imagen opaca, con transparencia y con máscara."""
    from tlalne_worker.effect_ops import EFFECT_DEFAULTS, build_effects, clip_ops, timed_ops
    from tlalne_worker.renderer import join_graph

    kinds = [k for k in EFFECT_DEFAULTS if k != "lut"]
    for alpha in (False, True):
        for mask in ({}, {"maskShape": "rect", "maskFeather": 4}):
            stack = _effects(*((k, dict(mask), {}) for k in kinds))
            clip = TimelineClip(id="c", assetId="a", trackId="v1", name="c", kind="image", startSec=0, durationSec=1, sourceOutSec=1, effectStack=stack)
            assert [op.type for op in clip_ops(clip)] == kinds
            ops = timed_ops(clip, 0.0, [n / FPS for n in range(3)], FPS)
            fmt = "gbrap" if alpha else "gbrp"
            parts, label, has_alpha = build_effects(ops, "src", "c0", (160, 90), 1.0, alpha, tmp_path, FPS)
            graph = join_graph([f"testsrc2=s=160x90:r={FPS}:d=0.1,format={fmt}[src]", *parts, f"[{label}]null[out]"])
            res = subprocess.run([FFMPEG, "-v", "error", "-filter_complex", graph, "-map", "[out]", "-f", "null", "-"], capture_output=True, text=True, timeout=30)
            assert res.returncode == 0, res.stderr[-600:]
            assert has_alpha


def test_animated_mask_and_effect_values(assets):
    # La máscara cruza el cuadro de izquierda a derecha.
    mask = {"maskShape": "rect", "maskW": 20, "maskH": 100, "maskFeather": 1}
    top = {"effectStack": _effects(("mask", mask, {"maskX": _kf((0, 10), (2, 90))}))}
    x0, _, x1, _ = _red_box(_render(assets, 30, top))
    assert abs(x0 - W * 0.4) <= 4 and abs(x1 - W * 0.6) <= 4
    # Invertir de 0 a 1: a la mitad todos los canales quedan en gris.
    half = _render(assets, 30, {"effectStack": _effects(("invert", {"amount": 0}, {"amount": _kf((0, 0), (2, 1))}))})
    assert _near(half[H // 2, W // 2], (127, 127, 127), 12)


@pytest.mark.parametrize("kind", ["mask", "invert", "colorFill"])
def test_pen_closure_expansion_and_inversion(assets, kind):
    # El mismo contorno que en tests/monitor.tsx, al doble de resolución.
    path = "-0.75,-0.7778;0,-0.7778;0,0.1111;-0.75,0.1111"
    params = dict(maskShape="path", maskPoints=path, maskW=100, maskH=100, maskFeather=0)
    if kind == "colorFill":
        params.update(tint="#00FF00", opacity=1)
    draft = _render(assets, 30, {"effectStack": _effects((kind, params, {}))})
    assert _near(draft[30, 56], RED) and _near(draft[136, 56], RED)
    params.update(maskPoints=path + ";", maskExpansion=0, maskInvert=True)
    stack = _effects((kind, params, {"maskExpansion": _kf((0, 0), (2, 40))}))
    closed = _render(assets, 30, {"effectStack": stack})
    inside = BLUE if kind == "mask" else RED
    outside = RED if kind == "mask" else (0, 255, 0) if kind == "colorFill" else tuple(255-c for c in RED)
    assert _near(closed[60, 172], inside, 12)
    assert _near(closed[60, 240], outside, 12)
    assert _near(closed[136, 56], outside, 12)


def test_effect_limited_by_its_mask(assets):
    params = {"maskShape": "ellipse", "maskW": 40, "maskH": 40, "maskFeather": 2}
    img = _render(assets, 10, {"effectStack": _effects(("invert", params, {}))})
    assert _near(img[H // 2, W // 2], tuple(255 - c for c in RED)) and _near(img[4, 4], RED)


def test_object_matte_follows_flip_and_source_time(assets, tmp_path, monkeypatch):
    """El recorte usa los tiempos del original y se voltea junto con la imagen."""
    from tlalne_worker import renderer

    # Máscara de 2 s: el primer segundo deja ver la izquierda y el segundo, la derecha.
    matte = tmp_path / "m_alpha.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", f"color=black:s=320x180:r={FPS}:d=2,drawbox=x=0:w=iw/2:c=white:t=fill:enable='lt(t,1)',drawbox=x=iw/2:w=iw/2:c=white:t=fill:enable='gte(t,1)'", "-crf", "10", str(matte)], check=True)
    monkeypatch.setattr(renderer, "get_matte_file", lambda *_: matte)
    img = _render(assets, 45, {"kind": "image", "matting": {"enabled": True, "matteId": "m"}})
    assert _near(img[H // 2, W * 3 // 4], RED) and not _near(img[H // 2, W // 4], RED)
    img = _render(assets, 45, {"matting": {"enabled": True, "matteId": "m"}, "effectStack": _effects(("flipH", {}, {}))})
    assert _near(img[H // 2, W // 4], RED) and not _near(img[H // 2, W * 3 // 4], RED)


def test_adjustment_layer_changes_everything_below(assets):
    red = _clip("red", "v2", transform={"scale": 0.5})
    half = {"adjustment": True, "startSec": 0.5, "durationSec": 1.0, "effects": {"crop": {"left": 50}}, "effectStack": _effects(("invert", {}, {}))}
    adjust = {**_clip("nada", "v3", **half), "kind": "image"}
    video = _export(assets, [_clip("blue", "v1"), red, adjust])
    before, during, after = (_frame(video, n) for n in (5, 30, 55))
    video.unlink(missing_ok=True)
    for img in (before, after):
        assert _near(img[5, W - 5], BLUE) and _near(img[H // 2, W // 2 + 10], RED)
    assert _near(during[5, 5], BLUE) and _near(during[H // 2, W // 2 - 10], RED)
    assert _near(during[5, W - 5], [255 - c for c in BLUE]) and _near(during[H // 2, W // 2 + 10], [255 - c for c in RED])


@pytest.mark.parametrize(("fmt", "codecs"), [("mov", {"prores", "pcm_s16le"}), ("gif", {"gif"}), ("wav", {"pcm_s16le"}), ("mp3", {"mp3"})])
def test_other_export_formats(assets, fmt, codecs):
    out = _export(assets, [_clip("red", "v1"), _clip("tone", "a1")], format=fmt)
    info = probe_file(out)
    assert out.suffix == f".{fmt}" and {s["codec_name"] for s in info["streams"]} == codecs
    assert float(info["format"]["duration"]) == pytest.approx(2.0, abs=0.1)
    if fmt in ("mov", "gif"):
        assert _near(_frame(out, 5)[H // 2, W // 2], RED)
    out.unlink(missing_ok=True)


def test_shapes_match_their_measures(assets):
    base = {"kind": "shape", "startSec": 0, "durationSec": 2}
    shape = {"type": "rect", "width": 100, "height": 40, "fill": "#E6281E", "strokeColor": "#FFFFFF", "strokeWidth": 0}

    def draw(at, **extra):
        video = _export(assets, [_clip("blue", "v1")], overlays=[{**base, "id": "o", **at, "shape": {**shape, **extra}}])
        img = _frame(video, 10)
        video.unlink(missing_ok=True)
        return img

    assert np.abs(np.array(_red_box(draw({"x": 30, "y": -20}))) - (W / 2 - 20, H / 2 - 40, W / 2 + 80, H / 2)).max() <= 1
    turned = _red_box(draw({}, rotation=90))
    assert np.abs(np.array(turned) - (W / 2 - 20, H / 2 - 50, W / 2 + 20, H / 2 + 50)).max() <= 1
    round_ = draw({}, type="ellipse", fillOpacity=0.5, strokeWidth=6)
    assert _near(round_[H // 2, W // 2], (np.array(RED) + BLUE) / 2) and _near(round_[H // 2 - 18, W // 2 - 45], BLUE)
    assert _near(round_[H // 2 - 20, W // 2], (255, 255, 255), 14)


def test_graphic_track_below_a_video_track(assets):
    shape = {"type": "rect", "width": 200, "height": 100, "fill": "#28C850"}
    tracks = [
        {"id": "v1", "name": "V1", "kind": "video", "order": 1}, {"id": "g1", "name": "G1", "kind": "graphic", "order": 2},
        {"id": "v2", "name": "V2", "kind": "video", "order": 3}, {"id": "g2", "name": "G2", "kind": "graphic", "order": 4, "visible": False},
    ]  # fmt: skip
    overlay = {"kind": "shape", "startSec": 0, "durationSec": 2, "shape": shape}
    clips = [_clip("blue", "v1"), _clip("red", "v2", transform={"scale": 0.25})]
    video = _export(assets, clips, tracks=tracks, overlays=[{**overlay, "id": "a", "trackId": "g1"}, {**overlay, "id": "b", "trackId": "g2"}])
    img = _frame(video, 10)
    video.unlink(missing_ok=True)
    assert _near(img[H // 2, W // 2], RED) and _near(img[H // 2, W // 2 + 70], (40, 200, 80), 14) and _near(img[10, 10], BLUE)


def test_held_edges_repeat_the_border_frame(assets, tmp_path):
    # Medio segundo verde y luego gris: con el inicio congelado, el verde dura más.
    src = tmp_path / "two.mp4"
    graph = "color=c=0x28C850:s=320x180:r=30:d=0.034[a];color=c=0x808080:s=320x180:r=30:d=0.966[b];[a][b]concat"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-filter_complex", graph, "-pix_fmt", "yuv420p", str(src)], check=True)
    media = [*assets, {"id": "two", "name": "two", "kind": "video", "sourcePath": str(src)}]
    clip = {**_clip("two", "v1"), "kind": "video", "durationSec": 2, "sourceOutSec": 1, "holdStartSec": 0.5, "holdEndSec": 0.5}
    video = _export(media, [clip])
    shown = [_frame(video, n)[H // 2, W // 2] for n in (0, 14, 20, 55)]
    video.unlink(missing_ok=True)
    assert all(_near(c, (40, 200, 80), 20) for c in shown[:2]) and all(_near(c, (128, 128, 128), 14) for c in shown[2:]), shown


def _sequence(seq_id: str, clips: list[dict]) -> tuple[dict, dict]:
    media = {"id": seq_id, "sequenceId": seq_id, "name": seq_id, "kind": "video", "sourcePath": "", "durationSec": 2}
    tracks = [{"id": "v1", "name": "V1", "kind": "video", "order": 1}, {"id": "a1", "name": "A1", "kind": "audio", "order": 1}]
    return media, {"id": seq_id, "tracks": tracks, "clips": clips}


def test_nested_sequence_keeps_transparency_and_audio(assets):
    # Un azul al 50 % y a media escala, dentro de dos secuencias, sobre un rojo.
    small = _clip("blue", "v1", transform={"scale": 0.5, "opacity": 0.5})
    inner_media, inner = _sequence("seq_in", [small, _clip("tone", "a1")])
    outer_media, outer = _sequence("seq_out", [{**_clip("seq_in", "v1"), "kind": "video"}, _clip("seq_in", "a1")])
    clips = [_clip("red", "v1"), {**_clip("seq_out", "v2"), "kind": "video"}, _clip("seq_out", "a1")]
    video = _export([*assets, inner_media, outer_media], clips, sequences=[inner, outer])
    frame = _frame(video, 20)
    sound = subprocess.run([FFMPEG, "-i", str(video), "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
    video.unlink(missing_ok=True)
    mixed = (np.array(RED) + np.array(BLUE)) / 2
    assert _near(frame[4, 4], RED) and _near(frame[H // 2, W // 2], mixed), (frame[4, 4], frame[H // 2, W // 2], mixed)
    assert float(sound.split("mean_volume:")[1].split()[0]) > -40


def test_sequence_inside_itself_fails_with_a_clear_message(assets):
    media, seq = _sequence("seq_a", [{**_clip("seq_a", "v1"), "kind": "video"}])
    with pytest.raises(AssertionError, match="contenerse a sí misma"):
        _export([*assets, media], [{**_clip("seq_a", "v1"), "kind": "video"}], sequences=[seq])
