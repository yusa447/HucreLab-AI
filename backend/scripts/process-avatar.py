"""Decode, validate, strip metadata, and re-encode a user avatar to <=256x256 WebP/PNG.

Reads raw image bytes from stdin and writes JSON {"mime": ..., "b64": ...} to stdout.
Rejects SVG, non-JPG/PNG/WEBP formats, corrupt files, and decompression bombs.
"""
import base64
import io
import json
import sys
import warnings
from PIL import Image, ImageOps

MAX_BYTES = 5 * 1024 * 1024
MAX_DIM = 256
MAX_PIXELS = 16_000_000
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
Image.MAX_IMAGE_PIXELS = MAX_PIXELS
warnings.simplefilter("error", Image.DecompressionBombWarning)


def fail(msg: str) -> None:
    sys.stdout.write(json.dumps({"ok": False, "error": msg}, ensure_ascii=False))
    sys.exit(0)


def main() -> None:
    raw = sys.stdin.buffer.read(MAX_BYTES + 1)
    if not raw:
        fail("Görsel dosyası boş.")
    if len(raw) > MAX_BYTES:
        fail("Profil fotoğrafı en fazla 5 MB olabilir.")

    try:
        with Image.open(io.BytesIO(raw)) as probe:
            fmt = (probe.format or "").upper()
            if fmt not in ALLOWED_FORMATS:
                fail("Yalnızca JPG, JPEG, PNG ve WEBP görseller desteklenir.")
            if probe.width <= 0 or probe.height <= 0 or (probe.width * probe.height) > MAX_PIXELS:
                fail("Görsel çözünürlüğü güvenlik sınırını aşıyor (en fazla 16 megapiksel).")
            probe.verify()

        with Image.open(io.BytesIO(raw)) as img:
            img = ImageOps.exif_transpose(img)
            img.thumbnail((MAX_DIM, MAX_DIM), Image.Resampling.LANCZOS)
            has_alpha = img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info)
            target_mode = "RGBA" if has_alpha else "RGB"
            # Create a brand-new small (<=256x256) pixel image to strip all EXIF/XMP/ICC/text metadata
            converted = img.convert(target_mode)
            clean = Image.new(target_mode, converted.size)
            clean.paste(converted)

            out = io.BytesIO()
            try:
                clean.save(out, format="WEBP", quality=88, method=4)
                mime = "image/webp"
            except Exception:
                out = io.BytesIO()
                clean.save(out, format="PNG", optimize=True)
                mime = "image/png"

            encoded = out.getvalue()
            if not encoded or len(encoded) > 512 * 1024:
                fail("İşlenen profil fotoğrafı beklenmeyen boyutta.")

            sys.stdout.write(
                json.dumps(
                    {
                        "ok": True,
                        "mime": mime,
                        "width": clean.width,
                        "height": clean.height,
                        "b64": base64.b64encode(encoded).decode("ascii"),
                    },
                    ensure_ascii=False,
                )
            )
    except Exception:
        fail("Geçersiz veya bozuk görsel dosyası. Yalnızca JPG, JPEG, PNG veya WEBP yükleyin.")


if __name__ == "__main__":
    main()
