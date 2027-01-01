"""Efectos y transiciones GLSL: la exportación por partes debe mostrar los mismos cuadros que la normal."""
from __future__ import annotations

import subprocess
from pathlib import Path

import numpy as np
import pytest

from tlalne_worker import gl_render
from tlalne_worker.gl_render import GlUnavailable, effect_code, on_gpu, render_effects, render_transition, transition_code
from tlalne_worker.gl_streams import slice_clip
from tlalne_worker.models import TimelineClip
from tlalne_worker.shaders import effects, transitions

from test_preview_parity import BLUE, FFMPEG, FPS, H, RED, W, _clip, _export, _kf, _near, assets  # noqa: F401

try:
    on_gpu(lambda gpu: None)
except GlUnavailable as exc:
    pytest.skip(str(exc), allow_module_level=True)

SAME = {"id": "same", "type": "alphaAdjust", "params": {"opacity": 1}}


@pytest.fixture(scope="module")
def counter(tmp_path_factory) -> dict:
    """Video de 90 cuadros: el gris de cada uno dice su número."""
    path = tmp_path_factory.mktemp("gl") / "counter.mp4"
    data = b"".join(np.full((H, W, 3), 20 + 2 * n, np.uint8).tobytes() for n in range(90))
    cmd = [FFMPEG, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-"]
    subprocess.run([*cmd, "-c:v", "libx264", "-qp", "1", "-g", "12", "-pix_fmt", "yuv444p", str(path)], input=data, check=True)
    return {"id": "count", "name": "count", "kind": "video", "sourcePath": str(path), "durationSec": 3}


def _frames(path: Path, size=(W, H)) -> np.ndarray:
    raw = subprocess.run([FFMPEG, "-v", "error", "-i", str(path), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    path.unlink()
    return np.frombuffer(raw, np.uint8).reshape(-1, size[1], size[0], 3).astype(int)


def _same(a: np.ndarray, b: np.ndarray) -> None:
    """Un cuadro de diferencia serían 2 niveles en el centro; los bordes inclinados varían por la compresión."""
    assert len(a) == len(b)
    middle = [v[:, H // 2 - 5 : H // 2 + 5, W // 2 - 5 : W // 2 + 5].mean(axis=(1, 2, 3)) for v in (a, b)]
    assert np.abs(middle[0] - middle[1]).max() < 1.2, np.round(middle[0] - middle[1], 1)
    assert np.abs(a - b).max() <= 45, np.abs(a - b).max(axis=(1, 2, 3))


def _video(clip_id="c", track="v2", **extra) -> dict:
    return {**_clip("count", track), "id": clip_id, "kind": "video", "durationSec": 1.5, "sourceOutSec": 1.5, **extra}


def test_every_shader_compiles():
    for name, shader in effects().items():
        on_gpu(lambda gpu: gpu.program(f"fx:{name}", lambda: effect_code(shader)))
    for name, shader in transitions().items():
        on_gpu(lambda gpu: gpu.program(f"tr:{name}", lambda: transition_code(shader)))


@pytest.mark.parametrize(
    "extra",
    [
        {"startSec": 0.35, "sourceInSec": 0.5, "sourceOutSec": 2},
        {"speed": 1.7, "sourceOutSec": 2.55, "transform": {"scale": 0.5, "rotation": 20, "x": 30, "opacity": 0.7}},
        {"reversed": True, "speed": 0.6, "sourceInSec": 1, "sourceOutSec": 1.9},
        {"freezeFrameSec": 1.2, "keyframes": {"scale": _kf((0, 0.3), (1.5, 1))}},
        {"holdStartSec": 0.3, "holdEndSec": 0.4, "sourceInSec": 0.2, "sourceOutSec": 1, "effects": {"crop": {"left": 20, "top": 10}}},
    ],
    ids=["recorte", "velocidad y movimiento", "reversa", "congelado", "bordes congelados"],
)
def test_a_neutral_effect_changes_nothing(assets, counter, extra):
    plain, drawn = (
        _frames(_export([*assets, counter], [_clip("blue", "v1"), _video(**extra, effectStack=stack)])) for stack in ([], [SAME])
    )
    _same(plain, drawn)


@pytest.mark.parametrize("freeze", [None, 1.2])
def test_an_opaque_video_zooms(assets, counter, freeze):
    out = _frames(_export([*assets, counter], [_clip("blue", "v1"), _video(freezeFrameSec=freeze, keyframes={"scale": _kf((0, 0.3), (1.5, 1))})]))
    for n in (3, 20, 40):
        xs = np.where(out[n, H // 2, :, 2] < 180)[0]
        assert abs(len(xs) - W * (0.3 + 0.7 * n / 45)) <= 3


def test_slices_show_the_same_frames(assets, counter):
    """Una capa de ajuste obliga a componer por trozos lo que tiene debajo."""
    for extra in ({"speed": 1.3, "sourceInSec": 0.21, "sourceOutSec": 2.16}, {"reversed": True, "sourceInSec": 0.4, "sourceOutSec": 1.9}):
        adjust = {**_clip("blue", "v3"), "id": "adj", "adjustment": True, "startSec": 0.5, "durationSec": 0.6}
        plain, drawn = (
            _frames(_export([*assets, counter], [_video(**extra, startSec=0.1), {**adjust, "effectStack": stack}])) for stack in ([], [SAME])
        )
        _same(plain, drawn)


def test_long_sources_are_read_from_near_the_slice():
    clip = TimelineClip(**_video(durationSec=60, sourceOutSec=60))
    piece = slice_clip(clip, 50, 51, 30)
    assert piece and piece.seekSec == 47 and piece.sourceOutSec < 52 and abs(piece.localOffsetSec - 50) < 0.001


def test_transition_across_a_cut(assets, counter):
    clips = [
        {**_video("a", durationSec=1.5)},
        {**_video("b", startSec=1, sourceInSec=1, sourceOutSec=2, durationSec=1), "transitionIn": {"type": "additiveDissolve", "durationSec": 0.5, "fromClipId": "a"}},
    ]
    gray = _frames(_export([*assets, counter], clips))[:, H // 2, W // 2, 0]
    for n in range(60):
        p = (n - 30) / 15
        a, b = 20 + 2 * n, 20 + 2 * n
        want = a if p < 0 else b if p >= 1 else min(255, a * min(1, 2 - 2 * p) + b * min(1, 2 * p))
        assert abs(gray[n] - want) <= 4, (n, gray[n], want)


def test_transition_at_one_end_leaves_what_is_below(assets):
    clips = [_clip("blue", "v1"), _clip("red", "v2", transitionOut={"type": "additiveDissolve", "durationSec": 1})]
    out = _frames(_export(assets, clips))[:, H // 2, W // 2]
    assert _near(out[20], RED) and _near(out[59], BLUE, 20)


def test_keyframes_mask_and_order(assets):
    fill = {
        "id": "f", "type": "colorFill", "params": {"tint": "#00FF00", "maskShape": "rect", "maskX": 25, "maskY": 50, "maskW": 50, "maskH": 100, "maskFeather": 0},
        "keyframes": {"opacity": _kf((0, 0), (1, 1))},
    }  # fmt: skip
    stack = [fill, {"id": "i", "type": "invert", "params": {"amount": 1}}]
    out = _frames(_export(assets, [_clip("red", "v1", effectStack=stack)]))
    assert _near(out[15][90, 40], 255 - (np.array(RED) + (0, 255, 0)) / 2, 12) and _near(out[45][90, 40], (255, 0, 255), 12)
    assert _near(out[45][90, 280], 255 - np.array(RED), 12)


def test_shadow_falls_outside_the_clip(assets):
    shadow = {"id": "s", "type": "dropShadow", "params": {"tint": "#FFFFFF", "opacity": 1, "angle": 0, "away": 20, "softness": 0}}
    out = _frames(_export(assets, [_clip("blue", "v1"), _clip("red", "v2", transform={"scale": 0.5}, effectStack=[shadow])]))[10]
    # El clip ocupa de 80 a 240; la sombra se mide antes de escalar, como el resto del efecto.
    assert _near(out[90, 100], RED) and _near(out[90, 245], (255, 255, 255)) and _near(out[90, 256], BLUE) and _near(out[90, 76], BLUE)


def test_time_effects_follow_the_clip(assets, counter):
    held = _frames(_export([*assets, counter], [_video(effectStack=[{"id": "p", "type": "posterizeTime", "params": {"rate": 5}}])]))[:, 90, 160, 0]
    assert all(abs(held[n] - (20 + 2 * (n // 6 * 6))) <= 4 for n in range(45)), held
    strobe = {"id": "s", "type": "strobe", "params": {"period": 0.5, "on": 0.1, "tint": "#00FF00"}}
    out = _frames(_export(assets, [_clip("red", "v1", startSec=0.2, effectStack=[strobe])]))[:, 90, 160]
    assert [_near(out[n], (0, 255, 0)) for n in (5, 6, 8, 9, 20, 21, 23, 24)] == [False, True, True, False, False, True, True, False]


def test_missing_sides_and_sizes():
    size = (16, 8)
    red = np.tile(np.array([255, 0, 0, 255], np.uint8), (8, 16, 1)).tobytes()
    out = np.frombuffer(render_transition("additiveDissolve", {}, 0.5, red, None, size, size, 0, 1), np.uint8).reshape(8, 16, 4)
    assert tuple(out[4, 8]) == (255, 0, 0, 255)
    grown = np.frombuffer(render_effects(red, size, (24, 12), size, 1.5, [], 1), np.uint8).reshape(12, 24, 4)
    assert grown[6, 12, 3] == 255 and grown[0, 0, 3] == 0
    assert gl_render.mask_uniforms({}, size) is None




def test_every_transition_starts_with_one_clip_and_ends_with_the_other():
    size = (64, 36)
    rng = np.random.default_rng(1)
    first, second = (np.repeat(np.repeat(rng.integers(0, 256, (9, 16, 4), np.uint8), 4, 0), 4, 1) for _ in range(2))
    for picture in (first, second):
        picture[..., 3] = 255
    for kind in (k for k, t in transitions().items() if "hidden" not in t.flags):
        for progress, wanted in ((0.0, first), (1.0, second)):
            out = np.frombuffer(render_transition(kind, {}, progress, first.tobytes(), second.tobytes(), size, size, 0.0, 1.0), np.uint8).reshape(36, 64, 4)
            assert np.abs(out.astype(int) - wanted).max() <= 1, (kind, progress)
