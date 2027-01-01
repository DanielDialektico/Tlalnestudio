from types import SimpleNamespace

import cv2
import numpy as np
from fastapi.testclient import TestClient

from tlalne_worker import main
from test_preview_parity import FPS, H, W, _clip, _export
from test_gl_effects import _frames


def test_shaky_clip_is_steadier_after_export(tmp_path, monkeypatch):
    # Movimiento horizontal alternado de 10 píxeles. El fondo da referencias al rastreador.
    frame = np.random.default_rng(12).integers(0, 100, (H, W, 3), dtype=np.uint8)
    frame[65:115, 140:180] = 255
    path = tmp_path / "shake.mp4"
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), FPS, (W,H))
    for n in range(FPS):
        out.write(np.roll(frame, 5 if n % 2 else -5, axis=1))
    out.release()
    info = SimpleNamespace(kind="video", sourcePath=str(path), durationSec=1)
    monkeypatch.setattr(main, "load_asset_meta", lambda _: info)
    client = TestClient(main.app)
    analysis = client.get("/api/media/stabilize/shaky?start=0&end=1")
    assert analysis.status_code == 200, analysis.text
    samples = analysis.json()["samples"]
    assert len(samples) == FPS
    assert client.get("/api/media/stabilize/shaky?start=1&end=1").status_code == 422
    tracks = {name: [{"id": str(i), "timeSec": i / FPS, "value": s[k]} for i,s in enumerate(samples)]
              for k, name in enumerate(["camX", "camY", "camRoll"])}
    stack = [{"id": "s", "type": "stabilize", "params": {"analyzed": True, "margin": 1}, "keyframes": tracks}]
    asset = {"id": "shaky", "name": "shaky", **vars(info)}
    clip = _clip("shaky", "v1", kind="video", durationSec=1, sourceOutSec=1, effectStack=stack)
    frames = _frames(_export([asset], [clip]))
    centers = [np.where(f[80, :, 0] > 180)[0].mean() for f in frames]
    assert len(centers) == FPS and np.std(centers) < 1.0, centers
