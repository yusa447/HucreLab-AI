"""Tekrar calistirilabilir yerel H&E demo veri seti hazirlayicisi.

Harici proje klasorlerine veya WSL Python ortamina bagimli degildir.
Kaynaklar:
  - PanNuke (csmp-hub/pannuke, sabit commit 8e8bf584..., CC BY-NC-SA 4.0)
  - CMU-1-Small-Region.svs (OpenSlide test arsivi, etiketsiz teknik demo)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image
from he_reference_preview import save_reference_preview

ROOT = Path(__file__).resolve().parents[1]
REVISION = "8e8bf584dfd8bacc5255e22cd5d32c14094ed0df"
OFFICIAL_PANNUKE = "https://warwick.ac.uk/fac/cross_fac/tia/data/pannuke/"
SOURCE_PANNUKE = "https://huggingface.co/datasets/csmp-hub/pannuke"
SEED = "hucrelab-pannuke-200-v1"
CMU_URL = "https://openslide.cs.cmu.edu/download/openslide-testdata/Aperio/CMU-1-Small-Region.svs"
CMU_MIRROR_URL = "https://raw.githubusercontent.com/libvips/libvips/master/test/test-suite/images/CMU-1-Small-Region.svs"
CMU_EXPECTED_SIZE = 1938955
CMU_EXPECTED_SHA256 = "ED92D5A9F2E86DF67640D6F92CE3E231419CE127131697FBBCE42AD5E002C8A7"


def _download(url: str, dest: Path, expected_size: int | None = None, timeout: int = 180) -> None:
    if dest.is_file() and dest.stat().st_size > 0:
        if expected_size is None or dest.stat().st_size == expected_size:
            return
        dest.unlink()
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    if part.exists():
        part.unlink()
    print(f"[..] Indiriliyor: {dest.name} <- {url}", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "HucreLab-AI-Setup/2.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, part.open("wb") as out:
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        if part.exists():
            part.unlink()
        raise RuntimeError(f"Indirme basarisiz ({dest.name}): {exc}") from exc
    if expected_size is not None and part.stat().st_size != expected_size:
        actual = part.stat().st_size
        part.unlink()
        raise RuntimeError(f"Indirilen dosya boyutu uyusmuyor ({dest.name}: beklenen {expected_size}, gercek {actual})")
    part.replace(dest)


def validate_sample(sample_dir: Path) -> dict:
    image = np.asarray(Image.open(sample_dir / "image.png"))
    inst = np.asarray(Image.open(sample_dir / "inst_mask.png"))
    types = np.asarray(Image.open(sample_dir / "type_mask.png"))
    assert image.shape == (256, 256, 3) and image.dtype == np.uint8
    assert inst.shape == types.shape == image.shape[:2]
    assert np.issubdtype(inst.dtype, np.integer) and np.issubdtype(types.dtype, np.integer)
    assert set(np.unique(types)).issubset(set(range(6)))
    assert np.array_equal(inst > 0, types > 0), "instance/type foreground mismatch"
    for uid in np.unique(inst):
        if uid:
            assert len(np.unique(types[inst == uid])) == 1, "mixed class inside instance"
    return {
        "size": [256, 256],
        "inst_dtype": str(inst.dtype),
        "type_dtype": str(types.dtype),
        "ref_nuclei_count": int(np.count_nonzero(np.unique(inst))),
        "type_unique_values": [int(x) for x in np.unique(types)],
        "sha256": {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(sample_dir.glob("*.png"))},
        "image_sha256": hashlib.sha256(image.tobytes()).hexdigest(),
        "validated": True,
    }


def setup_pannuke(output: Path, limit: int = 20) -> None:
    import pyarrow.parquet as pq

    if limit < 1 or limit > 200:
        raise ValueError("--limit 1 ile 200 arasinda olmalidir.")

    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    manifest_path = output / "manifest.json"
    old_by_id = {}
    if manifest_path.is_file():
        try:
            old = json.loads(manifest_path.read_text(encoding="utf-8"))
            old_by_id = {r["id"]: r for r in old if isinstance(r, dict) and r.get("id")}
        except Exception:
            old_by_id = {}

    cache = ROOT / ".local" / "dataset-downloads"
    cache.mkdir(parents=True, exist_ok=True)
    parquet = cache / f"pannuke-fold1-{REVISION}.parquet"
    url = f"{SOURCE_PANNUKE}/resolve/{REVISION}/fold_1.parquet"
    _download(url, parquet)

    table = pq.read_table(parquet, columns=["id", "fold", "tissue", "image", "inst", "type"])
    ids = table.column("id").to_pylist()
    folds = table.column("fold").to_pylist()
    tissues = table.column("tissue").to_pylist()

    original_ids = [f"fold1_{i:05d}" for i in range(min(10, limit))]
    chosen = original_ids.copy()
    groups: dict[str, list[str]] = {}
    id_to_idx = {sid: idx for idx, sid in enumerate(ids)}

    for sid, tissue in zip(ids, tissues):
        if sid not in chosen:
            groups.setdefault(tissue, []).append(sid)
    for values in groups.values():
        values.sort(key=lambda sid: hashlib.sha256(f"{SEED}:{sid}".encode()).hexdigest())

    while len(chosen) < limit:
        progressed = False
        for tissue in sorted(groups):
            if groups[tissue] and len(chosen) < limit:
                chosen.append(groups[tissue].pop(0))
                progressed = True
        if not progressed:
            break

    img_col = table.column("image")
    inst_col = table.column("inst")
    type_col = table.column("type")

    records = []
    hashes = set()
    for sid in chosen:
        idx = id_to_idx[sid]
        sample_dir = output / "samples" / sid
        sample_dir.mkdir(parents=True, exist_ok=True)
        for col, filename in [(img_col, "image.png"), (inst_col, "inst_mask.png"), (type_col, "type_mask.png")]:
            target = sample_dir / filename
            val = col[idx].as_py()
            content = bytes(val)
            if not target.exists():
                target.write_bytes(content)
            elif target.read_bytes() != content:
                target.write_bytes(content)
        checked = validate_sample(sample_dir)
        save_reference_preview(sample_dir)
        assert checked["image_sha256"] not in hashes, f"duplicate image: {sid}"
        hashes.add(checked["image_sha256"])
        records.append({
            **old_by_id.get(sid, {}),
            **checked,
            "id": sid,
            "original_sample_id": sid,
            "original_index": int(sid.split("_")[1]),
            "fold": int(folds[idx]),
            "tissue": tissues[idx],
            "source": SOURCE_PANNUKE,
            "official_source": OFFICIAL_PANNUKE,
            "source_revision": REVISION,
            "source_file": "fold_1.parquet",
            "license": "CC-BY-NC-SA-4.0",
            "selection_seed": SEED,
            "pilot_sample": sid in original_ids,
        })
        print(f"VALID {sid} tissue={tissues[idx]} nuclei={checked['ref_nuclei_count']}", flush=True)

    tmp = manifest_path.with_suffix(".tmp")
    tmp.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(manifest_path)

    tissue_counts: dict[str, int] = {}
    for r in records:
        t = r["tissue"]
        tissue_counts[t] = tissue_counts.get(t, 0) + 1
    report = {
        "count": len(records),
        "tissues": dict(sorted(tissue_counts.items())),
        "source_revision": REVISION,
        "seed": SEED,
        "all_masks_validated": True,
        "parquet_sha256": hashlib.sha256(parquet.read_bytes()).hexdigest().upper(),
    }
    (output / "subset-validation.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"[OK] PanNuke demo alt kumesi hazir: {len(records)} ornek -> {output}", flush=True)


def setup_cmu(output: Path) -> None:
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    svs_path = output / "CMU-1-Small-Region.svs"
    source_used = "existing"
    existing_valid = False
    if svs_path.is_file() and svs_path.stat().st_size == CMU_EXPECTED_SIZE:
        existing_sha = hashlib.sha256(svs_path.read_bytes()).hexdigest().upper()
        if existing_sha == CMU_EXPECTED_SHA256:
            existing_valid = True
        else:
            print(f"[UYARI] Mevcut CMU SVS SHA-256 uyusmuyor ({existing_sha[:16]}...); yeniden indirilecek.", flush=True)
            svs_path.unlink()
    if not existing_valid:
        try:
            _download(CMU_URL, svs_path, expected_size=CMU_EXPECTED_SIZE, timeout=10)
            source_used = CMU_URL
        except RuntimeError as first_err:
            print(f"[UYARI] Resmi OpenSlide sunucusuna ulasilamadi ({first_err}); dogrulamali libvips test arsivi aynasi deneniyor...", flush=True)
            _download(CMU_MIRROR_URL, svs_path, expected_size=CMU_EXPECTED_SIZE, timeout=60)
            source_used = CMU_MIRROR_URL
    svs_sha256 = hashlib.sha256(svs_path.read_bytes()).hexdigest().upper()
    if svs_sha256 != CMU_EXPECTED_SHA256:
        svs_path.unlink(missing_ok=True)
        raise RuntimeError(
            f"CMU-1-Small-Region SHA-256 dogrulamasi basarisiz (beklenen: {CMU_EXPECTED_SHA256}, gercek: {svs_sha256})."
        )
    png_path = ROOT / ".local" / "he-preview" / "cmu-1-small-region-orig.png"
    png_path.parent.mkdir(parents=True, exist_ok=True)
    if not png_path.is_file() or png_path.stat().st_size == 0:
        Image.MAX_IMAGE_PIXELS = None
        with Image.open(svs_path) as im:
            rgb = im.convert("RGB")
            rgb.save(png_path, format="PNG", optimize=False)
    print(f"[OK] CMU-1-Small-Region hazir: {svs_path.name} ({CMU_EXPECTED_SIZE} B, SHA-256: {svs_sha256[:16]}..., kaynak: {source_used}) -> {png_path.name}", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", choices=["pannuke", "cmu"])
    parser.add_argument("--limit", type=int, default=200, help="PanNuke demo ornek sayisi (varsayilan: 200)")
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()

    try:
        if args.dataset == "pannuke":
            out = args.output or Path(os.environ.get("HE_PANNUKE_DIR", str(ROOT / ".local" / "he-datasets" / "pannuke")))
            setup_pannuke(out, limit=args.limit)
        else:
            out = args.output or Path(os.environ.get("HE_PREVIEW_DIR", str(ROOT / ".local" / "he-datasets" / "cmu")))
            setup_cmu(out)
        return 0
    except Exception as exc:
        print(f"[HATA] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
