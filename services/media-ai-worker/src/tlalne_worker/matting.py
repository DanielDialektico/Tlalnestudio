from __future__ import annotations

import os
import subprocess
import threading
import time
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from .media import BASE_DIR, CACHE_DIR, find_binary, load_asset_meta
from .models import MattingRequest, ObjectMaskRequest
from .object_mask import MATTE_SIDE, WORK_SIDE, Region, _fit, select_object, track_object, upscale

MODELS_DIR = Path(os.environ.get("TLALNE_MODELS_DIR", str(BASE_DIR / "models")))
MATTING_DIR = CACHE_DIR / "matting"
MODELS_DIR.mkdir(parents=True, exist_ok=True)
MATTING_DIR.mkdir(parents=True, exist_ok=True)

RVM_URL = "https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx"
RVM_PATH = MODELS_DIR / "rvm_mobilenetv3_fp32.onnx"
BIREFNET_REPO = "onnx-community/BiRefNet_lite-ONNX"
BIREFNET_FILENAME = "onnx/model.onnx"


@dataclass
class MattingJob:
    job_id: str
    status: Literal["queued", "downloading_model", "processing", "encoding", "completed", "failed"] = "queued"
    progress: float = 0.0
    provider_used: str = ""
    mode: str = "fast_rvm"
    matte_id: str | None = None
    alpha_path: str | None = None
    preview_path: str | None = None
    alpha_url: str | None = None
    preview_url: str | None = None
    frames_processed: int = 0
    total_frames: int = 0
    fps: float = 30.0
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    finished_at: float | None = None


_JOBS: dict[str, MattingJob] = {}
_JOBS_LOCK = threading.Lock()
_SESSIONS: dict[str, tuple[Any, str]] = {}
_SESSIONS_LOCK = threading.Lock()


def get_matting_job(job_id: str) -> MattingJob | None:
    with _JOBS_LOCK:
        return _JOBS.get(job_id)


def get_available_matting_provider() -> str:
    try:
        import onnxruntime as ort

        providers = ort.get_available_providers()
        if "DmlExecutionProvider" in providers:
            return "DmlExecutionProvider"
        return providers[0] if providers else "CPUExecutionProvider"
    except Exception:  # noqa: BLE001
        return "unavailable"


def is_rvm_model_cached() -> bool:
    return RVM_PATH.exists() and RVM_PATH.stat().st_size > 1_000_000


def ensure_rvm_model() -> Path:
    if is_rvm_model_cached():
        return RVM_PATH
    tmp = RVM_PATH.with_suffix(".onnx.part")
    req = urllib.request.Request(RVM_URL, headers={"User-Agent": "Tlalnestudio/0.2"})
    with urllib.request.urlopen(req, timeout=180) as resp, tmp.open("wb") as out:
        while True:
            chunk = resp.read(1024 * 256)
            if not chunk:
                break
            out.write(chunk)
    tmp.replace(RVM_PATH)
    return RVM_PATH


def ensure_birefnet_model() -> Path:
    from huggingface_hub import hf_hub_download

    local_path = hf_hub_download(
        repo_id=BIREFNET_REPO,
        filename=BIREFNET_FILENAME,
        cache_dir=str(MODELS_DIR / "hf"),
    )
    return Path(local_path)


def _create_session(model_path: Path, cache_key: str) -> tuple[Any, str]:
    with _SESSIONS_LOCK:
        existing = _SESSIONS.get(cache_key)
        if existing is not None:
            return existing

    import onnxruntime as ort

    sess_opts = ort.SessionOptions()
    sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

    providers_available = ort.get_available_providers()
    provider_used = "CPUExecutionProvider"
    session = None

    if "DmlExecutionProvider" in providers_available:
        try:
            session = ort.InferenceSession(
                str(model_path),
                sess_options=sess_opts,
                providers=[("DmlExecutionProvider", {"device_id": 0}), "CPUExecutionProvider"],
            )
            active = session.get_providers()
            provider_used = active[0] if active else "DmlExecutionProvider"
        except Exception:  # noqa: BLE001
            session = None

    if session is None:
        session = ort.InferenceSession(
            str(model_path),
            sess_options=sess_opts,
            providers=["CPUExecutionProvider"],
        )
        provider_used = "CPUExecutionProvider"

    with _SESSIONS_LOCK:
        _SESSIONS[cache_key] = (session, provider_used)
    return session, provider_used


def _refine_matte(alpha: Any, feather_px: int, choke: float) -> Any:
    import cv2
    import numpy as np

    out = np.clip(alpha, 0.0, 1.0).astype(np.float32)

    if abs(choke) > 0.01:
        k = max(3, int(round(abs(choke) * 12)) * 2 + 1)
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
        if choke > 0:
            out = cv2.dilate(out, kernel, iterations=1)
        else:
            out = cv2.erode(out, kernel, iterations=1)

    if feather_px > 0:
        k = int(feather_px) * 2 + 1
        out = cv2.GaussianBlur(out, (k, k), 0)

    return np.clip(out, 0.0, 1.0)


def _run_rvm_frame(session: Any, bgr_frame: Any, rec: list[Any]) -> tuple[Any, list[Any]]:
    import cv2
    import numpy as np

    h, w = bgr_frame.shape[:2]
    rgb = cv2.cvtColor(bgr_frame, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    src = np.transpose(rgb, (2, 0, 1))[None, ...]  # (1, 3, H, W)
    downsample = np.array([min(512.0 / max(h, w), 1.0)], dtype=np.float32)

    _, pha, r1o, r2o, r3o, r4o = session.run(
        None,
        {
            "src": src,
            "r1i": rec[0],
            "r2i": rec[1],
            "r3i": rec[2],
            "r4i": rec[3],
            "downsample_ratio": downsample,
        },
    )
    alpha = pha[0, 0]
    return alpha, [r1o, r2o, r3o, r4o]


def _run_birefnet_frame(session: Any, bgr_frame: Any) -> Any:
    import cv2
    import numpy as np

    h, w = bgr_frame.shape[:2]
    rgb = cv2.cvtColor(bgr_frame, cv2.COLOR_BGR2RGB)
    resized = cv2.resize(rgb, (1024, 1024), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255.0
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    norm = (resized - mean) / std
    inp = np.transpose(norm, (2, 0, 1))[None, ...]

    input_name = session.get_inputs()[0].name
    outputs = session.run(None, {input_name: inp})
    mask = np.squeeze(outputs[0]).astype(np.float32)
    if mask.min() < 0.0 or mask.max() > 1.0:
        mask = 1.0 / (1.0 + np.exp(-np.clip(mask, -20.0, 20.0)))
    return cv2.resize(mask, (w, h), interpolation=cv2.INTER_LINEAR)


def _hex_to_bgr_tuple(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    if len(h) != 6:
        return (18, 9, 15)  # Noche #0F0912
    return (int(h[4:6], 16), int(h[2:4], 16), int(h[0:2], 16))


def _load_frame_at_time(source_path: Path, time_sec: float) -> Any:
    import cv2

    cap = cv2.VideoCapture(str(source_path))
    if not cap.isOpened():
        raise RuntimeError(f"No se pudo abrir el video: {source_path}")
    try:
        if time_sec > 0:
            fps, total = cap.get(cv2.CAP_PROP_FPS), int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
            if fps > 0 and total > 0:
                cap.set(cv2.CAP_PROP_POS_FRAMES, min(total - 1, int(time_sec * fps + 1e-3)))
            else:
                cap.set(cv2.CAP_PROP_POS_MSEC, time_sec * 1000.0)
        ok, frame = cap.read()
        if not ok or frame is None:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = cap.read()
        if not ok or frame is None:
            raise RuntimeError("No se pudo decodificar ningún fotograma del video.")
        return frame
    finally:
        cap.release()


def preview_matting_frame(
    asset_id: str,
    time_sec: float = 0.0,
    mode: Literal["fast_rvm", "quality_birefnet"] = "fast_rvm",
    feather_px: int = 2,
    choke: float = 0.0,
) -> tuple[bytes, str]:
    import cv2
    import numpy as np

    meta = load_asset_meta(asset_id)
    if not meta or not Path(meta.sourcePath).exists():
        raise FileNotFoundError(f"Asset no encontrado: {asset_id}")

    frame = _load_frame_at_time(Path(meta.sourcePath), time_sec)

    if mode == "quality_birefnet":
        model_path = ensure_birefnet_model()
        session, provider = _create_session(model_path, "birefnet_lite")
        alpha = _run_birefnet_frame(session, frame)
    else:
        model_path = ensure_rvm_model()
        session, provider = _create_session(model_path, "rvm_mobilenetv3")
        rec = [np.zeros([1, 1, 1, 1], dtype=np.float32)] * 4
        alpha, _ = _run_rvm_frame(session, frame, rec)

    refined = _refine_matte(alpha, feather_px, choke)
    alpha_u8 = (refined * 255.0).astype(np.uint8)
    bgra = cv2.cvtColor(frame, cv2.COLOR_BGR2BGRA)
    bgra[:, :, 3] = alpha_u8

    ok, encoded = cv2.imencode(".png", bgra)
    if not ok:
        raise RuntimeError("No se pudo codificar la vista previa PNG RGBA.")
    return encoded.tobytes(), provider


def _transcode_h264(raw_path: Path, final_path: Path, is_gray: bool = False, lead_frames: int = 0) -> None:
    """`lead_frames` repite el primer cuadro al inicio, para que la máscara use los tiempos del video original."""
    ffmpeg = find_binary("ffmpeg")
    if not ffmpeg:
        raw_path.replace(final_path)
        return
    cmd = [
        ffmpeg,
        "-y",
        "-i",
        str(raw_path),
        *(["-vf", f"tpad=start={lead_frames}:start_mode=clone"] if lead_frames > 0 else []),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18" if is_gray else "20",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(final_path),
    ]
    res = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=300, check=False)
    if res.returncode == 0 and final_path.exists():
        raw_path.unlink(missing_ok=True)
    else:
        raw_path.replace(final_path)


def _run_matting_job(job: MattingJob, req: MattingRequest) -> None:
    import cv2
    import numpy as np

    cap = None
    alpha_writer = None
    preview_writer = None
    raw_alpha = None
    raw_preview = None
    try:
        meta = load_asset_meta(req.assetId)
        if not meta or not Path(meta.sourcePath).exists():
            raise FileNotFoundError(f"Asset no encontrado: {req.assetId}")
        if not meta.hasVideo:
            raise RuntimeError("El archivo seleccionado no contiene pista de video.")

        job.status = "downloading_model"
        job.progress = 0.05
        if req.mode == "quality_birefnet":
            model_path = ensure_birefnet_model()
            session, provider = _create_session(model_path, "birefnet_lite")
        else:
            model_path = ensure_rvm_model()
            session, provider = _create_session(model_path, "rvm_mobilenetv3")
        job.provider_used = provider

        cap = cv2.VideoCapture(str(meta.sourcePath))
        if not cap.isOpened():
            raise RuntimeError("No se pudo abrir el video para eliminación de fondo.")

        fps = cap.get(cv2.CAP_PROP_FPS) or meta.fps or 30.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total_src_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or max(1, int(round((meta.durationSec or 1.0) * fps)))

        start_frame = max(0, int(round((req.sourceInSec or 0.0) * fps)))
        end_frame = (
            min(total_src_frames, int(round(req.sourceOutSec * fps)))
            if req.sourceOutSec is not None and req.sourceOutSec > (req.sourceInSec or 0.0)
            else total_src_frames
        )
        expected = max(1, end_frame - start_frame)
        job.total_frames = expected
        job.fps = round(float(fps), 3)

        if start_frame > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, start_frame)

        matte_id = uuid.uuid4().hex[:12]
        job.matte_id = matte_id
        raw_alpha = MATTING_DIR / f"{matte_id}_alpha_raw.mp4"
        raw_preview = MATTING_DIR / f"{matte_id}_preview_raw.mp4"
        final_alpha = MATTING_DIR / f"{matte_id}_alpha.mp4"
        final_preview = MATTING_DIR / f"{matte_id}_preview.mp4"

        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        alpha_writer = cv2.VideoWriter(str(raw_alpha), fourcc, fps, (width, height))
        preview_writer = cv2.VideoWriter(str(raw_preview), fourcc, fps, (width, height))

        bg_bgr = np.array(_hex_to_bgr_tuple(req.backgroundColor), dtype=np.float32)
        rec = [np.zeros([1, 1, 1, 1], dtype=np.float32)] * 4

        job.status = "processing"
        processed = 0
        while processed < expected:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            if req.mode == "quality_birefnet":
                alpha = _run_birefnet_frame(session, frame)
            else:
                alpha, rec = _run_rvm_frame(session, frame, rec)

            refined = _refine_matte(alpha, req.featherPx, req.choke)
            alpha_u8 = (refined * 255.0).astype(np.uint8)
            alpha_bgr = cv2.cvtColor(alpha_u8, cv2.COLOR_GRAY2BGR)
            alpha_writer.write(alpha_bgr)

            a3 = refined[:, :, None]
            if req.backgroundMode == "blur":
                bk = max(3, int(req.blurStrength) * 2 + 1)
                bg = cv2.GaussianBlur(frame, (bk, bk), 0).astype(np.float32)
                comp = (frame.astype(np.float32) * a3 + bg * (1.0 - a3)).astype(np.uint8)
            else:
                comp = (frame.astype(np.float32) * a3 + bg_bgr * (1.0 - a3)).astype(np.uint8)
            preview_writer.write(comp)

            processed += 1
            job.frames_processed = processed
            job.progress = round(min(0.88, 0.1 + 0.78 * (processed / expected)), 3)

        cap.release()
        cap = None
        alpha_writer.release()
        alpha_writer = None
        preview_writer.release()
        preview_writer = None

        if processed == 0:
            raise RuntimeError("No se procesó ningún fotograma.")

        job.status = "encoding"
        job.progress = 0.92
        _transcode_h264(raw_alpha, final_alpha, is_gray=True, lead_frames=start_frame)
        _transcode_h264(raw_preview, final_preview, is_gray=False)

        job.alpha_path = str(final_alpha)
        job.preview_path = str(final_preview)
        job.alpha_url = f"/api/matting/matte/{matte_id}/alpha"
        job.preview_url = f"/api/matting/matte/{matte_id}/preview"
        job.progress = 1.0
        job.status = "completed"
        job.finished_at = time.time()
    except Exception as exc:  # noqa: BLE001
        job.status = "failed"
        job.error = str(exc)
        job.finished_at = time.time()
        for tmp in (raw_alpha, raw_preview):
            if tmp and tmp.exists():
                tmp.unlink(missing_ok=True)
    finally:
        if cap is not None:
            cap.release()
        if alpha_writer is not None:
            alpha_writer.release()
        if preview_writer is not None:
            preview_writer.release()


def start_matting_job(req: MattingRequest, sync: bool = False) -> MattingJob:
    job_id = uuid.uuid4().hex[:12]
    job = MattingJob(job_id=job_id, mode=req.mode)
    with _JOBS_LOCK:
        _JOBS[job_id] = job
    if sync:
        _run_matting_job(job, req)
    else:
        t = threading.Thread(target=_run_matting_job, args=(job, req), daemon=True)
        t.start()
    return job


def _source_file(asset_id: str) -> tuple[Any, Path]:
    meta = load_asset_meta(asset_id)
    if not meta or not Path(meta.sourcePath).exists():
        raise FileNotFoundError(f"Asset no encontrado: {asset_id}")
    return meta, Path(meta.sourcePath)


def _read_image(path: Path) -> Any:
    import cv2
    import numpy as np

    # imread no abre rutas con acentos en Windows.
    image = cv2.imdecode(np.fromfile(str(path), np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise RuntimeError("No se pudo abrir la imagen.")
    return image


def _regions(req: ObjectMaskRequest) -> list[Region]:
    return [Region(r.x, r.y, r.w, r.h, r.add) for r in req.regions]


def preview_object_mask(req: ObjectMaskRequest) -> bytes:
    """Selección en el cuadro actual: PNG blanco con la máscara en la transparencia."""
    import cv2
    import numpy as np

    meta, source = _source_file(req.assetId)
    image = _read_image(source) if meta.kind == "image" else _load_frame_at_time(source, req.timeSec)
    image = _fit(image, MATTE_SIDE)
    alpha = upscale(select_object(_fit(image, WORK_SIDE), _regions(req)), image)
    if req.invert:
        alpha = 1 - alpha
    out = np.full((*alpha.shape, 4), 255, np.uint8)
    out[..., 3] = (_refine_matte(alpha, req.featherPx, req.choke) * 255).astype(np.uint8)
    return cv2.imencode(".png", out)[1].tobytes()


def _run_object_job(job: MattingJob, req: ObjectMaskRequest) -> None:
    import cv2
    import numpy as np

    raw = None
    writer = None
    try:
        meta, source = _source_file(req.assetId)
        job.provider_used = "OpenCV"
        job.status = "processing"
        matte_id = uuid.uuid4().hex[:12]
        job.matte_id = matte_id

        def finish(alpha: Any) -> Any:
            if req.invert:
                alpha = 1 - alpha
            return (_refine_matte(alpha, req.featherPx, req.choke) * 255).astype(np.uint8)

        if meta.kind == "image":
            job.total_frames = job.frames_processed = 1
            image = _fit(_read_image(source), MATTE_SIDE)
            alpha = finish(upscale(select_object(_fit(image, WORK_SIDE), _regions(req)), image))
            path = MATTING_DIR / f"{matte_id}_alpha.png"
            path.write_bytes(cv2.imencode(".png", alpha)[1].tobytes())
        else:
            cap = cv2.VideoCapture(str(source))
            fps = cap.get(cv2.CAP_PROP_FPS) or meta.fps or 30.0
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or max(1, round((meta.durationSec or 1.0) * fps))
            cap.release()
            first = min(total - 1, int(req.sourceInSec * fps + 1e-3))
            # Un cuadro más al final: la exportación puede pedir el que empieza justo en la salida.
            last = min(total, int(round((req.sourceOutSec or total / fps) * fps)) + 1)
            count = max(1, last - first)
            job.total_frames, job.fps = count, round(float(fps), 3)
            raw = MATTING_DIR / f"{matte_id}_alpha_raw.mp4"
            path = MATTING_DIR / f"{matte_id}_alpha.mp4"

            def progress(fraction: float) -> None:
                job.frames_processed = round(fraction * count)
                job.progress = round(0.75 * fraction, 3)

            seed = int(req.timeSec * fps + 1e-3)
            for n, (image, alpha) in enumerate(track_object(source, _regions(req), first, seed, count, progress)):
                if writer is None:
                    writer = cv2.VideoWriter(str(raw), cv2.VideoWriter_fourcc(*"mp4v"), fps, (image.shape[1], image.shape[0]))
                    if not writer.isOpened():
                        raise RuntimeError("No se pudo guardar el vídeo de la máscara de objeto")
                writer.write(cv2.cvtColor(finish(alpha), cv2.COLOR_GRAY2BGR))
                job.progress = round(0.75 + 0.17 * (n + 1) / count, 3)
            if writer is not None:
                writer.release()
                writer = None
            job.status = "encoding"
            _transcode_h264(raw, path, is_gray=True, lead_frames=first)

        job.alpha_path = str(path)
        job.alpha_url = f"/api/matting/matte/{matte_id}/alpha"
        job.progress = 1.0
        job.status = "completed"
    except Exception as exc:  # noqa: BLE001
        job.status = "failed"
        job.error = str(exc)
        if writer is not None:
            writer.release()
        if raw is not None:
            raw.unlink(missing_ok=True)
    finally:
        job.finished_at = time.time()


def start_object_job(req: ObjectMaskRequest, sync: bool = False) -> MattingJob:
    job = MattingJob(job_id=uuid.uuid4().hex[:12], mode="object")
    with _JOBS_LOCK:
        _JOBS[job.job_id] = job
    if sync:
        _run_object_job(job, req)
    else:
        threading.Thread(target=_run_object_job, args=(job, req), daemon=True).start()
    return job


def get_matte_file(matte_id: str, kind: Literal["alpha", "preview"]) -> Path | None:
    safe_id = "".join(c for c in matte_id if c.isalnum())
    # Las imágenes fijas guardan su máscara en PNG.
    for suffix in ("mp4", "png"):
        path = MATTING_DIR / f"{safe_id}_{kind}.{suffix}"
        if path.exists():
            return path
    return None
