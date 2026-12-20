"""Run with system Python (stdlib only) against an isolated HücreLab AI V2 test API/DB."""
import http.cookiejar
import json
import os
import urllib.error
import urllib.request
from pathlib import Path

BASE = os.getenv("TEST_API_BASE", "http://127.0.0.1:3099/api").rstrip("/")
if BASE == "http://127.0.0.1:3000/api" and os.getenv("ALLOW_PROD_PORT_TEST") != "1":
    raise SystemExit(
        "Güvenlik koruması: test_api.py varsayılan 3000 portuna (canlı DB) yazmaz. "
        "İzole test sunucusu (TEST_API_BASE=http://127.0.0.1:3099/api) kullanın veya "
        "bilerek onaylıyorsanız ALLOW_PROD_PORT_TEST=1 verin."
    )

ROOT = Path(__file__).resolve().parents[1]
cj = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))


def call(path, data=None, content_type=None, expected=200):
    headers = {}
    if content_type:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(BASE + path, data=data, headers=headers)
    try:
        with opener.open(req, timeout=190) as r:
            assert r.status == expected, (path, r.status)
            return json.load(r)
    except urllib.error.HTTPError as e:
        assert e.code == expected, (path, e.code, e.read())
        return json.load(e)


# 1. Public health + unauthenticated 401 checks
assert call("/health")["database"] == "connected"
call("/cells/health", expected=401)
call("/cells/history", expected=401)
call("/labs", expected=401)
call("/admin/overview", expected=401)

# 2. Username login as demo admin (admin / 1234)
admin_user = os.getenv("DEMO_ADMIN_USERNAME", "admin")
admin_pass = os.getenv("DEMO_ADMIN_PASSWORD", "1234")
login_body = json.dumps({"kullanici_adi": admin_user, "parola": admin_pass, "adminOnly": True}).encode()
assert call("/auth/login", data=login_body, content_type="application/json")["data"]["user"]["sistem_yetkisi"] == "yonetici"

# 3. Authenticated cell health & real segmentation
assert call("/cells/health")["data"]["model"] == "cpdino-vitb"
call("/cells/segment", b"not an image", "application/octet-stream", expected=400)
call("/cells/segment", b"X" * (5 * 1024 * 1024 + 1), "application/octet-stream", expected=413)
result = call("/cells/segment", (ROOT / "frontend/assets/cell/example.webp").read_bytes(), "application/octet-stream")["data"]
assert result["saved"] and result["cell_count"] > 0 and result["overlay_png_base64"]
assert (result["width"], result["height"]) == (704, 520)

rows = call("/cells/history")["data"]
assert any(str(r["id"]) == str(result["id"]) for r in rows)
print(json.dumps({k: v for k, v in result.items() if k != "overlay_png_base64"}, ensure_ascii=False, indent=2))
print("API V2 E2E PASS")
