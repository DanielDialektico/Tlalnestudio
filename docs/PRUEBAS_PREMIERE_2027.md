# Pruebas de edición y comparación con Premiere 2027

Se revisó la ventana de Premiere 2027 en español, sin modificar su proyecto. Se probó Tlalnestudio en Windows con Chromium de Electron, el motor local, el ejecutable empaquetado y material sintético. La comparación se centra en el flujo de edición y las funciones. No se renderizó el mismo material en Premiere ni se comprobó igualdad visual o sonora con los algoritmos de Adobe.

## Qué se puede probar

El panel **Efectos** reúne 119 entradas de vídeo, 108 transiciones de vídeo, 54 entradas de audio, 3 transiciones de audio y 16 preajustes. El conteo incluye acciones directas como recortar, centrar, crear texto o reencuadrar y dos medidores de audio. Excluye la operación interna de pista mate del listado de transiciones. Se contrastaron el inventario local en español y las listas de [efectos modernos](https://helpx.adobe.com/premiere/desktop/add-video-effects/types-of-effects/effects.html) y [transiciones modernas](https://helpx.adobe.com/premiere/desktop/add-video-effects/types-of-effects/transitions.html) de Adobe. Las 84 referencias modernas de transición y las 44 clásicas se solapan. La prueba de catálogo verifica que se puedan seleccionar los equivalentes previstos.

En **Edición → Preferencias → Línea de tiempo** del Premiere instalado se leyeron **25 fotogramas de vídeo, 1 segundo de audio y 5 segundos por imagen fija**. Son valores de esta instalación. La duración de vídeo se calcula según los fps de la secuencia. A 25 fps es un segundo y a 50 fps es medio segundo. Las duraciones guardadas se conservan. En clips cortos el motor limita la porción disponible y, si falta audio a los lados del corte, el fundido puede resultar más corto. Los cinco preajustes de color son propios y editables.

### Ejemplo local

Para la revisión se usó «Órbita», un montaje de 300 fotogramas a 25 fps en 1280 × 720. El proyecto y sus medios están en la carpeta local `Ejemplos/Orbita/`. La sección **Verificación reproducible** indica cómo ejecutar las pruebas con material sintético en cualquier instalación de desarrollo.

| Tiempo | Qué revisar |
| --- | --- |
| 0 a 4 s | Acercamiento de la portada, iris circular, destello de lente y desenfoque de zoom animado. |
| 4 a 7 s | Barrido de luz y planeta sobre el fondo turquesa original. |
| 7 a 9 s | En V2, el clip **Después · Máscara** conserva el planeta y elimina el fondo. V1 muestra el paisaje con fugas de luz. |
| 9 a 12 s | Disolución de película al cierre con resplandor mágico. La música y los sobrevuelos se ajustan por separado en A1 y A2. |

La máscara del ejemplo se calculó con el seguimiento de objeto.

### Pruebas de la interfaz

| Tarea | Cómo comprobarla | Alcance |
| --- | --- | --- |
| Buscar y comparar | En pausa, escribe «iris» y pasa el puntero por un resultado. Desplázalo horizontalmente sobre la fila. Con un único resultado, Intro lo aplica. | La vista previa usa el fotograma disponible o una muestra. La segunda imagen de las transiciones es de ejemplo. Las operaciones que necesitan datos adicionales muestran una descripción. |
| Aplicar una transición | Arrástrala al corte entre dos clips y selecciona el corte para cambiar parámetros, duración y alineación. | Hay entradas para las 44 referencias de la [lista clásica de Adobe](https://helpx.adobe.com/premiere/desktop/add-video-effects/effects-and-transitions-library/list-of-video-transitions.html). La prueba de catálogo comprueba los identificadores. La de renderizado comprueba los extremos. El corte por interpolación estima movimiento local sin reconocimiento facial. |
| Recortar con pluma | Selecciona el clip y abre **Controles de efectos → Opacidad → Pluma**. Marca al menos tres puntos y pulsa Intro o el primer vértice. | Retroceso quita el último punto y Esc cancela el trazado. Un clic en un segmento cerrado inserta otro vértice. Ctrl + clic lo elimina si quedan tres. Hasta 32 vértices rectos. |
| Delimitar un efecto | Crea una máscara dentro de un efecto de imagen, por ejemplo Mosaico. Anima la expansión y prueba la inversión. | El borrador abierto suspende la operación hasta que se cierre. Los trazados antiguos sin el punto y coma de cierre requieren cerrarse para volver a renderizarse. |
| Seguir un objeto | Selecciona la herramienta **Máscara de objeto** y arrastra un rectángulo. Mayús añade y Alt resta en el mismo fotograma. Ajusta los bordes y elige **Crear y seguir**. | El seguimiento local usa OpenCV. El resultado se aplica al recorte del clip. Puede fallar al ocultarse un objeto o si se confunde con el fondo. El trabajo continúa durante la reproducción. Si cambia el proyecto, la secuencia o el tramo, comprueba el resultado y repite el análisis si hace falta. |
| Estabilizar | Aplica **Estabilizador de cámara** y pulsa **Analizar movimiento** en Controles de efectos. | Corrige traslación y giro. Vuelve a analizar tras cambiar la velocidad, el sentido o el material de origen. La corrección de obturador rodante es manual. |
| Reencuadrar | Con un fotograma visible, aplica **Encuadre automático por fotograma** o **Alinear automáticamente**. | El primero centra el contraste y ajusta la escala. El segundo centra el contenido visible según su transparencia. Usan los controles de Movimiento y respetan los fotogramas clave. Para seguir un sujeto a lo largo del tiempo hay que marcar posiciones adicionales. |

## Verificación reproducible

Desde la raíz, con las dependencias de [instalación](SETUP.md) y el binario de Electron disponibles, ejecuta en PowerShell

```powershell
pnpm --dir apps/desktop test
pnpm --dir apps/desktop test:monitor
pnpm --dir apps/desktop build
Push-Location services/media-ai-worker
.venv/Scripts/python -m pytest -q
Pop-Location
```

- Vitest comprueba selección, vínculos, edición, historial, búsqueda, seguimiento y catálogo. Se excluyen los respaldos de `release`.
- La prueba de Electron usa una ventana aislada y el motor WebGL real. Comprueba el procesamiento de la pila, extremos de transiciones, la orientación vertical del recorte, el teclado de la pluma, la vista previa y la aplicación desde el buscador.
- Pytest comprueba audio y vídeo. Incluye lecturas de píxeles de MP4, seguimiento en ambos sentidos, inversión, expansión animada, máscara aplicada a color y generación de miniaturas de imágenes fijas. En la prueba de estabilización, una toma sintética con vaivén de ±5 píxeles debe quedar con desviación estándar inferior a 1 píxel. El criterio solo se aplica a ese patrón.
- En equipos sin OpenGL algunas pruebas de GPU se omiten. Revisa el recuento de omisiones antes de interpretar el resultado.

## Diferencias pendientes

- **Máscaras.** Falta una biblioteca de máscaras sin asignar, reutilización de un mismo seguimiento en varios efectos, tangentes Bézier de la pluma y combinación booleana de varias formas por efecto. [Máscaras de objeto de Adobe](https://helpx.adobe.com/premiere/desktop/add-video-effects/work-with-masks/object-masking.html).
- **Efectos y transiciones.** Los controles, el tratamiento de bordes, las curvas y la interpolación son propios. La estabilización no realiza deformación local ni perspectiva. Los efectos de texto aplicados a la imagen no analizan las letras. Faltan comparaciones de movimiento y color con fuentes idénticas. [Distorsión en Premiere](https://helpx.adobe.com/premiere/desktop/add-video-effects/effects-and-transitions-library/distort-effects.html) y [transiciones modernas](https://helpx.adobe.com/premiere/desktop/add-video-effects/types-of-effects/transitions.html).
- **Audio.** El medidor y el radar calculan EBU R128 del tramo de origen con efectos, antes de volumen, velocidad y fundidos de la secuencia. El radar muestra un análisis temporal del clip. El panoramizador proyecta una fuente puntual en estéreo. La escucha binaural aproxima el retardo y la atenuación entre oídos. Para decodificar AmbiX ACN/SN3D de primer orden, coloca Binauralizer primero en la pila de un archivo de cuatro canales. La salida es estéreo. No se exporta un máster Ambisonics ni se emplea una HRTF personalizada.
- **Flujo de trabajo.** Quedan pendientes multicámara y pruebas sostenidas con material 4K, metraje de frecuencia variable y proyectos extensos. Tampoco se certifican complementos externos ni la transferencia íntegra de parámetros de archivos de Premiere.
