# Interoperabilidad, plantillas Códice Pixel, atajos y laboratorio Blood — Fase 6 (`Tlalnestudio`)

Documentación de las funciones finales de `Tlalnestudio v0.4.0-dev` (esquema `.tlalne` `v1.3.0`, retrocompatible con v1.0–v1.2).

---

## 1. Interoperabilidad con Premiere Pro y otros NLEs

Implementación en Python puro (sin dependencias C++ pesadas): [`services/media-ai-worker/src/tlalne_worker/interop.py`](../services/media-ai-worker/src/tlalne_worker/interop.py).

| Formato | Exportar | Importar | Uso principal |
| --- | --- | --- | --- |
| **OpenTimelineIO (`.otio`)** | `POST /api/interop/export` (`format: "otio"`) | `POST /api/interop/import-file` / botón **Abrir** | Estándar abierto `Timeline.1 / Stack.1 / Track.1 / Gap.1 / Clip.2 / ExternalReference.1` |
| **Premiere Pro / FCP7 XML (`.xml`)** | `POST /api/interop/export` (`format: "xml"`) | `POST /api/interop/import-file` / botón **Abrir** | Migrar secuencias exportadas desde Adobe Premiere Pro (`Archivo → Exportar → XML de Final Cut Pro`) |
| **CMX 3600 EDL (`.edl`)** | `POST /api/interop/export` (`format: "edl"`) | — | Lista clásica de decisiones de edición con timecodes `HH:MM:SS:FF` |

> **Nota:** en la barra superior de Tlalnestudio, el botón **Abrir** acepta `.tlalne`, `.otio` y `.xml`, y el menú **Interop...** exporta la secuencia actual a `.otio`, `.xml` o `.edl`.

---

## 2. Plantillas gráficas reutilizables Códice Pixel

Implementación:
- Catálogo UI: `GRAPHIC_TEMPLATES` en [`apps/desktop/src/types/project.ts`](../apps/desktop/src/types/project.ts), sub-pestaña **Plantillas** en `MediaBin.tsx` y pista **`G1` (Gráficos)** en `TimelinePanel.tsx`.
- Render real en exportación FFmpeg NVENC: [`services/media-ai-worker/src/tlalne_worker/overlays.py`](../services/media-ai-worker/src/tlalne_worker/overlays.py) genera PNG RGBA con la **muesca escalonada oficial de Dialéktico**, paleta oficial y sprites pixel art de Griseam (`INTER_NEAREST`), compuestos vía `overlay` sin depender de `fontconfig`/`drawtext`.

| Plantilla | Uso | Personaje por defecto |
| --- | --- | --- |
| **Lower Third Dialéktico** | Nombre y cargo/tema abajo a la izquierda | Ninguno (configurable) |
| **Título Códice Pixel** | Portada central de episodio o sección | Ninguno |
| **Diálogo Griseam** | Comentario o nota estilo RPG | **Mmerf** (o Dialéktico / Aleacor / Kagnadi) |
| **Pestaña de capítulo** | Indicador `01 · Contexto` arriba a la izquierda | Ninguno |
| **Cierre `#Dialéktico`** | Placa final con `dialektico.com` | **Dialéktico** |

---

## 3. Atajos de teclado personalizables

Store persistido en `localStorage` (`tlalnestudio.shortcuts.v1`): [`apps/desktop/src/store/shortcutsStore.ts`](../apps/desktop/src/store/shortcutsStore.ts) + modal interactivo [`ShortcutsModal.tsx`](../apps/desktop/src/components/ShortcutsModal.tsx).

Atajos predeterminados estilo Premiere Pro (todos reasignables desde el botón **Atajos** en la barra superior):

| Acción | Atajo por defecto |
| --- | --- |
| Reproducir / Pausar | `Space` |
| Shuttle Reversa / Pausa / Adelante | `J` / `K` / `L` |
| Selección / Cuchilla / Imán | `V` / `C` / `S` |
| Ripple / Rolling / Slip | `B` / `N` / `Y` |
| Seleccionar todo | `Ctrl+A` |
| Copiar / Cortar / Pegar en el cabezal | `Ctrl+C` / `Ctrl+X` / `Ctrl+V` |
| Cortar en el cabezal | `Ctrl+K` |
| Desvincular audio y video | `Ctrl+L` |
| Congelar cuadro (2 s) | `F` |
| Eliminar / Borrado Ripple | `Delete` / `Shift+Delete` |
| Deshacer / Rehacer | `Ctrl+Z` / `Ctrl+Shift+Z` |

---

## 4. Laboratorio experimental Blood (`tools/tlalne-blood`)

Se incluye el módulo opcional [`tools/tlalne-blood/src/timeline_validator.blood`](../tools/tlalne-blood/src/timeline_validator.blood) para probar el lenguaje **Blood** (`anomalyco/blood`) en una tarea donde encaja sin fricción: validar invariantes deterministas de timeline (`duration_ms > 0`, `source_out_ms > source_in_ms`, sin solapamientos en una misma pista) y escribir la cabecera CMX 3600 EDL usando efectos tipados `needs { std.sys.Fs }`, `fails { ValidationError }` y pruebas con `provide { std.sys.MemFs }`.

Permanece completamente desacoplado del editor principal hasta que Blood madure su soporte Windows MSVC y ecosistema FFI.
