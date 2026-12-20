import os
import sys
from pathlib import Path
from PIL import Image

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SRC = PROJECT_ROOT.parent / "HucreLab-CellViT-Histoloji-Test" / "CMU-1-Small-Region.svs"
DEFAULT_DST = PROJECT_ROOT / ".local" / "he-preview" / "cmu-1-small-region-orig.png"


def main() -> int:
    if len(sys.argv) == 1:
        src = Path(os.environ.get("HE_PREVIEW_SVS", str(DEFAULT_SRC)))
        dst = Path(os.environ.get("HE_PREVIEW_PNG", str(DEFAULT_DST)))
    elif len(sys.argv) == 3:
        src = Path(sys.argv[1])
        dst = Path(sys.argv[2])
    else:
        sys.stderr.write("Usage: convert-svs-preview.py [<source_svs> <output_png>]\n")
        return 2

    if not src.is_file():
        sys.stderr.write(f"Source SVS not found: {src}\n")
        return 1

    Image.MAX_IMAGE_PIXELS = None
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(".tmp.png")

    with Image.open(src) as im:
        rgb = im.convert("RGB")
        width, height = rgb.size
        rgb.save(tmp, format="PNG", optimize=False)

    os.replace(tmp, dst)
    sys.stdout.write(f"{width} {height}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
