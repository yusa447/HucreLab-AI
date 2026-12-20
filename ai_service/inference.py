"""Baseline: upstream pretrained CellposeDINO ViT-B, no training or modifications."""
import base64
import hashlib
import io
import os
import threading
import time
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
import torch

_DEFAULT_CELLPOSE_MODELS = Path(__file__).resolve().parents[1] / ".local" / "models" / "cellpose"
os.environ.setdefault("CELLPOSE_LOCAL_MODELS_PATH", str(_DEFAULT_CELLPOSE_MODELS))
from cellpose import models

MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 4_000_000
MODEL_NAME = "cpdino-vitb"
EXPECTED_MODEL_SHA256 = "3ED4C06A3963AB13FF377D4E2957174AAAF637434EB031AE9931FCBFAF9A217F"
EXPECTED_MODEL_SIZE = 343599997


class InvalidImage(ValueError):
    pass


class CudaOomError(RuntimeError):
    pass


class ServiceBusyError(RuntimeError):
    pass


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def decode_image(payload):
    if not payload or len(payload) > MAX_BYTES:
        raise InvalidImage("Görüntü boş veya 5 MB sınırını aşıyor.")
    try:
        with Image.open(io.BytesIO(payload)) as image:
            if image.format not in ("PNG", "JPEG", "WEBP", "TIFF"):
                raise InvalidImage("PNG, JPEG, WEBP veya tek kare TIFF yükleyin.")
            if getattr(image, "n_frames", 1) != 1:
                raise InvalidImage("Yalnızca tek kareli 2D görüntüler desteklenir.")
            if min(image.size) < 32 or image.width * image.height > MAX_PIXELS:
                raise InvalidImage("Görüntü en az 32×32 ve en çok 4 milyon piksel olmalı.")
            return np.asarray(ImageOps.exif_transpose(image).convert("RGB")).copy()
    except (OSError, Image.DecompressionBombError, ValueError) as exc:
        if isinstance(exc, InvalidImage):
            raise
        raise InvalidImage("Geçerli bir mikroskop görüntüsü yükleyin.") from exc


def png_b64(image):
    buf = io.BytesIO()
    Image.fromarray(image).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


class Segmenter:
    def __init__(self):
        mode = os.getenv("CELLPOSE_DEVICE", "auto")
        if mode not in ("auto", "cpu", "cuda"):
            raise RuntimeError("CELLPOSE_DEVICE auto, cpu veya cuda olmalı.")
        if mode == "cuda" and not torch.cuda.is_available():
            raise RuntimeError("CUDA kullanılamıyor.")
        self.gpu = mode != "cpu" and torch.cuda.is_available()
        self.tile = int(os.getenv("CELLPOSE_TILE", "384"))
        if self.tile not in (256, 384):
            raise RuntimeError("CELLPOSE_TILE 256 veya 384 olmalı.")
        if not self.gpu:
            torch.set_num_threads(min(4, os.cpu_count() or 1))
        self.verify_hash = os.getenv("CELLPOSE_VERIFY_SHA256", "1") != "0"
        self.model = None
        self.model_path = None
        self.model_sha256 = None
        self.lock = threading.Lock()
        # 1 aktif + en fazla 1 bekleyen istek; sinirsiz kuyruk olusmasini engeller.
        self.queue_gate = threading.Semaphore(2)

    def _ensure_model_loaded(self):
        if self.model is not None:
            return
        self.model = models.CellposeModel(gpu=self.gpu, pretrained_model=MODEL_NAME)
        model_path = Path(self.model.pretrained_model)
        if model_path.name != MODEL_NAME:
            self.model = None
            raise RuntimeError("Beklenen model yüklenemedi.")
        if self.gpu and str(self.model.device).split(":")[0] != "cuda":
            self.model = None
            raise RuntimeError("CUDA üzerinde model yüklenemedi.")
        if self.verify_hash and model_path.is_file():
            digest = _file_sha256(model_path)
            if digest != EXPECTED_MODEL_SHA256:
                self.model = None
                raise RuntimeError("Model ağırlık SHA-256 doğrulaması başarısız.")
            self.model_sha256 = digest
        self.model_path = str(model_path.resolve())

    def analyze(self, rgb):
        with self.lock:
            self._ensure_model_loaded()
            try:
                if self.gpu:
                    torch.cuda.synchronize()
                start = time.perf_counter()
                with torch.inference_mode():
                    # Baseline parametreleri (batch_size=1, bsize=self.tile) sessizce degistirilmez.
                    masks, _, _ = self.model.eval(rgb, channel_axis=-1, batch_size=1, bsize=self.tile)
                if self.gpu:
                    torch.cuda.synchronize()
                elapsed = time.perf_counter() - start
                device = str(self.model.device)
            except torch.cuda.OutOfMemoryError as exc:
                if self.gpu:
                    torch.cuda.empty_cache()
                raise CudaOomError(
                    "GPU belleği (4 GB VRAM) bu görüntü için yetersiz kaldı. "
                    "Daha küçük boyutlu bir görüntü deneyin veya servisi CELLPOSE_TILE=256 ile yeniden başlatın."
                ) from exc
            finally:
                if self.gpu:
                    torch.cuda.empty_cache()

        masks = np.asarray(masks)
        if masks.shape != rgb.shape[:2]:
            raise RuntimeError("Model çıktı boyutu geçersiz.")
        labels, counts = np.unique(masks[masks > 0], return_counts=True)
        palette = np.random.default_rng(42).integers(50, 256, size=(int(masks.max()) + 1, 3), dtype=np.uint8)
        overlay = rgb.copy()
        fg = masks > 0
        overlay[fg] = (rgb[fg].astype(np.float32) * 0.40 + palette[masks[fg]] * 0.60).astype(np.uint8)
        return {
            "model": MODEL_NAME,
            "model_path": self.model_path,
            "device": device,
            "cell_count": int(len(labels)),
            "width": int(rgb.shape[1]),
            "height": int(rgb.shape[0]),
            "inference_seconds": round(elapsed, 3),
            "foreground_percent": round(float(fg.mean() * 100), 2),
            "mean_cell_area_px": round(float(counts.mean()), 2) if len(counts) else 0,
            "overlay_png_base64": png_b64(overlay),
        }
