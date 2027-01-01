# Guía de instalación, ejecutable nativo y desarrollo (`Tlalnestudio`)

## 1. Abrir el ejecutable nativo de escritorio (recomendado)

No necesitas abrir navegador web ni consolas de PowerShell:

1. Haz doble clic en **`Abrir-Tlalnestudio.bat`** en la raíz del proyecto, o ejecuta directamente:
   ```text
   apps\desktop\release\win-unpacked\Tlalnestudio.exe
   ```
2. Al iniciar, `Tlalnestudio.exe` levanta automáticamente el worker local de FFmpeg/IA en segundo plano (`127.0.0.1`, en un puerto libre y con una clave por inicio) sin mostrar consola, y lo cierra al salir de la aplicación.

---

## 2. Requisitos para compilar o desarrollar

| Herramienta | Uso | Instalación recomendada en Windows (sin Admin) |
| --- | --- | --- |
| **Node.js LTS + pnpm** | Frontend React/TS/Vite y empaquetado Electron `.exe` | Portable en `%LOCALAPPDATA%\Programs\nodejs` |
| **Python 3.12+ / 3.14 + `uv`** | Worker Media & IA (`FastAPI`) | `winget install astral-sh.uv` |
| **FFmpeg + ffprobe (con NVENC)** | Ingesta, thumbnails, waveforms y exportación GPU | Portable BtbN GPL en `%LOCALAPPDATA%\Programs\ffmpeg\bin` |
| **Rust (`rustup`) + VS Build Tools (opcional)** | Solo si deseas compilar el shell alternativo Tauri 2 | Opcional; `Tlalnestudio.exe` (Electron) **no** requiere compilador C++ ni permisos de Administrador |

---

## 3. Recompilar el ejecutable `Tlalnestudio.exe`

```powershell
# 1. Instalar dependencias del frontend y Electron
pnpm --dir apps/desktop install

# 2. Sincronizar dependencias del worker Python (incluye Whisper CUDA + RVM DirectML)
uv sync --directory services/media-ai-worker --extra dev --extra ai-subtitles --extra ai-matting

# 3. Generar el ejecutable nativo en apps/desktop/release/win-unpacked/Tlalnestudio.exe
pnpm --dir apps/desktop build:exe
```

> **Nota sobre PowerShell ExecutionPolicy:** si alguna vez ejecutas `scripts/dev.ps1` en modo desarrollo y Windows bloquea scripts `.ps1`, usa:
> `powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1`

---

## 4. Modo desarrollo (con Hot Reload en ventana Electron)

```powershell
# Terminal 1: worker + Vite dev server
powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1

# Terminal 2: abrir ventana de escritorio Electron apuntando al dev server
pnpm --dir apps/desktop desktop:dev
```

---

## 5. Pruebas automatizadas

```powershell
# Frontend (typecheck + Vitest + build de producción)
pnpm --dir apps/desktop typecheck
pnpm --dir apps/desktop test
pnpm --dir apps/desktop build

# Worker Python (FFmpeg NVENC, LUTs, Pixel Art, Whisper CUDA, RVM DirectML, .otio/.xml/.prproj/.edl)
uv run --directory services/media-ai-worker pytest -v
```

---

## 6. Módulos de IA locales (Fases 4 y 5)

El worker incluye los extras `ai-subtitles` (`faster-whisper`) y `ai-matting` (`onnxruntime-directml`, `opencv-python-headless`, `numpy`) con `exclude-dependencies = ["onnxruntime"]` en `pyproject.toml` para evitar que el paquete CPU de `onnxruntime` sobrescriba a `onnxruntime-directml`:

- **Subtítulos (Fase 4):** `faster-whisper` usa **`cuda` + `float16`** en RTX 5060 (evita el error `CUBLAS_STATUS_NOT_SUPPORTED` de `int8` en Blackwell `sm_120`) y cae automáticamente a `cpu / int8` si no hay CUDA disponible.
- **Eliminación de fondo (Fase 5):** `onnxruntime-directml` usa **`DmlExecutionProvider`** (DirectX 12) sin requerir CUDA Toolkit. El modelo `rvm_mobilenetv3_fp32.onnx` (~14.5 MB) se descarga automáticamente la primera vez a `services/media-ai-worker/models/` (ignorado por Git). `BiRefNet Lite` se descarga bajo demanda desde Hugging Face solo al elegir el modo `quality_birefnet`.
