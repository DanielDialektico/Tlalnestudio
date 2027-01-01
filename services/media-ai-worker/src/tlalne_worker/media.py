from __future__ import annotations

import json
import math
import os
import shutil
import struct
import subprocess
import uuid
from pathlib import Path
from typing import Any

from .models import MediaAsset

BASE_DIR = Path(__file__).resolve().parents[2]
CACHE_DIR = Path(os.environ.get("TLALNE_CACHE_DIR", str(BASE_DIR / "cache")))
MEDIA_DIR = CACHE_DIR / "media"
THUMB_DIR = CACHE_DIR / "thumbs"
WAVE_DIR = CACHE_DIR / "waveforms"
EXPORT_DIR = Path(os.environ.get("TLALNE_EXPORT_DIR", str(BASE_DIR / "exports")))

for d in (MEDIA_DIR, THUMB_DIR, WAVE_DIR, EXPORT_DIR):
    d.mkdir(parents=True, exist_ok=True)


def find_binary(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    local_app = os.environ.get("LOCALAPPDATA", "")
    candidates = [
        Path(local_app) / "Programs" / "ffmpeg" / "bin" / f"{name}.exe",
        Path(local_app) / "Programs" / "ffmpeg" / "bin" / name,
    ]
    for c in candidates:
        if c.exists():
            return str(c)
    return None


def detect_gpu_and_encoders() -> dict[str, Any]:
    ffmpeg = find_binary("ffmpeg")
    ffprobe = find_binary("ffprobe")
    nvenc_encoders: list[str] = []
    ffmpeg_version: str | None = None

    if ffmpeg:
        try:
            ver = subprocess.run(
                [ffmpeg, "-version"], stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            if ver.stdout:
                ffmpeg_version = ver.stdout.splitlines()[0].strip()
            enc = subprocess.run(
                [ffmpeg, "-hide_banner", "-encoders"], stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            for line in enc.stdout.splitlines():
                if "nvenc" in line.lower():
                    parts = line.split()
                    if len(parts) >= 2:
                        nvenc_encoders.append(parts[1])
        except (OSError, subprocess.SubprocessError):
            pass

    gpu_name: str | None = None
    gpu_vram_mb: int | None = None
    nvidia_smi = shutil.which("nvidia-smi")
    if nvidia_smi:
        try:
            res = subprocess.run(
                [nvidia_smi, "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                timeout=8,
                check=False,
            )
            if res.returncode == 0 and res.stdout.strip():
                first = res.stdout.strip().splitlines()[0]
                parts = [p.strip() for p in first.split(",")]
                gpu_name = parts[0]
                if len(parts) > 1 and parts[1].isdigit():
                    gpu_vram_mb = int(parts[1])
        except (OSError, subprocess.SubprocessError):
            pass

    return {
        "ffmpegPath": ffmpeg,
        "ffprobePath": ffprobe,
        "ffmpegVersion": ffmpeg_version,
        "nvencEncoders": nvenc_encoders,
        "gpuName": gpu_name,
        "gpuVramMb": gpu_vram_mb,
    }


def _parse_fps(rate_str: str | None) -> float | None:
    if not rate_str or rate_str == "0/0":
        return None
    if "/" in rate_str:
        num, den = rate_str.split("/", 1)
        try:
            den_f = float(den)
            return round(float(num) / den_f, 3) if den_f > 0 else None
        except ValueError:
            return None
    try:
        return round(float(rate_str), 3)
    except ValueError:
        return None


def probe_file(path: Path) -> dict[str, Any]:
    ffprobe = find_binary("ffprobe")
    if not ffprobe:
        raise RuntimeError("ffprobe no encontrado en PATH ni en %LOCALAPPDATA%\\Programs\\ffmpeg\\bin")
    cmd = [
        ffprobe,
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe falló: {res.stderr.strip()}")
    return json.loads(res.stdout)


def generate_thumbnail(source_path: Path, asset_id: str, duration_sec: float) -> str | None:
    ffmpeg = find_binary("ffmpeg")
    if not ffmpeg:
        return None
    out_path = THUMB_DIR / f"{asset_id}.png"
    seek = min(max(duration_sec * 0.1, 0.0), 1.5) if duration_sec > 0 else 0.0
    cmd = [
        ffmpeg,
        "-y",
        "-ss",
        f"{seek:.3f}",
        "-i",
        str(source_path),
        "-frames:v",
        "1",
        "-vf",
        "scale=320:-2",
        str(out_path),
    ]
    res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30, check=False)
    if res.returncode == 0 and out_path.exists():
        return f"/api/media/thumbnail/{asset_id}"
    return None


def generate_waveform(source_path: Path, asset_id: str, buckets: int = 240) -> str | None:
    ffmpeg = find_binary("ffmpeg")
    if not ffmpeg:
        return None
    out_json = WAVE_DIR / f"{asset_id}.json"
    cmd = [
        ffmpeg,
        "-v",
        "error",
        "-i",
        str(source_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "4000",
        "-f",
        "s16le",
        "-",
    ]
    res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, timeout=60, check=False)
    if res.returncode != 0 or not res.stdout:
        return None

    total_samples = len(res.stdout) // 2
    if total_samples == 0:
        return None

    samples = struct.unpack(f"<{total_samples}h", res.stdout[: total_samples * 2])
    actual_buckets = max(1, min(buckets, total_samples))
    step = total_samples / actual_buckets
    peaks: list[float] = []
    for i in range(actual_buckets):
        start = int(i * step)
        end = int((i + 1) * step)
        chunk = samples[start:max(end, start + 1)]
        peak = max(abs(v) for v in chunk) / 32768.0
        peaks.append(round(min(1.0, peak), 3))

    out_json.write_text(json.dumps({"assetId": asset_id, "peaks": peaks}), encoding="utf-8")
    return f"/api/media/waveform/{asset_id}"


def display_size(stream: dict) -> tuple[int, int]:
    """Ancho y alto como se ven: los celulares graban acostado y marcan el giro en una matriz aparte."""
    w, h = int(stream.get("width") or 0), int(stream.get("height") or 0)
    turns = [d.get("rotation") for d in stream.get("side_data_list", [])]
    turns.append(stream.get("tags", {}).get("rotate"))
    angle = next((float(t) for t in turns if t is not None), 0.0)
    return (h, w) if round(angle / 90) % 2 else (w, h)


def ingest_media_file(source_path: Path, display_name: str | None = None) -> MediaAsset:
    if not source_path.exists():
        raise FileNotFoundError(f"Archivo no encontrado: {source_path}")

    asset_id = uuid.uuid4().hex[:12]
    info = probe_file(source_path)
    streams = info.get("streams", [])
    fmt = info.get("format", {})

    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration_raw = fmt.get("duration") or (v_stream or {}).get("duration") or (a_stream or {}).get("duration") or "0"
    try:
        duration_sec = round(float(duration_raw), 3)
        if math.isnan(duration_sec) or duration_sec < 0:
            duration_sec = 0.0
    except ValueError:
        duration_sec = 0.0

    ext = source_path.suffix.lower()
    is_image = ext in {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"}
    has_video = v_stream is not None
    has_audio = a_stream is not None

    if is_image:
        kind = "image"
        if duration_sec == 0.0:
            duration_sec = 5.0
    elif has_video:
        kind = "video"
    elif has_audio:
        kind = "audio"
    else:
        raise RuntimeError("El archivo no contiene pistas de video ni audio compatibles.")

    # Los cinco segundos de una foto son de cronología. El archivo solo tiene el cuadro cero.
    thumb_url = generate_thumbnail(source_path, asset_id, 0 if is_image else duration_sec) if (has_video or is_image) else None
    wave_url = generate_waveform(source_path, asset_id) if has_audio else None

    asset = MediaAsset(
        id=asset_id,
        name=display_name or source_path.name,
        kind=kind,  # type: ignore[arg-type]
        sourcePath=str(source_path.resolve()),
        durationSec=duration_sec,
        width=display_size(v_stream or {})[0] or None,
        height=display_size(v_stream or {})[1] or None,
        fps=_parse_fps((v_stream or {}).get("avg_frame_rate") or (v_stream or {}).get("r_frame_rate")),
        hasVideo=has_video,
        hasAudio=has_audio,
        codecVideo=v_stream.get("codec_name") if v_stream else None,
        codecAudio=a_stream.get("codec_name") if a_stream else None,
        thumbnailUrl=thumb_url,
        waveformUrl=wave_url,
        streamUrl=f"/api/media/stream/{asset_id}",
    )

    meta_path = MEDIA_DIR / f"{asset_id}.meta.json"
    meta_path.write_text(asset.model_dump_json(indent=2), encoding="utf-8")
    return asset


def load_asset_meta(asset_id: str) -> MediaAsset | None:
    meta_path = MEDIA_DIR / f"{asset_id}.meta.json"
    if not meta_path.exists():
        return None
    return MediaAsset.model_validate_json(meta_path.read_text(encoding="utf-8"))
