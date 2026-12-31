# Identidad visual de Tlalnestudio · Dialéktico Códice Pixel

Tlalnestudio adopta la **Edición 1.5** del Manual de Identidad de **Dialéktico** (*31 de diciembre de 2026*), adaptando la disciplina visual **Códice Pixel** a un espacio de trabajo oscuro de edición de video no lineal (NLE).

> **Principio rector:** un marco con oficio — sin bordes redundantes que compitan con el video ni con el timeline.

---

## 1. Paleta oficial y función en el editor

Fuente canónica: `apps/desktop/public/brand/paleta.json`.

| Token CSS | Color | HEX | Función dentro de Tlalnestudio |
| --- | --- | --- | --- |
| `--rojo` | Rojo Dialéktico (oficial) | `#730303` | Botón primario (*Exportar*), pestaña activa de panel, sello de app |
| `--senal` | Rojo Señal | `#B90101` | Cabezal de reproducción (*playhead*), modo cuchilla activo, picos de saturación |
| `--noche` | Noche | `#0F0912` | Fondo global de la aplicación y ventana nativa |
| `--panel` | Panel / Noche 2 | `#1B1220` | Superficies de paneles acoplables (Bin, Inspector, Timeline) y cuadros de diálogo |
| `--carbon` | Carbón | `#181818` | Fondo del monitor de video y consola de exportación |
| `--negro` | Negro | `#000000` | Contornos pixel y sombras sólidas |
| `--blanco` | Blanco | `#FFFFFF` | Texto principal sobre fondos oscuros y sobre Rojo Dialéktico (12.05:1) |
| `--pergamino` | Pergamino | `#E9D3B0` | Superficie alterna tipo *hoja de expediente* (notas/guion) |
| `--tinta` | Tinta sepia | `#2B1B12` | Texto sobre Pergamino (11.36:1) |
| `--cian` | Cian Arcano | `#3FE0D0` | Clip seleccionado, foco de teclado WCAG AA, pista de video activa (11.97:1 sobre Noche) |
| `--oro` | Oro Moneda | `#E8B04B` | Keyframes, marcadores, pista de subtítulos y barra de progreso |
| `--verde` | Verde Poción | `#5CCB5F` | Pistas de audio, *waveforms* y vúmetro en rango seguro |
| `--rosa` | Rosa Mmerf | `#FF66CC` | Funciones y capas de IA (subtítulos Whisper, eliminación de fondo sin pantalla verde) |
| `--grafito` | Grafito | `#413F3F` | Separadores sutiles y rejilla de la regla temporal |
| `--gris` | Gris | `#7A7A7A` | Etiquetas secundarias y metadatos |
| `--sangre` | Sangre | `#4A0408` | Sombra roja de controles primarios |

---

## 2. Geometría Códice Pixel

La firma geométrica es la **muesca escalonada de `4px / 8px`** en la esquina superior derecha, consistente con el isotipo aprobado **«IA en escalón»** (`isotipo-ia.svg`).

```css
--corte: polygon(
  0 0,
  calc(100% - 8px) 0,
  calc(100% - 8px) 4px,
  100% 4px,
  100% 100%,
  0 100%
);
```

- Aplicada con moderación en: pestañas editoriales de panel (`.dk-tab`), botón primario `.dk-btn-primary` y cuadros de diálogo (`.dk-dialog`).
- Los iconos pixel art conservan bordes nítidos mediante `image-rendering: pixelated`.

---

## 3. Tipografía y licencias

- **`Determination Mono Web` (400):** títulos de panel, código de tiempo (`00:00:00:00`), badges y encabezados cortos.
  - *Nota del manual:* la licencia comercial de Determination sigue pendiente de confirmar; se usa internamente en Tlalnestudio con fallback a `ui-monospace, monospace` si se distribuye externamente.
- **`Rubik` (variable 300–900, normal e itálica · SIL OFL 1.1):** menús, controles numéricos, inspector, subtítulos predeterminados y diálogos largos.

---

## 4. Elenco de Griseam con rol funcional

Los personajes aparecen solo donde aportan contexto real y nunca obstaculizan el monitor ni los clips:

- **Mmerf** (Rosa `#FF66CC`): estado vacío del Media Bin, asistente de IA para subtítulos y eliminación de fondo.
- **Kagnadi** (Oro `#E8B04B`): panel y progreso de exportación / diagnóstico FFmpeg y GPU (NVENC).
- **Aleacor** (Verde `#5CCB5F`): futura vista de audio/scopes (Fase 3).
- **Dialéktico** (Rojo `#B90101`): guía y plantillas de proyecto.
