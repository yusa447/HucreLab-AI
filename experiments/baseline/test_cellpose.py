"""CellposeDINO ViT-B: official example data smoke test; not a clinical benchmark."""
import argparse
import json
import os
import time
from pathlib import Path
from urllib.request import urlretrieve
from importlib.metadata import version

ROOT = Path(__file__).resolve().parent
SAMPLE_URL = "https://www.cellpose.org/static/data/imgs_cyto3.npz"

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--device", choices=("cuda", "cpu"), default="cuda")
    parser.add_argument("--index", type=int, default=9)
    parser.add_argument("--tile", type=int, default=384)
    parser.add_argument("--output", type=Path, default=ROOT / "results")
    args = parser.parse_args()
    import numpy as np
    import torch
    from PIL import Image
    from cellpose import models, metrics
    if args.device == "cuda" and not torch.cuda.is_available():
        raise SystemExit("CUDA kullanilamiyor. GPU testi icin CUDA PyTorch kurulumu gerekli. CPU testi: --device cpu")
    use_gpu = args.device == "cuda"
    if not use_gpu:
        torch.set_num_threads(min(4, os.cpu_count() or 1))
    else:
        print("GPU:", torch.cuda.get_device_name(0), flush=True)
        torch.cuda.reset_peak_memory_stats()
    print("PyTorch:", torch.__version__, "| Cellpose:", version("cellpose"), flush=True)

    sample = ROOT / "imgs_cyto3.npz"
    if not sample.exists():
        print("Resmi Cellpose ornek verisi indiriliyor...", flush=True)
        tmp = sample.with_suffix(".part")
        urlretrieve(SAMPLE_URL, tmp)
        tmp.replace(sample)
    # The official notebook's NPZ contains Python objects: only load this trusted original file.
    with np.load(sample, allow_pickle=True) as f:
        data = f["arr_0"].item()
    if not 0 <= args.index < len(data["imgs"]):
        raise SystemExit("Gecersiz ornek indeksi.")
    img = np.asarray(data["imgs"][args.index], dtype=np.float32)
    truth = np.asarray(data["masks_true"][args.index], dtype=np.int32)
    if img.ndim != 3 or img.shape[1:] != truth.shape:
        raise RuntimeError(f"Beklenmeyen veri sekli: {img.shape}, {truth.shape}")
    # Official 2-channel microscopy data: pad the third channel with zeros.
    if img.shape[0] == 2:
        img = np.concatenate([img, np.zeros_like(img[:1])], axis=0)
    if img.shape[0] != 3:
        raise RuntimeError(f"Beklenmeyen kanal sayisi: {img.shape}")
    print("Goruntu:", img.shape, "| Model yukleniyor...", flush=True)
    t = time.perf_counter()
    model = models.CellposeModel(gpu=use_gpu, pretrained_model="cpdino-vitb")
    if Path(model.pretrained_model).name != "cpdino-vitb":
        raise RuntimeError(f"Model adi beklenenden farkli: {model.pretrained_model}")
    if args.device not in str(model.device):
        raise RuntimeError(f"Model beklenen cihazda degil: {model.device}")
    if use_gpu:
        torch.cuda.synchronize()
    load_seconds = time.perf_counter() - t
    print("Model hazir. Inference basliyor...", flush=True)
    if use_gpu:
        torch.cuda.reset_peak_memory_stats()
    t = time.perf_counter()
    with torch.inference_mode():
        masks, _, _ = model.eval(img, channel_axis=0, batch_size=1, bsize=args.tile)
    if use_gpu:
        torch.cuda.synchronize()
    inference_seconds = time.perf_counter() - t
    masks = np.asarray(masks, dtype=np.int32)
    if masks.shape != truth.shape:
        raise RuntimeError(f"Cikti boyutu uyusmuyor: {masks.shape}")
    count = int(np.count_nonzero(np.unique(masks) > 0))
    truth_count = int(np.count_nonzero(np.unique(truth) > 0))
    # Cellpose AP = TP/(TP+FP+FN) at an instance IoU threshold, not COCO mAP.
    ap, tp, fp, fn = metrics.average_precision(truth, masks, threshold=[0.5, 0.75])
    ap = np.asarray(ap).ravel()
    gt_fg, pred_fg = truth > 0, masks > 0
    denom = int(gt_fg.sum() + pred_fg.sum())
    dice = 2 * int((gt_fg & pred_fg).sum()) / denom if denom else None

    out = args.output
    out.mkdir(parents=True, exist_ok=True)
    np.save(out / "masks.npy", masks)
    np.save(out / "ground_truth.npy", truth)
    vis = np.zeros_like(img, dtype=np.uint8)
    for i, c in enumerate(img):
        lo, hi = np.percentile(c, [1, 99])
        if hi > lo:
            vis[i] = np.clip((c - lo) / (hi - lo) * 255, 0, 255).astype(np.uint8)
    rgb = vis.transpose(1, 2, 0)
    Image.fromarray(rgb).save(out / "original.png")
    def color_mask(mask):
        rng = np.random.default_rng(42)
        palette = rng.integers(45, 256, size=(int(mask.max()) + 1, 3), dtype=np.uint8)
        palette[0] = 0
        colors = palette[mask]
        return np.where((mask > 0)[..., None], (rgb.astype(float) * .40 + colors * .60).astype(np.uint8), rgb)
    Image.fromarray(color_mask(masks)).save(out / "prediction.png")
    Image.fromarray(color_mask(truth)).save(out / "ground_truth.png")
    report = {
        "status": "completed", "model": "cpdino-vitb", "cellpose_version": version("cellpose"),
        "torch_version": str(torch.__version__), "device": str(model.device),
        "gpu_name": torch.cuda.get_device_name(0) if use_gpu else None,
        "sample_url": SAMPLE_URL, "sample_index": args.index, "shape": list(img.shape),
        "batch_size": 1, "tile_size": args.tile,
        "load_seconds_including_download_if_needed": round(load_seconds, 3),
        "inference_seconds": round(inference_seconds, 3),
        "peak_cuda_allocated_mib": round(torch.cuda.max_memory_allocated() / 2**20, 2) if use_gpu else None,
        "peak_cuda_reserved_mib": round(torch.cuda.max_memory_reserved() / 2**20, 2) if use_gpu else None,
        "predicted_cells": count, "annotated_cells": truth_count, "absolute_count_error": abs(count-truth_count),
        "cellpose_ap_iou_50": float(ap[0]), "cellpose_ap_iou_75": float(ap[1]),
        "foreground_dice": dice,
        "warning": "Single official example; not independent validation, dataset leakage not excluded."
    }
    (out / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2), flush=True)

if __name__ == "__main__":
    main()
