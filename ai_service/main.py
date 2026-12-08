import logging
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


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model": MODEL_NAME,
        "loaded": segmenter.model is not None,
        "device": "cuda" if segmenter.gpu else "cpu",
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
