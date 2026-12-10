"""Optional Chromium/Chrome E2E test for the Aurora auth + CellposeDINO flow.

Usage:
  pip install playwright
  (optional) set CHROMIUM_PATH=C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe
  python tests/test_browser.py
"""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

APP_URL = os.getenv("TEST_APP_URL", "http://127.0.0.1:5500/index.html")
ADMIN_USER = os.getenv("TEST_ADMIN_USER", "admin")
ADMIN_PASS = os.getenv("TEST_ADMIN_PASS", "1234")
RUN_SEGMENT = os.getenv("TEST_RUN_SEGMENT", "1") == "1"

default_chrome = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
chromium_path = os.getenv("CHROMIUM_PATH") or (str(default_chrome) if default_chrome.is_file() else "")

with sync_playwright() as p:
    options = {"headless": True}
    if chromium_path:
        options["executable_path"] = chromium_path
    with p.chromium.launch(**options) as browser:
        page = browser.new_page(viewport={"width": 1400, "height": 900}, reduced_motion="reduce")
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))

        # 1. Aurora karsilama ekrani ve cam kart gecisleri
        page.goto(APP_URL, wait_until="networkidle")
        page.locator("#welcome-screen").wait_for(state="visible", timeout=15000)
        page.locator("#welcome-panel-hero").wait_for(state="visible", timeout=15000)
        assert page.locator("#welcome-login-link").count() == 0

        page.locator("#welcome-email-login").click()
        page.locator("#welcome-panel-login").wait_for(state="visible", timeout=5000)
        page.locator("#welcome-panel-login a[href='#/hesap-olustur']").click()
        page.locator("#welcome-panel-register").wait_for(state="visible", timeout=5000)
        page.go_back()
        page.locator("#welcome-panel-login").wait_for(state="visible", timeout=5000)
        page.locator("#welcome-panel-login .welcome-back-link").click()
        page.locator("#welcome-panel-hero").wait_for(state="visible", timeout=5000)

        # 2. Admin kullanıcı adı girişi -> beyaz temalı ana uygulama ve Admin Paneli
        page.locator("#welcome-admin-login").click()
        page.locator("#welcome-panel-admin-login").wait_for(state="visible", timeout=5000)
        page.fill("#admin-login-username", ADMIN_USER)
        page.fill("#admin-login-password", ADMIN_PASS)
        page.locator("#admin-login-form button[type='submit']").click()
        page.locator("#welcome-screen").wait_for(state="hidden", timeout=15000)
        page.locator("#view-admin").wait_for(state="visible", timeout=15000)
        page.locator("#admin-tab-btn-users").click()
        page.locator("#admin-users-rows tr").first.wait_for(state="visible", timeout=10000)

        # 3. Hucre Analizi (opsiyonel gercek inference) ve ekran gecisleri
        page.locator("#nav-cells").click()
        page.locator("#view-cells").wait_for(state="visible", timeout=10000)
        if RUN_SEGMENT:
            page.locator("#cells-sample").click()
            page.locator("#cells-submit").click()
            page.locator("#cells-result").wait_for(state="visible", timeout=185000)
            assert int(page.locator("#cells-count").inner_text().replace(".", "")) > 0
            page.locator("#nav-history").click()
            page.locator("#history-rows tr").first.wait_for(timeout=10000)

        page.locator("#nav-datasets").click()
        page.locator("#view-datasets").wait_for(state="visible", timeout=10000)
        page.locator("#ds-model-performance").wait_for(state="visible", timeout=10000)
        page.locator("#nav-home").click()
        page.locator("#view-home").wait_for(state="visible", timeout=10000)

        # 4. Guvenli cikis -> tekrar Aurora karsilama ekrani
        page.locator("#auth-logout-btn").click()
        page.locator("#welcome-screen").wait_for(state="visible", timeout=15000)
        page.locator("#welcome-panel-hero").wait_for(state="visible", timeout=10000)

        assert not errors, errors
        print("BROWSER E2E PASS")
