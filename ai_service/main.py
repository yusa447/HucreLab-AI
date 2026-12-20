import logging
import os
import platform
import sys
import torch
from fastapi import FastAPI, Request, HTTPException
from starlette.concurrency import run_in_threadpool

try:
    from .inference import (
        Segmenter,
        InvalidImage,
        CudaOomError,
        decode_image,
        MAX_BYTES,
        MODEL_NAME,
    )
except ImportError:
    from inference import (
        Segmenter,
        InvalidImage,
        CudaOomError,
        decode_image,
        MAX_BYTES,
        MODEL_NAME,
    )

app = FastAPI(title="Hasta Sesi Cellpose API", version="1.0.0")
segmenter = Segmenter()


def _get_hardware_info(use_gpu: bool) -> dict:
    try:
        cuda_available = bool(torch.cuda.is_available())
    except Exception:
        cuda_available = False

    gpu_name = None
    vram_total_gb = None
    vram_total_mib = None
    if cuda_available:
        try:
            idx = torch.cuda.current_device()
            props = torch.cuda.get_device_properties(idx)
            raw_name = getattr(props, "name", None) or torch.cuda.get_device_name(idx)
            gpu_name = str(raw_name).strip()[:120] if raw_name else None
            total_bytes = int(getattr(props, "total_memory", 0) or 0)
            if total_bytes > 0:
                vram_total_mib = int(round(total_bytes / (1024 ** 2)))
                vram_total_gb = round(total_bytes / (1024 ** 3), 2)
        except Exception:
            gpu_name = None
            vram_total_gb = None
            vram_total_mib = None

    cpu_raw = (platform.processor() or platform.machine() or "CPU").strip()
    return {
        "execution_mode": "gpu" if use_gpu else "cpu",
        "cuda_available": cuda_available,
        "gpu_name": gpu_name,
        "vram_total_gb": vram_total_gb,
        "vram_total_mib": vram_total_mib,
        "cpu_name": cpu_raw[:96] if cpu_raw else "CPU",
        "cpu_cores": int(os.cpu_count() or 1),
    }


@app.get("/health")
def health():
    hw = _get_hardware_info(segmenter.gpu)
    return {
        "status": "ok",
        "model": MODEL_NAME,
        "loaded": segmenter.model is not None,
        "model_dir": os.environ.get("CELLPOSE_LOCAL_MODELS_PATH"),
        "model_path": segmenter.model_path,
        "python_executable": sys.executable,
        "device": "cuda" if segmenter.gpu else "cpu",
        "execution_mode": hw["execution_mode"],
        "cuda_available": hw["cuda_available"],
        "gpu_name": hw["gpu_name"],
        "vram_total_gb": hw["vram_total_gb"],
        "vram_total_mib": hw["vram_total_mib"],
        "cpu_name": hw["cpu_name"],
        "cpu_cores": hw["cpu_cores"],
        "tile": segmenter.tile,
        "busy": segmenter.lock.locked(),
    }


@app.post("/segment")
async def segment(request: Request):
    # Sinirli eszamanlilik: 1 aktif + en fazla 1 bekleyen istek; fazlasini hemen 429 ile reddet.
    if not segmenter.queue_gate.acquire(blocking=False):
        raise HTTPException(
            429,
            "Model servisi şu an yoğun. Mevcut analiz tamamlandıktan sonra tekrar deneyin.",
        )
    try:
        payload = bytearray()
        async for chunk in request.stream():
            payload.extend(chunk)
            if len(payload) > MAX_BYTES:
                raise HTTPException(413, "Görüntü 5 MB sınırını aşıyor.")
        rgb = await run_in_threadpool(decode_image, bytes(payload))
        return await run_in_threadpool(segmenter.analyze, rgb)
    except HTTPException:
        raise
    except InvalidImage as exc:
        raise HTTPException(400, str(exc)) from exc
    except CudaOomError as exc:
        logging.warning("CUDA OOM: %s", exc)
        raise HTTPException(503, str(exc)) from exc
    except Exception as exc:
        logging.exception("Model inference başarısız")
        raise HTTPException(503, "Hücre analiz modeli çalıştırılamadı.") from exc
    finally:
        segmenter.queue_gate.release()
