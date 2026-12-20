# Entegrasyon ve Tarayıcı Testleri

1. **API & Gerçek Çıkarım Testi:** PostgreSQL, AI servisi ve izole test Express sunucusu (`PORT=3099`) çalışırken:
   `TEST_API_BASE=http://127.0.0.1:3099/api python tests/test_api.py`
2. **Backend Birim & Yetki/Şema Testi (`*_test` DB):**
   `cd backend && cp .env.test.example .env.test` (PGPORT/PGPASSWORD doldur) ve ardından `node --env-file=.env.test scripts/check.js`
3. **Kapsamlı Masaüstü (`1440×900`) & Mobil (`390×844`) Chrome CDP Testi (sıfır ek paket, Node.js 24+):**
   `TEST_BASE_URL=http://127.0.0.1:3099 node tests/test_chrome_v201.mjs`
   (İsteğe bağlı: `RUN_SEGMENT=0` ile hızlı arayüz testi, `CAPTURE_SCREENSHOTS=1` ile temiz ekran görüntüsü kaydı.)
4. **Temel Playwright Masaüstü Testi (`1400×900`):**
   `pip install playwright && python tests/test_browser.py`
