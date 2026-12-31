# Efectos, animaciones, color y audio — Fases 2 y 3 (`Tlalnestudio`)

Documentación técnica de los sistemas de animación, transiciones, efectos visuales, gradación de color (LUTs `.cube`), **Shader Pixel Art Dialéktico** y cadena profesional de audio implementados en `Tlalnestudio v0.3.0-dev` (esquema `.tlalne` `v1.2.0`).

---

## 1. Keyframes y curvas Bézier (Fase 2)

- **Motor en cliente:** [`apps/desktop/src/engine/keyframes.ts`](../apps/desktop/src/engine/keyframes.ts).
  - Solver exacto `cubic-bezier(x1, y1, x2, y2)` mediante **Newton-Raphson** (8 iteraciones).
  - Tipos de interpolación: `linear`, `hold`, `ease-in`, `ease-out`, `ease-in-out`, `cubic-bezier`.
  - Propiedades animables: `x`, `y`, `scale`, `rotation`, `opacity`, `volumeDb`.
- **Presets de animación rápida (1 clic):**
  - `fade-in-out` · `zoom-in-smooth` · `slide-up-in` · `pop-in` · `camera-shake`.
- **UI:** botones `◆` por propiedad en la pestaña **FX**, gráfica SVG reactiva de la curva Bézier y **rombos Oro Moneda (`#E8B04B`)** dibujados en su posición exacta sobre el clip en el timeline.
- **Exportación FFmpeg (`renderer.py`):** `_build_keyframe_expr` compila los keyframes de `x` e `y` en expresiones por tramos `if(lt(t\,...)\,...,...)` compatibles con `overlay` y `h264_nvenc`.

---

## 2. Transiciones y control de tiempo (Fase 2)

- **Transiciones de entrada/salida (`transitionIn` / `transitionOut`):**
  - `cross-dissolve`, `dip-to-black`, `wipe-left`, `wipe-right`, `slide-left`, `zoom-in`, `pixelize`, `glitch`.
  - Preview inmediato en `ProgramMonitor.tsx` y cuñas ámbar sobre los bordes del clip en `TimelinePanel.tsx`.
  - En exportación FFmpeg: `fade=alpha=1` (dissolve), `fade` a negro (`dip-to-black`) y expresión deslizante en `overlay` (`slide-left`).
- **Velocidad, Reversa y Freeze Frame:**
  - Velocidad de `0.25x` a `4x` (`setpts` + `atempo` encadenado).
  - **Reversa:** `reverse` en video y `areverse` en audio (siempre después de `trim`/`atrim` para no saturar RAM). Insignia `REV` en el timeline.
  - **Cuadro congelado (Freeze Frame):** crea un clip de 2 s desde el fotograma bajo el cabezal (`trim` de 1 cuadro + `tpad=stop_mode=clone`). Insignia `FRZ` en el timeline.

---

## 3. Color tipo Lumetri, LUTs 3D `.cube` y Efectos FX (Fase 3)

### LUTs `.cube` integrados ([`luts.py`](../services/media-ai-worker/src/tlalne_worker/luts.py))
Al iniciar, el worker genera 3 LUTs 3D reales (`17×17×17`) en `services/media-ai-worker/luts/`:
- **`dialektico_noche.cube`** — sombras azul-violeta Noche (`#0F0912`) y acentos cian (`#3FE0D0`).
- **`dialektico_pergamino.cube`** — calidez editorial sepia/ámbar (`#E9D3B0`).
- **`dialektico_cine_rojo.cube`** — alto contraste cinematográfico que realza rojos profundos (`#730303`).

También soporta subir `.cube` personalizados (`POST /api/luts/upload`, `GET /api/luts`, `GET /api/luts/{lut_id}`) y previsualizarlos con [`cubeLut.ts`](../apps/desktop/src/engine/cubeLut.ts).

### Controles de color y scope Aleacor
- `eq`: exposición (`brightness`), contraste, saturación.
- `colorbalance`: temperatura, tinte, altas luces y sombras.
- Tarjeta **Aleacor (`#5CCB5F`)** con **Scope Histograma RGB** reactivo en la pestaña **Color**.

### Efectos visuales en preview y exportación FFmpeg
| Efecto | Filtro FFmpeg | Detalle |
| --- | --- | --- |
| **Pixel Art Dialéktico** | `scale` `neighbor` + `lutrgb` | Inspirado en la Sección 05 del manual (`360 px` por defecto + cuantización de paleta) |
| **Desenfoque (Blur)** | `gblur` | Sigma `0..24 px` |
| **Nitidez (Sharpen)** | `unsharp` | Matriz 5×5 |
| **Viñeta** | `vignette` | Oscurecimiento radial suave |
| **Aberración cromática** | `rgbashift` | Desplazamiento horizontal R/B |
| **Chroma Key clásico** | `chromakey` | Pantalla verde tradicional (`color`, `similarity`, `blend`) |
| **Recorte (Crop)** | `crop` | Porcentajes arriba/abajo/izquierda/derecha |
| **Fusión (Blend mode)** | CSS `mix-blend-mode` | `normal`, `screen`, `multiply`, `overlay` |

---

## 4. Mezclador y cadena profesional de audio (Fase 3)

- **Por pista (`A1`, `A2`, ...):** vúmetros segmentados pixel art (**Verde Poción → Oro Moneda → Rojo Señal**), `Mute` y `Solo`.
- **Por clip de audio:**
  - Volumen dB (con soporte de keyframe `◆`), `fadeInSec` / `fadeOutSec` con curvas `qsin` (*Constant Power*), `exp` (*Exponential*) y `tri` (*Linear*) vía `afade`.
  - **EQ de 3 bandas:** `equalizer` en `100 Hz` (graves), `1 kHz` (medios) y `8 kHz` (agudos).
  - **Compresor de voz:** `acompressor=threshold=-18dB:ratio=3:attack=20:release=200`.
  - **Reducción de ruido de voz:** `afftdn=nr={strength}:nf=-25` (FFT local sin descargas adicionales).
- **Bus Master:** ganancia global y **normalización EBU R128 (`loudnorm=I=-14.0:TP=-1.5:LRA=11`)** lista para YouTube y Reels.
