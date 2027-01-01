from __future__ import annotations

import importlib.util
import mimetypes
import shutil
import uuid
from pathlib import Path
from typing import Iterator, Literal

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response, StreamingResponse

from . import __version__
from .audio_effects import active_audio, loudness, processed, processed_file
from .interop import export_edl, export_fcp7_xml, export_otio, import_fcp7_xml, import_otio, import_prproj
from .luts import get_lut_path, list_luts, save_custom_lut
from .matting import (
    get_available_matting_provider,
    get_matte_file,
    get_matting_job,
    is_rvm_model_cached,
    preview_matting_frame,
    preview_object_mask,
    start_matting_job,
    start_object_job,
)
from .media import (
    MEDIA_DIR,
    THUMB_DIR,
    WAVE_DIR,
    detect_gpu_and_encoders,
    ingest_media_file,
    load_asset_meta,
)
from .models import (
    AudioEffectsRequest,
    ExportRequest,
    ImportPathRequest,
    InteropExportRequest,
    InteropImportRequest,
    MattingPreviewFrameRequest,
    MattingRequest,
    ObjectMaskRequest,
    SilenceDetectRequest,
    SubtitleExportRequest,
    SubtitleRequest,
)
from .renderer import get_job, start_export_job
from .stabilize import camera_path
from .security import LocalAccessMiddleware, allowed_origins, exit_with_parent
from .subtitles import (
    detect_silences,
    generate_ass,
    generate_srt,
    get_subtitle_job,
    is_whisper_cuda_available,
    start_subtitle_job,
)

app = FastAPI(
    title="Tlalnestudio Media & AI Worker",
    version=__version__,
    description="Worker local para FFmpeg NVENC, thumbnails, waveforms, Whisper (Fase 4) y eliminación de fondo ONNX (Fase 5).",
)

exit_with_parent()

# El último en añadirse se ejecuta primero: el control de acceso va antes que CORS.
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(LocalAccessMiddleware)


def _module_available(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


@app.get("/health")
def health() -> dict:
    hw = detect_gpu_and_encoders()
    return {
        "status": "ok",
        "version": __version__,
        "hardware": hw,
        "capabilities": {
            "subtitlesWhisper": _module_available("faster_whisper"),
            "whisperCudaAvailable": is_whisper_cuda_available(),
            "mattingOnnx": _module_available("onnxruntime"),
            "mattingProvider": get_available_matting_provider(),
            "rvmModelCached": is_rvm_model_cached(),
            "nvenc": len(hw["nvencEncoders"]) > 0,
        },
    }


@app.post("/api/media/import")
async def import_media_upload(file: UploadFile = File(...)):
    ext = Path(file.filename or "clip.mp4").suffix.lower() or ".mp4"
    target = MEDIA_DIR / f"upload_{uuid.uuid4().hex[:10]}{ext}"
    with target.open("wb") as out:
        shutil.copyfileobj(file.file, out)
    try:
        asset = ingest_media_file(target, display_name=file.filename or target.name)
    except Exception as exc:  # noqa: BLE001
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return asset.model_dump()


@app.post("/api/media/import-path")
def import_media_from_path(req: ImportPathRequest):
    src = Path(req.path)
    if not src.exists():
        raise HTTPException(status_code=404, detail=f"Archivo no encontrado: {req.path}")
    try:
        asset = ingest_media_file(src, display_name=src.name)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return asset.model_dump()


@app.get("/api/media/thumbnail/{asset_id}")
def get_thumbnail(asset_id: str):
    path = THUMB_DIR / f"{asset_id}.png"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Miniatura no encontrada")
    return FileResponse(path, media_type="image/png")


@app.get("/api/media/waveform/{asset_id}")
def get_waveform(asset_id: str):
    path = WAVE_DIR / f"{asset_id}.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Waveform no encontrado")
    return FileResponse(path, media_type="application/json")


def _file_range_iterator(path: Path, start: int, end: int, chunk_size: int = 1024 * 256) -> Iterator[bytes]:
    with path.open("rb") as f:
        f.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            data = f.read(min(chunk_size, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data


def _serve_video_with_range(path: Path, request: Request):
    file_size = path.stat().st_size
    content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    range_header = request.headers.get("range")

    if not range_header:
        return FileResponse(path, media_type=content_type, headers={"Accept-Ranges": "bytes"})

    try:
        unit, byte_range = range_header.strip().split("=", 1)
        if unit != "bytes":
            raise ValueError("Unsupported unit")
        start_str, end_str = byte_range.split("-", 1)
        start = int(start_str) if start_str else 0
        end = int(end_str) if end_str else file_size - 1
        end = min(end, file_size - 1)
        if start > end or start < 0:
            raise ValueError("Invalid range")
    except ValueError as exc:
        raise HTTPException(status_code=416, detail="Range inválido") from exc

    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Accept-Ranges": "bytes",
        "Content-Length": str(end - start + 1),
    }
    return StreamingResponse(
        _file_range_iterator(path, start, end),
        status_code=206,
        media_type=content_type,
        headers=headers,
    )


@app.get("/api/media/stream/{asset_id}")
def stream_media(asset_id: str, request: Request):
    meta = load_asset_meta(asset_id)
    if not meta:
        raise HTTPException(status_code=404, detail="Asset no encontrado")
    path = Path(meta.sourcePath)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Archivo fuente no encontrado en disco")
    return _serve_video_with_range(path, request)


def _processed_clip(req: AudioEffectsRequest) -> Path:
    meta = load_asset_meta(req.assetId)
    path = Path(meta.sourcePath if meta and Path(meta.sourcePath).exists() else req.sourcePath)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Archivo fuente no encontrado en disco")
    try:
        return processed(path, req.startSec, max(req.startSec + 0.05, req.endSec), active_audio(req.effects))
    except RuntimeError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/audio/loudness")
def measure_clip(req: AudioEffectsRequest):
    try:
        return loudness(_processed_clip(req))
    except RuntimeError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/audio/process")
def process_audio(req: AudioEffectsRequest):
    """Procesa el audio de un clip con sus efectos. El monitor reproduce el resultado."""
    file = _processed_clip(req)
    return {"url": f"/api/audio/file/{file.stem}"}


@app.get("/api/audio/file/{key}")
def stream_processed_audio(key: str, request: Request):
    path = processed_file(key)
    if path is None:
        raise HTTPException(status_code=404, detail="Audio procesado no encontrado")
    return _serve_video_with_range(path, request)


@app.post("/api/export/render")
def render_export(req: ExportRequest, sync: bool = False):
    job = start_export_job(req, sync=sync)
    return {
        "jobId": job.job_id,
        "status": job.status,
        "progress": job.progress,
        "encoderUsed": job.encoder_used,
        "outputPath": job.output_path,
        "downloadUrl": job.download_url,
        "error": job.error,
    }


@app.get("/api/export/jobs/{job_id}")
def export_job_status(job_id: str):
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Trabajo de exportación no encontrado")
    return {
        "jobId": job.job_id,
        "status": job.status,
        "progress": job.progress,
        "encoderUsed": job.encoder_used,
        "outputPath": job.output_path,
        "downloadUrl": job.download_url,
        "error": job.error,
    }


@app.get("/api/export/download/{job_id}")
def download_export(job_id: str):
    job = get_job(job_id)
    if not job or not job.output_path:
        raise HTTPException(status_code=404, detail="Exportación no disponible")
    path = Path(job.output_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Archivo exportado no encontrado")
    kinds = {".mov": "video/quicktime", ".gif": "image/gif", ".wav": "audio/wav", ".mp3": "audio/mpeg"}
    return FileResponse(path, media_type=kinds.get(path.suffix, "video/mp4"), filename=path.name)


# --- FASE 4: Subtítulos automáticos (faster-whisper) y detección de silencios ---

def _serialize_subtitle_job(job) -> dict:
    return {
        "jobId": job.job_id,
        "status": job.status,
        "progress": job.progress,
        "deviceUsed": job.device_used,
        "computeType": job.compute_type,
        "languageDetected": job.language_detected,
        "modelSize": job.model_size,
        "cues": job.cues,
        "error": job.error,
    }


@app.post("/api/subtitles/transcribe")
def transcribe_subtitles(req: SubtitleRequest, sync: bool = False):
    if not _module_available("faster_whisper"):
        return JSONResponse(
            status_code=501,
            content={
                "status": "not_installed",
                "phase": 4,
                "message": "El motor local faster-whisper aún no está instalado.",
                "installCommand": "uv sync --directory services/media-ai-worker --extra ai-subtitles",
            },
        )
    job = start_subtitle_job(req, sync=sync)
    return _serialize_subtitle_job(job)


@app.get("/api/subtitles/jobs/{job_id}")
def subtitle_job_status(job_id: str):
    job = get_subtitle_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Trabajo de subtítulos no encontrado")
    return _serialize_subtitle_job(job)


@app.post("/api/subtitles/detect-silences")
def detect_silences_endpoint(req: SilenceDetectRequest):
    try:
        silences = detect_silences(req.assetId, req.noiseDb, req.minDurationSec)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"assetId": req.assetId, "silences": silences}


@app.post("/api/subtitles/export")
def export_subtitles_endpoint(req: SubtitleExportRequest):
    if req.format == "ass":
        content = generate_ass(req.cues, req.style, req.width, req.height)
        media_type = "text/plain; charset=utf-8"
        filename = "tlalnestudio.ass"
    else:
        content = generate_srt(req.cues)
        media_type = "application/x-subrip; charset=utf-8"
        filename = "tlalnestudio.srt"
    return PlainTextResponse(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# --- FASE 5: Eliminación de fondo sin pantalla verde (RVM / BiRefNet ONNX) ---

def _serialize_matting_job(job) -> dict:
    return {
        "jobId": job.job_id,
        "status": job.status,
        "progress": job.progress,
        "providerUsed": job.provider_used,
        "mode": job.mode,
        "matteId": job.matte_id,
        "alphaUrl": job.alpha_url,
        "previewUrl": job.preview_url,
        "framesProcessed": job.frames_processed,
        "totalFrames": job.total_frames,
        "fps": job.fps,
        "error": job.error,
    }


@app.post("/api/matting/preview-frame")
def preview_matting_frame_endpoint(req: MattingPreviewFrameRequest):
    if not _module_available("onnxruntime"):
        raise HTTPException(
            status_code=501,
            detail="onnxruntime-directml no está instalado. Ejecuta: uv sync --extra ai-matting",
        )
    try:
        png_bytes, provider = preview_matting_frame(
            asset_id=req.assetId,
            time_sec=req.timeSec,
            mode=req.mode,
            feather_px=req.featherPx,
            choke=req.choke,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return Response(content=png_bytes, media_type="image/png", headers={"X-Matting-Provider": provider})


@app.post("/api/matting/remove-bg")
def remove_background(req: MattingRequest, sync: bool = False):
    if not _module_available("onnxruntime"):
        return JSONResponse(
            status_code=501,
            content={
                "status": "not_installed",
                "phase": 5,
                "message": "El motor ONNX (RobustVideoMatting / BiRefNet) aún no está instalado.",
                "installCommand": "uv sync --directory services/media-ai-worker --extra ai-matting",
            },
        )
    job = start_matting_job(req, sync=sync)
    return _serialize_matting_job(job)


def _require_opencv() -> None:
    if not _module_available("cv2"):
        raise HTTPException(status_code=501, detail="Esta herramienta necesita OpenCV. Ejecuta uv sync --extra ai-matting")


@app.get("/api/media/stabilize/{asset_id}")
def stabilize_video(asset_id: str, start: float, end: float):
    import math
    import re

    _require_opencv()
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", asset_id) or not (0 <= start < end and math.isfinite(end)):
        raise HTTPException(status_code=422, detail="Tramo de análisis no válido")
    asset = load_asset_meta(asset_id)
    if not asset or asset.kind != "video":
        raise HTTPException(status_code=404, detail="Elige un archivo de vídeo importado")
    try:
        return camera_path(Path(asset.sourcePath), start, min(end, asset.durationSec))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/matting/object/preview")
def preview_object_endpoint(req: ObjectMaskRequest):
    _require_opencv()
    try:
        return Response(content=preview_object_mask(req), media_type="image/png")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/matting/object")
def track_object_endpoint(req: ObjectMaskRequest, sync: bool = False):
    _require_opencv()
    return _serialize_matting_job(start_object_job(req, sync=sync))


@app.get("/api/matting/jobs/{job_id}")
def matting_job_status(job_id: str):
    job = get_matting_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Trabajo de recorte IA no encontrado")
    return _serialize_matting_job(job)


@app.get("/api/matting/matte/{matte_id}/{kind}")
def stream_matte_file(matte_id: str, kind: Literal["alpha", "preview"], request: Request):
    path = get_matte_file(matte_id, kind)
    if not path:
        raise HTTPException(status_code=404, detail="Máscara alfa o preview no encontrado")
    if path.suffix == ".png":
        return FileResponse(path, media_type="image/png")
    return _serve_video_with_range(path, request)


# --- FASE 3: LUTs 3D .cube (Dialéktico + personalizados) ---

@app.get("/api/luts")
def get_luts():
    return {"luts": list_luts()}


@app.post("/api/luts/upload")
async def upload_lut(file: UploadFile = File(...)):
    content = await file.read()
    try:
        meta = save_custom_lut(file.filename or "custom.cube", content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return meta


@app.get("/api/luts/{lut_id}")
def download_lut(lut_id: str):
    path = get_lut_path(lut_id)
    if not path:
        raise HTTPException(status_code=404, detail="LUT .cube no encontrada")
    return PlainTextResponse(path.read_text(encoding="utf-8"), media_type="text/plain; charset=utf-8")


# --- FASE 6: Interoperabilidad OpenTimelineIO / Premiere Pro XML / CMX 3600 EDL ---

@app.post("/api/interop/export")
def interop_export(req: InteropExportRequest):
    if req.format == "otio":
        content = export_otio(req.project)
        ext = "otio"
        media_type = "application/json; charset=utf-8"
    elif req.format == "xml":
        content = export_fcp7_xml(req.project)
        ext = "xml"
        media_type = "application/xml; charset=utf-8"
    else:
        content = export_edl(req.project)
        ext = "edl"
        media_type = "text/plain; charset=utf-8"

    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in req.project.name).strip("_") or "tlalnestudio"
    return PlainTextResponse(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{safe}.{ext}"'},
    )


@app.post("/api/interop/import")
def interop_import(req: InteropImportRequest):
    try:
        if req.format == "xml":
            project = import_fcp7_xml(req.content, fallback_name=req.projectName or "Secuencia Premiere")
        else:
            project = import_otio(req.content, fallback_name=req.projectName or "Proyecto OTIO")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return project.model_dump()


@app.post("/api/interop/import-file")
async def interop_import_file(file: UploadFile = File(...)):
    name = file.filename or "proyecto.otio"
    raw = await file.read()
    stem = Path(name).stem
    try:
        if name.lower().endswith(".prproj") or raw[:2] == b"\x1f\x8b":
            project = import_prproj(raw, fallback_name=stem)
        else:
            text = raw.decode("utf-8", errors="ignore")
            if name.lower().endswith(".xml") or "<xmeml" in text:
                project = import_fcp7_xml(text, fallback_name=stem)
            elif "<PremiereData" in text:
                project = import_prproj(raw, fallback_name=stem)
            else:
                project = import_otio(text, fallback_name=stem)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return project.model_dump()
