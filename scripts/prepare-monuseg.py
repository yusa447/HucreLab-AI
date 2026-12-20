"""Prepare native-resolution paired 256px center crops from the official ZIP.
No resizing. XML vertices are rasterized in original image coordinates first;
the same [x:x+256,y:y+256] window is then applied to RGB and instance mask.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import xml.etree.ElementTree as ET
import urllib.request
import zipfile

import cv2
import numpy as np
from PIL import Image
from he_reference_preview import save_reference_preview

ROOT = Path(__file__).resolve().parents[1]
MONUSEG_URL = 'https://drive.usercontent.google.com/download?id=1ZgqFJomqQGNnsx7w7QBzQQMVA16lbVCA&export=download&confirm=t'
EXPECTED_MD5 = 'dfe849bcb72daec2a78ae5ba0ad10ade'

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--zip', type=Path, default=ROOT / '.local/dataset-downloads/monuseg-training.zip')
parser.add_argument('--output', type=Path, default=Path(os.environ.get('HE_MONUSEG_DIR', str(ROOT / '.local' / 'he-datasets' / 'monuseg'))))
parser.add_argument('--limit', type=int, default=99)
args = parser.parse_args()
out = args.output.resolve()
out.mkdir(parents=True, exist_ok=True)
manifest_file = out / 'manifest.json'
if manifest_file.is_file():
    existing = json.loads(manifest_file.read_text(encoding='utf8'))
    if len(existing) == 33 and all(
        (out / 'samples' / r['id'] / fn).is_file()
        for r in existing
        for fn in ('image.png', 'inst_mask.png', 'reference-preview.png')
    ):
        print(f'[OK] MoNuSeg ({len(existing)} ornek) zaten hazir: {out}', flush=True)
        raise SystemExit(0)

if not args.zip.is_file():
    args.zip.parent.mkdir(parents=True, exist_ok=True)
    partial = args.zip.with_suffix('.part')
    print(f'[indir] MoNuSeg egitim arsivi -> {args.zip}', flush=True)
    req = urllib.request.Request(MONUSEG_URL, headers={'User-Agent': 'HucreLab-Setup/2.0'})
    with urllib.request.urlopen(req, timeout=180) as resp, partial.open('wb') as dst:
        while chunk := resp.read(1024 * 1024):
            dst.write(chunk)
    actual_md5 = hashlib.md5(partial.read_bytes()).hexdigest()
    if actual_md5 != EXPECTED_MD5:
        partial.unlink(missing_ok=True)
        raise RuntimeError(f'MoNuSeg ZIP MD5 uyusmadi: {actual_md5} (beklenen: {EXPECTED_MD5})')
    partial.replace(args.zip)

actual_md5 = hashlib.md5(args.zip.read_bytes()).hexdigest()
assert actual_md5 == EXPECTED_MD5, f'MoNuSeg ZIP MD5 uyusmadi: {actual_md5}'
records = []
rejected = []
with zipfile.ZipFile(args.zip) as archive:
    names = archive.namelist()
    images = sorted(n for n in names if '/Tissue Images/' in n and n.lower().endswith(('.tif', '.tiff')) and not n.startswith('__MACOSX/'))
    # The official linked ZIP currently contains 37 images (the page describes 30).
    # Only image/XML pairs are eligible; report the actual package count.
    images = [n for n in images if any('/Annotations/' in a and Path(a).stem == Path(n).stem and a.endswith('.xml') and not a.startswith('__MACOSX/') for a in names)]
    assert images, 'No paired official images/XML annotations'
    for image_path in images[:args.limit]:
        original_id = Path(image_path).stem
        xml_path = next(n for n in names if '/Annotations/' in n and Path(n).stem == original_id and n.endswith('.xml') and not n.startswith('__MACOSX/'))
        image_bytes, xml_bytes = archive.read(image_path), archive.read(xml_path)
        rgb = np.asarray(Image.open(io.BytesIO(image_bytes)).convert('RGB'))
        height, width = rgb.shape[:2]
        x, y = (width - 256) // 2, (height - 256) // 2
        assert x >= 0 and y >= 0
        mask = np.zeros((height, width), dtype=np.uint16)
        tree = ET.fromstring(xml_bytes)
        regions = tree.findall('.//Region')
        assert regions
        out_of_bounds = 0
        invalid_regions = 0
        for idx, region in enumerate(regions, start=1):
            points = np.array([[float(v.attrib['X']), float(v.attrib['Y'])] for v in region.findall('.//Vertex')])
            if len(points) < 3 or not np.isfinite(points).all():
                invalid_regions += 1
                continue
            # Edge annotations may extend beyond the image; OpenCV clips to the
            # original canvas, before the identical image/mask crop is applied.
            out_of_bounds += int((points < 0).any() or (points[:, 0] >= width).any() or (points[:, 1] >= height).any())
            cv2.fillPoly(mask, [np.rint(points).astype(np.int32)], idx)
        if invalid_regions:
            rejected.append({'original_sample_id': original_id, 'reason': 'XML region with fewer than 3 finite vertices', 'invalid_regions': invalid_regions})
            print('REJECT', original_id, 'invalid regions', invalid_regions, flush=True)
            continue
        patch, labels = rgb[y:y+256, x:x+256].copy(), mask[y:y+256, x:x+256].copy()
        assert patch.shape == (256, 256, 3) and labels.shape == (256, 256)
        sid = f'monuseg_{original_id}_center256'
        dest = out / 'samples' / sid
        dest.mkdir(parents=True, exist_ok=True)
        Image.fromarray(patch).save(dest / 'image.png')
        Image.fromarray(labels).save(dest / 'inst_mask.png')
        save_reference_preview(dest)
        raw = out / 'raw'
        raw.mkdir(exist_ok=True)
        (raw / f'{original_id}.tif').write_bytes(image_bytes)
        (raw / f'{original_id}.xml').write_bytes(xml_bytes)
        overlay = patch.copy()
        for uid in np.unique(labels):
            if uid:
                contours, _ = cv2.findContours((labels == uid).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                cv2.drawContours(overlay, contours, -1, (0, 255, 100), 1)
        Image.fromarray(overlay).save(dest / 'reference-overlay.png')
        record = {'id': sid, 'original_sample_id': original_id, 'tissue': 'Organ bilgisi bu pakette belirtilmemiş',
            'fold': None, 'split': 'official-training', 'size': [256, 256], 'label_type': 'instance-only',
            'source': 'https://monuseg.grand-challenge.org/Data/',
            'package_source': 'https://drive.google.com/file/d/1ZgqFJomqQGNnsx7w7QBzQQMVA16lbVCA/view',
            'license': 'CC-BY-NC-SA-4.0', 'package_md5': 'dfe849bcb72daec2a78ae5ba0ad10ade',
            'transform': {'operation': 'crop', 'x': x, 'y': y, 'width': 256, 'height': 256,
                'source_width': width, 'source_height': height, 'scale': 1,
                'boundary_policy': 'crop image and full-resolution rasterized XML mask together; boundary nuclei clipped'},
            'ref_nuclei_count': int(np.count_nonzero(np.unique(labels))), 'xml_regions': len(regions),
            'source_regions_extending_beyond_canvas': out_of_bounds,
            'sha256': {'source_image': hashlib.sha256(image_bytes).hexdigest(), 'source_xml': hashlib.sha256(xml_bytes).hexdigest(),
                'image': hashlib.sha256((dest/'image.png').read_bytes()).hexdigest(), 'instance': hashlib.sha256((dest/'inst_mask.png').read_bytes()).hexdigest()},
            'validated': True}
        records.append(record)
        print(sid, 'ref', record['ref_nuclei_count'], 'crop', x, y, flush=True)
(out/'manifest.json').write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding='utf8')
(out/'preparation-validation.json').write_text(json.dumps({'official_package_paired_count': len(images), 'prepared_count': len(records), 'rejected': rejected}, indent=2), encoding='utf8')
print('MoNuSeg paired crops', len(records), 'official source images', len(images))
