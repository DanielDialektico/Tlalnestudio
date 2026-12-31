# Guía de instalación y arranque local (`Tlalnestudio`)

## Requisitos

| Herramienta | Uso | Instalación recomendada en Windows (sin Admin) |
| --- | --- | --- |
| **Node.js LTS + pnpm** | Frontend React/TypeScript/Vite | Portable en `%LOCALAPPDATA%\Programs\nodejs` |
| **Python 3.12+ / 3.14 + `uv`** | Worker Media & IA (`FastAPI`) | `winget install astral-sh.uv` |
| **FFmpeg + ffprobe (con NVENC)** | Ingesta, thumbnails, waveforms y exportación GPU | Portable Gyan essentials en `%LOCALAPPDATA%\Programs\ffmpeg\bin` |
| **Rust (`rustup`)** | Shell de escritorio **Tauri 2** | `https://win.rustup.rs/x86_64` |
| **Visual Studio Build Tools (C++ + Windows SDK)** | Solo necesario para compilar el ejecutable nativo `.exe` de Tauri 2 en Windows MSVC | Requiere permisos de Administrador: `winget install Microsoft.VisualStudio.2022.BuildTools --override "--quiet --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"` |

## Arranque rápido (Frontend + Worker)

```powershell
# 1. Instalar dependencias del frontend
pnpm --dir apps/desktop install

# 2. Sincronizar dependencias del worker Python
uv sync --directory services/media-ai-worker --extra dev

# 3. Arrancar ambos servicios juntos
.\scripts\dev.ps1
```

Abre <http://localhost:1420>. El worker local responde en <http://127.0.0.1:8765/health>.

## Arranque en modo nativo Tauri 2 (requiere VS Build Tools C++)

```powershell
.\scripts\dev.ps1 -Tauri
```

## Pruebas automatizadas

```powershell
# Frontend (typecheck + Vitest + build de producción)
pnpm --dir apps/desktop typecheck
pnpm --dir apps/desktop test
pnpm --dir apps/desktop build

# Worker Python (incluye generación sintética, ffprobe, waveform y exportación real FFmpeg)
uv run --directory services/media-ai-worker pytest
```

## Módulos de IA locales (Fases 4 y 5)

El worker incluye los extras `ai-subtitles` (`faster-whisper`) y `ai-matting` (`onnxruntime-directml`, `opencv-python-headless`, `numpy`) con `exclude-dependencies = ["onnxruntime"]` en `pyproject.toml` para evitar que el paquete CPU de `onnxruntime` sobrescriba a `onnxruntime-directml`:

```powershell
# Sincronizar entorno completo (dev + subtítulos Whisper + recorte IA DirectML)
uv sync --directory services/media-ai-worker --extra dev --extra ai-subtitles --extra ai-matting
```

- **Subtítulos (Fase 4):** `faster-whisper` usa **`cuda` + `float16`** en RTX 5060 (evita el error `CUBLAS_STATUS_NOT_SUPPORTED` de `int8` en Blackwell `sm_120`) y cae automáticamente a `cpu / int8` si no hay CUDA disponible.
- **Eliminación de fondo (Fase 5):** `onnxruntime-directml` usa **`DmlExecutionProvider`** (DirectX 12) sin requerir CUDA Toolkit. El modelo `rvm_mobilenetv3_fp32.onnx` (~14.5 MB) se descarga automáticamente la primera vez a `services/media-ai-worker/models/` (ignorado por Git). `BiRefNet Lite` se descarga bajo demanda desde Hugging Face solo al elegir el modo `quality_birefnet`.
