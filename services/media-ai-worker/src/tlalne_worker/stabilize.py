"""Estabilización de posición y rotación en coordenadas del fotograma original."""
from __future__ import annotations

import math
from pathlib import Path


def camera_path(path: Path, start: float, end: float) -> dict:
    import cv2
    import numpy as np

    cap = cv2.VideoCapture(str(path))
    try:
        fps = cap.get(cv2.CAP_PROP_FPS)
        if not cap.isOpened() or not math.isfinite(fps) or fps <= 0 or end <= start:
            raise ValueError("No se pudo leer el tramo de vídeo.")
        first = int(start * fps + 0.001)
        cap.set(cv2.CAP_PROP_POS_FRAMES, first)
        previous = None
        moves, cuts = [], [0]
        detected = 0
        for _ in range(first, math.ceil(end * fps)):
            ok, frame = cap.read()
            if not ok:
                break
            h, w = frame.shape[:2]
            scale = min(1, 640 / max(w, h))
            gray = cv2.cvtColor(cv2.resize(frame, (round(w*scale), round(h*scale)), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
            if previous is None:
                previous = gray
                moves.append((0, 0, 0))
                continue
            corners = cv2.goodFeaturesToTrack(previous, 220, 0.015, 7)
            matrix = None
            if corners is not None and len(corners) >= 8:
                current, status, error = cv2.calcOpticalFlowPyrLK(previous, gray, corners, None)
                valid = (status.ravel() == 1) & (error.ravel() < 25)
                if valid.sum() >= 8:
                    matrix, inliers = cv2.estimateAffinePartial2D(corners[valid], current[valid], ransacReprojThreshold=2.5)
                    if matrix is not None and (inliers.sum() < 6 or inliers.mean() < 0.45):
                        matrix = None
            previous = gray
            if matrix is None:
                cuts.append(len(moves))
                moves.append((0, 0, 0))
                continue
            detected += 1
            size = np.array(gray.shape[::-1])
            center = size / 2
            dx, dy = (matrix[:, :2] @ center + matrix[:, 2] - center) / size
            moves.append((dx, dy, math.degrees(math.atan2(matrix[1, 0], matrix[0, 0]))))
    finally:
        cap.release()
    if not detected:
        raise ValueError("No hay suficientes puntos de referencia para estabilizar este tramo.")
    # Suavizar cada toma sin propagar un salto de montaje a la siguiente.
    corrections = np.zeros((len(moves), 3))
    radius = max(1, round(fps * 0.35))
    kernel = np.exp(-0.5 * (np.arange(-radius, radius + 1) / (radius / 2)) ** 2)
    for left, right in zip(cuts, cuts[1:] + [len(moves)]):
        path_xy = np.cumsum(moves[left:right], axis=0)
        for k in range(3):
            values = path_xy[:, k]
            smooth = np.convolve(np.pad(values, radius, mode="reflect"), kernel / kernel.sum(), mode="valid")
            corrections[left:right, k] = smooth - values
    return {"fps": fps, "first": first, "samples": corrections.round(6).tolist()}
