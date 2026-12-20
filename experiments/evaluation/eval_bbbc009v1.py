"""Independent evaluation of unmodified CellposeDINO ViT-B (cpdino-vitb) on BBBC009v1.

- Dataset: Broad Bioimage Benchmark Collection BBBC009v1 (5 Human Red Blood Cell DIC images, CC0 1.0).
- Source: https://bbbc.broadinstitute.org/BBBC009
- Reference format: 1-bit binary hand-drawn outlines (mode='1', 0=outline, 1=background/interior).
  Because BBBC009v1 does NOT supply native per-cell integer instance IDs (touching outlines create
  1..36 px stroke pockets and 101..210 px interstitial/border regions), foreground metrics (Dice, IoU)
  are computed directly from the reconstructed binary foreground mask and raw model masks (masks > 0),
  while native instance metrics (reference_cell_count, absolute_count_error, AP50, AP75) are honestly
  reported as null with full diagnostic explanation.
- No training, no weight modifications, no inference algorithm changes.
"""
from __future__ import annotations

import csv
import hashlib
import json
import time
from importlib.metadata import version
from pathlib import Path

import numpy as np
import torch
from cellpose import models
from PIL import Image, ImageDraw
from scipy import ndimage

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATASET_DIR = PROJECT_ROOT / ".local" / "datasets" / "BBBC009v1"
IMAGES_DIR = DATASET_DIR / "images" / "human_rbc_dic_images"
OUTLINES_DIR = DATASET_DIR / "outlines" / "human_rbc_dic_outlines"
OUT_DIR = PROJECT_ROOT / "experiments" / "evaluation" / "bbbc009v1"
COMP_DIR = OUT_DIR / "comparisons"

MODEL_NAME = "cpdino-vitb"
EXPECTED_SHA256 = "3ED4C06A3963AB13FF377D4E2957174AAAF637434EB031AE9931FCBFAF9A217F"
TILE_SIZE = 384
BATCH_SIZE = 1


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def reconstruct_foreground_from_binary_outline(outline_arr: np.ndarray) -> tuple[np.ndarray, dict]:
    """Reconstruct foreground mask from BBBC009v1 1-bit outline (False=outline, True=white).

    Uses 4-connectivity on white pixels so 1-pixel diagonal/orthogonal black outlines separate
    cell interiors from the exterior background. The largest white component is the exterior
    background; all other pixels (black outlines + enclosed interiors) form the foreground mask.
    """
    if outline_arr.dtype != np.bool_:
        white = outline_arr > 0
    else:
        white = outline_arr

    struct4 = np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], dtype=np.int32)
    lbl, n_white = ndimage.label(white, structure=struct4)
    counts = np.bincount(lbl.ravel())
    counts[0] = 0
    bg_label = int(np.argmax(counts))
    fg_mask = lbl != bg_label

    interior_areas = [int(counts[i]) for i in range(1, n_white + 1) if i != bg_label]
    diag = {
        "outline_pixels": int((~white).sum()),
        "background_pixels": int(counts[bg_label]),
        "foreground_pixels": int(fg_mask.sum()),
        "foreground_percent": round(float(fg_mask.mean() * 100.0), 2),
        "total_enclosed_white_regions": len(interior_areas),
        "regions_lt_50px_stroke_artifacts": sum(1 for a in interior_areas if a < 50),
        "regions_50_to_499px_ambiguous": sum(1 for a in interior_areas if 50 <= a < 500),
        "regions_ge_500px_cell_sized": sum(1 for a in interior_areas if a >= 500),
    }
    return fg_mask, diag


def colorize_raw_masks(rgb: np.ndarray, masks: np.ndarray) -> np.ndarray:
    max_id = int(masks.max())
    rng = np.random.default_rng(42)
    palette = rng.integers(50, 256, size=(max_id + 1, 3), dtype=np.uint8)
    palette[0] = 0
    out = rgb.copy()
    fg = masks > 0
    out[fg] = (rgb[fg].astype(np.float32) * 0.40 + palette[masks[fg]] * 0.60).astype(np.uint8)
    return out


def render_reference_overlay(rgb: np.ndarray, ref_fg: np.ndarray, outline_bool: np.ndarray) -> np.ndarray:
    out = rgb.copy()
    tint = np.array([37, 99, 235], dtype=np.float32)  # scientific blue fill
    out[ref_fg] = (rgb[ref_fg].astype(np.float32) * 0.55 + tint * 0.45).astype(np.uint8)
    out[~outline_bool] = np.array([250, 204, 21], dtype=np.uint8)  # crisp yellow reference outlines
    return out


def make_triptych(
    rgb: np.ndarray,
    ref_vis: np.ndarray,
    pred_vis: np.ndarray,
    title_left: str,
    title_mid: str,
    title_right: str,
    footer_text: str,
) -> Image.Image:
    h, w, _ = rgb.shape
    pad = 12
    header_h = 34
    footer_h = 30
    canvas_w = w * 3 + pad * 4
    canvas_h = header_h + h + footer_h + pad * 2
    canvas = Image.new("RGB", (canvas_w, canvas_h), (15, 23, 42))
    draw = ImageDraw.Draw(canvas)

    panels = [
        (pad, title_left, Image.fromarray(rgb)),
        (pad * 2 + w, title_mid, Image.fromarray(ref_vis)),
        (pad * 3 + w * 2, title_right, Image.fromarray(pred_vis)),
    ]
    for x, label, im in panels:
        draw.text((x + 4, 10), label, fill=(226, 232, 240))
        canvas.paste(im, (x, header_h))

    draw.text((pad + 4, header_h + h + 8), footer_text, fill=(147, 197, 253))
    return canvas


def main() -> None:
    if not torch.cuda.is_available():
        raise SystemExit("CUDA kullanılamıyor. Bu değerlendirme GPU üzerinde çalıştırılmalıdır.")

    img_files = sorted(IMAGES_DIR.glob("*.tif"))
    out_files = sorted(OUTLINES_DIR.glob("*.tif"))
    if len(img_files) != 5 or [p.name for p in img_files] != [p.name for p in out_files]:
        raise RuntimeError(
            f"Dosya eşleşmesi başarısız: images={[p.name for p in img_files]}, outlines={[p.name for p in out_files]}"
        )

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    COMP_DIR.mkdir(parents=True, exist_ok=True)

    # Load unmodified upstream CellposeDINO ViT-B and verify weight SHA-256
    t_load = time.perf_counter()
    model = models.CellposeModel(gpu=True, pretrained_model=MODEL_NAME)
    model_path = Path(model.pretrained_model)
    if model_path.name != MODEL_NAME:
        raise RuntimeError(f"Beklenmeyen model: {model.pretrained_model}")
    if str(model.device).split(":")[0] != "cuda":
        raise RuntimeError(f"Model CUDA üzerinde değil: {model.device}")
    sha256 = file_sha256(model_path)
    if sha256 != EXPECTED_SHA256:
        raise RuntimeError(f"Model ağırlık SHA-256 uyuşmuyor: {sha256}")
    torch.cuda.synchronize()
    load_seconds = round(time.perf_counter() - t_load, 3)

    rows = []
    triptychs = []

    for idx, (img_path, out_path) in enumerate(zip(img_files, out_files), start=1):
        with Image.open(img_path) as im_orig:
            orig_size = im_orig.size  # (W, H)
            orig_mode = im_orig.mode
            rgb = np.asarray(im_orig.convert("RGB"), dtype=np.uint8)
        with Image.open(out_path) as im_ref:
            ref_size = im_ref.size
            ref_mode = im_ref.mode
            if getattr(im_ref, "n_frames", 1) != 1:
                raise RuntimeError(f"Beklenmeyen çok kareli referans: {out_path.name}")
            outline_arr = np.asarray(im_ref)

        if orig_size != ref_size or rgb.shape[:2] != outline_arr.shape[:2]:
            raise RuntimeError(f"Boyut uyuşmazlığı ({img_path.name}): {orig_size} vs {ref_size}")

        ref_fg, ref_diag = reconstruct_foreground_from_binary_outline(outline_arr)

        torch.cuda.reset_peak_memory_stats()
        torch.cuda.synchronize()
        t0 = time.perf_counter()
        with torch.inference_mode():
            masks, _, _ = model.eval(rgb, channel_axis=-1, batch_size=BATCH_SIZE, bsize=TILE_SIZE)
        torch.cuda.synchronize()
        elapsed = time.perf_counter() - t0
        peak_alloc_mib = round(torch.cuda.max_memory_allocated() / (1024 ** 2), 2)
        peak_res_mib = round(torch.cuda.max_memory_reserved() / (1024 ** 2), 2)
        torch.cuda.empty_cache()

        # Raw model segmentation masks (NOT colored overlay)
        raw_masks = np.asarray(masks, dtype=np.int32)
        if raw_masks.shape != ref_fg.shape:
            raise RuntimeError(f"Model maske boyutu uyuşmuyor: {raw_masks.shape} vs {ref_fg.shape}")

        pred_labels = np.unique(raw_masks)
        pred_count = int(np.count_nonzero(pred_labels > 0))
        pred_fg = raw_masks > 0

        tp = int(np.logical_and(pred_fg, ref_fg).sum())
        fp = int(np.logical_and(pred_fg, ~ref_fg).sum())
        fn = int(np.logical_and(~pred_fg, ref_fg).sum())
        dice = (2.0 * tp) / (2.0 * tp + fp + fn) if (2 * tp + fp + fn) > 0 else 0.0
        iou = tp / (tp + fp + fn) if (tp + fp + fn) > 0 else 0.0

        row = {
            "image": img_path.name,
            "width": int(orig_size[0]),
            "height": int(orig_size[1]),
            "image_mode": orig_mode,
            "reference_mode": ref_mode,
            "reference_format": "1-bit_binary_outlines_no_native_instance_ids",
            "reference_cell_count": None,
            "predicted_cell_count": pred_count,
            "absolute_count_error": None,
            "foreground_dice": round(dice, 4),
            "foreground_iou": round(iou, 4),
            "ap50": None,
            "ap75": None,
            "gpu_inference_seconds": round(elapsed, 3),
            "peak_cuda_allocated_mib": peak_alloc_mib,
            "peak_cuda_reserved_mib": peak_res_mib,
            "pred_foreground_percent": round(float(pred_fg.mean() * 100.0), 2),
            "ref_foreground_percent": ref_diag["foreground_percent"],
            "pixel_tp": tp,
            "pixel_fp": fp,
            "pixel_fn": fn,
            "reference_diagnostics": ref_diag,
        }
        rows.append(row)

        # Save side-by-side comparison PNG
        ref_vis = render_reference_overlay(rgb, ref_fg, outline_arr.astype(bool))
        pred_vis = colorize_raw_masks(rgb, raw_masks)
        trip = make_triptych(
            rgb=rgb,
            ref_vis=ref_vis,
            pred_vis=pred_vis,
            title_left=f"Orijinal DIC ({img_path.name})",
            title_mid=f"Referans Maske (BBBC009v1 · FG %{ref_diag['foreground_percent']:.1f})",
            title_right=f"CellposeDINO cpdino-vitb (Tahmin: {pred_count} hücre)",
            footer_text=(
                f"Dice: {dice:.4f} | IoU: {iou:.4f} | GPU: {elapsed:.3f} sn | "
                f"Referans: 1-bit ikili kontur (yerel instance ID yok -> AP50/AP75 hesaplanmadı)"
            ),
        )
        comp_path = COMP_DIR / f"{img_path.stem}_comparison.png"
        trip.save(comp_path)
        triptychs.append(trip)
        print(
            f"[{idx}/5] {img_path.name} ({orig_size[0]}x{orig_size[1]}): "
            f"pred={pred_count}, Dice={dice:.4f}, IoU={iou:.4f}, GPU={elapsed:.3f}s",
            flush=True,
        )

    # Save combined 5-row overview PNG (scaled 50% for compact inspection)
    tw, th = triptychs[0].size
    sw, sh = tw // 2, th // 2
    overview = Image.new("RGB", (sw, sh * len(triptychs)), (15, 23, 42))
    for i, im in enumerate(triptychs):
        overview.paste(im.resize((sw, sh), Image.Resampling.LANCZOS), (0, i * sh))
    overview.save(COMP_DIR / "bbbc009v1_overview.png")

    # Summary statistics across all 5 images
    dices = [r["foreground_dice"] for r in rows]
    ious = [r["foreground_iou"] for r in rows]
    times = [r["gpu_inference_seconds"] for r in rows]
    counts = [r["predicted_cell_count"] for r in rows]

    # Global micro-averaged pixel Dice & IoU across all 5 images
    tot_tp = sum(r["pixel_tp"] for r in rows)
    tot_fp = sum(r["pixel_fp"] for r in rows)
    tot_fn = sum(r["pixel_fn"] for r in rows)
    micro_dice = round((2.0 * tot_tp) / (2.0 * tot_tp + tot_fp + tot_fn), 4)
    micro_iou = round(tot_tp / (tot_tp + tot_fp + tot_fn), 4)

    report = {
        "dataset": {
            "name": "BBBC009v1",
            "source_url": "https://bbbc.broadinstitute.org/BBBC009",
            "license": "CC0 1.0 Public Domain Dedication",
            "image_count": len(rows),
            "resolution": f"{rows[0]['width']}x{rows[0]['height']}",
            "reference_ground_truth_format": "1-bit binary hand-drawn outlines (mode='1', 0=outline, 1=white)",
            "instance_metrics_note": (
                "BBBC009v1 referans dosyaları örnek (instance) kimlik maskesi değil, 1-bit ikili kontur "
                "görüntüleridir. Dokunan hücre konturları 1..36 px çizim cepleri ve 101..210 px arası "
                "belirsiz boşluk/kenar bölgeleri oluşturduğundan yerel referans hücre sayısı, mutlak sayım "
                "hatası, AP50 ve AP75 uydurulmadan null bırakılmıştır; yalnızca güvenilir piksel tabanlı "
                "Foreground Dice ve IoU hesaplanmıştır."
            ),
        },
        "model": {
            "name": MODEL_NAME,
            "sha256": sha256,
            "modified": False,
            "cellpose_version": version("cellpose"),
            "torch_version": str(torch.__version__),
            "device": str(model.device),
            "gpu_name": torch.cuda.get_device_name(0),
            "batch_size": BATCH_SIZE,
            "tile_size": TILE_SIZE,
            "model_load_seconds": load_seconds,
        },
        "summary": {
            "total_predicted_cells": sum(counts),
            "mean_predicted_cells": round(float(np.mean(counts)), 2),
            "mean_foreground_dice": round(float(np.mean(dices)), 4),
            "std_foreground_dice": round(float(np.std(dices, ddof=0)), 4),
            "micro_foreground_dice": micro_dice,
            "mean_foreground_iou": round(float(np.mean(ious)), 4),
            "std_foreground_iou": round(float(np.std(ious, ddof=0)), 4),
            "micro_foreground_iou": micro_iou,
            "mean_gpu_inference_seconds": round(float(np.mean(times)), 3),
            "mean_gpu_inference_seconds_excl_first_warmup": round(float(np.mean(times[1:])), 3),
            "total_gpu_inference_seconds": round(float(np.sum(times)), 3),
            "max_peak_cuda_allocated_mib": max(r["peak_cuda_allocated_mib"] for r in rows),
            "max_peak_cuda_reserved_mib": max(r["peak_cuda_reserved_mib"] for r in rows),
            "reference_cell_count": None,
            "absolute_count_error": None,
            "ap50": None,
            "ap75": None,
        },
        "per_image": rows,
    }

    (OUT_DIR / "results.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    csv_fields = [
        "image",
        "width",
        "height",
        "reference_cell_count",
        "predicted_cell_count",
        "absolute_count_error",
        "foreground_dice",
        "foreground_iou",
        "ap50",
        "ap75",
        "gpu_inference_seconds",
        "peak_cuda_allocated_mib",
        "peak_cuda_reserved_mib",
        "pred_foreground_percent",
        "ref_foreground_percent",
    ]
    with (OUT_DIR / "results.csv").open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=csv_fields)
        writer.writeheader()
        for r in rows:
            writer.writerow({k: ("" if r[k] is None else r[k]) for k in csv_fields})

    print("\nSUMMARY:", json.dumps(report["summary"], ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    main()
