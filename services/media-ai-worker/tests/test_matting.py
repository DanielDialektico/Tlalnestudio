from __future__ import annotations

import subprocess
from pathlib import Path

import cv2
import numpy as np
from fastapi.testclient import TestClient

from tlalne_worker.main import app
from tlalne_worker.media import find_binary, probe_file


def _make_short_video(target: Path, color: str = "blue", duration: float = 0.6) -> None:
    ffmpeg = find_binary("ffmpeg")
    assert ffmpeg
    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"testsrc=size=320x240:rate=15:duration={duration}" if color == "testsrc" else f"color=c={color}:s=320x240:r=15:d={duration}",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        str(target),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=30, check=False)
    assert res.returncode == 0, res.stderr


def test_rvm_preview_frame_full_video_and_alphamerge_export(tmp_path: Path):
    fg_video = tmp_path / "fg.mp4"
    bg_video = tmp_path / "bg.mp4"
    _make_short_video(fg_video, color="testsrc", duration=0.6)
    _make_short_video(bg_video, color="#730303", duration=0.6)

    client = TestClient(app)
    fg_asset = client.post("/api/media/import-path", json={"path": str(fg_video)}).json()
    bg_asset = client.post("/api/media/import-path", json={"path": str(bg_video)}).json()

    # 1. Preview 1 fotograma RGBA con RobustVideoMatting (descarga automática del ONNX si no está en caché)
    prev = client.post(
        "/api/matting/preview-frame",
        json={
            "assetId": fg_asset["id"],
            "timeSec": 0.1,
            "mode": "fast_rvm",
            "featherPx": 2,
            "choke": 0.0,
        },
    )
    assert prev.status_code == 200, prev.text
    assert prev.headers["content-type"] == "image/png"
    provider = prev.headers.get("X-Matting-Provider")
    print(f"[MATTING PREVIEW] provider={provider} bytes={len(prev.content)}")

    arr = np.frombuffer(prev.content, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    assert img is not None
    assert img.shape[2] == 4, f"Se esperaba PNG RGBA de 4 canales, obtenido shape={img.shape}"

    # 2. Procesamiento completo de video corto (genera alpha.mp4 y preview.mp4)
    mat_res = client.post(
        "/api/matting/remove-bg?sync=true",
        json={
            "assetId": fg_asset["id"],
            "mode": "fast_rvm",
            "featherPx": 2,
            "choke": 0.0,
            "backgroundMode": "transparent",
        },
    )
    assert mat_res.status_code == 200, mat_res.text
    mj = mat_res.json()
    assert mj["status"] == "completed", mj.get("error")
    assert mj["matteId"] is not None
    assert mj["framesProcessed"] >= 5
    print(f"[MATTING JOB] provider={mj['providerUsed']} frames={mj['framesProcessed']} matteId={mj['matteId']}")

    # Verificar streaming HTTP Range 206 de la máscara alfa
    alpha_stream = client.get(mj["alphaUrl"], headers={"Range": "bytes=0-511"})
    assert alpha_stream.status_code == 206
    assert len(alpha_stream.content) == 512

    # 3. Exportación multi-pista real con alphamerge (V1 fondo Rojo Dialéktico + V2 sujeto recortado)
    project = {
        "schemaVersion": "1.1.0",
        "id": "p-matte",
        "name": "matte_export_test",
        "settings": {"width": 320, "height": 240, "fps": 15, "sampleRate": 48000},
        "assets": [bg_asset, fg_asset],
        "tracks": [
            {"id": "v2", "name": "V2", "kind": "video", "order": 2, "visible": True},
            {"id": "v1", "name": "V1", "kind": "video", "order": 1, "visible": True},
        ],
        "clips": [
            {
                "id": "c_bg",
                "assetId": bg_asset["id"],
                "trackId": "v1",
                "kind": "video",
                "name": "Fondo",
                "startSec": 0.0,
                "durationSec": 0.5,
                "sourceInSec": 0.0,
                "sourceOutSec": 0.5,
                "speed": 1.0,
            },
            {
                "id": "c_fg",
                "assetId": fg_asset["id"],
                "trackId": "v2",
                "kind": "video",
                "name": "Sujeto",
                "startSec": 0.0,
                "durationSec": 0.5,
                "sourceInSec": 0.0,
                "sourceOutSec": 0.5,
                "speed": 1.0,
                "matting": {
                    "enabled": True,
                    "mode": "fast_rvm",
                    "featherPx": 2,
                    "choke": 0.0,
                    "backgroundMode": "transparent",
                    "matteId": mj["matteId"],
                    "alphaUrl": mj["alphaUrl"],
                },
            },
        ],
        "subtitleCues": [],
    }

    exp = client.post(
        "/api/export/render?sync=true",
        json={
            "project": project,
            "outputName": "matte_merged",
            "codec": "auto",
            "width": 320,
            "height": 240,
            "fps": 15,
            "burnSubtitles": False,
        },
    )
    assert exp.status_code == 200, exp.text
    ej = exp.json()
    assert ej["status"] == "completed", ej.get("error")
    out_path = Path(ej["outputPath"])
    assert out_path.exists()
    info = probe_file(out_path)
    assert any(s["codec_type"] == "video" for s in info["streams"])
    print(f"[EXPORT+ALPHAMERGE] encoderUsed={ej['encoderUsed']} duration={info['format']['duration']}")
    out_path.unlink(missing_ok=True)
