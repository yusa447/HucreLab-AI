"""Reproducible local PanNuke subset and official MoNuSeg access probe.

Run with the existing WSL Python (Pillow/numpy); install polars separately
into .local/tools/pannuke. Raw data and download caches never enter Git.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import urllib.error
import urllib.request

import numpy as np
from PIL import Image
from he_reference_preview import save_reference_preview

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.local/tools/pannuke'))
REVISION = '8e8bf584dfd8bacc5255e22cd5d32c14094ed0df'
OFFICIAL = 'https://warwick.ac.uk/fac/cross_fac/tia/data/pannuke/'
SOURCE = 'https://huggingface.co/datasets/csmp-hub/pannuke'
SEED = 'hucrelab-pannuke-200-v1'


def request(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'HucreLab-Research/2.0'}), timeout=120)


def validate(sample_dir):
    image = np.asarray(Image.open(sample_dir / 'image.png'))
    inst = np.asarray(Image.open(sample_dir / 'inst_mask.png'))
    types = np.asarray(Image.open(sample_dir / 'type_mask.png'))
    assert image.shape == (256, 256, 3) and image.dtype == np.uint8
    assert inst.shape == types.shape == image.shape[:2]
    assert np.issubdtype(inst.dtype, np.integer) and np.issubdtype(types.dtype, np.integer)
    assert set(np.unique(types)).issubset(set(range(6)))
    assert np.array_equal(inst > 0, types > 0), 'instance/type foreground mismatch'
    for uid in np.unique(inst):
        if uid:
            assert len(np.unique(types[inst == uid])) == 1, 'mixed class inside instance'
    return {
        'size': [256, 256], 'inst_dtype': str(inst.dtype), 'type_dtype': str(types.dtype),
        'ref_nuclei_count': int(np.count_nonzero(np.unique(inst))),
        'type_unique_values': [int(x) for x in np.unique(types)],
        'sha256': {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(sample_dir.glob('*.png'))},
        'image_sha256': hashlib.sha256(image.tobytes()).hexdigest(),
        'validated': True,
    }


def pannuke(output):
    import polars as pl
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    manifest_path = output / 'manifest.json'
    old = json.loads(manifest_path.read_text(encoding='utf8')) if manifest_path.exists() else []
    if len(old) == 200 and all(
        (output / 'samples' / r['id'] / fn).is_file()
        for r in old
        for fn in ('image.png', 'inst_mask.png', 'type_mask.png', 'reference-preview.png')
    ):
        print(f'[OK] PanNuke ({len(old)} ornek) zaten hazir: {output}', flush=True)
        return
    if manifest_path.exists() and not (output / 'manifest-before-200.json').exists():
        (output / 'manifest-before-200.json').write_bytes(manifest_path.read_bytes())
    cache = ROOT / '.local/dataset-downloads'
    cache.mkdir(parents=True, exist_ok=True)
    parquet = cache / f'pannuke-fold1-{REVISION}.parquet'
    url = f'{SOURCE}/resolve/{REVISION}/fold_1.parquet'
    if not parquet.exists():
        partial = parquet.with_suffix('.part')
        print(f'[indir] PanNuke fold_1.parquet -> {parquet}', flush=True)
        with request(url) as response, partial.open('wb') as target:
            while chunk := response.read(1024 * 1024):
                target.write(chunk)
        p_hash = hashlib.sha256(partial.read_bytes()).hexdigest()
        if p_hash != 'b9e40907a07c59768c674d142ea80b4dd867b29bc70dcb0f8bef4e9c446b9a79':
            partial.unlink(missing_ok=True)
            raise RuntimeError(f'PanNuke parquet SHA-256 uyusmadi: {p_hash}')
        partial.replace(parquet)
    else:
        p_hash = hashlib.sha256(parquet.read_bytes()).hexdigest()
        if p_hash != 'b9e40907a07c59768c674d142ea80b4dd867b29bc70dcb0f8bef4e9c446b9a79':
            raise RuntimeError(f'Mevcut PanNuke parquet SHA-256 uyusmadi: {p_hash}')
    table = pl.read_parquet(parquet)
    metadata = table.select(['id', 'fold', 'tissue']).to_dicts()
    by_id = {r['id']: r for r in metadata}
    original_ids = [f'fold1_{i:05d}' for i in range(10)]
    chosen = original_ids.copy()
    groups = {}
    for row in metadata:
        if row['id'] not in chosen:
            groups.setdefault(row['tissue'], []).append(row['id'])
    for values in groups.values():
        values.sort(key=lambda sid: hashlib.sha256(f'{SEED}:{sid}'.encode()).hexdigest())
    # Round robin over alphabetically sorted tissue names; deterministic, no replacement.
    while len(chosen) < 200:
        for tissue in sorted(groups):
            if groups[tissue] and len(chosen) < 200:
                chosen.append(groups[tissue].pop(0))
    selected_rows = {r['id']: r for r in table.filter(pl.col('id').is_in(chosen)).to_dicts()}
    records, hashes = [], set()
    old_by_id = {r['id']: r for r in old}
    for sid in chosen:
        row = selected_rows[sid]
        sample_dir = output / 'samples' / sid
        sample_dir.mkdir(parents=True, exist_ok=True)
        for key, filename in [('image', 'image.png'), ('inst', 'inst_mask.png'), ('type', 'type_mask.png')]:
            target = sample_dir / filename
            content = bytes(row[key])
            if sid in original_ids and target.exists():
                # Preserve original pilot bytes; require equality with the pinned source.
                assert target.read_bytes() == content, f'pilot bytes differ: {sid}/{filename}'
            elif not target.exists():
                target.write_bytes(content)
            else:
                assert target.read_bytes() == content, f'existing file differs: {sid}/{filename}'
        checked = validate(sample_dir)
        save_reference_preview(sample_dir)
        assert checked['image_sha256'] not in hashes, f'duplicate image: {sid}'
        hashes.add(checked['image_sha256'])
        records.append({**old_by_id.get(sid, {}), **checked,
            'id': sid, 'original_sample_id': sid, 'original_index': int(sid.split('_')[1]),
            'fold': int(row['fold']), 'tissue': row['tissue'],
            'source': SOURCE, 'official_source': OFFICIAL, 'source_revision': REVISION,
            'source_file': 'fold_1.parquet', 'license': 'CC-BY-NC-SA-4.0',
            'selection_seed': SEED, 'pilot_sample': sid in original_ids})
        print(f"VALID {sid} tissue={row['tissue']} nuclei={checked['ref_nuclei_count']}", flush=True)
    assert len(records) == 200 and len(hashes) == 200
    tmp = manifest_path.with_suffix('.tmp')
    tmp.write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding='utf8')
    tmp.replace(manifest_path)
    counts = {t: sum(r['tissue'] == t for r in records) for t in sorted(groups)}
    report = {'count': len(records), 'tissues': counts, 'source_revision': REVISION,
              'seed': SEED, 'preserved_pilot_count': 10, 'all_masks_validated': True,
              'parquet_sha256': hashlib.sha256(parquet.read_bytes()).hexdigest()}
    (output / 'subset-validation.json').write_text(json.dumps(report, indent=2), encoding='utf8')
    print(json.dumps(report), flush=True)


def monuseg_probe():
    url = 'https://monuseg.grand-challenge.org/Data/'
    out = ROOT / '.local/he-validation/monuseg-access'
    out.mkdir(parents=True, exist_ok=True)
    try:
        with request(url) as response:
            content = response.read().decode('utf8', errors='replace')
            (out / 'official-data.html').write_text(content, encoding='utf8')
            print('HTTP', response.status, 'URL', response.url)
            print(re.sub('<[^>]+>', ' ', content)[-22000:])
            print('LINKS', re.findall(r'href=[\"\x27]([^\"\x27]+)', content))
    except urllib.error.HTTPError as error:
        content = error.read().decode('utf8', errors='replace')
        report = {'url': url, 'status': error.code, 'reason': error.reason, 'body_excerpt': content[:500]}
        (out / 'access-error.json').write_text(json.dumps(report, indent=2), encoding='utf8')
        print(json.dumps(report))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dataset', choices=['pannuke', 'monuseg-probe'])
    parser.add_argument('--output', type=Path, default=Path(os.environ.get('HE_PANNUKE_DIR', str(ROOT / '.local' / 'he-datasets' / 'pannuke'))))
    args = parser.parse_args()
    pannuke(args.output) if args.dataset == 'pannuke' else monuseg_probe()
