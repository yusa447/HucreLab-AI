"""Self-contained model weights and H&E demo dataset setup for HucreLab AI.

Downloads only missing or corrupt files using atomic .part -> SHA-256 verify -> os.replace.
Re-running skips already verified files.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

MODELS = [
    {
        "key": "cellpose",
        "name": "cpdino-vitb",
        "url": "https://huggingface.co/mouseland/cellpose-sam/resolve/main/cpdino-vitb",
        "dest": ROOT / ".local" / "models" / "cellpose" / "cpdino-vitb",
        "size": 343599997,
        "sha256": "3ED4C06A3963AB13FF377D4E2957174AAAF637434EB031AE9931FCBFAF9A217F",
    },
    {
        "key": "cellvit",
        "name": "CellViT-256-x40-AMP.pth",
        "url": "https://zenodo.org/records/15094831/files/CellViT-256-x40-AMP.pth",
        "dest": ROOT / ".local" / "models" / "cellvit" / "CellViT-256-x40-AMP.pth",
        "size": 187226632,
        "sha256": "C58D356C92D3FD217586E387D294DDF2CC95DE1EE4FFBD5CDBDCBD4BD6970238",
    },
]

CMU_SVS_URL = "https://openslide.cs.cmu.edu/download/openslide-testdata/Aperio/CMU-1-Small-Region.svs"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def is_valid(path: Path, expected_size: int, expected_sha: str) -> bool:
    if not path.is_file():
        return False
    if path.stat().st_size != expected_size:
        return False
    return sha256_file(path) == expected_sha


def atomic_download(url: str, dest: Path, expected_size: int | None = None, expected_sha: str | None = None, timeout: int = 180) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(dest.suffix + ".part")
    if part.exists():
        part.unlink(missing_ok=True)
    print(f"[indir] {url}", flush=True)
    print(f"        -> {dest}", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "HucreLab-Setup/2.0"})
    downloaded = 0
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, part.open("wb") as out:
            total = int(resp.headers.get("Content-Length") or 0)
            last_pct = -10
            while chunk := resp.read(1024 * 1024):
                out.write(chunk)
                downloaded += len(chunk)
                if total > 0:
                    pct = int(downloaded * 100 / total)
                    if pct >= last_pct + 20 or pct == 100:
                        print(f"        %{pct} ({downloaded / (1024*1024):.1f} / {total / (1024*1024):.1f} MB)", flush=True)
                        last_pct = pct
        if expected_size is not None and part.stat().st_size != expected_size:
            raise RuntimeError(f"Boyut uyusmadi: {part.stat().st_size} != {expected_size}")
        if expected_sha is not None:
            actual = sha256_file(part)
            if actual != expected_sha:
                raise RuntimeError(f"SHA-256 uyusmadi: {actual} != {expected_sha}")
        os.replace(part, dest)
    except Exception:
        part.unlink(missing_ok=True)
        raise


def cmd_models() -> int:
    results = {}
    failed = False
    for spec in MODELS:
        key = spec["key"]
        dest = spec["dest"]
        if is_valid(dest, spec["size"], spec["sha256"]):
            print(f"[OK] {spec['name']} zaten mevcut ve SHA-256 dogrulandi ({spec['size']} bayt): {dest}", flush=True)
            results[key] = {"ok": True, "path": str(dest), "downloaded": False}
            continue
        if dest.exists():
            print(f"[UYARI] {spec['name']} bozuk veya eksik; yeniden indirilecek: {dest}", flush=True)
            dest.unlink(missing_ok=True)
        try:
            atomic_download(spec["url"], dest, spec["size"], spec["sha256"], timeout=300)
            print(f"[OK] {spec['name']} indirildi ve SHA-256 dogrulandi: {dest}", flush=True)
            results[key] = {"ok": True, "path": str(dest), "downloaded": True}
        except Exception as exc:
            print(f"[HATA] {spec['name']} indirilemedi/dogrulanamadi: {exc}", flush=True)
            results[key] = {"ok": False, "path": str(dest), "error": str(exc)}
            failed = True
    print("MODELS_JSON=" + json.dumps(results, ensure_ascii=False), flush=True)
    return 1 if failed else 0


def cmd_he_datasets() -> int:
    py = sys.executable
    summary = {"pannuke": 0, "monuseg": 0, "cmu": 0, "errors": []}

    # 1. PanNuke (200 samples, 19 tissues)
    pn_dir = ROOT / ".local" / "he-datasets" / "pannuke"
    r1 = subprocess.run([py, str(ROOT / "scripts" / "setup-he-datasets.py"), "pannuke", "--output", str(pn_dir)])
    if r1.returncode == 0 and (pn_dir / "manifest.json").is_file():
        summary["pannuke"] = len(json.loads((pn_dir / "manifest.json").read_text(encoding="utf8")))
    else:
        summary["errors"].append("PanNuke (Hugging Face csmp-hub/pannuke) hazirlanamadi.")

    # 2. MoNuSeg 2018 (33 paired center crops)
    mn_dir = ROOT / ".local" / "he-datasets" / "monuseg"
    r2 = subprocess.run([py, str(ROOT / "scripts" / "prepare-monuseg.py"), "--output", str(mn_dir), "--limit", "99"])
    if r2.returncode == 0 and (mn_dir / "manifest.json").is_file():
        summary["monuseg"] = len(json.loads((mn_dir / "manifest.json").read_text(encoding="utf8")))
    else:
        summary["errors"].append("MoNuSeg 2018 (Google Drive egitim arsivi) hazirlanamadi.")

    # 3. CMU-1-Small-Region (best-effort; OpenSlide host may be slow or unreachable)
    cmu_svs = ROOT / ".local" / "he-datasets" / "cmu" / "CMU-1-Small-Region.svs"
    cmu_png = ROOT / ".local" / "he-preview" / "cmu-1-small-region-orig.png"
    if cmu_png.is_file() and cmu_png.stat().st_size > 0:
        print(f"[OK] CMU-1-Small-Region onizleme PNG zaten hazir: {cmu_png}", flush=True)
        summary["cmu"] = 1
    else:
        try:
            if not cmu_svs.is_file() or cmu_svs.stat().st_size == 0:
                atomic_download(CMU_SVS_URL, cmu_svs, timeout=20)
            env = os.environ.copy()
            env["HE_PREVIEW_SVS"] = str(cmu_svs)
            env["HE_PREVIEW_PNG"] = str(cmu_png)
            r3 = subprocess.run([py, str(ROOT / "backend" / "scripts" / "convert-svs-preview.py")], env=env)
            if r3.returncode == 0 and cmu_png.is_file():
                summary["cmu"] = 1
                print(f"[OK] CMU-1-Small-Region hazirlandi: {cmu_png}", flush=True)
            else:
                print("[UYARI] CMU-1-Small-Region SVS donusturulemedi. Etkilenen ozellik: CMU salt-okunur kesit onizlemesi.", flush=True)
        except Exception as exc:
            print(f"[UYARI] CMU-1-Small-Region indirilemedi ({CMU_SVS_URL}): {exc}", flush=True)
            print("        Etkilenen ozellik: Yalnizca CMU salt-okunur kesit onizlemesi. PanNuke ve MoNuSeg etkilenmez.", flush=True)

    print("HE_DATASETS_JSON=" + json.dumps(summary, ensure_ascii=False), flush=True)
    return 1 if summary["errors"] else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["models", "he-datasets"])
    args = parser.parse_args()
    return cmd_models() if args.action == "models" else cmd_he_datasets()


if __name__ == "__main__":
    raise SystemExit(main())
