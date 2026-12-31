# Laboratorio experimental Blood (`tools/tlalne-blood`)

Este módulo es un **experimento aislado y opcional** en **Blood** (`anomalyco/blood`), el lenguaje de sistemas con efectos tipados (`needs` / `fails`) y pruebas nativas sin *lifetimes* tipo Rust.

## Por qué está desacoplado del editor principal
Como se documentó en [docs/ARQUITECTURA.md](../../docs/ARQUITECTURA.md), Blood está en pre-alfa temprano y su target de Windows (`x86_64-pc-windows-msvc`) es experimental y carece de ecosistema FFI para FFmpeg, ONNX o Whisper. Por eso el editor usa **Tauri 2 + React/TS + FFmpeg NVENC + Python/`uv`**, mientras que este laboratorio aprovecha Blood exactamente donde brilla: **validación determinista de invariantes de timeline** sin tocar C FFI pesado.

## Qué implementa `src/timeline_validator.blood`
- Validación de rangos de clips (`duration_ms > 0`, `source_out_ms > source_in_ms`).
- Detección de solapamientos en una misma pista.
- Cálculo determinista de duración total del timeline.
- Generación de cabecera **CMX 3600 EDL** declarando la capacidad `needs { std.sys.Fs }`.
- Pruebas en memoria con `provide { std.sys.MemFs }`.

## Cómo ejecutarlo cuando instales Blood
Requisitos experimentales en Windows (ver repo oficial `anomalyco/blood`):
- Clang 16+, `lld-link.exe` y Visual Studio Build Tools (C++ desktop workload + Windows SDK).

```powershell
blood check tools/tlalne-blood/src/timeline_validator.blood
blood test tools/tlalne-blood/src/timeline_validator.blood
```
