from __future__ import annotations

import subprocess
from pathlib import Path

from fastapi.testclient import TestClient

from tlalne_worker.main import app
from tlalne_worker.media import find_binary, probe_file


def _make_synthetic_clip(target: Path) -> None:
    ffmpeg = find_binary("ffmpeg")
    assert ffmpeg, "FFmpeg debe estar instalado para ejecutar pruebas de integración"
    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "lavfi",
        "-i",
        "smptebars=size=640x360:rate=30:duration=2",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=2",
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
    assert res.returncode == 0, f"Error generando video sintético: {res.stderr}"


def test_health_reports_ffmpeg_and_capabilities():
    client = TestClient(app)
    res = client.get("/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert data["hardware"]["ffmpegPath"] is not None
    assert data["hardware"]["ffprobePath"] is not None


def test_import_stream_and_export_with_unlinked_audio(tmp_path: Path):
    sample = tmp_path / "sample.mp4"
    _make_synthetic_clip(sample)

    client = TestClient(app)
    imp = client.post("/api/media/import-path", json={"path": str(sample)})
    assert imp.status_code == 200, imp.text
    asset = imp.json()
    assert asset["kind"] == "video"
    assert asset["hasVideo"] is True
    assert asset["hasAudio"] is True
    assert asset["width"] == 640
    assert asset["height"] == 360
    assert asset["durationSec"] >= 1.9
    assert asset["thumbnailUrl"] is not None
    assert asset["waveformUrl"] is not None

    # Thumbnail & Waveform served cleanly
    thumb = client.get(asset["thumbnailUrl"])
    assert thumb.status_code == 200
    assert thumb.headers["content-type"] == "image/png"

    wave = client.get(asset["waveformUrl"])
    assert wave.status_code == 200
    assert len(wave.json()["peaks"]) > 10

    # HTTP Range streaming
    stream = client.get(asset["streamUrl"], headers={"Range": "bytes=0-1023"})
    assert stream.status_code == 206
    assert len(stream.content) == 1024

    # Export with cut video and shifted/unlinked audio
    project = {
        "schemaVersion": "1.0.0",
        "id": "proj-test",
        "name": "prueba_nvenc",
        "settings": {"width": 640, "height": 360, "fps": 30, "sampleRate": 48000},
        "assets": [asset],
        "tracks": [
            {"id": "v1", "name": "V1", "kind": "video", "order": 1, "visible": True},
            {"id": "a1", "name": "A1", "kind": "audio", "order": 1, "muted": False, "solo": False},
        ],
        "clips": [
            {
                "id": "cv1",
                "assetId": asset["id"],
                "trackId": "v1",
                "kind": "video",
                "name": "Video 1",
                "startSec": 0.0,
                "durationSec": 1.2,
                "sourceInSec": 0.2,
                "sourceOutSec": 1.4,
                "linkedClipId": None,
                "speed": 1.0,
                "transform": {"x": 0, "y": 0, "scale": 1.0, "rotation": 0, "opacity": 1.0},
                "audio": {"volumeDb": 0, "pan": 0, "muted": False},
                "color": {"exposure": 0.05, "contrast": 1.05, "saturation": 1.1},
            },
            {
                "id": "ca1",
                "assetId": asset["id"],
                "trackId": "a1",
                "kind": "audio",
                "name": "Audio desfasado",
                "startSec": 0.4,
                "durationSec": 1.0,
                "sourceInSec": 0.0,
                "sourceOutSec": 1.0,
                "linkedClipId": None,
                "speed": 1.0,
                "transform": {"x": 0, "y": 0, "scale": 1.0, "rotation": 0, "opacity": 1.0},
                "audio": {"volumeDb": -3.0, "pan": 0, "muted": False},
                "color": {"exposure": 0, "contrast": 1, "saturation": 1},
            },
        ],
        "subtitleCues": [],
    }

    exp = client.post(
        "/api/export/render?sync=true",
        json={"project": project, "outputName": "test_out", "codec": "auto", "width": 640, "height": 360, "fps": 30},
    )
    assert exp.status_code == 200, exp.text
    job = exp.json()
    assert job["status"] == "completed", job.get("error")
    assert job["outputPath"] is not None
    out_path = Path(job["outputPath"])
    assert out_path.exists()

    out_info = probe_file(out_path)
    stream_types = {s["codec_type"] for s in out_info["streams"]}
    assert "video" in stream_types
    assert "audio" in stream_types
    assert float(out_info["format"]["duration"]) >= 1.3
    out_path.unlink(missing_ok=True)


def test_ai_endpoints_return_clean_phase_contract():
    client = TestClient(app)
    s = client.post("/api/subtitles/transcribe", json={"assetId": "abc"})
    assert s.status_code == 501
    assert s.json()["phase"] == 4

    m = client.post("/api/matting/remove-bg", json={"assetId": "abc"})
    assert m.status_code == 501
    assert m.json()["phase"] == 5
