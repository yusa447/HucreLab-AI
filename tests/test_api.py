"""Run with system Python (stdlib only) against an isolated test API/DB."""
import json
import os
import urllib.request
import urllib.error
from pathlib import Path

BASE = os.getenv("TEST_API_BASE", "http://127.0.0.1:3099/api").rstrip("/")
if BASE == "http://127.0.0.1:3000/api" and os.getenv("ALLOW_PROD_PORT_TEST") != "1":
    raise SystemExit(
        "Güvenlik koruması: test_api.py varsayılan 3000 portuna (canlı DB) yazmaz. "
        "İzole test sunucusu (TEST_API_BASE=http://127.0.0.1:3099/api) kullanın veya "
        "bilerek onaylıyorsanız ALLOW_PROD_PORT_TEST=1 verin."
    )
ROOT = Path(__file__).resolve().parents[1]
def call(path, data=None, expected=200):
    req = urllib.request.Request(BASE+path, data=data, headers={"Content-Type":"application/octet-stream"} if data is not None else {})
    try:
        with urllib.request.urlopen(req, timeout=190) as r:
            assert r.status == expected, (path, r.status)
            return json.load(r)
    except urllib.error.HTTPError as e:
        assert e.code == expected, (path,e.code,e.read())
        return json.load(e)
assert call("/health")["database"]=="connected"
assert call("/cells/health")["data"]["model"]=="cpdino-vitb"
call("/cells/segment", b"not an image", 400)
call("/cells/segment", b"X"*(5*1024*1024+1), 413)
result=call("/cells/segment", (ROOT/"frontend/assets/cell/example.webp").read_bytes())["data"]
assert result["saved"] and result["cell_count"]>0 and result["overlay_png_base64"]
assert (result["width"], result["height"])==(704,520)
rows=call("/cells/history")["data"]
assert any(str(r["id"])==str(result["id"]) for r in rows)
print(json.dumps({k:v for k,v in result.items() if k!="overlay_png_base64"},ensure_ascii=False,indent=2))
print("API E2E PASS")
