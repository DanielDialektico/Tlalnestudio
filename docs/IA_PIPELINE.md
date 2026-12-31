# Pipeline de IA local — Fases 4 y 5 (`Tlalnestudio`)

Tlalnestudio ejecuta tanto la **generación automática de subtítulos** como la **eliminación de fondo sin pantalla verde** 100% en local sobre la GPU del equipo, sin subir videos a la nube ni requerir suscripciones.

Hardware y entorno verificados en producción local:
- **GPU:** NVIDIA GeForce RTX 5060 (8 GB VRAM, arquitectura Blackwell `sm_120`).
- **Python / gestor:** Python `3.14.10` con `uv 0.13.7`.
- **FFmpeg:** `N-131233-gbb18a56c46-20261231` con `av1_nvenc`, `h264_nvenc`, `hevc_nvenc`.

---

## 1. Fase 4 — Subtítulos automáticos (`faster-whisper`) y corte de silencios

Implementación: [`services/media-ai-worker/src/tlalne_worker/subtitles.py`](../services/media-ai-worker/src/tlalne_worker/subtitles.py).

### Stack y optimización para RTX 50-series (Blackwell)
- Motor: **`faster-whisper 1.2.1`** sobre **`ctranslate2 4.9.5`**.
- **Verificado en RTX 5060:** ejecuta en **`device="cuda", compute_type="float16"`**.
- *Por qué `float16` en lugar de `int8`:* en GPUs Blackwell (`sm_120`), cuantizaciones `int8` pueden disparar `CUBLAS_STATUS_NOT_SUPPORTED` en kernels de CTranslate2. Tlalnestudio fuerza `float16` en CUDA y hace *fallback* automático a `cpu / int8` si falta alguna biblioteca CUDA en otro equipo.
- *Compatibilidad PyAV 19+ / Python 3.14:* el worker extrae el audio con FFmpeg a WAV `16 kHz mono s16le`, lo carga como arreglo `numpy.float32` normalizado (`[-1, 1]`) con el módulo estándar `wave` y se lo entrega directamente a `model.transcribe(...)`, evitando la llamada interna de `faster-whisper` a `av.open(..., metadata_errors=...)`.

### Flujo completo
1. **Transcripción (`POST /api/subtitles/transcribe`):**
   - Modelos seleccionables desde la UI: `tiny`, `base`, `small`, `medium`, `large-v3-turbo`.
   - Idioma: `es`, `en` o `auto`.
   - Extrae timestamps por palabra (`word_timestamps=True`) y filtro de voz (`vad_filter=True`).
   - Reagrupa palabras en bloques legibles según `maxWordsPerCue` (por defecto `6`) y pausas naturales (`> 0.65 s`).
2. **Presets de estilo Dialéktico (`.ass` + preview en vivo):**
   - **`dialektico-classic`:** tipografía `Rubik`, caja oscura Noche (`#0F0912`), borde limpio.
   - **`dialektico-karaoke`:** etiquetas `\kf` por palabra usando `cue.words`, resaltando la palabra hablada en **Cian Arcano (`#3FE0D0`)**, **Oro Moneda (`#E8B04B`)**, **Rosa Mmerf (`#FF66CC`)** o **Verde Poción (`#5CCB5F`)**.
   - **`dialektico-pixel`:** estilo monoespaciado de alto contraste.
3. **Importar / exportar:**
   - Exportación desde el worker (`POST /api/subtitles/export`) en `.srt` y `.ass`.
   - Importación directa de `.srt` desde el panel Subtítulos del frontend.
4. **Quemado en exportación FFmpeg NVENC:**
   - Al activar **«Quemar subtítulos en el video (.ass)»** en el modal de exportación, `renderer.py` genera un `.ass` temporal con las dimensiones exactas de salida, escapa la ruta Windows (`C\:/...`) y aplica `[v]ass=filename='...'[v_sub]` antes de `h264_nvenc`.
5. **Detección y corte automático de silencios (`POST /api/subtitles/detect-silences`):**
   - Usa FFmpeg `silencedetect=noise=-35.0dB:d=0.45` y devuelve intervalos `{ startSec, endSec, durationSec }`.
   - En el timeline (`cutSilencesFromClip`), divide el clip (y su audio vinculado) en los segmentos hablados y cierra los huecos en *ripple* con soporte completo de Undo/Redo.

---

## 2. Fase 5 — Eliminación de fondo sin pantalla verde (`ONNX DirectML`)

Implementación: [`services/media-ai-worker/src/tlalne_worker/matting.py`](../services/media-ai-worker/src/tlalne_worker/matting.py).

### Stack sin conflictos en Windows
- Motor: **`onnxruntime-directml 1.24.4`** + `opencv-python-headless 5.1.0.95` + `numpy 2.6.0`.
- **Verificado en RTX 5060:** proveedor activo **`DmlExecutionProvider`** (aceleración GPU vía DirectX 12 sin requerir CUDA Toolkit del sistema).
- *Conflicto crítico resuelto en `pyproject.toml`:* `faster-whisper` declara `onnxruntime` (solo CPU) como dependencia, lo que sobrescribe `onnxruntime-directml`. Se agregó:
  ```toml
  [tool.uv]
  exclude-dependencies = ["onnxruntime"]
  ```
  garantizando que `DmlExecutionProvider` sea siempre el proveedor activo.

### Modelos soportados (cacheados en `services/media-ai-worker/models/`, fuera de Git)
| Modo | Modelo | Fuente | Uso recomendado |
| --- | --- | --- | --- |
| `fast_rvm` | **RobustVideoMatting (`rvm_mobilenetv3_fp32.onnx`)** | GitHub Releases `PeterL1n/RobustVideoMatting` v1.0.0 | Video humano con memoria recurrente (`r1..r4`) sin parpadeo temporal y alta velocidad |
| `quality_birefnet` | **BiRefNet Lite (`onnx/model.onnx`)** | Hugging Face `onnx-community/BiRefNet_lite-ONNX` | Bordes finos complejos (cabello, lentes, objetos generales) — descarga bajo demanda |

### Refinamiento y composición
1. **Refinamiento de borde estilo Premiere (`_refine_matte`):**
   - `choke` (`-1.0..1.0`): erosión/dilatación elíptica para expandir o contraer la máscara.
   - `featherPx` (`0..20`): desenfoque gaussiano suave sobre el borde alfa.
2. **Vista previa instantánea (`POST /api/matting/preview-frame`):**
   - Procesa el fotograma bajo el cabezal y devuelve PNG **RGBA de 4 canales** sobre cuadrícula de ajedrez transparente en el Inspector.
3. **Procesamiento de clip completo (`POST /api/matting/remove-bg`):**
   - Genera y cachea en `cache/matting/` dos videos H.264: `{matte_id}_alpha.mp4` (máscara alfa en escala de grises) y `{matte_id}_preview.mp4`.
   - Expone streaming HTTP Range `206` en `/api/matting/matte/{matte_id}/alpha` y `/preview`.
4. **Preview en vivo en `ProgramMonitor.tsx`:**
   - `MattedVideoLayer` sincroniza el video RGB y el video alfa en un `<canvas>` 2D y aplica transparencia real en tiempo de reproducción para ver cualquier clip ubicado en la pista inferior (`V1`), o modo `blur` / `color` sólido.
5. **Exportación final FFmpeg NVENC (`renderer.py`):**
   - Conecta `{matte_id}_alpha.mp4` como input extra, lo sincroniza (`trim`, `setpts`, `scale`, `format=gray`) y ejecuta **`alphamerge`** antes del `overlay` sobre la capa inferior, codificado con **`h264_nvenc`**.

---

## 3. Referencia rápida de endpoints IA

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/health` | Estado de GPU, NVENC, Whisper CUDA, `mattingProvider` y caché RVM |
| `POST` | `/api/subtitles/transcribe` | Inicia job de transcripción Whisper (`?sync=true` disponible) |
| `GET` | `/api/subtitles/jobs/{job_id}` | Progreso, `deviceUsed`, idioma detectado y `cues` con `words` |
| `POST` | `/api/subtitles/detect-silences` | Detecta intervalos de silencio con FFmpeg `silencedetect` |
| `POST` | `/api/subtitles/export` | Devuelve subtítulos en `.srt` o `.ass` (presets Dialéktico) |
| `POST` | `/api/matting/preview-frame` | Devuelve PNG RGBA transparente de 1 fotograma |
| `POST` | `/api/matting/remove-bg` | Procesa el clip y genera caché `_alpha.mp4` y `_preview.mp4` |
| `GET` | `/api/matting/jobs/{job_id}` | Progreso, `providerUsed`, `framesProcessed`, `matteId` y URLs |
| `GET` | `/api/matting/matte/{matte_id}/{alpha\|preview}` | Streaming HTTP Range `206` del matte o preview |
