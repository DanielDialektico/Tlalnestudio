# Auditoría UX, ingeniería inversa de Premiere Pro y empaquetado nativo (`v0.5.0`)

Este documento registra:
1. La investigación de proyectos open source e ingeniería inversa de **Adobe Premiere Pro**.
2. Los resultados de nuestra sesión real de edición con medios de prueba dentro de Tlalnestudio y cada deficiencia detectada y corregida.
3. La arquitectura del ejecutable nativo de escritorio **`Tlalnestudio.exe`**.

---

## 1. Proyectos de ingeniería inversa y referencias de Adobe Premiere Pro

El formato nativo **`.prproj`** de Adobe Premiere Pro es un archivo **XML comprimido con `gzip`** cuyo nodo raíz es `<PremiereData>`. Los tiempos internos se almacenan en *ticks* de alta precisión (**`254,016,000,000` ticks por segundo**, múltiplo exacto de `24`, `25`, `30`, `48`, `50`, `60`, `29.97` y `59.94` fps).

### Repositorios de referencia analizados
| Proyecto | Tipo | Aporte directo a Tlalnestudio |
| --- | --- | --- |
| **`py-premiere`** / **`PRPROJ-READER`** / **`pp_parse`** | Parsers `.prproj` (Python) | Estructura de `<PremiereData>`, nodos `<Media>`, `<FilePath>`, `<SubClip>`, `<VideoClipTrackItem>` y conversión de ticks a segundos. |
| **`prproj-rs`** | Parser `.prproj` (Rust + WASM) | Validación de esquema XML comprimido y estrategia de lectura tolerante a versiones recientes de Premiere Pro. |
| **`Filmcraft`** / **`Eeyditor`** / **`Sequence`** | NLE web/desktop estilo Premiere | Flujo **Monitor de Origen (Source Monitor)** con puntos **In (`I`) / Out (`O`)**, arrastre selectivo `V+A` / `Solo V` / `Solo A` al timeline, paneles redimensionables y espacios de trabajo (`Edición`, `Color`, `Audio`, `Subtítulos`). |
| **`OpenTimelineIO`** / **FCP7 XML (`xmeml v4`)** | Estándar de intercambio | Interoperabilidad bidireccional ya integrada desde Fase 6, ahora complementada con importación directa `.prproj`. |

### Implementación directa en Tlalnestudio (`v0.5.0`)
- **`services/media-ai-worker/src/tlalne_worker/interop.py`**: añadida función `import_prproj(raw_bytes)` que detecta la firma `gzip` (`\x1f\x8b`), descomprime el XML `<PremiereData>`, resuelve rutas locales (`<FilePath>`/`<ActualMediaFilePath>`), extrae clips de video/audio en ticks (`254016000000`) y genera un proyecto `.tlalne` editable vía `POST /api/interop/import-file`.
- El botón **Abrir** de `TopBar.tsx` y el diálogo nativo de Windows en Electron aceptan ahora `.tlalne`, `.otio`, `.xml` y **`.prproj`**.

---

## 2. Auditoría real de edición (pruebas con video e imagen)

Para detectar fricciones reales en lugar de suponerlas, montamos un flujo de edición completo con medios reales en `cache/test_media/` (`sample_nature.mp4`, `broll_motion.mp4`, `dialektico_hero.png`) probando importación, timeline multipista, plantillas gráficas `G1`, filtros, Pixel Art, LUTs `.cube`, subtítulos, IA de fondo y exportación.

### Deficiencias encontradas y soluciones implementadas

| # | Deficiencia detectada al editar | Solución aplicada en `v0.5.0` |
| --- | --- | --- |
| 1 | **No se podía arrastrar un medio del Media Bin al Timeline** (solo botón `+`). | Drag & drop HTML5 nativo desde `MediaBin` hacia cualquier pista `V`/`A` de `TimelinePanel` con línea guía brillante Cian `#3FE0D0` que indica el segundo exacto de inserción. |
| 2 | **Sin Monitor de Origen (Source Monitor)** para recortar antes de insertar como en Premiere. | Nuevo componente `SourceMonitor.tsx` (doble clic o botón `Origen` en Media Bin) con scrubber, puntos `In`/`Out` y botones/arrastre **`V+A`**, **`Solo V`** y **`Solo A`**. |
| 3 | **Dos plantillas gráficas en `G1` se apilaban encima en `t=0`** y no se podían mover ni recortar. | `addOverlayFromTemplate` busca automáticamente el siguiente hueco libre en `G1`; los bloques `G1` ahora son **arrastrables y recortables por el borde derecho** en el Timeline y **reposicionables con el mouse directo** sobre el Monitor de Programa. |
| 4 | **El Inspector no cambiaba de pestaña según el clip seleccionado** (al elegir audio seguía en `FX`). | Auto-cambio inteligente en `InspectorPanel.tsx`: seleccionar un clip de audio abre automáticamente la pestaña `Audio`; volver a video/imagen regresa a `FX`. |
| 5 | **Clips de imagen mostraban controles inválidos** (`Velocidad`, `Reversa`, `Congelar`). | Se ocultan controles exclusivos de video cuando el clip es `image`. |
| 6 | **El shader Pixel Art Dialéktico y los LUTs `.cube` no se previsualizaban en vivo sobre imágenes** (solo en video). | Añadido `ImageLayer` en `ProgramMonitor.tsx` con renderizado `<canvas>` en tiempo real que aplica cuantización Pixel Art (`360px` + paleta) y LUT `.cube` también a imágenes. |
| 7 | **La pestaña `IA` (Fondo sin pantalla verde) tomaba silenciosamente el primer clip del proyecto** si no había uno seleccionado. | Corregido: ahora opera estrictamente sobre el clip de video/imagen seleccionado y muestra aviso claro cuando no aplica. |
| 8 | **La pestaña `FX` obligaba a hacer scroll largo** para encontrar cada bloque. | Reorganizada en secciones colapsables (`<details>`) estilo *Effect Controls* de Premiere (`Movimiento`, `Curva Bézier`, `Transiciones`, `Efectos y Pixel Art`, `Tiempo`). |
| 9 | **Monitor de Programa sin scrubber ni zoom**, y sin menú contextual en clips del Timeline. | Añadida barra de scrubbing directa y selector de zoom (`Ajustar`, `50%`, `100%`, `150%`) en `ProgramMonitor`, zoom `Ctrl + Rueda` y **menú contextual clic derecho** en clips (Cortar, Desvincular, Duplicar, Reversa, Congelar, Borrar / Ripple). |
| 10 | **Paneles rígidos y selección accidental de texto al arrastrar.** | Añadidos **espacios de trabajo tipo Premiere** (`Edición`, `Color`, `Audio`, `Subtítulos`, `IA Fondo`), **divisores arrastrables** (verticales y horizontales) en `App.tsx` y `user-select: none` sobre la interfaz. |
| 11 | **Modal de exportación básico** sin presets por red social ni acceso rápido al archivo generado. | `ExportModal.tsx` renovado con presets (`1080p YouTube`, `720p Rápido`, `4K`, `9:16 Reels/Shorts`, `4:5 Feed`), selector de FPS, estimación de tamaño y botón nativo **«Abrir carpeta del MP4»**. |

---

## 3. Ejecutable nativo de escritorio (`Tlalnestudio.exe`)

### Por qué Electron 35 + `electron-builder` en Windows sin permisos Admin
Aunque `apps/desktop/src-tauri` sigue disponible para quien tenga **Visual Studio Build Tools (C++ MSVC + Windows SDK)** instalados con privilegios de Administrador, en Windows sin MSVC el enlace nativo de Tauri 2 está bloqueado. Para entregar un **ejecutable nativo `.exe` real que no corre en el navegador web**, implementamos el empaquetado de escritorio con **Electron 35 + `electron-builder`**:

- **Binario nativo:** `apps/desktop/release/win-unpacked/Tlalnestudio.exe` (y lanzador directo en raíz `Abrir-Tlalnestudio.bat`).
- **Autoarranque transparente del Worker Media & IA:** `apps/desktop/electron/main.cjs` verifica `http://127.0.0.1:8765/health`; si no está activo, inicia automáticamente `services/media-ai-worker/.venv/Scripts/python.exe -m uvicorn ...` en segundo plano sin ventana de consola (`windowsHide: true`) y lo cierra al salir de la app.
- **Diálogos nativos de Windows (cero copia HTTP):** al importar medios desde `Tlalnestudio.exe`, `ipcMain` devuelve las rutas directas del disco (`openMediaFiles`) y el worker las indexa al instante con `/api/media/import-path`, evitando subir gigabytes de video por HTTP.
- **Abrir carpeta del MP4 exportado:** `shell.showItemInFolder` abre directamente el Explorador de Windows señalando el archivo renderizado.
- **Rutas relativas `file://`:** `vite.config.ts` usa `base: './'` y todas las fuentes (`Rubik`, `Determination Mono Web`) e iconos pixel art usan `./brand/...` para cargar sin servidor web externo.

---

## 4. Próxima iteración con Adobe Premiere Pro 2027

Con **Adobe Premiere Pro 2027** instalado localmente (`C:\Program Files\Adobe\Adobe Premiere Pro 2027`), las siguientes iteraciones podrán contrastar panel por panel y replicar con precisión:
- Atajos y comportamiento fino de herramientas (`Selection`, `Track Select`, `Ripple Edit`, `Rolling Edit`, `Rate Stretch`, `Razor`, `Slip/Slide`).
- Paridad de controles de *Lumetri Color* (ruedas Lift/Gamma/Gain, curvas RGB/Hue vs Sat), *Essential Sound* y *Essential Graphics*.
- Pruebas de importación directa con proyectos `.prproj` reales generados en Premiere Pro 2027.
