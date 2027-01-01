# Tlalnestudio

[Pruebas de edición, máscaras y comparación con Premiere 2027](docs/PRUEBAS_PREMIERE_2027.md)

**Editor de video no lineal (NLE) nativo de escritorio estilo Premiere Pro, local-first, acelerado por GPU y con identidad visual Dialéktico Códice Pixel.**

Repositorio público: <https://github.com/DanielDialektico/Tlalnestudio>

---

## Ejecutable de escritorio (sin navegador web)

Tlalnestudio se ejecuta como aplicación nativa de Windows (**`Tlalnestudio.exe`**) que arranca y detiene automáticamente su motor local de video/IA en segundo plano:

- **Lanzador rápido (doble clic):** [`Abrir-Tlalnestudio.bat`](Abrir-Tlalnestudio.bat)
- **Ejecutable directo:** `apps\desktop\release\win-unpacked\Tlalnestudio.exe`
- **Recompilar el `.exe`:** `pnpm --dir apps/desktop build:exe`

Consulta todos los detalles en [docs/SETUP.md](docs/SETUP.md) y la auditoría de UX/Premiere en [docs/AUDITORIA_UX_PREMIERE.md](docs/AUDITORIA_UX_PREMIERE.md).

---

## ¿Qué incluye Tlalnestudio (`v0.6.0`)?

- **Interfaz espejo de Adobe Premiere Pro 2027 (en estilo Dialéktico Códice Pixel):** barra superior de 4 etapas (**`Importar` | `Editar` | `Color` | `Exportar`**). En **`Editar`**: fila superior con **`Origen`** (siempre acoplado con `In/Out`, `V+A / Solo V / Solo A` y cámara PNG) + **`Programa`** + **`Propiedades`**; fila inferior con **`Proyecto`** (buscador, cuadrícula/lista, tamaño de miniaturas y plantillas) + **barra vertical de herramientas** (`V` Selección, `A` Selec. pista adelante, `R` Ampliar velocidad, `C` Cuchilla, `H` Mano, `T` Texto) + **`Cronología`** + **medidor vertical Stereo dB Master (`0` a `-54 dB`)**. Modo **`Color`** con Monitor amplio, Lumetri/LUT/Pixel Art y **`ClipGrid`**; modo **`Exportar`** con `Destinos`, `Ajustes` y resumen `Origen` vs `Salida`.
- **Timeline multipista:** pistas `G1` (gráficos Códice Pixel arrastrables y recortables), `V1..Vn`, `S1` (subtítulos), `A1..An`, selección múltiple (`Shift+clic`, recuadro, `Ctrl+A`), copiar y pegar, corte con cuchilla (`C` / `Ctrl+K`), recorte (*trim*), Ripple (`B`), Rolling (`N`), Slip (`Y`), borrado *ripple* (`Shift+Del`), *snapping* magnético (`S`) y **desvinculación audio/video (`Ctrl+L`)**.
- **Monitor de Programa en tiempo real:** scrubber, zoom (`Ajustar/50%/100%/150%`), controles `J/K/L`, `Espacio`, guías de zona segura Dialéktico (`16:9`, `9:16`, `4:5`), reposicionamiento directo de overlays `G1` con el mouse y preview en vivo de **LUTs `.cube`** y **Shader Pixel Art Dialéktico** tanto en video como en imágenes.
- **Exportación acelerada por GPU:** FFmpeg con `h264_nvenc` / `hevc_nvenc` (y fallback `libx264`), presets por plataforma (`1080p YouTube`, `720p`, `4K`, `9:16 Reels`, `4:5 Feed`), estimación de tamaño y botón nativo **«Abrir carpeta del MP4»**.
- **Subtítulos automáticos locales (Fase 4):** `faster-whisper` (`tiny` → `large-v3-turbo`) en GPU CUDA (`float16`), timestamps por palabra, presets Dialéktico (Clásico, Karaoke `\kf`, Pixel), `.srt/.ass`, quemado FFmpeg y corte automático de silencios.
- **Eliminación de fondo sin pantalla verde (Fase 5):** `RobustVideoMatting` (ONNX `DmlExecutionProvider` en DirectX 12) + `BiRefNet Lite` bajo demanda, preview RGBA, `feather`/`choke`, caché alfa y composición FFmpeg `alphamerge`.
- **Interoperabilidad Premiere y estándares (Fase 6 + `v0.5.0`):** importación directa de proyectos **Adobe Premiere Pro (`.prproj` gzip XML)**, **Premiere FCP7 `.xml`**, **OpenTimelineIO (`.otio`)** y exportación **CMX 3600 `.edl`**.
- **Identidad Dialéktico · Códice Pixel (Edición 1.5):** paleta oficial (`#730303`, `#0F0912`, `#1B1220`, `#3FE0D0`, `#E8B04B`, `#5CCB5F`, `#FF66CC`), geometría de muesca `4px/8px`, tipografía `Determination Mono Web` + `Rubik`, 5 plantillas gráficas reutilizables y personajes de Griseam.

---

## Arquitectura

```text
Tlalnestudio.exe — App Nativa de Escritorio (Electron 35 + React/TS/Vite/Zustand)
        │  (también incluye scaffold Tauri 2 en apps/desktop/src-tauri)
        │  IPC nativo (diálogos Windows sin subida HTTP, abrir carpeta)
        ▼  Auto-arranque oculto del worker local (http://127.0.0.1:8765)
Worker Media & IA (Python + uv + FastAPI + FFmpeg NVENC)
        ├── /health                    → GPU, FFmpeg, encoders NVENC y módulos IA
        ├── /api/media/import-path     → ingesta instantánea por ruta local, ffprobe, thumb, waveform
        ├── /api/media/stream/{id}     → streaming HTTP Range para preview fluido
        ├── /api/export/render         → render FFmpeg filter_complex multipista + overlays + alphamerge + .ass
        ├── /api/subtitles/*           → Whisper CUDA, silencios y .srt/.ass
        ├── /api/matting/*             → RVM / BiRefNet ONNX DirectML + caché alfa
        └── /api/interop/*             → Premiere .prproj / FCP7 .xml / OpenTimelineIO .otio / CMX .edl
```

---

## Estado por fases

| Fase | Alcance | Estado |
| --- | --- | --- |
| **Fase 0** | Repositorio público, documentación, toolchain (Node/pnpm, FFmpeg NVENC, Rust), recursos Dialéktico | **Completada** |
| **Fase 1** | Editor núcleo estilo Premiere (Media Bin, Monitor, Timeline V/A/S, Unlink, Trim, Cut, Ripple, Undo/Redo, Export FFmpeg NVENC) | **Completada y verificada** |
| **Fase 2** | Keyframes con curvas Bézier (Newton-Raphson + gráfica SVG), 5 presets de animación, transiciones (`dissolve`, `dip-to-black`, `wipe`, `slide`, `zoom`, `pixelize`, `glitch`), reversa y freeze frame | **Completada y verificada** |
| **Fase 3** | Color tipo Lumetri, 3 LUTs `.cube` Dialéktico + subida personalizada, scope Histograma RGB (Aleacor), **Shader Pixel Art Dialéktico (360px)**, Chroma Key, EQ 3 bandas, compresor, `afftdn` y `loudnorm` `-14 LUFS` | **Completada y verificada** |
| **Fase 4** | Generación automática de subtítulos con `faster-whisper` (`cuda/float16`), pista dedicada, karaoke Dialéktico, `.srt/.ass`, quemado FFmpeg y corte de silencios | **Completada y verificada** |
| **Fase 5** | Eliminación de fondo sin pantalla verde (`RobustVideoMatting` / `BiRefNet Lite` vía DirectML), `feather/choke`, caché alfa y composición `alphamerge` NVENC | **Completada y verificada** |
| **Fase 6** | Interoperabilidad `.otio` / `.xml` / `.edl`, 5 plantillas gráficas **Códice Pixel** (`G1`), atajos personalizables y laboratorio opcional en **Blood** | **Completada y verificada** |
| **Hito `v0.5.0`** | **Ejecutable nativo `Tlalnestudio.exe`**, importador **Premiere `.prproj`**, auditoría UX real (Source Monitor, drag & drop, paneles redimensionables, workspaces, menús contextuales, presets de export) | **Completado y verificado** |

---

## Documentación

- [docs/AUDITORIA_UX_PREMIERE.md](docs/AUDITORIA_UX_PREMIERE.md) — Referencias de ingeniería inversa de Premiere Pro, auditoría UX con edición real y empaquetado de `Tlalnestudio.exe`.
- [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) — Arquitectura, evaluación de Blood y ecosistema open source.
- [docs/EFECTOS_COLOR_AUDIO.md](docs/EFECTOS_COLOR_AUDIO.md) — Keyframes Bézier, transiciones, LUTs `.cube`, Pixel Art Dialéktico y cadena de audio/LUFS (Fases 2 y 3).
- [docs/IA_PIPELINE.md](docs/IA_PIPELINE.md) — Pipeline real de Whisper CUDA (Fase 4) y RVM/BiRefNet DirectML (Fase 5).
- [docs/INTEROP_PLANTILLAS.md](docs/INTEROP_PLANTILLAS.md) — OpenTimelineIO / Premiere XML / `.prproj` / EDL, plantillas Códice Pixel, atajos personalizables y laboratorio Blood.
- [docs/IDENTIDAD.md](docs/IDENTIDAD.md) — Sistema visual Dialéktico Códice Pixel aplicado al editor.
- [docs/CHANGELOG.md](docs/CHANGELOG.md) — Registro detallado de avances y verificaciones.
- [docs/SETUP.md](docs/SETUP.md) — Requisitos, compilación del `.exe` y pruebas automatizadas en Windows.

---

## Licencia

[MIT](LICENSE)
