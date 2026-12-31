# Tlalnestudio

**Editor de video no lineal (NLE) estilo Premiere Pro, local-first, acelerado por GPU y con identidad visual Dialéktico Códice Pixel.**

Repositorio público: <https://github.com/DanielDialektico/Tlalnestudio>

---

## ¿Qué es Tlalnestudio?

Tlalnestudio nace para reemplazar flujos cotidianos de Adobe Premiere Pro con una herramienta propia, abierta y sin suscripciones, aprovechando aceleración de hardware local (**NVDEC/NVENC** en GPU NVIDIA) y modelos open source de IA que corren completamente en tu equipo:

- **Timeline multipista estilo Premiere:** pistas `V1..Vn`, `S1` (subtítulos), `A1..An`, corte con cuchilla (`C` / `Ctrl+K`), recorte (*trim*), borrado *ripple* (`Shift+Del`), *snapping* magnético (`S`) y **desvinculación de audio/video (`Ctrl+L`)** para mover el sonido libremente.
- **Preview en tiempo real:** monitor de programa con timecode, controles `J/K/L`, `Espacio`, paso cuadro a cuadro y **guías de zona segura Dialéktico** (`16:9 YouTube`, `9:16 Stories y=210..1640`, `4:5 Feed`).
- **Exportación real acelerada por GPU:** worker local FFmpeg con `h264_nvenc` / `hevc_nvenc` y fallback automático a `libx264`.
- **Subtítulos automáticos (Fase 4 — completada):** `faster-whisper` (`tiny` → `large-v3-turbo`) en GPU CUDA (`float16`), timestamps por palabra, presets Dialéktico (Clásico, Karaoke palabra por palabra, Pixel), importar/exportar `.srt/.ass`, quemado en video FFmpeg y corte automático de silencios.
- **Eliminación de fondo sin pantalla verde (Fase 5 — completada):** `RobustVideoMatting` (ONNX vía `DmlExecutionProvider` en DirectX 12) + `BiRefNet Lite` bajo demanda, preview RGBA de 1 fotograma, `feather`/`choke`, caché alfa en disco, preview transparente en tiempo real y composición FFmpeg `alphamerge` + `h264_nvenc`.
- **Identidad Dialéktico · Códice Pixel (Edición 1.5):** paleta oficial (`#730303`, `#0F0912`, `#1B1220`, `#3FE0D0`, `#E8B04B`, `#5CCB5F`, `#FF66CC`), geometría de muesca `4px/8px`, tipografía `Determination Mono Web` + `Rubik`, iconografía pixel art y elenco de Griseam con roles funcionales.

---

## Arquitectura

```text
Tauri 2 (Rust) + React/TypeScript/Vite/Zustand (Códice Pixel)
        │
        ▼  HTTP local (127.0.0.1:8765)
Worker Media & IA (Python + uv + FastAPI + FFmpeg NVENC)
        ├── /health                    → GPU, FFmpeg, encoders NVENC y módulos IA
        ├── /api/media/import          → ffprobe, thumbnail PNG, waveform JSON
        ├── /api/media/stream/{id}     → streaming HTTP Range para preview fluido
        ├── /api/export/render         → render FFmpeg filter_complex multipista + alphamerge + .ass
        ├── /api/subtitles/*           → Fase 4: Whisper CUDA, silencios y .srt/.ass
        └── /api/matting/*             → Fase 5: RVM / BiRefNet ONNX DirectML + caché alfa
```

Consulta el análisis técnico completo (incluyendo la evaluación de **Blood** y los proyectos open source de referencia) en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) y el sistema visual en [docs/IDENTIDAD.md](docs/IDENTIDAD.md).

---

## Estado por fases

| Fase | Alcance | Estado |
| --- | --- | --- |
| **Fase 0** | Repositorio público, documentación, toolchain (Node/pnpm, FFmpeg NVENC, Rust), recursos Dialéktico | Completada* |
| **Fase 1** | Editor núcleo estilo Premiere (Media Bin, Monitor, Timeline V/A/S, Unlink, Trim, Cut, Ripple, Undo/Redo, Export FFmpeg NVENC) | Completada (MVP funcional y probado) |
| **Fase 2** | Keyframes con curvas Bézier (solver Newton-Raphson + gráfica SVG), 5 presets de animación, transiciones (`dissolve`, `dip-to-black`, `wipe`, `slide`, `zoom`, `pixelize`, `glitch`), reversa y freeze frame | **Completada y verificada** |
| **Fase 3** | Color tipo Lumetri, 3 LUTs `.cube` Dialéktico + subida personalizada, scope Histograma RGB (Aleacor), **Shader Pixel Art Dialéktico (360px)**, Chroma Key, EQ 3 bandas, compresor, `afftdn` y `loudnorm` `-14 LUFS` | **Completada y verificada** |
| **Fase 4** | Generación automática de subtítulos con `faster-whisper` (`cuda/float16`), pista dedicada, karaoke Dialéktico, `.srt/.ass`, quemado FFmpeg y corte de silencios | **Completada y verificada** |
| **Fase 5** | Eliminación de fondo sin pantalla verde (`RobustVideoMatting` / `BiRefNet Lite` vía DirectML), `feather/choke`, caché alfa y composición `alphamerge` NVENC | **Completada y verificada** |
| **Fase 6** | Interoperabilidad **OpenTimelineIO (`.otio`) / Premiere Pro XML (`.xml`) / CMX 3600 EDL**, 5 plantillas gráficas **Códice Pixel** (`G1`, PNG RGBA + Griseam), atajos personalizables y laboratorio opcional en **Blood** | **Completada y verificada** |

---

## Documentación

- [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) — Arquitectura, evaluación de Blood y ecosistema open source.
- [docs/EFECTOS_COLOR_AUDIO.md](docs/EFECTOS_COLOR_AUDIO.md) — Keyframes Bézier, transiciones, LUTs `.cube`, Pixel Art Dialéktico y cadena de audio/LUFS (Fases 2 y 3).
- [docs/IA_PIPELINE.md](docs/IA_PIPELINE.md) — Pipeline real de Whisper CUDA (Fase 4) y RVM/BiRefNet DirectML (Fase 5).
- [docs/INTEROP_PLANTILLAS.md](docs/INTEROP_PLANTILLAS.md) — OpenTimelineIO / Premiere XML / EDL, plantillas Códice Pixel, atajos personalizables y laboratorio Blood (Fase 6).
- [docs/IDENTIDAD.md](docs/IDENTIDAD.md) — Sistema visual Dialéktico Códice Pixel aplicado al editor.
- [docs/CHANGELOG.md](docs/CHANGELOG.md) — Registro detallado de avances y verificaciones.
- [docs/SETUP.md](docs/SETUP.md) — Requisitos e instrucciones de arranque local en Windows.

*\*Nota sobre el ejecutable nativo Tauri 2:* `rustc 1.101.0` y `cargo 1.101.0` ya están instalados, pero enlazar el binario `.exe` en Windows MSVC requiere instalar **Visual Studio Build Tools (C++ desktop workload + Windows SDK)** con permisos de Administrador. Mientras tanto, la app web + worker local FFmpeg NVENC funciona de inmediato con `.\scripts\dev.ps1`.

---

## Licencia

[MIT](LICENSE)
