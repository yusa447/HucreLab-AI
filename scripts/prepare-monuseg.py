"""Resmi MoNuSeg 2018 egitim paketinden 256x256 ciftlenmis ornekleri otomatik indirip hazirlar.

Yeniden olcekleme yapilmaz. XML konturlari once orijinal goruntu koordinatlarinda rasterize edilir;
ardindan ayni [y:y+256, x:x+256] penceresi RGB ve instance maskesine birlikte uygulanir.
Resmi kaynak: https://monuseg.grand-challenge.org/Data/ (CC BY-NC-SA 4.0)
Tekrar calistirilabilir (idempotent): ZIP MD5 ve mevcut ornekler dogrulanirsa yeniden indirme yapmaz.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from he_reference_preview import save_reference_preview

ROOT = Path(__file__).resolve().parents[1]
OFFICIAL_PAGE = "https://monuseg.grand-challenge.org/Data/"
OFFICIAL_GDRIVE_VIEW = "https://drive.google.com/file/d/1ZgqFJomqQGNnsx7w7QBzQQMVA16lbVCA/view"
OFFICIAL_DOWNLOAD_URL = (
    "https://drive.usercontent.google.com/download"
    "?id=1ZgqFJomqQGNnsx7w7QBzQQMVA16lbVCA&export=download&confirm=t"
)
EXPECTED_MD5 = "dfe849bcb72daec2a78ae5ba0ad10ade"
EXPECTED_SIZE = 125778974
EXPECTED_VALID_COUNT = 33


def md5_file(path: Path) -> str:
    h = hashlib.md5()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().lower()


def download_zip_if_needed(zip_path: Path) -> None:
    if zip_path.is_file() and zip_path.stat().st_size == EXPECTED_SIZE:
        if md5_file(zip_path) == EXPECTED_MD5:
            print(f"[OK] MoNuSeg arsivi zaten mevcut ve MD5 dogrulandi: {zip_path.name}", flush=True)
            return
        print("[UYARI] Mevcut MoNuSeg arsivinin MD5 degeri gecersiz; yeniden indirilecek.", flush=True)
        zip_path.unlink()

    zip_path.parent.mkdir(parents=True, exist_ok=True)
    part = zip_path.with_suffix(zip_path.suffix + ".part")
    if part.exists():
        part.unlink()

    print(f"[..] Indiriliyor: {zip_path.name} <- {OFFICIAL_DOWNLOAD_URL}", flush=True)
    req = urllib.request.Request(OFFICIAL_DOWNLOAD_URL, headers={"User-Agent": "HucreLab-AI-Setup/2.0"})
    try:
        with urllib.request.urlopen(req, timeout=180) as resp, part.open("wb") as out:
            done = 0
            last_pct = -1
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
                done += len(chunk)
                pct = int(min(100, done * 100 // max(1, EXPECTED_SIZE)))
                if pct >= last_pct + 20:
                    print(f"     Ilerleme: %{pct} ({done / (1024 * 1024):.1f} MB)", flush=True)
                    last_pct = pct
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        if part.exists():
            part.unlink()
        raise RuntimeError(f"MoNuSeg 2018 arsivi indirilemedi: {exc}") from exc

    actual_md5 = md5_file(part)
    if actual_md5 != EXPECTED_MD5:
        part.unlink()
        raise RuntimeError(
            f"MoNuSeg 2018 MD5 dogrulamasi basarisiz (beklenen: {EXPECTED_MD5}, gercek: {actual_md5})."
        )
    part.replace(zip_path)
    print(f"[OK] MoNuSeg 2018 arsivi indirildi ve MD5 dogrulandi ({actual_md5}).", flush=True)


def is_already_prepared(out: Path, expected_count: int) -> bool:
    manifest_path = out / "manifest.json"
    val_path = out / "preparation-validation.json"
    if not (manifest_path.is_file() and val_path.is_file()):
        return False
    required_count = expected_count if expected_count > 0 else EXPECTED_VALID_COUNT
    try:
        records = json.loads(manifest_path.read_text(encoding="utf-8"))
        if not isinstance(records, list) or len(records) != required_count:
            return False
        for r in records:
            sid = r.get("id", "")
            sdir = out / "samples" / sid
            if not (
                (sdir / "image.png").is_file()
                and (sdir / "inst_mask.png").is_file()
                and (sdir / "reference-preview.png").is_file()
            ):
                return False
        return True
    except Exception:
        return False


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", type=Path, default=ROOT / ".local" / "dataset-downloads" / "monuseg-training.zip")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(os.environ.get("HE_MONUSEG_DIR", str(ROOT / ".local" / "he-datasets" / "monuseg"))),
    )
    parser.add_argument("--limit", type=int, default=0, help="0 = tum gecerli ciftleri hazirla (varsayilan: 0)")
    args = parser.parse_args()

    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)

    if is_already_prepared(out, args.limit):
        records = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
        print(f"[OK] MoNuSeg 2018 zaten hazir ve dogrulandi: {len(records)} ornek -> {out}", flush=True)
        return 0

    try:
        download_zip_if_needed(args.zip)
    except Exception as exc:
        print(f"[HATA] {exc}", file=sys.stderr)
        return 1

    records = []
    rejected = []
    with zipfile.ZipFile(args.zip) as archive:
        names = archive.namelist()
        images = sorted(
            n for n in names
            if "/Tissue Images/" in n and n.lower().endswith((".tif", ".tiff")) and not n.startswith("__MACOSX/")
        )
        # Resmi ZIP 37 eslesmis goruntu/XML cifti icerir; gecersiz XML bolgesi olanlar ayiklanir (33 gecerli ornek).
        images = [
            n for n in images
            if any(
                "/Annotations/" in a and Path(a).stem == Path(n).stem and a.endswith(".xml") and not a.startswith("__MACOSX/")
                for a in names
            )
        ]
        if not images:
            print("[HATA] Resmi MoNuSeg ZIP icinde eslesmis goruntu/XML cifti bulunamadi.", file=sys.stderr)
            return 1

        selected_images = images if args.limit <= 0 else images[:args.limit]
        for image_path in selected_images:
            original_id = Path(image_path).stem
            xml_path = next(
                n for n in names
                if "/Annotations/" in n and Path(n).stem == original_id and n.endswith(".xml") and not n.startswith("__MACOSX/")
            )
            image_bytes, xml_bytes = archive.read(image_path), archive.read(xml_path)
            rgb = np.asarray(Image.open(io.BytesIO(image_bytes)).convert("RGB"))
            height, width = rgb.shape[:2]
            x, y = (width - 256) // 2, (height - 256) // 2
            assert x >= 0 and y >= 0
            mask = np.zeros((height, width), dtype=np.uint16)
            tree = ET.fromstring(xml_bytes)
            regions = tree.findall(".//Region")
            assert regions
            out_of_bounds = 0
            invalid_regions = 0
            for idx, region in enumerate(regions, start=1):
                points = np.array([[float(v.attrib["X"]), float(v.attrib["Y"])] for v in region.findall(".//Vertex")])
                if len(points) < 3 or not np.isfinite(points).all():
                    invalid_regions += 1
                    continue
                out_of_bounds += int(
                    (points < 0).any() or (points[:, 0] >= width).any() or (points[:, 1] >= height).any()
                )
                cv2.fillPoly(mask, [np.rint(points).astype(np.int32)], idx)
            if invalid_regions:
                rejected.append({
                    "original_sample_id": original_id,
                    "reason": "XML region with fewer than 3 finite vertices",
                    "invalid_regions": invalid_regions,
                })
                print(f"REJECT {original_id} invalid regions={invalid_regions}", flush=True)
                continue

            patch, labels = rgb[y:y + 256, x:x + 256].copy(), mask[y:y + 256, x:x + 256].copy()
            assert patch.shape == (256, 256, 3) and labels.shape == (256, 256)
            sid = f"monuseg_{original_id}_center256"
            dest = out / "samples" / sid
            dest.mkdir(parents=True, exist_ok=True)
            Image.fromarray(patch).save(dest / "image.png")
            Image.fromarray(labels).save(dest / "inst_mask.png")
            save_reference_preview(dest)

            record = {
                "id": sid,
                "original_sample_id": original_id,
                "tissue": "Organ bilgisi bu pakette belirtilmemiş",
                "fold": None,
                "split": "official-training",
                "size": [256, 256],
                "label_type": "instance-only",
                "source": OFFICIAL_PAGE,
                "package_source": OFFICIAL_GDRIVE_VIEW,
                "license": "CC-BY-NC-SA-4.0",
                "package_md5": EXPECTED_MD5,
                "transform": {
                    "operation": "crop",
                    "x": x,
                    "y": y,
                    "width": 256,
                    "height": 256,
                    "source_width": width,
                    "source_height": height,
                    "scale": 1,
                    "boundary_policy": "crop image and full-resolution rasterized XML mask together; boundary nuclei clipped",
                },
                "ref_nuclei_count": int(np.count_nonzero(np.unique(labels))),
                "xml_regions": len(regions),
                "source_regions_extending_beyond_canvas": out_of_bounds,
                "sha256": {
                    "source_image": hashlib.sha256(image_bytes).hexdigest(),
                    "source_xml": hashlib.sha256(xml_bytes).hexdigest(),
                    "image": hashlib.sha256((dest / "image.png").read_bytes()).hexdigest(),
                    "instance": hashlib.sha256((dest / "inst_mask.png").read_bytes()).hexdigest(),
                },
                "validated": True,
            }
            records.append(record)
            print(f"VALID {sid} ref={record['ref_nuclei_count']} crop=({x},{y})", flush=True)

    manifest_tmp = (out / "manifest.json").with_suffix(".tmp")
    manifest_tmp.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
    manifest_tmp.replace(out / "manifest.json")

    (out / "preparation-validation.json").write_text(
        json.dumps(
            {
                "official_package_paired_count": len(images),
                "prepared_count": len(records),
                "rejected_count": len(rejected),
                "rejected": rejected,
                "package_md5": EXPECTED_MD5,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print(f"[OK] MoNuSeg 2018 hazir: {len(records)} gecerli ornek ({len(rejected)} reddedilen) -> {out}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
