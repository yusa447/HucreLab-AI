"""Idempotent dataset setup & manifest generator for HücreLab AI V2.

Downloads (if not already present) and validates:
  1. BBBC009v1 — 5 Human Red Blood Cell DIC images + 5 binary outlines (CC0 1.0)
     https://bbbc.broadinstitute.org/BBBC009
  2. BBBC039v1 — 200 U2OS Nuclei Fluorescence 16-bit TIFF images + 200 PNG masks + metadata (CC0 1.0)
     https://bbbc.broadinstitute.org/BBBC039

Original files are NEVER modified. Browser-viewable PNG previews and lightweight thumbnails are
generated separately under .local/datasets/_previews/ and .local/datasets/_thumbs/.
Produces .local/datasets/manifest.json as the strict file allowlist for Express /api/datasets.
"""
from __future__ import annotations

import json
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATASETS_ROOT = PROJECT_ROOT / ".local" / "datasets"
THUMBS_ROOT = DATASETS_ROOT / "_thumbs"
PREVIEWS_ROOT = DATASETS_ROOT / "_previews"
MANIFEST_PATH = DATASETS_ROOT / "manifest.json"
BBBC009_BENCH_PATH = PROJECT_ROOT / "experiments" / "evaluation" / "bbbc009v1" / "results.json"

URLS = {
    "BBBC009v1": {
        "images": "https://data.broadinstitute.org/bbbc/BBBC009/BBBC009_v1_images.zip",
        "outlines": "https://data.broadinstitute.org/bbbc/BBBC009/BBBC009_v1_outlines.zip",
    },
    "BBBC039v1": {
        "images": "https://data.broadinstitute.org/bbbc/BBBC039/images.zip",
        "masks": "https://data.broadinstitute.org/bbbc/BBBC039/masks.zip",
        "metadata": "https://data.broadinstitute.org/bbbc/BBBC039/metadata.zip",
    },
}


def download_if_missing(url: str, dest: Path) -> None:
    if dest.is_file() and dest.stat().st_size > 0:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    print(f"[indir] {url} -> {dest.name}", flush=True)
    urllib.request.urlretrieve(url, tmp)
    tmp.replace(dest)


def extract_if_needed(zip_path: Path, target_dir: Path, check_ext: str) -> None:
    if target_dir.is_dir() and any(target_dir.rglob(f"*{check_ext}")):
        return
    target_dir.mkdir(parents=True, exist_ok=True)
    print(f"[ac] {zip_path.name} -> {target_dir.relative_to(DATASETS_ROOT)}", flush=True)
    with zipfile.ZipFile(zip_path, "r") as zf:
        zf.extractall(target_dir)


def stretch_to_u8_rgb(arr: np.ndarray) -> np.ndarray:
    """Percentile stretch for browser preview of 8-bit/16-bit microscopy images (display only)."""
    if arr.ndim == 2:
        f = arr.astype(np.float32)
        lo, hi = np.percentile(f, [1.0, 99.7])
        if hi <= lo:
            hi = float(f.max())
            lo = float(f.min())
        if hi > lo:
            u8 = np.clip((f - lo) / (hi - lo) * 255.0, 0, 255).astype(np.uint8)
        else:
            u8 = np.zeros_like(f, dtype=np.uint8)
        return np.stack([u8, u8, u8], axis=-1)
    if arr.ndim == 3:
        if arr.dtype == np.uint8:
            return arr[:, :, :3].copy()
        f = arr[:, :, :3].astype(np.float32)
        lo, hi = np.percentile(f, [1.0, 99.7])
        if hi > lo:
            return np.clip((f - lo) / (hi - lo) * 255.0, 0, 255).astype(np.uint8)
        return np.zeros(f.shape, dtype=np.uint8)
    raise ValueError(f"Unsupported image shape: {arr.shape}")


def render_bbbc009_outline_preview(outline_arr: np.ndarray) -> np.ndarray:
    white = outline_arr > 0 if outline_arr.dtype != np.bool_ else outline_arr
    struct4 = np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], dtype=np.int32)
    lbl, _ = ndimage.label(white, structure=struct4)
    counts = np.bincount(lbl.ravel())
    counts[0] = 0
    bg_label = int(np.argmax(counts))
    fg = lbl != bg_label
    out = np.full((white.shape[0], white.shape[1], 3), 15, dtype=np.uint8)
    out[fg] = np.array([37, 99, 235], dtype=np.uint8)
    out[~white] = np.array([250, 204, 21], dtype=np.uint8)
    return out


def render_bbbc039_mask_preview(mask_arr: np.ndarray) -> np.ndarray:
    """BBBC039 PNG masks store nucleus IDs in R channel (0=bg); visualize with clear palette."""
    if mask_arr.ndim == 3:
        ids = mask_arr[:, :, 0].astype(np.int32)
    else:
        ids = mask_arr.astype(np.int32)
    max_id = int(ids.max())
    rng = np.random.default_rng(39)
    palette = rng.integers(60, 256, size=(max_id + 1, 3), dtype=np.uint8)
    palette[0] = np.array([15, 23, 42], dtype=np.uint8)
    return palette[ids]


def save_preview_and_thumb(rgb: np.ndarray, preview_path: Path, thumb_path: Path, thumb_w: int = 360) -> None:
    if preview_path.is_file() and thumb_path.is_file():
        return
    preview_path.parent.mkdir(parents=True, exist_ok=True)
    thumb_path.parent.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(rgb)
    if not preview_path.is_file():
        im.save(preview_path, format="PNG", optimize=True)
    if not thumb_path.is_file():
        w, h = im.size
        if w > thumb_w:
            nh = max(1, int(round(h * (thumb_w / w))))
            thumb = im.resize((thumb_w, nh), Image.Resampling.LANCZOS)
        else:
            thumb = im
        thumb.save(thumb_path, format="PNG", optimize=True)


def rel_posix(p: Path) -> str:
    return p.relative_to(DATASETS_ROOT).as_posix()


def setup_bbbc009() -> tuple[dict, list[dict]]:
    ds_dir = DATASETS_ROOT / "BBBC009v1"
    download_if_missing(URLS["BBBC009v1"]["images"], ds_dir / "BBBC009_v1_images.zip")
    download_if_missing(URLS["BBBC009v1"]["outlines"], ds_dir / "BBBC009_v1_outlines.zip")
    extract_if_needed(ds_dir / "BBBC009_v1_images.zip", ds_dir / "images", ".tif")
    extract_if_needed(ds_dir / "BBBC009_v1_outlines.zip", ds_dir / "outlines", ".tif")

    img_files = sorted([p for p in (ds_dir / "images").rglob("*.tif") if not p.name.startswith(".")])
    out_files = sorted([p for p in (ds_dir / "outlines").rglob("*.tif") if not p.name.startswith(".")])
    if len(img_files) != 5 or [p.name for p in img_files] != [p.name for p in out_files]:
        raise RuntimeError("BBBC009v1 dosya eşleşmesi başarısız.")

    samples = []
    for img_p, ref_p in zip(img_files, out_files):
        sample_id = img_p.stem
        with Image.open(img_p) as im:
            w, h = im.size
            mode = im.mode
            arr = np.asarray(im)
        with Image.open(ref_p) as rim:
            rw, rh = rim.size
            rmode = rim.mode
            rarr = np.asarray(rim)
        if (w, h) != (rw, rh):
            raise RuntimeError(f"BBBC009v1 boyut uyuşmazlığı: {img_p.name}")

        prev_p = PREVIEWS_ROOT / "bbbc009v1" / f"{sample_id}.png"
        thumb_p = THUMBS_ROOT / "bbbc009v1" / f"{sample_id}.png"
        rprev_p = PREVIEWS_ROOT / "bbbc009v1" / f"{sample_id}_ref.png"
        rthumb_p = THUMBS_ROOT / "bbbc009v1" / f"{sample_id}_ref.png"

        save_preview_and_thumb(stretch_to_u8_rgb(arr), prev_p, thumb_p)
        save_preview_and_thumb(render_bbbc009_outline_preview(rarr), rprev_p, rthumb_p)

        samples.append({
            "dataset_id": "bbbc009v1",
            "sample_id": sample_id,
            "filename": img_p.name,
            "ref_filename": ref_p.name,
            "width": w,
            "height": h,
            "mode": mode,
            "bit_depth": 8,
            "ref_mode": rmode,
            "bytes": img_p.stat().st_size,
            "ref_bytes": ref_p.stat().st_size,
            "split": "evaluation",
            "context_label": "Kırmızı Kan Hücresi (DIC)",
            "image_rel": rel_posix(img_p),
            "ref_rel": rel_posix(ref_p),
            "preview_rel": rel_posix(prev_p),
            "thumb_rel": rel_posix(thumb_p),
            "ref_preview_rel": rel_posix(rprev_p),
            "ref_thumb_rel": rel_posix(rthumb_p),
        })

    benchmark = None
    if BBBC009_BENCH_PATH.is_file():
        bdata = json.loads(BBBC009_BENCH_PATH.read_text(encoding="utf-8"))
        benchmark = {
            "measured": True,
            "mean_foreground_dice": bdata["summary"]["mean_foreground_dice"],
            "mean_foreground_iou": bdata["summary"]["mean_foreground_iou"],
            "mean_gpu_inference_seconds": bdata["summary"]["mean_gpu_inference_seconds"],
            "note": "5 DIC görüntüsü üzerinde orijinal cpdino-vitb ile ölçülmüş bağımsız değerlendirme (1-bit kontur -> yeniden oluşturulan ön plan maskesi).",
        }

    meta = {
        "id": "bbbc009v1",
        "name": "BBBC009v1 — İnsan Kırmızı Kan Hücreleri (DIC)",
        "short_name": "BBBC009v1",
        "microscopy": "DIC (Differential Interference Contrast)",
        "target_type": "Hücre Segmentasyonu (Kırmızı Kan Hücresi)",
        "image_count": len(samples),
        "reference_count": len(samples),
        "reference_format": "1-bit ikili kontur (TIFF)",
        "resolution": "800 × 600 px (8-bit)",
        "license": "CC0 1.0 Public Domain Dedication",
        "source_url": "https://bbbc.broadinstitute.org/BBBC009",
        "citation": "Ljosa et al., Nature Methods, 2012 · Broad Bioimage Benchmark Collection BBBC009v1",
        "description": "İnsan kırmızı kan hücrelerinin 5 adet diferansiyel girişim kontrast (DIC) mikroskop görüntüsü ve el çizimi 1-bit ikili kontur referansları.",
        "splits": {"evaluation": len(samples)},
        "cover_sample_id": samples[3]["sample_id"],  # 6hr-002-DIC
        "benchmark": benchmark,
    }
    return meta, samples


def setup_bbbc039() -> tuple[dict, list[dict]]:
    ds_dir = DATASETS_ROOT / "BBBC039v1"
    download_if_missing(URLS["BBBC039v1"]["images"], ds_dir / "images.zip")
    download_if_missing(URLS["BBBC039v1"]["masks"], ds_dir / "masks.zip")
    download_if_missing(URLS["BBBC039v1"]["metadata"], ds_dir / "metadata.zip")
    extract_if_needed(ds_dir / "images.zip", ds_dir / "images", ".tif")
    extract_if_needed(ds_dir / "masks.zip", ds_dir / "masks", ".png")
    extract_if_needed(ds_dir / "metadata.zip", ds_dir / "metadata", ".txt")

    # Official train / validation / test split metadata (NEVER presented as our own training!)
    split_map: dict[str, str] = {}
    for split_name, fname in [("train", "training.txt"), ("validation", "validation.txt"), ("test", "test.txt")]:
        matches = list((ds_dir / "metadata").rglob(fname))
        if matches:
            for line in matches[0].read_text(encoding="utf-8").splitlines():
                stem = Path(line.strip()).stem
                if stem:
                    split_map[stem] = split_name

    img_files = sorted([p for p in (ds_dir / "images").rglob("*.tif") if not p.name.startswith(".") and "__MACOSX" not in p.parts])
    mask_by_stem = {
        p.stem: p
        for p in (ds_dir / "masks").rglob("*.png")
        if not p.name.startswith(".") and "__MACOSX" not in p.parts
    }

    if len(img_files) != 200:
        raise RuntimeError(f"BBBC039v1 beklenen 200 görüntü yerine {len(img_files)} bulundu.")

    samples = []
    split_counts = {"train": 0, "validation": 0, "test": 0, "unassigned": 0}
    resolutions = set()

    for img_p in img_files:
        sample_id = img_p.stem
        ref_p = mask_by_stem.get(sample_id)
        if not ref_p:
            raise RuntimeError(f"BBBC039v1 eksik referans maskesi: {sample_id}")

        with Image.open(img_p) as im:
            w, h = im.size
            mode = im.mode
            arr = np.asarray(im)
        with Image.open(ref_p) as rim:
            rw, rh = rim.size
            rmode = rim.mode
            rarr = np.asarray(rim)
        if (w, h) != (rw, rh):
            raise RuntimeError(f"BBBC039v1 boyut uyuşmazlığı ({sample_id}): {(w, h)} vs {(rw, rh)}")

        resolutions.add(f"{w} × {h} px")
        bit_depth = 16 if arr.dtype == np.uint16 or "16" in mode else 8
        split = split_map.get(sample_id, "unassigned")
        split_counts[split] = split_counts.get(split, 0) + 1

        prev_p = PREVIEWS_ROOT / "bbbc039v1" / f"{sample_id}.png"
        thumb_p = THUMBS_ROOT / "bbbc039v1" / f"{sample_id}.png"
        rprev_p = PREVIEWS_ROOT / "bbbc039v1" / f"{sample_id}_ref.png"
        rthumb_p = THUMBS_ROOT / "bbbc039v1" / f"{sample_id}_ref.png"

        save_preview_and_thumb(stretch_to_u8_rgb(arr), prev_p, thumb_p)
        save_preview_and_thumb(render_bbbc039_mask_preview(rarr), rprev_p, rthumb_p)

        samples.append({
            "dataset_id": "bbbc039v1",
            "sample_id": sample_id,
            "filename": img_p.name,
            "ref_filename": ref_p.name,
            "width": w,
            "height": h,
            "mode": mode,
            "bit_depth": bit_depth,
            "ref_mode": rmode,
            "bytes": img_p.stat().st_size,
            "ref_bytes": ref_p.stat().st_size,
            "split": split,
            "context_label": "U2OS Hücre Çekirdeği (Floresan · Hoechst)",
            "image_rel": rel_posix(img_p),
            "ref_rel": rel_posix(ref_p),
            "preview_rel": rel_posix(prev_p),
            "thumb_rel": rel_posix(thumb_p),
            "ref_preview_rel": rel_posix(rprev_p),
            "ref_thumb_rel": rel_posix(rthumb_p),
        })

    clean_splits = {k: v for k, v in split_counts.items() if v > 0}
    meta = {
        "id": "bbbc039v1",
        "name": "BBBC039v1 — U2OS Hücre Çekirdekleri (Floresan)",
        "short_name": "BBBC039v1",
        "microscopy": "Floresan Mikroskopi (Hoechst DNA Kanalı)",
        "target_type": "Çekirdek Segmentasyonu (U2OS Hücreleri)",
        "image_count": len(samples),
        "reference_count": len(samples),
        "reference_format": "Örnek (instance) kodlu PNG maske (~23.000 çekirdek)",
        "resolution": f"{', '.join(sorted(resolutions))} (16-bit TIFF)",
        "license": "CC0 1.0 Public Domain Dedication",
        "source_url": "https://bbbc.broadinstitute.org/BBBC039",
        "citation": "Caicedo et al., Cytometry Part A, 2019 · Broad Bioimage Benchmark Collection BBBC039v1",
        "description": "U2OS hücrelerinde Hoechst DNA boyamasıyla çekilmiş 200 adet 16-bit floresan çekirdek görüntüsü ve çekirdek maske referansları. Resmî train/validation/test ayrımları yalnızca veri seti metadatasıdır; modelimiz bu veri setinde yeniden eğitilmemiştir.",
        "splits": clean_splits,
        "cover_sample_id": samples[0]["sample_id"],
        "benchmark": {
            "measured": False,
            "note": "BBBC039v1 için toplu performans metriği henüz ölçülmemiştir; model önceden eğitilmiş orijinal cpdino-vitb ağırlıklarıyla yeniden eğitim yapılmadan çalıştırılır.",
        },
    }
    return meta, samples


def main() -> None:
    DATASETS_ROOT.mkdir(parents=True, exist_ok=True)
    m09, s09 = setup_bbbc009()
    m39, s39 = setup_bbbc039()

    all_datasets = [m09, m39]
    all_samples = s09 + s39
    modalities = sorted({d["microscopy"] for d in all_datasets})

    manifest = {
        "version": 1,
        "summary": {
            "dataset_count": len(all_datasets),
            "image_count": len(all_samples),
            "reference_count": sum(d["reference_count"] for d in all_datasets),
            "microscopy_count": len(modalities),
            "modalities": modalities,
        },
        "datasets": all_datasets,
        "samples": all_samples,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(manifest["summary"], ensure_ascii=False, indent=2), flush=True)
    print(f"Manifest hazir: {MANIFEST_PATH} ({len(all_samples)} ornek)", flush=True)


if __name__ == "__main__":
    main()
