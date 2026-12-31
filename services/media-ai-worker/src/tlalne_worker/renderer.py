from __future__ import annotations

import math
import subprocess
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from .matting import get_matte_file
from .media import EXPORT_DIR, detect_gpu_and_encoders, find_binary, load_asset_meta
from .models import ExportRequest, TimelineClip, TlalneProject
from .subtitles import generate_ass


@dataclass
class ExportJob:
    job_id: str
    status: Literal["queued", "running", "completed", "failed"] = "queued"
    progress: float = 0.0
    encoder_used: str = ""
    output_path: str | None = None
    download_url: str | None = None
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    finished_at: float | None = None
    command_preview: list[str] = field(default_factory=list)


_JOBS: dict[str, ExportJob] = {}
_JOBS_LOCK = threading.Lock()


def get_job(job_id: str) -> ExportJob | None:
    with _JOBS_LOCK:
        return _JOBS.get(job_id)


def _select_encoder(requested: str) -> str:
    hw = detect_gpu_and_encoders()
    nvenc = hw["nvencEncoders"]
    if requested == "auto":
        if "h264_nvenc" in nvenc:
            return "h264_nvenc"
        return "libx264"
    if requested in ("h264_nvenc", "hevc_nvenc") and requested not in nvenc:
        return "libx264"
    return requested


def _resolve_asset_path(project: TlalneProject, asset_id: str) -> Path:
    meta = load_asset_meta(asset_id)
    if meta and Path(meta.sourcePath).exists():
        return Path(meta.sourcePath)
    for asset in project.assets:
        if asset.id == asset_id and Path(asset.sourcePath).exists():
            return Path(asset.sourcePath)
    raise FileNotFoundError(f"No se encontró el archivo fuente para assetId={asset_id}")


def _escape_ffmpeg_filter_path(path: Path) -> str:
    """Escapa rutas de Windows para el filtro ass=filename='...' de FFmpeg."""
    return str(path.resolve()).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def build_ffmpeg_command(
    req: ExportRequest,
    output_path: Path,
    encoder: str,
    ass_path: Path | None = None,
) -> tuple[list[str], float]:
    ffmpeg = find_binary("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg no encontrado en el sistema.")

    project = req.project
    width = req.width or project.settings.width
    height = req.height or project.settings.height
    fps = req.fps or project.settings.fps

    track_map = {t.id: t for t in project.tracks}
    any_solo = any(t.kind == "audio" and t.solo for t in project.tracks)

    video_clips: list[TimelineClip] = []
    audio_clips: list[TimelineClip] = []

    for clip in project.clips:
        track = track_map.get(clip.trackId)
        if not track:
            continue
        if track.kind == "video" and track.visible and clip.kind in ("video", "image"):
            video_clips.append(clip)
        elif track.kind == "audio" and not track.muted and not clip.audio.muted:
            if any_solo and not track.solo:
                continue
            audio_clips.append(clip)

    # Bottom-to-top track order for video overlays
    video_clips.sort(key=lambda c: (track_map[c.trackId].order, c.startSec))
    audio_clips.sort(key=lambda c: c.startSec)

    total_duration = max(
        (c.startSec + c.durationSec for c in (*video_clips, *audio_clips)),
        default=1.0,
    )
    total_duration = max(total_duration, 0.2)

    cmd: list[str] = [ffmpeg, "-y", "-nostats", "-progress", "pipe:1"]
    filter_parts: list[str] = []

    # Base Noche canvas for exact timeline duration
    filter_parts.append(
        f"color=c=#0F0912:s={width}x{height}:r={fps:.3f}:d={total_duration:.3f},format=yuv420p[base0]"
    )
    current_v = "base0"
    input_idx = 0

    for i, clip in enumerate(video_clips):
        src = _resolve_asset_path(project, clip.assetId)
        if clip.kind == "image":
            cmd.extend(["-loop", "1", "-t", f"{clip.durationSec:.3f}", "-i", str(src)])
        else:
            cmd.extend(["-i", str(src)])
        rgb_input = input_idx
        input_idx += 1

        src_in = max(0.0, clip.sourceInSec)
        src_out = max(src_in + 0.05, clip.sourceOutSec)
        start = max(0.0, clip.startSec)
        end = start + clip.durationSec
        speed = clip.speed if clip.speed > 0 else 1.0

        scaled_w = max(2, int(round(width * max(0.05, clip.transform.scale) / 2)) * 2)
        scaled_h = max(2, int(round(height * max(0.05, clip.transform.scale) / 2)) * 2)

        alpha_file = get_matte_file(clip.matting.matteId, "alpha") if (clip.matting.enabled and clip.matting.matteId) else None

        chain = [
            f"trim=start={src_in:.3f}:end={src_out:.3f}",
            f"setpts=(PTS-STARTPTS)/{speed:.4f}+{start:.3f}/TB",
            f"scale={scaled_w}:{scaled_h}:force_original_aspect_ratio=decrease",
        ]
        if (
            abs(clip.color.exposure) > 0.001
            or abs(clip.color.contrast - 1.0) > 0.001
            or abs(clip.color.saturation - 1.0) > 0.001
        ):
            chain.append(
                f"eq=brightness={clip.color.exposure:.3f}:contrast={clip.color.contrast:.3f}:saturation={clip.color.saturation:.3f}"
            )
        chain.append("format=yuva420p")

        v_label = f"v{i}"
        ox = f"(W-w)/2+{clip.transform.x:.1f}"
        oy = f"(H-h)/2+{clip.transform.y:.1f}"

        if alpha_file is not None:
            cmd.extend(["-i", str(alpha_file)])
            alpha_input = input_idx
            input_idx += 1

            alpha_chain = [
                f"trim=start={src_in:.3f}:end={src_out:.3f}",
                f"setpts=(PTS-STARTPTS)/{speed:.4f}+{start:.3f}/TB",
                f"scale={scaled_w}:{scaled_h}:force_original_aspect_ratio=decrease",
                "format=gray",
            ]
            # Opcionalmente crear fondo desenfocado o sólido del mismo clip
            if clip.matting.backgroundMode == "blur":
                filter_parts.append(f"[{rgb_input}:v]{','.join(chain)},split=2[vfg_raw{i}][vbg_raw{i}]")
                blur_sigma = max(1, min(30, clip.matting.blurStrength))
                filter_parts.append(f"[vbg_raw{i}]boxblur=luma_radius={blur_sigma}:chroma_radius={max(1, blur_sigma // 2)}[vbg{i}]")
                next_bg = f"basebg{i + 1}"
                filter_parts.append(
                    f"[{current_v}][vbg{i}]overlay=x='{ox}':y='{oy}':eof_action=pass:enable='between(t,{start:.3f},{end:.3f})'[{next_bg}]"
                )
                current_v = next_bg
                rgb_src_lbl = f"vfg_raw{i}"
            elif clip.matting.backgroundMode == "color":
                filter_parts.append(f"[{rgb_input}:v]{','.join(chain)}[vfg_raw{i}]")
                bg_hex = clip.matting.backgroundColor if clip.matting.backgroundColor.startswith("#") else "#0F0912"
                filter_parts.append(
                    f"color=c={bg_hex}:s={scaled_w}x{scaled_h}:r={fps:.3f}:d={total_duration:.3f},format=yuva420p[vbgc{i}]"
                )
                next_bg = f"basebg{i + 1}"
                filter_parts.append(
                    f"[{current_v}][vbgc{i}]overlay=x='{ox}':y='{oy}':eof_action=pass:enable='between(t,{start:.3f},{end:.3f})'[{next_bg}]"
                )
                current_v = next_bg
                rgb_src_lbl = f"vfg_raw{i}"
            else:
                filter_parts.append(f"[{rgb_input}:v]{','.join(chain)}[vfg_raw{i}]")
                rgb_src_lbl = f"vfg_raw{i}"

            filter_parts.append(f"[{alpha_input}:v]{','.join(alpha_chain)}[valpha{i}]")
            merge_lbl = f"vmerge{i}"
            filter_parts.append(f"[{rgb_src_lbl}][valpha{i}]alphamerge[{merge_lbl}]")
            if clip.transform.opacity < 0.999:
                filter_parts.append(f"[{merge_lbl}]colorchannelmixer=aa={clip.transform.opacity:.3f}[{v_label}]")
            else:
                v_label = merge_lbl
        else:
            if clip.transform.opacity < 0.999:
                chain.append(f"colorchannelmixer=aa={clip.transform.opacity:.3f}")
            filter_parts.append(f"[{rgb_input}:v]{','.join(chain)}[{v_label}]")

        next_v = f"base{i + 1}"
        filter_parts.append(
            f"[{current_v}][{v_label}]overlay=x='{ox}':y='{oy}':eof_action=pass:enable='between(t,{start:.3f},{end:.3f})'[{next_v}]"
        )
        current_v = next_v

    # Burn subtitles (.ass) if provided
    if ass_path is not None and ass_path.exists():
        escaped = _escape_ffmpeg_filter_path(ass_path)
        sub_v = "v_sub_out"
        filter_parts.append(f"[{current_v}]ass=filename='{escaped}'[{sub_v}]")
        current_v = sub_v

    audio_labels: list[str] = []
    for j, clip in enumerate(audio_clips):
        src = _resolve_asset_path(project, clip.assetId)
        cmd.extend(["-i", str(src)])
        src_in = max(0.0, clip.sourceInSec)
        src_out = max(src_in + 0.05, clip.sourceOutSec)
        delay_ms = max(0, int(round(clip.startSec * 1000)))
        vol_linear = math.pow(10.0, clip.audio.volumeDb / 20.0)
        speed = clip.speed if clip.speed > 0 else 1.0

        a_chain = [
            f"atrim=start={src_in:.3f}:end={src_out:.3f}",
            "asetpts=PTS-STARTPTS",
        ]
        rem_speed = speed
        while rem_speed > 2.0:
            a_chain.append("atempo=2.0")
            rem_speed /= 2.0
        while rem_speed < 0.5:
            a_chain.append("atempo=0.5")
            rem_speed /= 0.5
        if abs(rem_speed - 1.0) > 0.001:
            a_chain.append(f"atempo={rem_speed:.4f}")
        a_chain.append(f"volume={vol_linear:.4f}")
        if delay_ms > 0:
            a_chain.append(f"adelay={delay_ms}|{delay_ms}")

        a_label = f"a{j}"
        filter_parts.append(f"[{input_idx}:a]{','.join(a_chain)}[{a_label}]")
        audio_labels.append(f"[{a_label}]")
        input_idx += 1

    if audio_labels:
        if len(audio_labels) == 1:
            filter_parts.append(f"{audio_labels[0]}apad=whole_dur={total_duration:.3f}[aout]")
        else:
            joined = "".join(audio_labels)
            filter_parts.append(
                f"{joined}amix=inputs={len(audio_labels)}:duration=longest:dropout_transition=0:normalize=0,apad=whole_dur={total_duration:.3f}[aout]"
            )
        audio_map = "[aout]"
    else:
        filter_parts.append(f"anullsrc=channel_layout=stereo:sample_rate=48000:d={total_duration:.3f}[aout]")
        audio_map = "[aout]"

    cmd.extend([
        "-filter_complex",
        ";".join(filter_parts),
        "-map",
        f"[{current_v}]",
        "-map",
        audio_map,
        "-t",
        f"{total_duration:.3f}",
        "-r",
        f"{fps:.3f}",
        "-pix_fmt",
        "yuv420p",
    ])

    if encoder in ("h264_nvenc", "hevc_nvenc"):
        cmd.extend(["-c:v", encoder, "-preset", "p4", "-cq", str(req.crf)])
    else:
        cmd.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", str(req.crf)])

    cmd.extend([
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        str(output_path),
    ])
    return cmd, total_duration


def _execute_ffmpeg(cmd: list[str], job: ExportJob, total_duration: float) -> tuple[int, str]:
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    stderr_chunks: list[str] = []

    def _drain_stderr() -> None:
        if proc.stderr is not None:
            stderr_chunks.append(proc.stderr.read())

    err_thread = threading.Thread(target=_drain_stderr, daemon=True)
    err_thread.start()

    assert proc.stdout is not None
    for line in proc.stdout:
        line = line.strip()
        if line.startswith("out_time_ms=") or line.startswith("out_time_us="):
            try:
                us = int(line.split("=", 1)[1])
                job.progress = round(min(0.99, (us / 1_000_000.0) / total_duration), 3)
            except ValueError:
                pass
    ret = proc.wait(timeout=600)
    err_thread.join(timeout=5)
    return ret, "".join(stderr_chunks)


def _run_job(job: ExportJob, req: ExportRequest, output_path: Path, encoder: str) -> None:
    job.status = "running"
    job.encoder_used = encoder
    tmp_dir: tempfile.TemporaryDirectory[str] | None = None
    ass_path: Path | None = None
    try:
        if req.burnSubtitles and req.project.subtitleCues:
            tmp_dir = tempfile.TemporaryDirectory(prefix="tlalne_sub_")
            ass_path = Path(tmp_dir.name) / "subtitles.ass"
            w = req.width or req.project.settings.width
            h = req.height or req.project.settings.height
            ass_content = generate_ass(req.project.subtitleCues, req.project.subtitleStyle, w, h)
            ass_path.write_text(ass_content, encoding="utf-8")

        cmd, total_duration = build_ffmpeg_command(req, output_path, encoder, ass_path=ass_path)
        job.command_preview = cmd
        ret, stderr_out = _execute_ffmpeg(cmd, job, total_duration)

        if ret != 0 and encoder != "libx264":
            fallback_cmd, total_duration = build_ffmpeg_command(req, output_path, "libx264", ass_path=ass_path)
            job.encoder_used = "libx264 (fallback)"
            job.command_preview = fallback_cmd
            ret2, stderr2 = _execute_ffmpeg(fallback_cmd, job, total_duration)
            if ret2 != 0:
                raise RuntimeError(f"FFmpeg falló (NVENC y libx264): {stderr2[-800:]}")
        elif ret != 0:
            raise RuntimeError(f"FFmpeg falló: {stderr_out[-800:]}")

        job.progress = 1.0
        job.status = "completed"
        job.output_path = str(output_path)
        job.download_url = f"/api/export/download/{job.job_id}"
        job.finished_at = time.time()
    except Exception as exc:  # noqa: BLE001
        job.status = "failed"
        job.error = str(exc)
        job.finished_at = time.time()
    finally:
        if tmp_dir is not None:
            tmp_dir.cleanup()


def start_export_job(req: ExportRequest, sync: bool = False) -> ExportJob:
    job_id = uuid.uuid4().hex[:12]
    safe_base = "".join(c if c.isalnum() or c in "-_" else "_" for c in (req.outputName or req.project.name)).strip("_") or "tlalnestudio_export"
    output_path = EXPORT_DIR / f"{safe_base}_{job_id}.mp4"
    encoder = _select_encoder(req.codec)

    job = ExportJob(job_id=job_id, encoder_used=encoder)
    with _JOBS_LOCK:
        _JOBS[job_id] = job

    if sync:
        _run_job(job, req, output_path, encoder)
    else:
        t = threading.Thread(target=_run_job, args=(job, req, output_path, encoder), daemon=True)
        t.start()
    return job
