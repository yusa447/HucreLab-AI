import json
import os
import sys
import tempfile
import time
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image
from scipy.optimize import linear_sum_assignment
from skimage.measure import find_contours

CLASS_INFO = {
    1: ("Neoplastic", [255, 0, 0]),
    2: ("Inflammatory", [34, 221, 77]),
    3: ("Connective", [35, 92, 236]),
    4: ("Dead", [254, 255, 0]),
    5: ("Epithelial", [255, 159, 68]),
}
CANONICAL_CLASSES = ["Neoplastic", "Inflammatory", "Connective", "Dead", "Epithelial"]


def extract_class_polygons(inst_map: np.ndarray, id_to_class: dict[int, int], class_info=None):
    class_info = CLASS_INFO if class_info is None else class_info
    by_class: dict[int, list] = {}
    for uid in [int(x) for x in np.unique(inst_map) if x > 0]:
        cls_id = int(id_to_class.get(uid, 0))
        if cls_id not in class_info:
            continue
        mask = (inst_map == uid).astype(np.uint8)
        # Pixel-boundary contours also represent one-pixel/edge-clipped nuclei
        # with a nonzero polygon area (OpenCV center lines can be degenerate).
        contours = find_contours(np.pad(mask, 1), 0.5)
        if not contours:
            continue
        largest = max(contours, key=len)
        pts = [[float(p[1] - 1), float(p[0] - 1)] for p in largest]
        if len(pts) < 3:
            continue
        if pts[0] != pts[-1]:
            pts.append(pts[0])
        by_class.setdefault(cls_id, []).append([pts])

    features = []
    for cls_id, polys in by_class.items():
        name, color = class_info[cls_id]
        features.append({
            "type": "Feature",
            "properties": {"classification": {"name": name, "color": color}},
            "geometry": {"type": "MultiPolygon", "coordinates": polys},
        })
    return features


def compute_reference_metrics(ref_inst: np.ndarray, ref_type: np.ndarray, pred_inst: np.ndarray, pred_id_to_cls: dict[int, int]):
    ref_ids = [int(x) for x in np.unique(ref_inst) if x > 0]
    pred_ids = [int(x) for x in np.unique(pred_inst) if x > 0]
    n_ref = len(ref_ids)
    n_pred = len(pred_ids)

    ref_id_to_cls = {}
    for rid in ref_ids:
        vals = ref_type[ref_inst == rid]
        nz = vals[vals > 0]
        ref_id_to_cls[rid] = int(np.bincount(nz).argmax()) if len(nz) > 0 else 0

    iou = np.zeros((n_ref, n_pred), dtype=np.float64)
    if n_ref > 0 and n_pred > 0:
        ref_masks = [(ref_inst == rid) for rid in ref_ids]
        pred_masks = [(pred_inst == pid) for pid in pred_ids]
        ref_areas = [int(m.sum()) for m in ref_masks]
        pred_areas = [int(m.sum()) for m in pred_masks]
        for i, rm in enumerate(ref_masks):
            for j, pm in enumerate(pred_masks):
                inter = int(np.logical_and(rm, pm).sum())
                if inter > 0:
                    iou[i, j] = inter / (ref_areas[i] + pred_areas[j] - inter)

        bonus = float(min(n_ref, n_pred) + 10.0)
        score = np.where(iou >= 0.50, bonus + iou, 0.0)
        row_ind, col_ind = linear_sum_assignment(-score)
        matches = [(ref_ids[r], pred_ids[c], float(iou[r, c])) for r, c in zip(row_ind, col_ind) if iou[r, c] >= 0.50]
    else:
        matches = []

    tp = len(matches)
    fp = n_pred - tp
    fn = n_ref - tp
    correct = sum(1 for rid, pid, _ in matches if ref_id_to_cls.get(rid, 0) == pred_id_to_cls.get(pid, 0) and ref_id_to_cls.get(rid, 0) in CLASS_INFO)
    mean_iou = round(float(np.mean([m[2] for m in matches])), 6) if matches else None

    ref_fg, pred_fg = ref_inst > 0, pred_inst > 0
    intersection = int(np.logical_and(ref_fg, pred_fg).sum())
    union = int(np.logical_or(ref_fg, pred_fg).sum())
    area_sum = int(ref_fg.sum() + pred_fg.sum())
    return {
        "foreground_dice": round(2 * intersection / area_sum, 6) if area_sum else None,
        "foreground_iou": round(intersection / union, 6) if union else None,
        "ref_count": n_ref,
        "pred_count": n_pred,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(tp / (tp + fp), 6) if (tp + fp) > 0 else None,
        "recall": round(tp / (tp + fn), 6) if (tp + fn) > 0 else None,
        "f1": round((2 * tp) / (2 * tp + fp + fn), 6) if (2 * tp + fp + fn) > 0 else None,
        "mean_matched_iou": mean_iou,
        "matched_class_correct": correct,
        "matched_class_accuracy": round(correct / tp, 6) if tp > 0 else None,
        "end_to_end_correct_over_ref": round(correct / n_ref, 6) if n_ref > 0 else None,
    }, ref_id_to_cls


def main() -> int:
    if len(sys.argv) not in (4, 5):
        sys.stderr.write("Usage: run-cellvit-patch.py <sample_id> <pannuke_dir> <cache_dir>\n")
        return 2

    sample_id = sys.argv[1].strip()
    dataset_id = sys.argv[4] if len(sys.argv) == 5 else 'pannuke'
    if dataset_id not in ('pannuke', 'monuseg', 'upload'):
        raise ValueError('Unsupported dataset')
    pannuke_dir = Path(sys.argv[2])
    cache_dir = Path(sys.argv[3])

    img_path = pannuke_dir / "samples" / sample_id / "image.png"
    ref_inst_path = pannuke_dir / "samples" / sample_id / "inst_mask.png"
    ref_type_path = pannuke_dir / "samples" / sample_id / "type_mask.png"

    if not img_path.is_file():
        sys.stderr.write(f"PanNuke örneği ({sample_id}) için görüntü dosyası bulunamadı: {img_path}\n")
        return 1

    os.environ["CELLVIT_CACHE"] = str(cache_dir)
    weights_file = cache_dir / "CellViT-256-x40-AMP.pth"
    if not weights_file.is_file() or weights_file.stat().st_size == 0:
        raise RuntimeError(f"CellViT ağırlık dosyası bulunamadı: {weights_file}. Önce KURULUM.bat çalıştırın.")

    from cellvit.inference.inference import CellViTInference
    from cellvit.utils.ressource_manager import SystemConfiguration

    if not torch.cuda.is_available():
        raise RuntimeError("Canlı GPU analizi için CUDA gerekli; CPU sonucu canlı GPU olarak sunulamaz.")

    t_total_start = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="cellvit_patch_") as tmp_out:
        sys_cfg = SystemConfiguration(gpu=0)
        detector = CellViTInference(
            model_name="HIPT",
            nuclei_taxonomy="pannuke",
            system_configuration=sys_cfg,
            enforce_amp=True,
            batch_size=2,
            outdir=Path(tmp_out),
        )
        actual_device = torch.device(detector.device)
        if actual_device.type != "cuda":
            raise RuntimeError("CellViT modeli CUDA aygıtına yüklenmedi.")
        gpu_name = torch.cuda.get_device_name(actual_device)
        sys.stderr.write(
            f"[CellViT CUDA] sample={sample_id} device={actual_device} gpu={gpu_name} "
            f"amp={detector.mixed_precision} input_batch=1 model=CellViT-256-x40-AMP\n"
        )
        sys.stderr.flush()

        img_pil = Image.open(img_path).convert("RGB")
        width, height = img_pil.size
        patch_tensor = detector.inference_transforms(img_pil).unsqueeze(0).to(detector.device)

        if torch.cuda.is_available():
            torch.cuda.synchronize()
        t_inf_start = time.perf_counter()
        with torch.no_grad():
            if detector.mixed_precision:
                with torch.autocast(device_type="cuda", dtype=torch.float16):
                    preds = detector.model.forward(patch_tensor, retrieve_tokens=True)
            else:
                preds = detector.model.forward(patch_tensor, retrieve_tokens=True)
            preds["nuclei_binary_map"] = torch.softmax(preds["nuclei_binary_map"], dim=1)
            preds["nuclei_type_map"] = torch.softmax(preds["nuclei_type_map"], dim=1)
            inst_map, inst_types = detector.model.calculate_instance_map(preds, magnification=40)
        if torch.cuda.is_available():
            torch.cuda.synchronize()
        inference_seconds = round(time.perf_counter() - t_inf_start, 3)

    pred_inst = inst_map[0].detach().cpu().numpy().astype(np.int32)
    pred_dict = inst_types[0]

    pred_id_to_cls = {}
    class_counts = {name: 0 for name in CANONICAL_CLASSES}
    background_pred_count = 0
    for pid in [int(x) for x in np.unique(pred_inst) if x > 0]:
        cinfo = pred_dict.get(pid) or pred_dict.get(str(pid)) or {}
        ctype = int(cinfo.get("type", 0))
        pred_id_to_cls[pid] = ctype
        if ctype in CLASS_INFO:
            class_counts[CLASS_INFO[ctype][0]] += 1
        else:
            background_pred_count += 1

    pred_features = extract_class_polygons(pred_inst, pred_id_to_cls)

    ref_features = None
    metrics = None
    has_reference = ref_inst_path.is_file()
    if has_reference:
        ref_inst = np.asarray(Image.open(ref_inst_path))
        ref_type = np.asarray(Image.open(ref_type_path)) if ref_type_path.is_file() else np.zeros_like(ref_inst)
        if dataset_id == 'monuseg':
            assert ref_inst.shape == (height, width), 'Reference and image coordinates differ'
        metrics, ref_id_to_cls = compute_reference_metrics(ref_inst, ref_type, pred_inst, pred_id_to_cls)
        if dataset_id == 'monuseg':
            ref_features = extract_class_polygons(ref_inst, ref_id_to_cls, {0: ('Nucleus', [34, 221, 77])})
            for key in ('matched_class_correct', 'matched_class_accuracy', 'end_to_end_correct_over_ref'):
                metrics[key] = None
        else:
            ref_features = extract_class_polygons(ref_inst, ref_id_to_cls)

    device_name = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU"
    total_seconds = round(time.perf_counter() - t_total_start, 3)

    payload = {
        "sample_id": sample_id,
        "dataset_id": dataset_id,
        "width": width,
        "height": height,
        "run_mode": "live-gpu",
        "model": "CellViT-256-x40-AMP (HIPT + PanNuke)",
        "python_executable": sys.executable,
        "weights_path": str(weights_file.resolve()),
        "sample_image_path": str(img_path.resolve()),
        "device": f"WSL2 · {device_name} · AMP",
        "cuda_device": str(actual_device),
        "gpu_name": gpu_name,
        "amp": bool(detector.mixed_precision),
        "input_batch_size": 1,
        "inference_seconds": inference_seconds,
        "total_seconds": total_seconds,
        "has_reference": has_reference,
        "raw_pred_total": len(pred_id_to_cls),
        "foreground_percent": float(np.count_nonzero(pred_inst) / pred_inst.size * 100),
        "classified_total": sum(class_counts.values()),
        "background_pred_count": background_pred_count,
        "class_counts": class_counts,
        "prediction_features": pred_features,
        "reference_features": ref_features,
        "metrics": metrics,
    }

    sys.stdout.write("\n___CELLVIT_JSON_START___\n")
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.write("\n___CELLVIT_JSON_END___\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
