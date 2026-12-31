# Changelog — Tlalnestudio

Registro vivo de avances, decisiones y verificaciones de **Tlalnestudio**.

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
