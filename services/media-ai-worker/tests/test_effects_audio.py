from __future__ import annotations

import subprocess
from pathlib import Path

from fastapi.testclient import TestClient

from tlalne_worker.main import app
from tlalne_worker.media import find_binary, probe_file


def _make_sample_video(target: Path, duration: float = 1.5) -> None:
    ffmpeg = find_binary("ffmpeg")
    assert ffmpeg
    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"smptebars=size=640x360:rate=24:duration={duration}",
        "-f",
        "lavfi",
        "-i",
        f"sine=frequency=440:sample_rate=48000:duration={duration}",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        str(target),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=30, check=False)
    assert res.returncode == 0, res.stderr


def test_builtin_luts_and_upload():
    client = TestClient(app)
    res = client.get("/api/luts")
    assert res.status_code == 200
    luts = res.json()["luts"]
    ids = {item["id"] for item in luts}
    assert {"dialektico_noche", "dialektico_pergamino", "dialektico_cine_rojo"}.issubset(ids)

    lut_txt = client.get("/api/luts/dialektico_noche")
    assert lut_txt.status_code == 200
    assert "LUT_3D_SIZE 17" in lut_txt.text

    # Test upload of a minimal 2x2x2 .cube LUT
    cube_lines = ['TITLE "TestUpload"', "LUT_3D_SIZE 2"]
    for b in (0, 1):
        for g in (0, 1):
            for r in (0, 1):
                cube_lines.append(f"{r}.0 {g}.0 {b}.0")
    up = client.post(
        "/api/luts/upload",
        files={"file": ("mi_lut.cube", "\n".join(cube_lines).encode("utf-8"), "text/plain")},
    )
    assert up.status_code == 200, up.text
    uploaded_id = up.json()["id"]
    from tlalne_worker.luts import get_lut_path

    p = get_lut_path(uploaded_id)
    assert p is not None and p.exists()
    p.unlink(missing_ok=True)


def test_export_with_keyframes_transitions_lut_pixelart_reverse_freeze_and_audio_fx(tmp_path: Path):
    src = tmp_path / "fx_src.mp4"
    _make_sample_video(src, duration=1.5)

    client = TestClient(app)
    asset = client.post("/api/media/import-path", json={"path": str(src)}).json()

    project = {
        "schemaVersion": "1.2.0",
        "id": "p-fx",
        "name": "fx_test",
        "settings": {"width": 640, "height": 360, "fps": 24, "sampleRate": 48000},
        "assets": [asset],
        "tracks": [
            {"id": "v1", "name": "V1", "kind": "video", "order": 1, "visible": True},
            {"id": "a1", "name": "A1", "kind": "audio", "order": 1, "muted": False, "solo": False},
        ],
        "clips": [
            {
                "id": "v_fx",
                "assetId": asset["id"],
                "trackId": "v1",
                "kind": "video",
                "name": "FX Clip",
                "startSec": 0.0,
                "durationSec": 1.2,
                "sourceInSec": 0.1,
                "sourceOutSec": 1.3,
                "speed": 1.0,
                "reversed": True,
                "color": {
                    "exposure": 0.04,
                    "contrast": 1.1,
                    "saturation": 1.15,
                    "temperature": 0.2,
                    "tint": -0.05,
                    "highlights": 0.1,
                    "shadows": -0.1,
                    "lutId": "dialektico_noche",
                },
                "effects": {
                    "blurPx": 0.5,
                    "sharpen": 0.3,
                    "vignette": 0.4,
                    "chromaticAberration": 2,
                    "pixelArt": {"enabled": True, "targetWidth": 360, "colorLevels": 12},
                    "crop": {"top": 2, "right": 2, "bottom": 2, "left": 2},
                },
                "transitionIn": {"type": "cross-dissolve", "durationSec": 0.3},
                "transitionOut": {"type": "dip-to-black", "durationSec": 0.3},
                "keyframes": {
                    "x": [
                        {"id": "k1", "timeSec": 0.0, "value": -20.0, "easing": "linear"},
                        {"id": "k2", "timeSec": 1.0, "value": 20.0, "easing": "linear"},
                    ]
                },
            },
            {
                "id": "v_frz",
                "assetId": asset["id"],
                "trackId": "v1",
                "kind": "video",
                "name": "Freeze Clip",
                "startSec": 1.2,
                "durationSec": 0.6,
                "sourceInSec": 0.5,
                "sourceOutSec": 1.1,
                "freezeFrameSec": 0.5,
                "transitionIn": {"type": "slide-left", "durationSec": 0.25},
            },
            {
                "id": "a_fx",
                "assetId": asset["id"],
                "trackId": "a1",
                "kind": "audio",
                "name": "Audio FX",
                "startSec": 0.0,
                "durationSec": 1.2,
                "sourceInSec": 0.1,
                "sourceOutSec": 1.3,
                "reversed": True,
                "audio": {
                    "volumeDb": -1.5,
                    "fadeInSec": 0.2,
                    "fadeOutSec": 0.2,
                    "fadeCurve": "qsin",
                    "eqLowDb": 2.0,
                    "eqMidDb": -1.0,
                    "eqHighDb": 3.0,
                    "compressor": True,
                    "denoise": True,
                    "denoiseStrength": 10.0,
                },
            },
        ],
        "subtitleCues": [],
        "audioMaster": {"volumeDb": 1.0, "normalizeLufs": True, "targetLufs": -14.0},
    }

    exp = client.post(
        "/api/export/render?sync=true",
        json={"project": project, "outputName": "fx_all", "codec": "auto", "width": 640, "height": 360, "fps": 24, "burnSubtitles": False},
    )
    assert exp.status_code == 200, exp.text
    job = exp.json()
    assert job["status"] == "completed", job.get("error")
    out_path = Path(job["outputPath"])
    assert out_path.exists()
    info = probe_file(out_path)
    types = {s["codec_type"] for s in info["streams"]}
    assert {"video", "audio"}.issubset(types)
    print(f"[EXPORT+FX+COLOR+AUDIO] encoderUsed={job['encoderUsed']} duration={info['format']['duration']}")
    out_path.unlink(missing_ok=True)
