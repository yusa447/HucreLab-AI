"""Resmi kaynaklardan CellposeDINO ve CellViT model agirliklarini proje icine indirir ve SHA-256 dogrular.

Hedef klasorler (proje kokune gore goreli):
  .local/models/cellpose/cpdino-vitb
  .local/models/cellvit/CellViT-256-x40-AMP.pth

Harici proje klasorlerine veya kullanici profili onbellegine bagimli degildir.
Idempotent: mevcut dosyanin boyutu ve SHA-256 ozeti dogruysa yeniden indirme yapmaz.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

MODELS = {
    "cellpose": {
        "name": "CellposeDINO ViT-B (cpdino-vitb)",
        "url": "https://huggingface.co/mouseland/cellpose-sam/resolve/main/cpdino-vitb",
        "dest": ROOT / ".local" / "models" / "cellpose" / "cpdino-vitb",
        "size": 343599997,
        "sha256": "3ED4C06A3963AB13FF377D4E2957174AAAF637434EB031AE9931FCBFAF9A217F",
    },
    "cellvit": {
        "name": "CellViT-256-x40-AMP (HIPT + PanNuke)",
        "url": "https://zenodo.org/records/15094831/files/CellViT-256-x40-AMP.pth",
        "dest": ROOT / ".local" / "models" / "cellvit" / "CellViT-256-x40-AMP.pth",
        "size": 187226632,
        "sha256": "C58D356C92D3FD217586E387D294DDF2CC95DE1EE4FFBD5CDBDCBD4BD6970238",
    },
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def verify_model(spec: dict) -> tuple[bool, str]:
    dest: Path = spec["dest"]
    if not dest.is_file():
        return False, "dosya bulunamadi"
    actual_size = dest.stat().st_size
    if actual_size != spec["size"]:
        return False, f"boyut uyusmazligi (beklenen: {spec['size']}, gercek: {actual_size})"
    actual_hash = sha256_file(dest)
    if actual_hash != spec["sha256"]:
        return False, f"SHA-256 uyusmazligi (beklenen: {spec['sha256']}, gercek: {actual_hash})"
    return True, actual_hash


def download_model(spec: dict) -> None:
    dest: Path = spec["dest"]
    ok, info = verify_model(spec)
    if ok:
        print(f"[OK] {spec['name']} zaten mevcut ve SHA-256 dogrulandi.", flush=True)
        return

    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        print(f"[UYARI] {spec['name']} gecersiz ({info}); yeniden indirilecek.", flush=True)
        dest.unlink()

    part = dest.with_suffix(dest.suffix + ".part")
    if part.exists():
        part.unlink()

    print(f"[..] Indiriliyor: {spec['name']}", flush=True)
    print(f"     Kaynak: {spec['url']}", flush=True)
    req = urllib.request.Request(spec["url"], headers={"User-Agent": "HucreLab-AI-Setup/2.0"})
    try:
        with urllib.request.urlopen(req, timeout=120) as resp, part.open("wb") as out:
            total = int(resp.headers.get("Content-Length") or spec["size"])
            done = 0
            last_pct = -1
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
                done += len(chunk)
                pct = int(min(100, done * 100 // max(1, total)))
                if pct >= last_pct + 10:
                    print(f"     Ilerleme: %{pct} ({done / (1024*1024):.1f} MB)", flush=True)
                    last_pct = pct
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        if part.exists():
            part.unlink()
        raise RuntimeError(f"{spec['name']} indirilemedi: {exc}") from exc

    part.replace(dest)
    ok, info = verify_model(spec)
    if not ok:
        dest.unlink(missing_ok=True)
        raise RuntimeError(f"{spec['name']} indirme sonrasi butunluk dogrulamasi basarisiz: {info}")
    print(f"[OK] {spec['name']} indirildi ve dogrulandi (SHA-256: {info[:16]}...).", flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-only", action="store_true", help="Indirme yapmadan yalnizca dogrula")
    parser.add_argument("--json", action="store_true", help="Dogrulama sonucunu JSON yazdir")
    parser.add_argument("--only", choices=["cellpose", "cellvit"], help="Yalnizca secili modeli isle")
    args = parser.parse_args()

    keys = [args.only] if args.only else ["cellpose", "cellvit"]
    results = {}
    failed = False

    for key in keys:
        spec = MODELS[key]
        if args.verify_only:
            ok, info = verify_model(spec)
            results[key] = {"name": spec["name"], "ok": ok, "path": str(spec["dest"]), "detail": info, "size": spec["size"]}
            if not ok:
                failed = True
            if not args.json:
                tag = "[OK]" if ok else "[EKSIK/HATALI]"
                print(f"{tag} {spec['name']}: {info}")
        else:
            try:
                download_model(spec)
                results[key] = {"name": spec["name"], "ok": True, "path": str(spec["dest"])}
            except Exception as exc:
                results[key] = {"name": spec["name"], "ok": False, "error": str(exc)}
                failed = True
                if not args.json:
                    print(f"[HATA] {exc}", file=sys.stderr)

    if args.json:
        print(json.dumps(results, ensure_ascii=False))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
