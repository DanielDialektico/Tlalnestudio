"""Incrustación por pista mate: el clip se ve solo donde lo deja otra pista, y esa pista deja de verse."""
from __future__ import annotations

import pytest

from test_gl_effects import _frames, _same, _video, counter  # noqa: F401
from test_preview_parity import BLUE, H, RED, W, _clip, _export, _frame, _near, assets  # noqa: F401

TRACKS = [{"id": f"v{n}", "name": f"V{n}", "kind": "video", "order": n} for n in (1, 2, 3, 4)] + [
    {"id": "g1", "name": "G1", "kind": "graphic", "order": 5},
    {"id": "a1", "name": "A1", "kind": "audio", "order": 1},
]
MIDDLE, CORNER = (H // 2, W // 2), (10, 10)


def _key(track="v3", **params) -> dict:
    return {"id": "key", "type": "trackMatte", "params": {"matteTrack": track, **params}}


def _shot(assets, n, clips, **project):
    path = _export(assets, clips, **{"tracks": TRACKS, **project})
    try:
        return _frame(path, n)
    finally:
        path.unlink()


def _scene(matte: dict, **key) -> list[dict]:
    half = _clip("blue", "v3", **{"transform": {"scale": 0.5}, **matte})
    return [_clip("blue", "v1"), _clip("red", "v2", effectStack=[_key(**key)]), half]


@pytest.mark.parametrize(
    "key, inside, outside",
    [({}, RED, BLUE), ({"invert": True}, BLUE, RED), ({"track": "v2"}, BLUE, RED), ({"track": "nada"}, BLUE, RED)],
    ids=["alfa", "invertida", "su propia pista", "pista borrada"],
)
def test_alpha_matte(assets, key, inside, outside):
    img = _shot(assets, 10, _scene({}, **key))
    assert _near(img[MIDDLE], inside) and _near(img[CORNER], outside)


def test_luma_matte_mixes_by_brightness(assets):
    img = _shot(assets, 10, _scene({}, channel="luma"))
    k = (0.2126 * BLUE[0] + 0.7152 * BLUE[1] + 0.0722 * BLUE[2]) / 255
    assert _near(img[MIDDLE], [r * k + b * (1 - k) for r, b in zip(RED, BLUE)]) and _near(img[CORNER], BLUE)


def test_matte_in_a_hidden_track_and_shorter_than_the_clip(assets):
    tracks = [{**t, "visible": t["id"] != "v3"} for t in TRACKS]
    path = _export(assets, _scene({"durationSec": 1, "sourceOutSec": 1}), tracks=tracks)
    early, late = _frame(path, 10), _frame(path, 45)
    path.unlink()
    assert _near(early[MIDDLE], RED) and _near(late[MIDDLE], BLUE)


def test_graphics_work_as_a_matte(assets):
    shape = {"kind": "rect", "width": W / 2, "height": H / 2, "fill": "#FFFFFF", "stroke": "#FFFFFF", "strokeWidth": 0}
    overlay = {"id": "o", "kind": "shape", "title": "", "trackId": "g1", "startSec": 0, "durationSec": 2, "shape": shape}
    img = _shot(assets, 10, [_clip("blue", "v1"), _clip("red", "v2", effectStack=[_key("g1")])], overlays=[overlay])
    assert _near(img[MIDDLE], RED) and _near(img[CORNER], BLUE)


def test_with_transition_effects_and_adjustment_layer(assets):
    clips = _scene({})
    clips[1] |= {"transitionIn": {"type": "additiveDissolve", "durationSec": 0.5}, "effectStack": [{"id": "n", "type": "alphaAdjust", "params": {"opacity": 1}}, _key()]}
    clips.append({**_clip("", "v4"), "id": "adj", "kind": "video", "adjustment": True, "effectStack": [{"id": "i", "type": "invert", "params": {"amount": 1}}, {"id": "n", "type": "alphaAdjust", "params": {"opacity": 1}}]})
    path = _export(assets, clips, tracks=TRACKS)
    start, later = _frame(path, 0), _frame(path, 30)
    path.unlink()
    assert _near(start[MIDDLE], [255 - v for v in BLUE])
    assert _near(later[MIDDLE], [255 - v for v in RED]) and _near(later[CORNER], [255 - v for v in BLUE])


def test_matte_on_an_adjustment_layer(assets):
    layer = {**_clip("", "v2"), "id": "adj", "kind": "video", "adjustment": True, "effectStack": [{"id": "i", "type": "invert", "params": {"amount": 1}}, _key()]}
    img = _shot(assets, 10, [_clip("red", "v1"), layer, _clip("blue", "v3", transform={"scale": 0.5})])
    assert _near(img[MIDDLE], [255 - v for v in RED]) and _near(img[CORNER], RED)


def test_inside_a_nested_sequence(assets):
    nest = {"id": "s1", "sequenceId": "s1", "name": "s1", "kind": "video", "sourcePath": "", "durationSec": 2, "width": W, "height": H}
    clips = _scene({})
    sequence = {"id": "s1", "tracks": TRACKS, "clips": clips[1:]}
    img = _shot([*assets, nest], 10, [clips[0], {**_clip("s1", "v2"), "kind": "video"}], sequences=[sequence])
    assert _near(img[MIDDLE], RED) and _near(img[CORNER], BLUE)


def test_a_full_matte_keeps_every_frame_in_place(assets, counter):
    clips = lambda stack: [_clip("blue", "v1"), _video(startSec=0.35, sourceInSec=0.5, sourceOutSec=2, effectStack=stack), _clip("red", "v3")][: 3 if stack else 2]
    _same(*(_frames(_export([*assets, counter], clips(stack), tracks=TRACKS)) for stack in ([], [_key()])))
