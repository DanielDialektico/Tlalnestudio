from __future__ import annotations

import subprocess
from pathlib import Path

from fastapi.testclient import TestClient

from tlalne_worker.main import app
from tlalne_worker.media import find_binary, probe_file
from tlalne_worker.models import SubtitleCue, SubtitleStyle, SubtitleWord
from tlalne_worker.subtitles import generate_ass, generate_srt, parse_srt


def _make_tone_silence_tone(target: Path) -> None:
    """Genera audio sintético: 0.6s tono -> 1.0s silencio -> 0.6s tono."""
    ffmpeg = find_binary("ffmpeg")
    assert ffmpeg
    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=0.6",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=channel_layout=mono:sample_rate=48000:d=1.0",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=660:sample_rate=48000:duration=0.6",
        "-filter_complex",
        "[0:a][1:a][2:a]concat=n=3:v=0:a=1[aout]",
        "-map",
        "[aout]",
        "-c:a",
        "aac",
        str(target),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=30, check=False)
    assert res.returncode == 0, res.stderr


def _make_short_video(target: Path) -> None:
    ffmpeg = find_binary("ffmpeg")
    assert ffmpeg
    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "lavfi",
        "-i",
        "smptebars=size=640x360:rate=30:duration=1.5",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=1.5",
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


def test_srt_and_ass_dialektico_presets():
    cues = [
        SubtitleCue(
            id="s1",
            trackId="s1",
            startSec=0.2,
            endSec=1.8,
            text="Hola Dialéktico",
            words=[
                SubtitleWord(word="Hola", startSec=0.2, endSec=0.8),
                SubtitleWord(word="Dialéktico", startSec=0.85, endSec=1.8),
            ],
        )
    ]

    srt = generate_srt(cues)
    assert "00:00:00,200 --> 00:00:01,800" in srt
    assert "Hola Dialéktico" in srt

    parsed = parse_srt(srt)
    assert len(parsed) == 1
    assert parsed[0].text == "Hola Dialéktico"
    assert abs(parsed[0].startSec - 0.2) < 0.01

    ass_classic = generate_ass(cues, SubtitleStyle(preset="dialektico-classic"), 1280, 720)
    assert "PlayResX: 1280" in ass_classic
    assert "Rubik" in ass_classic

    ass_karaoke = generate_ass(cues, SubtitleStyle(preset="dialektico-karaoke", highlightColor="#3FE0D0"), 1280, 720)
    assert "\\kf" in ass_karaoke
    assert "D0E03F" in ass_karaoke  # #3FE0D0 en formato BGR ASS

    ass_pixel = generate_ass(cues, SubtitleStyle(preset="dialektico-pixel"), 1280, 720)
    assert "Consolas" in ass_pixel


def test_detect_silences_and_export_endpoint(tmp_path: Path):
    audio = tmp_path / "silence_test.m4a"
    _make_tone_silence_tone(audio)

    client = TestClient(app)
    asset = client.post("/api/media/import-path", json={"path": str(audio)}).json()
    res = client.post(
        "/api/subtitles/detect-silences",
        json={"assetId": asset["id"], "noiseDb": -35.0, "minDurationSec": 0.4},
    )
    assert res.status_code == 200, res.text
    silences = res.json()["silences"]
    assert len(silences) >= 1
    assert silences[0]["durationSec"] >= 0.8

    exp = client.post(
        "/api/subtitles/export",
        json={
            "format": "ass",
            "cues": [{"id": "c1", "trackId": "s1", "startSec": 0.0, "endSec": 1.0, "text": "Prueba ASS"}],
            "style": {"preset": "dialektico-classic", "fontSize": 40, "position": "bottom", "highlightColor": "#E8B04B"},
            "width": 640,
            "height": 360,
        },
    )
    assert exp.status_code == 200
    assert "Dialogue: 0" in exp.text


def test_whisper_transcribe_real_and_burn_subtitles(tmp_path: Path):
    video = tmp_path / "sub_burn.mp4"
    _make_short_video(video)

    client = TestClient(app)
    asset = client.post("/api/media/import-path", json={"path": str(video)}).json()

    # 1. Prueba real de faster-whisper (modelo tiny, audio sintético sin voz)
    tr = client.post(
        "/api/subtitles/transcribe?sync=true",
        json={
            "assetId": asset["id"],
            "language": "es",
            "modelSize": "tiny",
            "wordTimestamps": True,
            "vadFilter": True,
            "maxWordsPerCue": 6,
        },
    )
    assert tr.status_code == 200, tr.text
    job = tr.json()
    assert job["status"] == "completed", job.get("error")
    assert job["deviceUsed"] != ""
    print(f"[WHISPER] deviceUsed={job['deviceUsed']} computeType={job['computeType']} cues={len(job['cues'])}")

    # 2. Exportación real con subtítulos .ass quemados en FFmpeg
    project = {
        "schemaVersion": "1.1.0",
        "id": "p-sub",
        "name": "burn_sub_test",
        "settings": {"width": 640, "height": 360, "fps": 30, "sampleRate": 48000},
        "assets": [asset],
        "tracks": [
            {"id": "v1", "name": "V1", "kind": "video", "order": 1, "visible": True},
            {"id": "s1", "name": "S1", "kind": "subtitle", "order": 1, "visible": True},
        ],
        "clips": [
            {
                "id": "cv1",
                "assetId": asset["id"],
                "trackId": "v1",
                "kind": "video",
                "name": "Clip",
                "startSec": 0.0,
                "durationSec": 1.2,
                "sourceInSec": 0.0,
                "sourceOutSec": 1.2,
                "speed": 1.0,
            }
        ],
        "subtitleCues": [
            {
                "id": "cue1",
                "trackId": "s1",
                "startSec": 0.1,
                "endSec": 1.1,
                "text": "Subtitulo quemado Dialektico",
                "words": [
                    {"word": "Subtitulo", "startSec": 0.1, "endSec": 0.4},
                    {"word": "quemado", "startSec": 0.4, "endSec": 0.7},
                    {"word": "Dialektico", "startSec": 0.7, "endSec": 1.1},
                ],
            }
        ],
        "subtitleStyle": {
            "preset": "dialektico-karaoke",
            "fontSize": 32,
            "position": "bottom",
            "highlightColor": "#3FE0D0",
        },
    }

    exp = client.post(
        "/api/export/render?sync=true",
        json={
            "project": project,
            "outputName": "sub_burned",
            "codec": "auto",
            "width": 640,
            "height": 360,
            "fps": 30,
            "burnSubtitles": True,
        },
    )
    assert exp.status_code == 200, exp.text
    ej = exp.json()
    assert ej["status"] == "completed", ej.get("error")
    out_path = Path(ej["outputPath"])
    assert out_path.exists()
    info = probe_file(out_path)
    assert any(s["codec_type"] == "video" for s in info["streams"])
    print(f"[EXPORT+ASS] encoderUsed={ej['encoderUsed']} duration={info['format']['duration']}")
    out_path.unlink(missing_ok=True)
