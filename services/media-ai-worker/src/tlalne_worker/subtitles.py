from __future__ import annotations

import os
import re
import site
import subprocess
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from .media import find_binary, load_asset_meta
from .models import SubtitleCue, SubtitleRequest, SubtitleStyle, SubtitleWord


@dataclass
class SubtitleJob:
    job_id: str
    status: Literal["queued", "extracting_audio", "loading_model", "transcribing", "completed", "failed"] = "queued"
    progress: float = 0.0
    device_used: str = ""
    compute_type: str = ""
    language_detected: str | None = None
    model_size: str = ""
    cues: list[dict[str, Any]] = field(default_factory=list)
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    finished_at: float | None = None


_JOBS: dict[str, SubtitleJob] = {}
_JOBS_LOCK = threading.Lock()
_MODELS: dict[tuple[str, str, str], Any] = {}
_MODELS_LOCK = threading.Lock()
_DLL_DIRS_REGISTERED = False


def get_subtitle_job(job_id: str) -> SubtitleJob | None:
    with _JOBS_LOCK:
        return _JOBS.get(job_id)


def _register_nvidia_dlls() -> None:
    """Agrega DLLs de nvidia-cublas/cudnn en site-packages si existen (Windows)."""
    global _DLL_DIRS_REGISTERED
    if _DLL_DIRS_REGISTERED or os.name != "nt":
        return
    _DLL_DIRS_REGISTERED = True

    roots: list[Path] = []
    for sp in site.getsitepackages():
        roots.append(Path(sp) / "nvidia")
    user_sp = site.getusersitepackages()
    if user_sp:
        roots.append(Path(user_sp) / "nvidia")

    for root in roots:
        if not root.exists():
            continue
        for bin_dir in root.glob("*/bin"):
            if bin_dir.is_dir():
                try:
                    os.add_dll_directory(str(bin_dir))
                except OSError:
                    pass


def is_whisper_cuda_available() -> bool:
    try:
        _register_nvidia_dlls()
        import ctranslate2

        return ctranslate2.get_cuda_device_count() > 0
    except Exception:  # noqa: BLE001
        return False


def _load_whisper_model(model_size: str) -> tuple[Any, str, str]:
    """
    Carga WhisperModel con protección para RTX 50-series (Blackwell sm_120):
    siempre usa float16 en CUDA (evita CUBLAS_STATUS_NOT_SUPPORTED de int8)
    y cae automáticamente a CPU int8 si falta cuBLAS/cuDNN o falla CUDA.
    """
    _register_nvidia_dlls()
    from faster_whisper import WhisperModel

    candidates: list[tuple[str, str]] = []
    if is_whisper_cuda_available():
        candidates.append(("cuda", "float16"))
    candidates.append(("cpu", "int8"))

    last_err: Exception | None = None
    for device, compute_type in candidates:
        key = (model_size, device, compute_type)
        with _MODELS_LOCK:
            cached = _MODELS.get(key)
        if cached is not None:
            return cached, device, compute_type

        try:
            model = WhisperModel(model_size, device=device, compute_type=compute_type)
            with _MODELS_LOCK:
                _MODELS[key] = model
            return model, device, compute_type
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            continue

    raise RuntimeError(f"No se pudo inicializar faster-whisper ({model_size}): {last_err}")


def _extract_wav_16k(
    source_path: Path,
    wav_path: Path,
    start_sec: float | None = None,
    end_sec: float | None = None,
) -> float:
    ffmpeg = find_binary("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg no encontrado en el sistema.")

    cmd = [ffmpeg, "-y"]
    if start_sec is not None and start_sec > 0:
        cmd.extend(["-ss", f"{start_sec:.3f}"])
    cmd.extend(["-i", str(source_path)])
    if end_sec is not None and end_sec > (start_sec or 0.0):
        duration = end_sec - (start_sec or 0.0)
        cmd.extend(["-t", f"{duration:.3f}"])
    cmd.extend(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(wav_path)])

    res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=180, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"Error extrayendo audio WAV para Whisper: {res.stderr[-400:]}")

    size_bytes = wav_path.stat().st_size if wav_path.exists() else 0
    return max(0.0, (size_bytes - 44) / 32000.0)


def _group_words_into_cues(
    segments: list[Any],
    track_id: str,
    max_words: int,
    offset_sec: float,
) -> list[SubtitleCue]:
    cues: list[SubtitleCue] = []
    cue_idx = 1

    for seg in segments:
        seg_words = list(getattr(seg, "words", None) or [])
        if not seg_words:
            text = str(getattr(seg, "text", "")).strip()
            if text:
                cues.append(
                    SubtitleCue(
                        id=f"sub_{uuid.uuid4().hex[:8]}_{cue_idx}",
                        trackId=track_id,
                        startSec=round(float(seg.start) + offset_sec, 3),
                        endSec=round(max(float(seg.end), float(seg.start) + 0.1) + offset_sec, 3),
                        text=text,
                        words=[],
                    )
                )
                cue_idx += 1
            continue

        bucket: list[SubtitleWord] = []
        for w in seg_words:
            word_text = str(w.word).strip()
            if not word_text:
                continue
            w_start = round(float(w.start) + offset_sec, 3)
            w_end = round(max(float(w.end), float(w.start) + 0.05) + offset_sec, 3)
            item = SubtitleWord(
                word=word_text,
                startSec=w_start,
                endSec=w_end,
                probability=round(float(getattr(w, "probability", 1.0)), 3),
            )
            if bucket:
                gap = w_start - bucket[-1].endSec
                if len(bucket) >= max_words or gap > 0.65:
                    cues.append(
                        SubtitleCue(
                            id=f"sub_{uuid.uuid4().hex[:8]}_{cue_idx}",
                            trackId=track_id,
                            startSec=bucket[0].startSec,
                            endSec=bucket[-1].endSec,
                            text=" ".join(b.word for b in bucket),
                            words=list(bucket),
                        )
                    )
                    cue_idx += 1
                    bucket = []
            bucket.append(item)

        if bucket:
            cues.append(
                SubtitleCue(
                    id=f"sub_{uuid.uuid4().hex[:8]}_{cue_idx}",
                    trackId=track_id,
                    startSec=bucket[0].startSec,
                    endSec=bucket[-1].endSec,
                    text=" ".join(b.word for b in bucket),
                    words=list(bucket),
                )
            )
            cue_idx += 1

    return cues


def _load_wav_as_float32(wav_path: Path) -> Any:
    """
    Lee el WAV 16 kHz mono s16le a un numpy array float32 [-1, 1].
    Evita pasar rutas a faster-whisper (que invoca av.open(..., metadata_errors=...)),
    eliminando incompatibilidades con PyAV 19+ en Python 3.14.
    """
    import wave
    import numpy as np

    with wave.open(str(wav_path), "rb") as wf:
        raw = wf.readframes(wf.getnframes())
    if not raw:
        return np.zeros((0,), dtype=np.float32)
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def _run_subtitle_job(job: SubtitleJob, req: SubtitleRequest) -> None:
    tmp_dir = tempfile.TemporaryDirectory(prefix="tlalne_whisper_")
    wav_path = Path(tmp_dir.name) / "audio_16k.wav"
    try:
        meta = load_asset_meta(req.assetId)
        if not meta or not Path(meta.sourcePath).exists():
            raise FileNotFoundError(f"Asset no encontrado: {req.assetId}")
        if not meta.hasAudio:
            raise RuntimeError("El archivo seleccionado no tiene pista de audio.")

        job.status = "extracting_audio"
        job.progress = 0.08
        audio_duration = _extract_wav_16k(Path(meta.sourcePath), wav_path, req.sourceInSec, req.sourceOutSec)
        audio_duration = max(audio_duration, 0.2)
        audio_array = _load_wav_as_float32(wav_path)

        job.status = "loading_model"
        job.progress = 0.2
        job.model_size = req.modelSize
        model, device, compute_type = _load_whisper_model(req.modelSize)
        job.device_used = device
        job.compute_type = compute_type

        job.status = "transcribing"
        job.progress = 0.3
        lang_arg = None if req.language == "auto" else req.language

        try:
            segments_iter, info = model.transcribe(
                audio_array,
                language=lang_arg,
                word_timestamps=req.wordTimestamps,
                vad_filter=req.vadFilter,
            )
            segments: list[Any] = []
            for seg in segments_iter:
                segments.append(seg)
                job.progress = round(min(0.96, 0.3 + 0.66 * (float(seg.end) / audio_duration)), 3)
        except (RuntimeError, OSError):
            # Si CUDA/cuBLAS falla durante la inferencia real (ej. falta cublas64_12.dll en Blackwell),
            # reintentar limpiamente en CPU int8.
            if device != "cuda":
                raise
            from faster_whisper import WhisperModel

            cpu_model = WhisperModel(req.modelSize, device="cpu", compute_type="int8")
            with _MODELS_LOCK:
                _MODELS[(req.modelSize, "cpu", "int8")] = cpu_model
            job.device_used = "cpu (fallback)"
            job.compute_type = "int8"
            segments_iter, info = cpu_model.transcribe(
                audio_array,
                language=lang_arg,
                word_timestamps=req.wordTimestamps,
                vad_filter=req.vadFilter,
            )
            segments = []
            for seg in segments_iter:
                segments.append(seg)
                job.progress = round(min(0.96, 0.3 + 0.66 * (float(seg.end) / audio_duration)), 3)

        job.language_detected = getattr(info, "language", lang_arg or "es")
        offset = req.timelineOffsetSec
        cues = _group_words_into_cues(segments, req.trackId, req.maxWordsPerCue, offset)
        job.cues = [c.model_dump() for c in cues]
        job.progress = 1.0
        job.status = "completed"
        job.finished_at = time.time()
    except Exception as exc:  # noqa: BLE001
        job.status = "failed"
        job.error = str(exc)
        job.finished_at = time.time()
    finally:
        tmp_dir.cleanup()


def start_subtitle_job(req: SubtitleRequest, sync: bool = False) -> SubtitleJob:
    job_id = uuid.uuid4().hex[:12]
    job = SubtitleJob(job_id=job_id, model_size=req.modelSize)
    with _JOBS_LOCK:
        _JOBS[job_id] = job
    if sync:
        _run_subtitle_job(job, req)
    else:
        t = threading.Thread(target=_run_subtitle_job, args=(job, req), daemon=True)
        t.start()
    return job


def detect_silences(asset_id: str, noise_db: float = -35.0, min_duration_sec: float = 0.45) -> list[dict[str, float]]:
    meta = load_asset_meta(asset_id)
    if not meta or not Path(meta.sourcePath).exists():
        raise FileNotFoundError(f"Asset no encontrado: {asset_id}")
    if not meta.hasAudio:
        return []

    ffmpeg = find_binary("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg no encontrado en el sistema.")

    cmd = [
        ffmpeg,
        "-hide_banner",
        "-i",
        str(meta.sourcePath),
        "-af",
        f"silencedetect=noise={noise_db:.1f}dB:d={min_duration_sec:.2f}",
        "-f",
        "null",
        "-",
    ]
    res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=180, check=False)
    stderr = res.stderr or ""

    silences: list[dict[str, float]] = []
    start_re = re.compile(r"silence_start:\s*([0-9.]+)")
    end_re = re.compile(r"silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)")
    pending_start: float | None = None

    for line in stderr.splitlines():
        ms = start_re.search(line)
        if ms:
            pending_start = float(ms.group(1))
            continue
        me = end_re.search(line)
        if me:
            end_s = float(me.group(1))
            dur_s = float(me.group(2))
            start_s = pending_start if pending_start is not None else max(0.0, end_s - dur_s)
            silences.append(
                {
                    "startSec": round(start_s, 3),
                    "endSec": round(end_s, 3),
                    "durationSec": round(dur_s, 3),
                }
            )
            pending_start = None

    if pending_start is not None and meta.durationSec > pending_start + min_duration_sec:
        end_s = meta.durationSec
        silences.append(
            {
                "startSec": round(pending_start, 3),
                "endSec": round(end_s, 3),
                "durationSec": round(end_s - pending_start, 3),
            }
        )

    return silences


def _fmt_srt_time(seconds: float) -> str:
    safe = max(0.0, seconds)
    ms_total = int(round(safe * 1000))
    ms = ms_total % 1000
    s_total = ms_total // 1000
    ss = s_total % 60
    mm = (s_total // 60) % 60
    hh = s_total // 3600
    return f"{hh:02d}:{mm:02d}:{ss:02d},{ms:03d}"


def _fmt_ass_time(seconds: float) -> str:
    safe = max(0.0, seconds)
    cs_total = int(round(safe * 100))
    cs = cs_total % 100
    s_total = cs_total // 100
    ss = s_total % 60
    mm = (s_total // 60) % 60
    hh = s_total // 3600
    return f"{hh:d}:{mm:02d}:{ss:02d}.{cs:02d}"


def _hex_to_ass_bgr(hex_color: str, alpha: str = "00") -> str:
    h = hex_color.lstrip("#")
    if len(h) != 6:
        return f"&H{alpha}FFFFFF"
    rr, gg, bb = h[0:2], h[2:4], h[4:6]
    return f"&H{alpha}{bb}{gg}{rr}".upper()


def generate_srt(cues: list[SubtitleCue]) -> str:
    ordered = sorted(cues, key=lambda c: (c.startSec, c.endSec))
    blocks: list[str] = []
    for i, cue in enumerate(ordered, start=1):
        blocks.append(
            f"{i}\n{_fmt_srt_time(cue.startSec)} --> {_fmt_srt_time(cue.endSec)}\n{cue.text.strip()}"
        )
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def generate_ass(cues: list[SubtitleCue], style: SubtitleStyle, width: int = 1920, height: int = 1080) -> str:
    ordered = sorted(cues, key=lambda c: (c.startSec, c.endSec))
    alignment = 2 if style.position == "bottom" else 5 if style.position == "center" else 8
    margin_v = int(height * 0.08) if style.position != "center" else 0
    highlight_ass = _hex_to_ass_bgr(style.highlightColor, "00")

    if style.preset == "dialektico-pixel":
        font_name = "Consolas"
        primary = "&H00FFFFFF"
        secondary = highlight_ass
        outline_col = "&H00000000"
        back_col = "&H6612090F"
        border_style = 3
        outline_px = 3
        shadow_px = 0
        bold = 1
    elif style.preset == "dialektico-karaoke":
        font_name = "Rubik"
        # En ASS \kf pasa de SecondaryColour -> PrimaryColour al avanzar la palabra
        primary = highlight_ass
        secondary = "&H00FFFFFF"
        outline_col = "&H00000000"
        back_col = "&H5012090F"
        border_style = 1
        outline_px = 3
        shadow_px = 1
        bold = 1
    else:  # dialektico-classic
        font_name = "Rubik"
        primary = "&H00FFFFFF"
        secondary = highlight_ass
        outline_col = "&H00000000"
        back_col = "&H5512090F"
        border_style = 3
        outline_px = 4
        shadow_px = 0
        bold = 0

    header = f"""[Script Info]
Title: Tlalnestudio Subtitles (Dialektico)
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{font_name},{style.fontSize},{primary},{secondary},{outline_col},{back_col},{bold},0,0,0,100,100,0,0,{border_style},{outline_px},{shadow_px},{alignment},64,64,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""

    lines: list[str] = []
    for cue in ordered:
        start = _fmt_ass_time(cue.startSec)
        end = _fmt_ass_time(cue.endSec)
        if style.preset == "dialektico-karaoke" and cue.words:
            parts: list[str] = []
            for w in cue.words:
                dur_cs = max(5, int(round((w.endSec - w.startSec) * 100)))
                safe_w = w.word.replace("{", "").replace("}", "")
                parts.append(f"{{\\kf{dur_cs}}}{safe_w}")
            text = " ".join(parts)
        else:
            text = cue.text.replace("\n", "\\N")
        lines.append(f"Dialogue: 0,{start},{end},Default,,0,0,0,,{text}")

    return header + "\n".join(lines) + "\n"


def _parse_srt_time(ts: str) -> float:
    ts = ts.strip().replace(",", ".")
    parts = ts.split(":")
    if len(parts) != 3:
        return 0.0
    hh, mm, ss = float(parts[0]), float(parts[1]), float(parts[2])
    return round(hh * 3600 + mm * 60 + ss, 3)


def parse_srt(content: str, track_id: str = "s1") -> list[SubtitleCue]:
    blocks = re.split(r"\r?\n\s*\r?\n", content.strip())
    cues: list[SubtitleCue] = []
    for idx, block in enumerate(blocks, start=1):
        rows = [r.strip() for r in block.splitlines() if r.strip()]
        if len(rows) < 2:
            continue
        time_line = rows[1] if "-->" in rows[1] else rows[0] if "-->" in rows[0] else ""
        if "-->" not in time_line:
            continue
        start_s, end_s = [p.strip() for p in time_line.split("-->", 1)]
        text_rows = rows[rows.index(time_line) + 1 :]
        text = " ".join(text_rows).strip()
        if not text:
            continue
        cues.append(
            SubtitleCue(
                id=f"sub_srt_{idx}",
                trackId=track_id,
                startSec=_parse_srt_time(start_s),
                endSec=_parse_srt_time(end_s),
                text=text,
                words=[],
            )
        )
    return cues
