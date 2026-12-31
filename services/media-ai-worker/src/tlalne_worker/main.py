from __future__ import annotations

import importlib.util
import mimetypes
import shutil
import uuid
from pathlib import Path
from typing import Iterator

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

from . import __version__
from .media import (
    MEDIA_DIR,
    THUMB_DIR,
    WAVE_DIR,
    detect_gpu_and_encoders,
    ingest_media_file,
    load_asset_meta,
)
from .models import ExportRequest, ImportPathRequest, MattingRequest, SubtitleRequest
from .renderer import get_job, start_export_job

app = FastAPI(
    title="Tlalnestudio Media & AI Worker",
    version=__version__,
    description="Worker local para FFmpeg NVENC, thumbnails, waveforms, Whisper y eliminación de fondo.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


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
            "mattingOnnx": _module_available("onnxruntime"),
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


@app.get("/api/media/stream/{asset_id}")
def stream_media(asset_id: str, request: Request):
    meta = load_asset_meta(asset_id)
    if not meta:
        raise HTTPException(status_code=404, detail="Asset no encontrado")
    path = Path(meta.sourcePath)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Archivo fuente no encontrado en disco")

    file_size = path.stat().st_size
    content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    range_header = request.headers.get("range")

    if not range_header:
        return FileResponse(path, media_type=content_type, headers={"Accept-Ranges": "bytes"})

    # Parse Range: bytes=start-end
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
    return FileResponse(path, media_type="video/mp4", filename=path.name)


@app.post("/api/subtitles/transcribe")
def transcribe_subtitles(req: SubtitleRequest):
    if not _module_available("faster_whisper"):
        return JSONResponse(
            status_code=501,
            content={
                "status": "not_installed",
                "phase": 4,
                "message": "El motor local faster-whisper aún no está instalado (Fase 4).",
                "installCommand": "uv sync --directory services/media-ai-worker --extra ai-subtitles",
                "request": req.model_dump(),
            },
        )
    return JSONResponse(
        status_code=501,
        content={
            "status": "pending_implementation",
            "phase": 4,
            "message": "Dependencia detectada. El pipeline de transcripción con timestamps por palabra se activa en Fase 4.",
        },
    )


@app.post("/api/matting/remove-bg")
def remove_background(req: MattingRequest):
    if not _module_available("onnxruntime"):
        return JSONResponse(
            status_code=501,
            content={
                "status": "not_installed",
                "phase": 5,
                "message": "El motor ONNX (RobustVideoMatting / BiRefNet) aún no está instalado (Fase 5).",
                "installCommand": "uv sync --directory services/media-ai-worker --extra ai-matting",
                "request": req.model_dump(),
            },
        )
    return JSONResponse(
        status_code=501,
        content={
            "status": "pending_implementation",
            "phase": 5,
            "message": "Dependencia ONNX detectada. La caché de canal alfa se activa en Fase 5.",
        },
    )
