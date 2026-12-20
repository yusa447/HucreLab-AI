"""Decode user input without loading CellViT; keep data only in request temp dir."""
import json
import sys
import warnings
from pathlib import Path
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 1_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)
try:
    source, target = map(Path, sys.argv[1:3])
    if not 0 < source.stat().st_size <= 5 * 1024 * 1024:
        raise ValueError('Dosya en fazla 5 MB olmalıdır.')
    with Image.open(source) as probe:
        if probe.format not in ('PNG', 'JPEG', 'WEBP') or getattr(probe, 'n_frames', 1) != 1:
            raise ValueError('Yalnızca tek kare PNG, JPEG veya WEBP desteklenir.')
        if probe.size != (256, 256):
            raise ValueError('CellViT kişisel yüklemesi tam 256×256 piksel olmalıdır; otomatik ölçekleme yapılmaz.')
        probe.verify()
    with Image.open(source) as image:
        image = ImageOps.exif_transpose(image).convert('RGB')
        image.load()
        target.parent.mkdir(parents=True, exist_ok=True)
        image.save(target, format='PNG')
    print(json.dumps({'ok': True, 'width': 256, 'height': 256}))
except Exception as error:
    message = str(error) if isinstance(error, ValueError) else 'Dosya içeriği okunamadı veya desteklenmiyor.'
    print(json.dumps({'ok': False, 'error': message}, ensure_ascii=False))
    sys.exit(2)
