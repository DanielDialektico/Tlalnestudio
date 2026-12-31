# Arquitectura de Tlalnestudio

Tlalnestudio es un editor de video no lineal (NLE) de escritorio diseñado como alternativa libre y local a Adobe Premiere Pro, optimizado para GPU NVIDIA (probado en **RTX 5060 · 8 GB VRAM**) y vestido con el sistema visual **Códice Pixel** de **Dialéktico** (Edición 1.5).

---

## 1. Visión general del sistema

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  Tlalnestudio.exe — App Nativa de Escritorio (Electron 35)              │
│  (Scaffold alternativo Tauri 2 preservado en apps/desktop/src-tauri)    │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │  Frontend UI: React + TypeScript + Vite + Zustand (Códice Pixel)  │  │
│  │  • Workspaces Premiere, SourceMonitor (In/Out), ProgramMonitor    │  │
│  │    (zoom, scrubber, LUT/Pixel Art en vivo), MediaBin drag & drop, │  │
│  │    InspectorPanel contextual, TimelinePanel multipista + G1       │  │
│  │  • Paneles redimensionables y atajos personalizables (J/K/L, C/V) │  │
│  └──────────────────────────────┬────────────────────────────────────┘  │
│                                 │ IPC nativo + HTTP local (127.0.0.1)   │
│  ┌──────────────────────────────▼────────────────────────────────────┐  │
│  │  Proceso principal Electron (apps/desktop/electron/main.cjs)      │  │
│  │  • Ventana nativa (#0F0912), auto-arranque/cierre oculto del      │  │
│  │    worker Python, diálogos nativos Windows sin copia HTTP         │  │
│  └──────────────────────────────┬────────────────────────────────────┘  │
└─────────────────────────────────┼───────────────────────────────────────┘
                                  │
┌─────────────────────────────────▼───────────────────────────────────────┐
│  Worker Local Media & IA (services/media-ai-worker · Python + uv)       │
│  • FastAPI + Uvicorn en http://127.0.0.1:8765                           │
│  • ffprobe / FFmpeg (NVDEC/NVENC h264_nvenc / hevc_nvenc + libx264)     │
│  • Importación instantánea por ruta local, thumbnails, waveforms, Range │
│  • Exportación determinista filter_complex (FX, LUTs, audio EQ/LUFS,    │
│    overlays RGBA, alphamerge y subtítulos .ass con h264_nvenc/libx264)  │
│  • LUTs 3D .cube Dialéktico (/api/luts) + subida personalizada          │
│  • Interoperabilidad Premiere .prproj / FCP7 XML / OTIO / EDL           │
│  • IA local activa: faster-whisper CUDA + RVM/BiRefNet ONNX DirectML    │
└─────────────────────────────────────────────────────────────────────────┘
```

### Decisiones clave de arquitectura
1. **Empaquetado nativo con Electron 35 + `electron-builder` (con scaffold Tauri 2 preservado):** en Windows sin permisos de Administrador ni Visual Studio Build Tools (MSVC), Electron 35 permite compilar `Tlalnestudio.exe` en ~6 segundos con ~97 MB de RAM inicial, diálogos nativos de Windows (importación instantánea por ruta sin copiar archivos por HTTP) y auto-arranque transparente del worker Python. El scaffold de Tauri 2 permanece listo en `apps/desktop/src-tauri` para entornos con MSVC.
2. **React/TypeScript + GPU en lugar de fork de Kdenlive/Qt/C++:** implementar la interfaz pixel art exacta de Dialéktico (muescas de `4px/8px`, paleta Códice Pixel, tipografías `Rubik` / `Determination`, roles visuales de Griseam) es mucho más ágil, mantenible y personalizable en web/CSS + Canvas/GPU.
3. **Worker local en Python con `uv`:** aísla el entorno de medios e IA (`faster-whisper`, `onnxruntime-directml`, `RobustVideoMatting`, `BiRefNet`) sin acoplar el frontend ni obligar a recompilar binarios al actualizar modelos.
4. **Formato de proyecto `.tlalne` inspirado en OpenTimelineIO + soporte `.prproj`:** estructura JSON limpia y determinista (`mediaAssets`, `tracks`, `clips`, `overlays`, `subtitleCues`, `markers`), con importador directo de `.prproj` (XML gzip de Adobe Premiere Pro) además de `.otio`, `.xml` y `.edl`.

---

## 2. Evaluación de Blood (`anomalyco/blood`)

**Blood** (lanzado por Anomaly en diciembre de 2026 bajo licencia MIT) aporta ideas muy interesantes: compilación nativa rápida (`blood check` incremental), seguridad de memoria sin *lifetimes* tipo Rust, efectos tipados (`needs`/`fails`), *property-based testing* nativo y un módulo `pkg/ui` acelerado por GPU.

**Veredicto para Tlalnestudio:**
- **No recomendado como lenguaje principal del editor hoy:**
  1. Se encuentra en **pre-alfa temprano** sin garantías de estabilidad en ABI ni librería estándar.
  2. El soporte para **Windows (`x86_64-pc-windows-msvc`)** es experimental y requiere Clang 16+, `lld-link` y Visual Studio Build Tools.
  3. **Sin ecosistema multimedia ni IA:** no existen bindings listos para FFmpeg (`libav*`), Whisper ni ONNX Runtime; escribirlos bajo `std.ffi`/`std.Unsafe` retrasaría meses la primera reproducción de video.
  4. `pkg/ui` aún no ofrece controles NLE complejos (timeline multipista virtualizado, *waveforms*, curvas Bézier y paneles acoplables).
- **Dónde sí puede brillar (Fase 6 opcional):** como herramienta auxiliar CLI/WASM (`tools/tlalne-blood`) para validación determinista de archivos `.tlalne`, planificación de cortes por silencio y compilación de grafos de edición, aprovechando sus pruebas por propiedades y efectos tipados sin depender de FFI multimedia pesado.

---

## 3. Proyectos y librerías Open Source de referencia

| Componente | Proyecto / Librería | Licencia | Uso en Tlalnestudio |
| --- | --- | --- | --- |
| Referencia NLE moderna | **OpenCut** (`OpenCut-app/OpenCut`) | MIT | Inspiración de arquitectura local-first y API de timeline |
| Referencia NLE escritorio | **WeftCut** / **OpenScreen** | OSS | Patrón Tauri + FFmpeg + Whisper local |
| Referencia NLE profesional | **Kdenlive** (`KDE/kdenlive`) / **Shotcut** (MLT) | GPL | Flujos y herramientas tipo Premiere Pro |
| Referencia compositor nodos | **Olive** (`olive-editor/olive`) | GPL | Gestión de color y pipeline GPU |
| Video/audio/encoding | **FFmpeg** (`ffprobe`, NVDEC/NVENC) | LGPL/GPL | Ingesta, thumbnails, waveforms, export acelerado |
| Esquema de timeline | **OpenTimelineIO** | Apache 2.0 | Modelo conceptual y futura interoperabilidad XML/EDL |
| Transiciones GPU | **`gl-transitions`** | MIT | +50 transiciones GLSL/WGSL (Fase 2) |
| Efectos clásicos | **`frei0r`** | GPL | Referencia e integración de filtros vía FFmpeg (Fase 3) |
| Subtítulos IA locales | **`faster-whisper`** (`large-v3-turbo`) | MIT | Transcripción rápida con timestamps por palabra (Fase 4) |
| Fondo sin pantalla verde (rápido) | **`RobustVideoMatting` (ONNX)** | GPL-3.0 | Matting temporal en tiempo real sin parpadeo (Fase 5) |
| Fondo sin pantalla verde (calidad) | **`MatAnyone` / `BiRefNet-ONNX`** | OSS | Recorte fino de cabello, lentes y bordes complejos (Fase 5) |
| Limpieza de voz IA | **`DeepFilterNet` / `RNNoise`** | MIT/Apache | Reducción de ruido de fondo en diálogo (Fase 3) |

---

## 4. Estructura del monorepo

```text
Tlalnestudio/
├── apps/
│   └── desktop/               # Frontend React/TS/Vite + Shell Tauri 2
│       ├── public/brand/      # Recursos oficiales Dialéktico (paleta, fuentes, iconos, Griseam)
│       ├── src/
│       │   ├── components/    # TopBar, MediaBin, ProgramMonitor, InspectorPanel, TimelinePanel, ExportModal
│       │   ├── hooks/         # Atajos de teclado estilo Premiere
│       │   ├── services/      # Cliente HTTP del worker local (127.0.0.1:8765)
│       │   ├── store/         # Estado Zustand con Undo/Redo y operaciones de timeline
│       │   ├── styles/        # Tema Códice Pixel (dialektico-theme.css)
│       │   └── types/         # Esquema .tlalne inspirado en OpenTimelineIO
│       └── src-tauri/         # Configuración y shell nativo Tauri 2 (Rust)
├── services/
│   └── media-ai-worker/       # FastAPI + FFmpeg/ffprobe NVENC + hooks Whisper/Matting (uv)
│       ├── src/tlalne_worker/ # API, probe, cache (thumb/waveform), render filter_complex
│       └── tests/             # Pruebas end-to-end con video sintético generado por FFmpeg
├── scripts/
│   └── dev.ps1                # Arranque unificado Worker + Frontend en Windows PowerShell
└── docs/
    ├── ARQUITECTURA.md
    ├── IDENTIDAD.md
    ├── SETUP.md
    └── CHANGELOG.md
```
