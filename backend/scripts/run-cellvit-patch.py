"""Dogrudan Windows/Python uzerinde CellViT-256-x40-AMP (HIPT + PanNuke) yama cikarimi.

Model mimarisi (CellViT256), agirlik dosyasi (CellViT-256-x40-AMP.pth),
on-isleme (ToTensor + Normalize), forward ve calculate_instance_map
son-isleme algoritmasi resmi cellvit==1.0.9 paketiyle birebir aynidir.
"""
import hashlib
import json
import os
import sys
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from scipy.optimize import linear_sum_assignment
from skimage.measure import find_contours
from torchvision import transforms as T

EXPECTED_MODEL_FILENAME = "CellViT-256-x40-AMP.pth"
EXPECTED_MODEL_SHA256 = "C58D356C92D3FD217586E387D294DDF2CC95DE1EE4FFBD5CDBDCBD4BD6970238"
EXPECTED_MODEL_SIZE = 187226632

CLASS_INFO = {
    1: ("Neoplastic", [255, 0, 0]),
    2: ("Inflammatory", [34, 221, 77]),
    3: ("Connective", [35, 92, 236]),
    4: ("Dead", [254, 255, 0]),
    5: ("Epithelial", [255, 159, 68]),
}
CANONICAL_CLASSES = ["Neoplastic", "Inflammatory", "Connective", "Dead", "Epithelial"]


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def extract_class_polygons(inst_map: np.ndarray, id_to_class: dict[int, int], class_info=None):
    class_info = CLASS_INFO if class_info is None else class_info
    by_class: dict[int, list] = {}
    for uid in [int(x) for x in np.unique(inst_map) if x > 0]:
        cls_id = int(id_to_class.get(uid, 0))
        if cls_id not in class_info:
            continue
        mask = (inst_map == uid).astype(np.uint8)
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
    correct = sum(
        1 for rid, pid, _ in matches
        if ref_id_to_cls.get(rid, 0) == pred_id_to_cls.get(pid, 0)
        and ref_id_to_cls.get(rid, 0) in CLASS_INFO
    )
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


def select_device() -> tuple[torch.device, bool]:
    requested = os.getenv("CELLVIT_DEVICE", "auto").strip().lower()
    if requested not in ("auto", "cuda", "cpu"):
        raise RuntimeError("CELLVIT_DEVICE degeri auto, cuda veya cpu olmalidir.")
    cuda_ok = False
    try:
        cuda_ok = bool(torch.cuda.is_available())
    except Exception:
        cuda_ok = False
    if requested == "cuda":
        if not cuda_ok:
            raise RuntimeError("CUDA istendi ancak bu bilgisayarda CUDA kullanilamiyor.")
        return torch.device("cuda:0"), True
    if requested == "cpu":
        torch.set_num_threads(min(4, os.cpu_count() or 1))
        return torch.device("cpu"), False
    if cuda_ok:
        return torch.device("cuda:0"), True
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    return torch.device("cpu"), False


def load_cellvit_model(cache_dir: Path, device: torch.device):
    from cellvit.models.cell_segmentation.cellvit_256 import CellViT256
    from cellvit.utils.tools import unflatten_dict

    model_path = cache_dir / EXPECTED_MODEL_FILENAME
    if not model_path.is_file():
        raise RuntimeError(
            f"CellViT model agirligi bulunamadi: {model_path}. "
            "Lutfen KURULUM.bat veya 'python scripts/setup-models.py --only cellvit' calistirin."
        )
    actual_size = model_path.stat().st_size
    if actual_size != EXPECTED_MODEL_SIZE:
        raise RuntimeError(
            f"CellViT model agirlik boyutu gecersiz (beklenen {EXPECTED_MODEL_SIZE}, gercek {actual_size})."
        )
    verify_hash = os.getenv("CELLVIT_VERIFY_SHA256", "1") != "0"
    if verify_hash:
        digest = file_sha256(model_path)
        if digest != EXPECTED_MODEL_SHA256:
            raise RuntimeError("CellViT model agirlik SHA-256 dogrulamasi basarisiz.")

    checkpoint = torch.load(model_path, map_location="cpu", weights_only=False)
    if checkpoint.get("arch") != "CellViT256":
        raise RuntimeError(f"Beklenmeyen CellViT mimarisi: {checkpoint.get('arch')}")

    run_conf = unflatten_dict(checkpoint["config"], ".")
    model = CellViT256(
        model256_path=None,
        num_nuclei_classes=run_conf["data"]["num_nuclei_classes"],
        num_tissue_classes=run_conf["data"]["num_tissue_classes"],
        regression_loss=run_conf["model"].get("regression_loss", False),
    )
    model.load_state_dict(checkpoint["model_state_dict"])
    model.eval()
    model.to(device)

    transform_settings = run_conf.get("transformations", {})
    if "normalize" in transform_settings:
        mean = transform_settings["normalize"].get("mean", (0.5, 0.5, 0.5))
        std = transform_settings["normalize"].get("std", (0.5, 0.5, 0.5))
    else:
        mean = (0.5, 0.5, 0.5)
        std = (0.5, 0.5, 0.5)
    inference_transforms = T.Compose([T.ToTensor(), T.Normalize(mean=mean, std=std)])
    return model, inference_transforms


def main() -> int:
    if len(sys.argv) not in (4, 5):
        sys.stderr.write("Usage: run-cellvit-patch.py <sample_id> <dataset_dir> <cache_dir> [dataset_id]\n")
        return 2

    sample_id = sys.argv[1].strip()
    dataset_id = sys.argv[4] if len(sys.argv) == 5 else "pannuke"
    if dataset_id not in ("pannuke", "monuseg", "upload"):
        raise ValueError("Unsupported dataset")
    dataset_dir = Path(sys.argv[2])
    cache_dir = Path(sys.argv[3])

    img_path = dataset_dir / "samples" / sample_id / "image.png"
    ref_inst_path = dataset_dir / "samples" / sample_id / "inst_mask.png"
    ref_type_path = dataset_dir / "samples" / sample_id / "type_mask.png"

    if not img_path.is_file():
        sys.stderr.write(f"Ornek ({sample_id}) icin goruntu dosyasi bulunamadi: {img_path}\n")
        return 1

    os.environ["CELLVIT_CACHE"] = str(cache_dir)

    actual_device, use_amp = select_device()
    is_cuda = actual_device.type == "cuda"
    gpu_name = torch.cuda.get_device_name(actual_device) if is_cuda else None
    cpu_cores = int(os.cpu_count() or 1)
    run_mode = "live-gpu" if is_cuda else "live-cpu"
    device_label = f"Windows · {gpu_name} · CUDA AMP" if is_cuda else f"Windows · CPU ({cpu_cores} cekirdek)"

    t_total_start = time.perf_counter()
    model, inference_transforms = load_cellvit_model(cache_dir, actual_device)

    sys.stderr.write(
        f"[CellViT {actual_device.type.upper()}] sample={sample_id} device={actual_device} "
        f"gpu={gpu_name or 'none'} amp={use_amp} input_batch=1 model=CellViT-256-x40-AMP\n"
    )
    sys.stderr.flush()

    img_pil = Image.open(img_path).convert("RGB")
    width, height = img_pil.size
    patch_tensor = inference_transforms(img_pil).unsqueeze(0).to(actual_device)

    if is_cuda:
        torch.cuda.synchronize()
    t_inf_start = time.perf_counter()
    try:
        with torch.inference_mode():
            if is_cuda and use_amp:
                with torch.autocast(device_type="cuda", dtype=torch.float16):
                    preds = model.forward(patch_tensor, retrieve_tokens=True)
            else:
                preds = model.forward(patch_tensor, retrieve_tokens=True)
            preds["nuclei_binary_map"] = torch.softmax(preds["nuclei_binary_map"], dim=1)
            preds["nuclei_type_map"] = torch.softmax(preds["nuclei_type_map"], dim=1)
            inst_map, inst_types = model.calculate_instance_map(preds, magnification=40)
        if is_cuda:
            torch.cuda.synchronize()
    finally:
        if is_cuda:
            torch.cuda.empty_cache()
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
        if dataset_id == "monuseg":
            assert ref_inst.shape == (height, width), "Reference and image coordinates differ"
        metrics, ref_id_to_cls = compute_reference_metrics(ref_inst, ref_type, pred_inst, pred_id_to_cls)
        if dataset_id == "monuseg":
            ref_features = extract_class_polygons(ref_inst, ref_id_to_cls, {0: ("Nucleus", [34, 221, 77])})
            for key in ("matched_class_correct", "matched_class_accuracy", "end_to_end_correct_over_ref"):
                metrics[key] = None
        else:
            ref_features = extract_class_polygons(ref_inst, ref_id_to_cls)

    total_seconds = round(time.perf_counter() - t_total_start, 3)

    payload = {
        "sample_id": sample_id,
        "dataset_id": dataset_id,
        "width": width,
        "height": height,
        "run_mode": run_mode,
        "model": "CellViT-256-x40-AMP (HIPT + PanNuke)",
        "device": device_label,
        "cuda_device": str(actual_device),
        "gpu_name": gpu_name,
        "amp": bool(is_cuda and use_amp),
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

    sys.stdout.reconfigure(encoding="utf-8")
    sys.stdout.write("\n___CELLVIT_JSON_START___\n")
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.write("\n___CELLVIT_JSON_END___\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
