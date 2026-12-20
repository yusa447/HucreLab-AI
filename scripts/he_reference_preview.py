"""Readable instance-ID reference masks; colours encode IDs, not cell classes."""
import json
from pathlib import Path
import sys
import numpy as np
from PIL import Image

def save_reference_preview(sample_dir):
    labels = np.asarray(Image.open(sample_dir / 'inst_mask.png'))
    rgb = np.zeros((*labels.shape, 3), dtype=np.uint8)
    for uid in np.unique(labels):
        if uid:
            rgb[labels == uid] = [64 + (int(uid) * prime) % 192 for prime in (71, 113, 157)]
    Image.fromarray(rgb).save(sample_dir / 'reference-preview.png')

if __name__ == '__main__':
    for arg in sys.argv[1:]:
        root = Path(arg)
        records = json.loads((root/'manifest.json').read_text())
        for record in records:
            save_reference_preview(root/'samples'/record['id'])
        print('Reference previews', len(records), root.name)
