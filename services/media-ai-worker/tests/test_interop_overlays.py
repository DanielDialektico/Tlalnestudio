from __future__ import annotations

import subprocess
from pathlib import Path

from fastapi.testclient import TestClient

from tlalne_worker.main import app
from tlalne_worker.media import find_binary, probe_file


def _sample_project_dict(asset: dict) -> dict:
    return {
        "schemaVersion": "1.3.0",
        "id": "p-interop",
        "name": "secuencia_dialektico",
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
                "name": "Intro",
                "startSec": 0.5,
                "durationSec": 1.2,
                "sourceInSec": 0.2,
                "sourceOutSec": 1.4,
                "linkedClipId": "ca1",
            },
            {
                "id": "ca1",
                "assetId": asset["id"],
                "trackId": "a1",
                "kind": "audio",
                "name": "Intro Audio",
                "startSec": 0.5,
                "durationSec": 1.2,
                "sourceInSec": 0.2,
                "sourceOutSec": 1.4,
                "linkedClipId": "cv1",
            },
        ],
        "overlays": [
            {
                "id": "ov1",
                "kind": "lower-third",
                "title": "Daniel Dialektico",
                "subtitle": "Ciencia de datos e IA",
                "character": "none",
                "accentColor": "#730303",
                "startSec": 0.0,
                "durationSec": 1.0,
                "x": 0,
                "y": 0,
                "scale": 1.0,
            },
            {
                "id": "ov2",
                "kind": "rpg-dialog",
                "title": "Mmerf",
                "subtitle": "Verifica siempre la fuente.",
                "character": "mmerf",
                "accentColor": "#FF66CC",
                "startSec": 0.4,
                "durationSec": 1.0,
                "x": 0,
                "y": 0,
                "scale": 1.0,
            },
        ],
    }


def _make_short_video(target: Path) -> None:
    ffmpeg = find_binary("ffmpeg")
    assert ffmpeg
    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "lavfi",
        "-i",
        "color=c=#1B1220:s=640x360:r=30:d=1.6",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=1.6",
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


def test_interop_otio_xml_edl_roundtrip():
    client = TestClient(app)
    dummy_asset = {
        "id": "asset1",
        "name": "intro.mp4",
        "kind": "video",
        "sourcePath": "C:/videos/intro.mp4",
        "durationSec": 5.0,
        "width": 640,
        "height": 360,
        "fps": 30,
        "hasVideo": True,
        "hasAudio": True,
    }
    proj = _sample_project_dict(dummy_asset)

    # 1. OpenTimelineIO (.otio) roundtrip
    otio_res = client.post("/api/interop/export", json={"project": proj, "format": "otio"})
    assert otio_res.status_code == 200, otio_res.text
    assert '"OTIO_SCHEMA": "Timeline.1"' in otio_res.text

    otio_imp = client.post(
        "/api/interop/import-file",
        files={"file": ("demo.otio", otio_res.text.encode("utf-8"), "application/json")},
    )
    assert otio_imp.status_code == 200, otio_imp.text
    imported_otio = otio_imp.json()
    assert imported_otio["name"] == "secuencia_dialektico"
    assert len(imported_otio["clips"]) == 2
    v_clip = next(c for c in imported_otio["clips"] if c["kind"] == "video")
    assert abs(v_clip["startSec"] - 0.5) < 0.05  # Gap preservado
    assert abs(v_clip["durationSec"] - 1.2) < 0.05

    # 2. Premiere Pro / FCP7 XML roundtrip
    xml_res = client.post("/api/interop/export", json={"project": proj, "format": "xml"})
    assert xml_res.status_code == 200, xml_res.text
    assert "<xmeml version=\"4\">" in xml_res.text

    xml_imp = client.post(
        "/api/interop/import-file",
        files={"file": ("premiere.xml", xml_res.text.encode("utf-8"), "application/xml")},
    )
    assert xml_imp.status_code == 200, xml_imp.text
    imported_xml = xml_imp.json()
    assert imported_xml["name"] == "secuencia_dialektico"
    assert len(imported_xml["clips"]) == 2

    # 3. CMX 3600 EDL
    edl_res = client.post("/api/interop/export", json={"project": proj, "format": "edl"})
    assert edl_res.status_code == 200, edl_res.text
    assert "TITLE: secuencia_dialektico" in edl_res.text
    assert "FCM: NON-DROP FRAME" in edl_res.text
    assert "* FROM CLIP NAME: intro.mp4" in edl_res.text

    # 4. Adobe Premiere Pro .prproj (gzipped XML <PremiereData>)
    import gzip

    prproj_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <PremiereData Version="3">
      <Media ObjectID="1"><FilePath>C:/clips/escena1.mp4</FilePath><Title>escena1.mp4</Title></Media>
      <Sequence ObjectID="2"><Name>Proyecto Premiere Real</Name></Sequence>
      <VideoClipTrackItem ObjectID="3">
        <TrackItem><Start>0</Start><End>508032000000</End></TrackItem>
        <SubClip><Name>escena1.mp4</Name></SubClip>
      </VideoClipTrackItem>
    </PremiereData>"""
    gz_bytes = gzip.compress(prproj_xml.encode("utf-8"))
    pr_imp = client.post(
        "/api/interop/import-file",
        files={"file": ("demo.prproj", gz_bytes, "application/octet-stream")},
    )
    assert pr_imp.status_code == 200, pr_imp.text
    pr_proj = pr_imp.json()
    assert pr_proj["name"] == "Proyecto Premiere Real"
    assert len(pr_proj["clips"]) == 1
    assert abs(pr_proj["clips"][0]["durationSec"] - 2.0) < 0.05


def test_export_with_codice_pixel_overlays(tmp_path: Path):
    src = tmp_path / "ov_src.mp4"
    _make_short_video(src)

    client = TestClient(app)
    asset = client.post("/api/media/import-path", json={"path": str(src)}).json()
    proj = _sample_project_dict(asset)

    exp = client.post(
        "/api/export/render?sync=true",
        json={"project": proj, "outputName": "ov_render", "codec": "auto", "width": 640, "height": 360, "fps": 30, "burnSubtitles": False},
    )
    assert exp.status_code == 200, exp.text
    job = exp.json()
    assert job["status"] == "completed", job.get("error")
    out_path = Path(job["outputPath"])
    assert out_path.exists()
    info = probe_file(out_path)
    assert any(s["codec_type"] == "video" for s in info["streams"])
    print(f"[EXPORT+OVERLAYS] encoderUsed={job['encoderUsed']} duration={info['format']['duration']}")
    out_path.unlink(missing_ok=True)
