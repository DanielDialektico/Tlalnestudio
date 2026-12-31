# Changelog — Tlalnestudio

Registro vivo de avances, decisiones y verificaciones de **Tlalnestudio**.

## [0.6.0-dev] · 2026-12-31

### Interfaz espejo de Adobe Premiere Pro 2027 (en estilo Dialéktico Códice Pixel)
- **Barra superior de 4 etapas estilo Premiere Pro 2027 (`TopBar.tsx`):** modos **`Importar` | `Editar` | `Color` | `Exportar`**, selector de espacio de trabajo dentro de `Editar` (`Edición`, `Audio`, `Subtítulos`, `IA Fondo`) y título de proyecto centrado.
- **Modo `Editar` reorganizado exactamente como Premiere Pro 2027 (`App.tsx`):**
  - **Fila superior:** **`Origen`** (`SourceMonitor` siempre acoplado con controles In/Out, calidad `1/2`/`Completa`, inserción `V+A`/`Solo V`/`Solo A` y cámara PNG) + **`Programa`** (`ProgramMonitor` con cámara PNG, scrubber, zoom y guías) + **`Propiedades`** (`InspectorPanel`).
  - **Fila inferior:** **`Proyecto`** (`MediaBin` reubicado abajo a la izquierda con buscador, vista Cuadrícula/Lista, slider de tamaño de miniaturas y pestaña `Plantillas`) + **Barra vertical de herramientas Premiere** (`V` Selección, `A` Seleccionar pista adelante, `R` Ampliar velocidad/Rate Stretch, `C` Cuchilla, `H` Mano, `T` Texto) + **`Cronología`** + **Medidor Stereo dB Master vertical (`0` a `-54 dB`)** fijo a la derecha.
- **Modo `Importar` (`ImportWorkspace.tsx`):** biblioteca filtrable por tipo, cuadrícula grande de tarjetas, importación nativa sin copia HTTP y panel derecho **`Importar configuración`** (secuencia + inserción automática).
- **Modo `Color`:** Monitor de Programa amplio arriba, controles Lumetri / Aleacor RGB Scope / LUTs `.cube` / Pixel Art abajo y **`ClipGrid`** a la derecha para saltar entre planos.
- **Modo `Exportar` (`ExportWorkspace.tsx`):** columnas `Destinos`, `Ajustes`, preview en vivo y resumen **`Origen` vs `Salida`** + tamaño estimado + botón nativo «Abrir carpeta del MP4».
- **Parser `.prproj` actualizado a Premiere Pro 2027 (`interop.py`):** resuelve la cadena real `VideoClipTrackItem -> SubClip(ObjectRef) -> VideoClip(ObjectRef) -> Source -> Media(ObjectURef)`, verificado con un archivo `.prproj` real de Premiere 27.0.

## [0.5.0-dev] · 2026-12-31

### Ejecutable nativo de escritorio (`Tlalnestudio.exe`), importador `.prproj` y auditoría UX Premiere
- **App nativa de escritorio Windows (`Electron 35` + `electron-builder`):**
  - Añadidos [`apps/desktop/electron/main.cjs`](../apps/desktop/electron/main.cjs), [`preload.cjs`](../apps/desktop/electron/preload.cjs), [`desktopBridge.ts`](../apps/desktop/src/services/desktopBridge.ts) y lanzador [`Abrir-Tlalnestudio.bat`](../Abrir-Tlalnestudio.bat).
  - Genera el binario independiente `apps/desktop/release/win-unpacked/Tlalnestudio.exe` sin requerir navegador web ni compilador C++ MSVC.
  - Auto-arranca y cierra en segundo plano el worker local de FFmpeg/IA (`127.0.0.1:8765`) sin ventana de consola (`windowsHide: true`).
  - Diálogos nativos de Windows (`openMediaFiles` con ingesta directa por ruta sin copia HTTP, `openProjectFile`, `saveTextFile`, `revealPath`).
  - Rutas relativas `./brand/...` en `vite.config.ts` (`base: './'`) e `index.html` para cargar fuentes e iconos pixel art desde `file://`.
- **Ingeniería inversa / importador nativo de Premiere Pro (`.prproj`):**
  - Implementado `import_prproj` en [`interop.py`](../services/media-ai-worker/src/tlalne_worker/interop.py) que descomprime proyectos `.prproj` (`gzip` + `<PremiereData>` XML, ticks `254,016,000,000 / s`) y los integra en `/api/interop/import-file` y el botón **Abrir**.
- **Correcciones derivadas de la auditoría UX real con video e imagen (`docs/AUDITORIA_UX_PREMIERE.md`):**
  - Nuevo **Monitor de Origen (`SourceMonitor.tsx`)** con puntos `In/Out` e inserción selectiva `V+A` / `Solo V` / `Solo A`.
  - **Drag & drop** desde `MediaBin` hacia cualquier pista de `TimelinePanel` con guía visual Cian `#3FE0D0`, miniaturas *filmstrip*, zoom `Ctrl + Rueda` y **menú contextual clic derecho** en clips.
  - Plantillas `G1` ahora evitan solapamiento automático, son **arrastrables y recortables** en el Timeline y **reposicionables con el mouse directo** en el Monitor de Programa.
  - **Monitor de Programa** mejorado con barra *scrubber*, zoom (`Ajustar/50%/100%/150%`) y preview en vivo `<canvas>` de **Pixel Art Dialéktico** y **LUTs `.cube`** también en imágenes (`ImageLayer`).
  - **Inspector contextual:** cambia automáticamente a `Audio` al elegir clips de audio, oculta `Velocidad/Reversa` en imágenes, corrige el objetivo de la pestaña `IA` (usa estrictamente el clip seleccionado) y organiza `FX` en acordeones colapsables.
  - **Espacios de trabajo tipo Premiere** (`Edición`, `Color`, `Audio`, `Subtítulos`, `IA Fondo`), **paneles redimensionables por arrastre** y `user-select: none` sobre la interfaz.
  - **Modal de exportación** con presets (`1080p`, `720p`, `4K`, `9:16 Reels`, `4:5 Feed`), selector de FPS, estimación de peso y botón nativo **«Abrir carpeta del MP4»**.
- Documentación añadida en [docs/AUDITORIA_UX_PREMIERE.md](AUDITORIA_UX_PREMIERE.md) y actualizados `README.md`, `docs/SETUP.md` y `docs/ARQUITECTURA.md`.

### Verificación ejecutada (v0.5.0)
- `pnpm --dir apps/desktop typecheck`: OK (0 errores).
- `pnpm --dir apps/desktop test` (`vitest run`): **16/16 pruebas PASSED** (incluye colocación sin colisiones en `G1`, inserción `In/Out` de Source Monitor y duplicación de clips).
- `pnpm --dir apps/desktop build:exe`: OK (`apps/desktop/release/win-unpacked/Tlalnestudio.exe` generado y probado en arranque real de escritorio con ventana nativa y worker saludable).
- `uv run --directory services/media-ai-worker pytest -v`: **10/10 pruebas PASSED en 5.28 s, 0 advertencias** (incluye prueba real de `.prproj` comprimido con gzip).

## [0.4.0-dev] · 2026-12-31

### Fase 6 — Interoperabilidad, plantillas Códice Pixel, atajos y laboratorio Blood
- Esquema `.tlalne` actualizado a **`v1.3.0`** (retrocompatible con v1.0–v1.2): añade `overlays: GraphicOverlay[]`.
- Implementado [`services/media-ai-worker/src/tlalne_worker/interop.py`](../services/media-ai-worker/src/tlalne_worker/interop.py) en Python puro:
  - **OpenTimelineIO (`.otio`)** export + import (preserva `Gap.1`, `Clip.2`, `ExternalReference.1`, FPS, dimensiones y velocidades).
  - **Premiere Pro / FCP7 XML (`.xml` `<xmeml version="4">`)** export + import para migrar secuencias desde Adobe Premiere Pro.
  - **CMX 3600 EDL (`.edl`)** export con timecodes `HH:MM:SS:FF` y `* FROM CLIP NAME:`.
  - Endpoints: `POST /api/interop/export`, `POST /api/interop/import`, `POST /api/interop/import-file`.
- Implementado [`services/media-ai-worker/src/tlalne_worker/overlays.py`](../services/media-ai-worker/src/tlalne_worker/overlays.py) para renderizar placas RGBA **Códice Pixel** (muesca escalonada oficial + sprites pixel art de Griseam con `INTER_NEAREST`) e integradas en `renderer.py` antes del quemado de subtítulos `.ass`.
- **Frontend (`apps/desktop`):**
  - Sub-pestaña **Plantillas** en `MediaBin.tsx` con 5 plantillas Dialéktico reutilizables (`Lower Third`, `Título Códice Pixel`, `Diálogo Griseam`, `Pestaña de capítulo`, `Cierre #Dialéktico`).
  - Pista **`G1` (Gráficos)** en `TimelinePanel.tsx`, preview en vivo en `ProgramMonitor.tsx` y editor completo en `InspectorPanel.tsx`.
  - Atajos personalizables estilo Premiere persistidos en `localStorage` (`src/store/shortcutsStore.ts` + `ShortcutsModal.tsx` + nuevo atajo **`F`** para Freeze Frame).
  - Menú **Interop...** y soporte `.otio`/`.xml` en el botón **Abrir** de `TopBar.tsx`.
- Creado laboratorio opcional aislado en [`tools/tlalne-blood/`](../tools/tlalne-blood/) (`timeline_validator.blood` con `needs { std.sys.Fs }`, `fails { ValidationError }` y pruebas con `provide { std.sys.MemFs }`).
- Documentación añadida en [docs/INTEROP_PLANTILLAS.md](INTEROP_PLANTILLAS.md).

### Verificación ejecutada (v0.4.0)
- `pnpm --dir apps/desktop typecheck`: OK (0 errores).
- `pnpm --dir apps/desktop test` (`vitest run`): **15/15 pruebas PASSED** (`shortcutsStore.test.ts` 2/2 + `keyframes.test.ts` 4/4 + `editorStore.test.ts` 9/9).
- `pnpm --dir apps/desktop build`: OK (`dist/` en 474 ms).
- `uv run --directory services/media-ai-worker pytest -v -s`: **10/10 pruebas PASSED en 5.28 s**:
  - Roundtrip `.otio` (con `Gap.1` preservado), roundtrip Premiere Pro `.xml` y `.edl` CMX 3600: OK.
  - Exportación real FFmpeg NVENC con plantillas Códice Pixel (`lower-third` + `rpg-dialog` con sprite de **Mmerf**): **`encoderUsed=h264_nvenc`**, MP4 válido verificado con `ffprobe`.
  - Fases 1–5 (worker, LUTs, FX/Pixel Art/audio LUFS, Whisper `cuda/float16`, RVM `DmlExecutionProvider` + `alphamerge`): OK.

## [0.3.0-dev] · 2026-12-31

### Fase 2 — Keyframes Bézier, transiciones y control de tiempo
- Esquema `.tlalne` actualizado a **`v1.2.0`** (retrocompatible con proyectos v1.0/v1.1) en `models.py` y `project.ts`.
- Creado motor de animación [`apps/desktop/src/engine/keyframes.ts`](../apps/desktop/src/engine/keyframes.ts) con solver `cubic-bezier` (Newton-Raphson), interpolación `linear`/`hold`/`ease-in`/`ease-out`/`ease-in-out`/`cubic-bezier` y 5 presets rápidos (`fade-in-out`, `zoom-in-smooth`, `slide-up-in`, `pop-in`, `camera-shake`).
- Añadidas transiciones de entrada/salida (`cross-dissolve`, `dip-to-black`, `wipe-left`, `wipe-right`, `slide-left`, `zoom-in`, `pixelize`, `glitch`) con preview en `ProgramMonitor.tsx`, cuñas visuales en `TimelinePanel.tsx` y compilación FFmpeg (`fade` / `overlay` deslizante) en `renderer.py`.
- Añadidos **reversa** (`reverse` / `areverse`, insignia `REV`) y **cuadro congelado** (`freezeFrameSec` vía `tpad=stop_mode=clone`, botón **Congelar**, insignia `FRZ`).
- Añadidos botones de keyframe `◆` y gráfica SVG reactiva de curva Bézier en el Inspector + rombos Oro Moneda (`◆`) sobre el clip en el timeline.

### Fase 3 — Color tipo Lumetri, LUTs `.cube`, Pixel Art Dialéktico y Mezclador de Audio
- Creado [`services/media-ai-worker/src/tlalne_worker/luts.py`](../services/media-ai-worker/src/tlalne_worker/luts.py) con **3 LUTs `.cube` (17×17×17) de Dialéktico** generadas automáticamente (`dialektico_noche`, `dialektico_pergamino`, `dialektico_cine_rojo`) y endpoints `/api/luts`, `/api/luts/upload`, `/api/luts/{lut_id}`.
- Creado parser/aplicador cliente [`apps/desktop/src/engine/cubeLut.ts`](../apps/desktop/src/engine/cubeLut.ts).
- Ampliado `renderer.py` y `ProgramMonitor.tsx` con:
  - Color tipo Lumetri (`eq`, `colorbalance`, `lut3d`).
  - **Shader Pixel Art Dialéktico** (`scale` `neighbor` a 360px + cuantización de paleta con `lutrgb` y preview en `<canvas>` pixelado).
  - Efectos `gblur`, `unsharp`, `vignette`, `rgbashift`, `chromakey`, `crop`, `rotate` y `blendMode`.
  - Cadena de audio: **EQ 3 bandas** (`equalizer` 100/1000/8000 Hz), **compresor** (`acompressor`), **reducción de ruido de voz** (`afftdn`), fundidos `qsin`/`exp`/`tri` (`afade`) y **normalización EBU R128 (`loudnorm` `-14 LUFS`)** en el bus Master.
- Reorganizado `InspectorPanel.tsx` en 5 pestañas (`FX`, `Color` con tarjeta **Aleacor · Scope RGB**, `Audio` con mezclador y vúmetros pixel art, `Subs`, `IA`).
- Documentación añadida en [docs/EFECTOS_COLOR_AUDIO.md](EFECTOS_COLOR_AUDIO.md).

### Verificación ejecutada (v0.3.0)
- `pnpm --dir apps/desktop typecheck`: OK (0 errores).
- `pnpm --dir apps/desktop test` (`vitest run`): **12/12 pruebas PASSED** (`keyframes.test.ts` 4/4 + `editorStore.test.ts` 8/8).
- `pnpm --dir apps/desktop build`: OK (`dist/` en 478 ms).
- `uv run --directory services/media-ai-worker pytest -v -s`: **8/8 pruebas PASSED en 4.65 s**:
  - LUTs `.cube` integradas + subida personalizada: OK.
  - Exportación completa con keyframes, transiciones, LUT `.cube`, Lumetri, Pixel Art 360px, reversa, freeze frame, EQ 3 bandas, compresor, `afftdn`, `afade` y `loudnorm -14 LUFS`: **`encoderUsed=h264_nvenc`**, MP4 válido verificado con `ffprobe`.
  - Fases 4 (Whisper `cuda/float16` + `.ass` burn) y 5 (`DmlExecutionProvider` + `alphamerge`): OK.

## [0.2.0-dev] · 2026-12-31

### Fase 4 — Subtítulos automáticos (`faster-whisper`) y corte de silencios
- Configurado `services/media-ai-worker/pyproject.toml` (`v0.2.0`) con extras `ai-subtitles`, `ai-matting`, `ai` y **`[tool.uv] exclude-dependencies = ["onnxruntime"]`** para proteger `onnxruntime-directml`.
- Implementado `services/media-ai-worker/src/tlalne_worker/subtitles.py`:
  - Carga segura de `WhisperModel` con protección para **RTX 5060 (Blackwell `sm_120`)**: usa `device="cuda", compute_type="float16"` y fallback automático a `cpu/int8`.
  - Lectura directa de WAV `16 kHz mono` a `numpy.float32` vía stdlib `wave`, resolviendo incompatibilidad de `faster-whisper 1.2.1` con **PyAV 19+** (`open() got an unexpected keyword argument 'metadata_errors'`).
  - Agrupación inteligente de palabras (`maxWordsPerCue` y pausas `> 0.65 s`) conservando `words` con timestamps por palabra y probabilidad.
  - Detección de silencios con FFmpeg `silencedetect` (`/api/subtitles/detect-silences`).
  - Exportación `.srt` y `.ass` (`/api/subtitles/export`) con 3 presets Dialéktico: `dialektico-classic`, `dialektico-karaoke` (tags `\kf` con `#3FE0D0`/`#E8B04B`/`#FF66CC`/`#5CCB5F`) y `dialektico-pixel`.
  - Parser `.srt` tanto en backend como en frontend (`parseSrtClient`).
- Integrado quemado real de subtítulos `.ass` en `renderer.py` (con escapado de rutas Windows `C\:/...`) y casilla **«Quemar subtítulos en el video (.ass)»** en `ExportModal.tsx`.
- Actualizado `InspectorPanel.tsx` (pestaña **Subtítulos**) con selector de modelo/idioma, barra de progreso en vivo, estilo Dialéktico, exportar/importar `.srt/.ass`, corte automático de silencios con Undo/Redo y lista editable sincronizada con el cabezal.
- Actualizado `ProgramMonitor.tsx` para previsualizar subtítulos con los 3 presets Dialéktico y resaltado karaoke palabra por palabra en tiempo real.

### Fase 5 — Eliminación de fondo sin pantalla verde (`ONNX DirectML`)
- Implementado `services/media-ai-worker/src/tlalne_worker/matting.py`:
  - Descarga y caché local en `services/media-ai-worker/models/` (excluido de Git) de **`rvm_mobilenetv3_fp32.onnx`** (modo rápido recurrente sin parpadeo temporal) y soporte bajo demanda para **`onnx-community/BiRefNet_lite-ONNX`** (modo alta precisión).
  - Sesión ONNX ejecutándose con **`DmlExecutionProvider`** (DirectX 12 en RTX 5060) y fallback a `CPUExecutionProvider`.
  - Refinamiento de bordes estilo Premiere (`choke` erosión/dilatación + `featherPx` blur gaussiano).
  - Endpoint `POST /api/matting/preview-frame` que devuelve PNG **RGBA de 4 canales** sobre cuadrícula transparente en el Inspector.
  - Procesamiento completo `POST /api/matting/remove-bg` que cachea `{matte_id}_alpha.mp4` y `{matte_id}_preview.mp4` y los sirve con HTTP Range `206` en `/api/matting/matte/{matte_id}/{alpha|preview}`.
- Integrado `alphamerge` + modos `transparent` / `blur` / `color` en `renderer.py` para componer el sujeto recortado sobre la pista inferior (`V1`) y exportar con **`h264_nvenc`**.
- Actualizado `ProgramMonitor.tsx` con `MattedVideoLayer` (`<canvas>` 2D sincronizando video RGB + alfa en tiempo real) e insignia **Rosa Mmerf `IA`** en `TimelinePanel.tsx`.
- Añadida documentación técnica completa en [docs/IA_PIPELINE.md](IA_PIPELINE.md).

### Verificación ejecutada (v0.2.0)
- `uv sync --directory services/media-ai-worker --extra dev --extra ai-subtitles --extra ai-matting`: OK (`onnxruntime-directml 1.24.4`, `faster-whisper 1.2.1`, `ctranslate2 4.9.5`, `opencv-python-headless 5.1.0.95`, `numpy 2.6.0`; sin conflicto de `onnxruntime` CPU).
- `uv run --directory services/media-ai-worker pytest -v -s`: **6/6 pruebas PASSED en 3.88 s**:
  - `RobustVideoMatting` preview RGBA + video completo: **`provider=DmlExecutionProvider`**, **9 cuadros**, streaming HTTP Range `206` OK.
  - Exportación multi-pista `alphamerge` (V1 fondo `#730303` + V2 sujeto): **`encoderUsed=h264_nvenc`**.
  - `faster-whisper` (`tiny` sobre audio sintético): **`deviceUsed=cuda`, `computeType=float16`**.
  - Exportación con subtítulos `.ass` karaoke quemados: **`encoderUsed=h264_nvenc`**.
  - Presets `.srt/.ass`, parser SRT y `silencedetect`: OK.
- `pnpm --dir apps/desktop typecheck`: OK (0 errores).
- `pnpm --dir apps/desktop test` (`vitest run`): **7/7 pruebas PASSED** (incluye importación SRT, estilos, `cutSilencesFromClip` con Undo/Redo y `updateClipMatting`).
- `pnpm --dir apps/desktop build`: OK (`dist/` generado en 448 ms).

## [0.1.0-dev] · 2026-12-31

### Fase 0 — Toolchain, identidad y repositorio público
- Creado repositorio público en GitHub: `https://github.com/DanielDialektico/Tlalnestudio`.
- Inicializado Git local en la rama `main` con `.gitignore` estricto (excluye secretos, tokens, cachés, modelos ONNX/PT y videos locales) y licencia MIT.
- Redactada documentación fundacional: `README.md`, `docs/ARQUITECTURA.md` (con evaluación de **Blood** y repos open source), `docs/IDENTIDAD.md` y `docs/SETUP.md`.
- Instalado toolchain en espacio de usuario (sin requerir Administrador):
  - **Node.js `v26.15.1`** y **`pnpm 12.31.0`** en `%LOCALAPPDATA%\Programs\nodejs`.
  - **FFmpeg `N-131233-gbb18a56c46-20261231`** (build GPL de `BtbN/FFmpeg-Builds`) en `%LOCALAPPDATA%\Programs\ffmpeg\bin` con soporte **NVENC** (`av1_nvenc`, `h264_nvenc`, `hevc_nvenc`).
  - **Rust `rustc 1.101.0` / `cargo 1.101.0`** (`stable-x86_64-pc-windows-msvc`). *(Pendiente: Visual Studio Build Tools C++ con privilegios Admin para enlazar el `.exe` de Tauri 2).*
- Importados recursos oficiales de **Dialéktico Edición 1.5** (`paleta.json`, isotipo «IA en escalón», firmas, fuentes `Rubik` y `Determination Mono Web`, iconos pixel art y personajes de Griseam) a `apps/desktop/public/brand/` e iconos del bundle a `apps/desktop/src-tauri/icons/`.

### Fase 1 — Editor núcleo estilo Premiere Pro + Worker FFmpeg NVENC
- **Frontend (`apps/desktop`):**
  - Tema Códice Pixel (`src/styles/dialektico-theme.css`) con tokens oficiales, geometría de muesca escalonada `4px/8px`, foco WCAG AA e iconografía `image-rendering: pixelated`.
  - Esquema `.tlalne` inspirado en OpenTimelineIO (`src/types/project.ts`).
  - Store Zustand con historial Undo/Redo (`src/store/editorStore.ts`): importación, clips vinculados V+A, arrastre, *snapping*, *trim* izquierdo/derecho, cuchilla (`C` / `Ctrl+K`), desvinculación audio/video (`Ctrl+L`), borrado *ripple* (`Shift+Del`), gestión de pistas y serialización `.tlalne`.
  - Componentes UI: `TopBar`, `MediaBin` (con estado vacío de **Mmerf**), `ProgramMonitor` (preview multi-capa, timecode, `J/K/L`, guías de zona segura Dialéktico), `InspectorPanel` (Movimiento, Color básico, Audio, Velocidad y contratos de Subtítulos / IA Fondo), `TimelinePanel` (waveforms SVG, cabezal `#B90101`, zoom) y `ExportModal` (con **Kagnadi**).
  - Atajos de teclado globales estilo Premiere (`src/hooks/useShortcuts.ts`).
- **Worker local Media & IA (`services/media-ai-worker`):**
  - FastAPI + Uvicorn en `http://127.0.0.1:8765`, gestionado con `uv` sobre Python 3.14.10.
  - Endpoints verificados: `/health` (detecta **NVIDIA GeForce RTX 5060 · 8151 MB**, `av1_nvenc`, `h264_nvenc`, `hevc_nvenc`), `/api/media/import` y `/api/media/import-path` (`ffprobe` + thumbnail PNG + waveform JSON), `/api/media/stream/{id}` (HTTP Range `206`), `/api/export/render` (`filter_complex` multi-pista con audio desvinculado/desfasado y exportación `h264_nvenc` con fallback automático a `libx264`).
  - Corregido posible deadlock de pipe en `subprocess.Popen` colocando `-nostats -progress pipe:1` antes de los inputs/salida y drenando `stderr` en un hilo dedicado.
  - Contratos de IA listos (`501` limpio con comando de instalación `uv`): `/api/subtitles/transcribe` (Fase 4) y `/api/matting/remove-bg` (Fase 5).
- **Shell Tauri 2 (`apps/desktop/src-tauri`):**
  - Configurado proyecto Tauri 2 (`Cargo.toml`, `tauri.conf.json`, `build.rs`, `src/main.rs`, `src/lib.rs`, `capabilities/default.json` e iconos Dialéktico).
- **Script unificado:** `scripts/dev.ps1` para iniciar worker + frontend (o `-Tauri`) en un solo comando.

### Verificación ejecutada
- `pnpm --dir apps/desktop install`: OK (pnpm v12.31.0, `allowBuilds: esbuild`).
- `pnpm --dir apps/desktop typecheck` (`tsc --noEmit`): OK (0 errores).
- `pnpm --dir apps/desktop test` (`vitest run`): **5/5 pruebas PASSED**.
- `pnpm --dir apps/desktop build` (`vite build`): OK (`dist/` generado en 424 ms).
- `uv run --directory services/media-ai-worker pytest -v`: **3/3 pruebas PASSED en 1.07 s** (generación sintética, `ffprobe`, thumbnail PNG, waveform JSON, HTTP Range `206`, exportación multi-pista con audio desfasado y contratos de IA).
- Verificación directa de encoder GPU: `STATUS: completed`, **`ENCODER: h264_nvenc`** en **NVIDIA GeForce RTX 5060**.
- `cargo check`: pendiente de instalar **Visual Studio Build Tools (C++)** con privilegios de Administrador (ver `docs/SETUP.md`).
