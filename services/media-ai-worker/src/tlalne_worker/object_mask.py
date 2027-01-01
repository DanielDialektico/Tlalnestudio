"""Máscara de objeto: separa lo que la persona encierra en el monitor y lo sigue cuadro por cuadro.

No usa modelos descargados. El objeto se separa por color (GrabCut) dentro del recuadro dibujado, el flujo
óptico lo lleva al cuadro siguiente y ahí se vuelve a ajustar al borde.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterator

# Lado mayor con el que se busca el objeto. El borde se afina después sobre la imagen grande.
WORK_SIDE = 512
# Lado mayor de la máscara guardada.
MATTE_SIDE = 1280
# Con menos de esta fracción del cuadro se considera que el objeto salió.
LOST_AREA = 0.0002


@dataclass(frozen=True)
class Region:
    """Recuadro en fracciones de la imagen. `add=False` quita lo que encierra."""

    x: float
    y: float
    w: float
    h: float
    add: bool = True


def _fit(image: Any, side: int) -> Any:
    import cv2

    h, w = image.shape[:2]
    k = side / max(h, w)
    if k >= 1:
        return image
    return cv2.resize(image, (max(2, round(w * k / 2) * 2), max(2, round(h * k / 2) * 2)), interpolation=cv2.INTER_AREA)


def _box(region: Region, shape: tuple[int, ...]) -> tuple[int, int, int, int]:
    h, w = shape[:2]
    x0, x1 = sorted((region.x, region.x + region.w))
    y0, y1 = sorted((region.y, region.y + region.h))
    left, top = max(0, min(w - 2, round(x0 * w))), max(0, min(h - 2, round(y0 * h)))
    return left, top, max(left + 2, min(w, round(x1 * w))), max(top + 2, min(h, round(y1 * h)))


def _window(mask: Any, margin: float) -> tuple[slice, slice] | None:
    """Zona alrededor de lo marcado, para no calcular sobre todo el cuadro."""
    import numpy as np

    ys, xs = np.nonzero(mask)
    if not len(xs):
        return None
    h, w = mask.shape
    pad = int(max(xs.max() - xs.min(), ys.max() - ys.min()) * margin) + 12
    return slice(max(0, ys.min() - pad), min(h, ys.max() + pad)), slice(max(0, xs.min() - pad), min(w, xs.max() + pad))


def _grabcut(image: Any, labels: Any, rounds: int, colors: tuple[Any, Any] | None = None) -> Any:
    """
    Reparte las zonas dudosas de `labels` entre objeto y fondo. Devuelve 0/1.

    Con `colors` usa esos colores de fondo y objeto, sin volver a aprenderlos.
    """
    import cv2
    import numpy as np

    sure = np.isin(labels, (cv2.GC_FGD, cv2.GC_PR_FGD))
    if not sure.any() or sure.all():
        return sure.astype(np.uint8)
    out = labels.copy()
    try:
        cv2.setRNGSeed(7)
        background, subject = (c.copy() for c in colors) if colors else (np.zeros((1, 65)), np.zeros((1, 65)))
        cv2.grabCut(image, out, None, background, subject, rounds, cv2.GC_EVAL_FREEZE_MODEL if colors else cv2.GC_INIT_WITH_MASK)
    except cv2.error:
        return sure.astype(np.uint8)
    return np.isin(out, (cv2.GC_FGD, cv2.GC_PR_FGD)).astype(np.uint8)


def _learn(image: Any, mask: Any) -> tuple[Any, Any] | None:
    """Colores del fondo y del objeto según una máscara 0/1."""
    import cv2
    import numpy as np

    background, subject = np.zeros((1, 65)), np.zeros((1, 65))
    if mask.sum() < 20 or mask.size - mask.sum() < 20:
        return None
    # Solo cuenta el fondo cercano, que es con el que se puede confundir.
    area = _window(mask, 0.6)
    labels = np.where(mask[area] > 0, cv2.GC_FGD, cv2.GC_BGD).astype(np.uint8)
    if not (labels == cv2.GC_BGD).any():
        return None
    try:
        cv2.setRNGSeed(7)
        cv2.grabCut(image[area], labels, None, background, subject, 1, cv2.GC_INIT_WITH_MASK)
    except cv2.error:
        return None
    return background, subject


def _clean(mask: Any, share: float = 0.06) -> Any:
    """Quita motas y tapa huecos. Un pedazo suelto se queda si mide al menos `share` del más grande."""
    import cv2
    import numpy as np

    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    mask = cv2.morphologyEx(cv2.morphologyEx(mask, cv2.MORPH_OPEN, k), cv2.MORPH_CLOSE, k, iterations=2)
    count, parts, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    if count > 2:
        areas = stats[1:, cv2.CC_STAT_AREA]
        mask = np.isin(parts, 1 + np.nonzero(areas >= areas.max() * share)[0]).astype(np.uint8)
    return mask


def select_object(image: Any, regions: list[Region]) -> Any:
    """Máscara 0/1 de lo que encierran los recuadros, al tamaño de `image`."""
    import cv2
    import numpy as np

    total = np.zeros(image.shape[:2], np.uint8)
    for region in regions:
        x0, y0, x1, y1 = _box(region, image.shape)
        # Se mira también alrededor del recuadro: de ahí sale el color del fondo.
        pad = int(max(x1 - x0, y1 - y0) * 0.35) + 10
        ox, oy = max(0, x0 - pad), max(0, y0 - pad)
        crop = image[oy : y1 + pad, ox : x1 + pad]
        labels = np.full(crop.shape[:2], cv2.GC_BGD, np.uint8)
        labels[y0 - oy : y1 - oy, x0 - ox : x1 - ox] = cv2.GC_PR_FGD
        found = np.zeros_like(total)
        found[oy : y1 + pad, ox : x1 + pad] = _clean(_grabcut(crop, labels, 5))
        if not found.any():
            # Sin diferencia de color con el fondo, vale el propio recuadro.
            found[y0:y1, x0:x1] = 1
        total = np.where(found > 0, 1 if region.add else 0, total).astype(np.uint8)
    return total


class Tracker:
    """Lleva la máscara de un cuadro al siguiente."""

    def __init__(self, image: Any, mask: Any):
        import cv2

        self.flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_FAST)
        self.gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        self.mask = mask
        # Los colores se aprenden solo en el cuadro elegido: si se aprendieran en cada paso, un poco de fondo que
        # entra a la máscara contaría como objeto en el siguiente, y la mancha crecería.
        self.colors = _learn(image, mask)
        # Si el objeto era de una pieza, un pedazo chico que se suelta es fondo que se quedó pegado al borde.
        self.share = 0.25 if cv2.connectedComponents(mask, connectivity=8)[0] <= 2 else 0.06

    def step(self, image: Any) -> Any:
        import cv2
        import numpy as np

        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        h, w = gray.shape
        if self.mask.sum() < h * w * LOST_AREA:
            self.gray, self.mask = gray, np.zeros_like(self.mask)
            return self.mask
        # De dónde viene cada píxel nuevo: se busca hacia atrás para no dejar huecos.
        back = self.flow.calc(gray, self.gray, None)
        gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
        moved = cv2.remap(self.mask.astype(np.float32), gx + back[..., 0], gy + back[..., 1], cv2.INTER_LINEAR, borderValue=0)
        guess = (moved > 0.5).astype(np.uint8)
        area = _window(guess, 0.25)
        if area is None:
            self.gray, self.mask = gray, np.zeros_like(self.mask)
            return self.mask
        # Solo la franja del borde queda en duda; el interior y el fondo lejano ya se conocen.
        band = max(2, round(max(h, w) * 0.008))
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (band * 2 + 1, band * 2 + 1))
        local = guess[area]
        labels = np.where(local > 0, cv2.GC_PR_FGD, cv2.GC_PR_BGD).astype(np.uint8)
        labels[cv2.erode(local, k, borderValue=1) > 0] = cv2.GC_FGD
        labels[cv2.dilate(local, k) == 0] = cv2.GC_BGD
        refined = _clean(_grabcut(image[area], labels, 1, self.colors), self.share)
        # Un salto brusco de tamaño es un error de color, no el objeto.
        if not 0.8 <= refined.sum() / max(1, local.sum()) <= 1.25:
            refined = local
        mask = np.zeros_like(guess)
        mask[area] = refined
        self.gray, self.mask = gray, mask
        return mask


def upscale(mask: Any, image: Any) -> Any:
    """Lleva la máscara al tamaño de `image` pegando el borde a los contornos (filtro guiado). Devuelve 0 a 1."""
    import cv2
    import numpy as np

    size = (image.shape[1], image.shape[0])
    if not mask.any():
        return np.zeros(image.shape[:2], np.float32)
    small = (mask.shape[1], mask.shape[0])
    guide = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
    g = cv2.resize(guide, small, interpolation=cv2.INTER_AREA)
    m = mask.astype(np.float32)
    blur = lambda v: cv2.blur(v, (7, 7))  # noqa: E731
    mg, mm = blur(g), blur(m)
    a = (blur(g * m) - mg * mm) / (blur(g * g) - mg * mg + 1e-4)
    b = mm - a * mg
    big = lambda v: cv2.resize(blur(v), size, interpolation=cv2.INTER_LINEAR)  # noqa: E731
    return np.clip((np.clip(big(a) * guide + big(b), 0, 1) - 0.5) * 2.2 + 0.5, 0, 1)


def _read(source: Path, first: int, count: int) -> Iterator[Any]:
    import cv2

    cap = cv2.VideoCapture(str(source))
    if not cap.isOpened():
        raise RuntimeError("No se pudo abrir el video para la máscara de objeto.")
    try:
        if first > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, first)
        for _ in range(count):
            ok, frame = cap.read()
            if not ok or frame is None:
                return
            yield frame
    finally:
        cap.release()


def track_object(source: Path, regions: list[Region], first: int, seed: int, count: int, progress: Any) -> Iterator[tuple[Any, Any]]:
    """
    Sigue el objeto por `count` cuadros desde `first`; `seed` es el cuadro donde se eligió.

    Entrega (imagen, máscara 0 a 1) en orden. `progress` recibe la fracción hecha del seguimiento.
    """
    import cv2
    import numpy as np

    # Los cuadros chicos se guardan comprimidos: hay que recorrerlos hacia los dos lados.
    shots = [cv2.imencode(".jpg", _fit(f, WORK_SIDE), [cv2.IMWRITE_JPEG_QUALITY, 95])[1] for f in _read(source, first, count)]
    if not shots:
        raise RuntimeError("No se procesó ningún fotograma.")
    load = lambda n: cv2.imdecode(shots[n], cv2.IMREAD_COLOR)  # noqa: E731
    start = min(max(0, seed - first), len(shots) - 1)
    chosen = select_object(load(start), regions)
    packed: dict[int, Any] = {start: np.packbits(chosen)}
    done = 1
    for step in (1, -1):
        tracker = Tracker(load(start), chosen)
        n = start + step
        while 0 <= n < len(shots):
            packed[n] = np.packbits(tracker.step(load(n)))
            done += 1
            progress(done / len(shots))
            n += step
    shape, total = chosen.shape, chosen.size
    for n, frame in enumerate(_read(source, first, len(shots))):
        image = _fit(frame, MATTE_SIDE)
        yield image, upscale(np.unpackbits(packed[n])[:total].reshape(shape), image)
