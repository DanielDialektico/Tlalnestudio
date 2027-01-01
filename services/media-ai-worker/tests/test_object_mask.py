import subprocess
from types import SimpleNamespace

import numpy as np
import pytest

cv2 = pytest.importorskip("cv2")

from tlalne_worker import matting  # noqa: E402
from tlalne_worker.media import find_binary  # noqa: E402
from tlalne_worker.models import ObjectMaskRequest, ObjectRegion  # noqa: E402
from tlalne_worker.object_mask import Region, Tracker, select_object  # noqa: E402

W, H, FPS, N = 320, 180, 30, 30
RNG = np.random.default_rng(3)
# Fondo con textura para que el flujo óptico tenga de dónde agarrarse.
BACK = np.kron(RNG.integers(40, 120, (H // 6, W // 6 + 1, 3)), np.ones((6, 6, 1)))[:H, :W]
SKIN = np.kron(RNG.integers(-20, 20, (10, 10, 1)), np.ones((6, 6, 1)))


def _center(n: int) -> tuple[float, float]:
    return 90 + n * 4, 80 + 20 * np.sin(n / 6)


def _truth(n: int) -> np.ndarray:
    cx, cy = _center(n)
    yy, xx = np.mgrid[0:H, 0:W]
    return (xx - cx) ** 2 + (yy - cy) ** 2 < 28**2


def _picture(n: int) -> np.ndarray:
    img, (cx, cy) = BACK.copy(), _center(n)
    for y, x in zip(*np.nonzero(_truth(n))):
        img[y, x] = np.array([215, 90, 50]) + SKIN[int(y - cy + 30), int(x - cx + 30)]
    return img.clip(0, 255).astype(np.uint8)


@pytest.fixture(scope="module")
def ball(tmp_path_factory):
    path = tmp_path_factory.mktemp("obj") / "bola.mp4"
    data = b"".join(_picture(n).tobytes() for n in range(N))
    cmd = [find_binary("ffmpeg"), "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-pix_fmt", "yuv420p", "-crf", "14", str(path)]
    subprocess.run(cmd, input=data, check=True)
    return path


@pytest.fixture
def asset(monkeypatch):
    def use(path, kind="video"):
        meta = SimpleNamespace(id="bola", name="bola", kind=kind, sourcePath=str(path), durationSec=N / FPS, fps=FPS, width=W, height=H, hasVideo=kind == "video", hasAudio=False)
        monkeypatch.setattr(matting, "load_asset_meta", lambda _id: meta)

    return use


def _region(n: int) -> ObjectRegion:
    cx, cy = _center(n)
    return ObjectRegion(x=(cx - 38) / W, y=(cy - 38) / H, w=76 / W, h=76 / H)


def _alpha(path) -> np.ndarray:
    out = subprocess.run([find_binary("ffmpeg"), "-v", "error", "-i", str(path), "-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(out, np.uint8).reshape(-1, H, W) > 127


def _iou(a, b) -> float:
    return (a & b).sum() / (a | b).sum()


def test_follows_the_object_both_ways_on_source_time(ball, asset):
    asset(ball)
    # Elegido a la mitad, en un clip recortado que empieza en el cuadro 6.
    job = matting.start_object_job(ObjectMaskRequest(assetId="bola", regions=[_region(15)], timeSec=15 / FPS, sourceInSec=6 / FPS, sourceOutSec=1.0), sync=True)
    assert job.status == "completed", job.error
    masks = _alpha(job.alpha_path)
    assert len(masks) == N
    scores = [_iou(masks[n], _truth(n)) for n in range(6, N)]
    assert min(scores) > 0.9, scores


def test_add_remove_and_invert(ball, asset, tmp_path):
    asset(ball)
    import cv2

    def mask(**kw):
        png = matting.preview_object_mask(ObjectMaskRequest(assetId="bola", timeSec=0.0, **kw))
        return cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_UNCHANGED)[..., 3] > 127

    whole = mask(regions=[_region(0)])
    assert _iou(whole, _truth(0)) > 0.9
    assert _iou(mask(regions=[_region(0)], invert=True), ~_truth(0)) > 0.95
    assert mask(regions=[_region(0)], choke=0.5).sum() > whole.sum()
    assert mask(regions=[_region(0)], choke=-0.5).sum() < whole.sum()
    assert mask(regions=[_region(0), _region(0).model_copy(update={"add": False})]).sum() == 0


def test_preview_at_source_end_uses_last_frame(ball, asset):
    asset(ball)
    png = matting.preview_object_mask(ObjectMaskRequest(assetId="bola", regions=[_region(N - 1)], timeSec=N / FPS))
    alpha = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_UNCHANGED)[..., 3]
    assert _iou(alpha > 127, _truth(N - 1)) > 0.9


def test_still_image(asset, tmp_path):
    import cv2

    path = tmp_path / "foto.png"
    cv2.imwrite(str(path), _picture(0)[..., ::-1])
    asset(path, "image")
    job = matting.start_object_job(ObjectMaskRequest(assetId="bola", regions=[_region(0)]), sync=True)
    assert job.status == "completed", job.error
    assert matting.get_matte_file(job.matte_id, "alpha").suffix == ".png"
    assert _iou(_alpha(job.alpha_path)[0], _truth(0)) > 0.9


def test_noise_does_not_leak_background_into_the_mask():
    rng = np.random.default_rng(5)
    w, h = 512, 288
    back = cv2.resize(rng.integers(40, 200, (36, 64, 3), np.uint8), (w, h), interpolation=cv2.INTER_CUBIC)
    skin = cv2.resize(rng.integers(0, 90, (10, 10, 3), np.uint8), (90, 110), interpolation=cv2.INTER_CUBIC) + np.array([20, 60, 150], np.uint8)

    def shot(n: int) -> tuple[np.ndarray, np.ndarray]:
        x, y = 60 + 6 * n, 80 + int(25 * np.sin(n / 5))
        truth = np.zeros((h, w), np.uint8)
        cv2.ellipse(truth, (x + 45, y + 55), (44, 54), 0, 0, 360, 1, -1)
        image = back.copy()
        image[y : y + 110, x : x + 90] = skin
        image = np.where(truth[..., None] > 0, image, back)
        return np.clip(image + rng.normal(0, 9, image.shape), 0, 255).astype(np.uint8), truth

    image, _ = shot(0)
    tracker = Tracker(image, select_object(image, [Region(50 / w, 70 / h, 110 / w, 130 / h)]))
    for n in range(1, 50):
        image, truth = shot(n)
        assert _iou(tracker.step(image) > 0, truth > 0) > 0.8, n
