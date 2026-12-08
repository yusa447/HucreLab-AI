# Entegrasyon testi
PostgreSQL, AI servisi ve Express çalışırken proje kökünden `python tests/test_api.py`:
sağlık kontrolleri, kötü/çok büyük dosya reddi, gerçek örnek inference, PostgreSQL'e kayıt ve geçmiş doğrulaması. Test kendi anonim demo kaydını ekler.

İsteğe bağlı tarayıcı kontrolü: `pip install playwright`, `python -m playwright install chromium`, ardından `python tests/test_browser.py`. Ön yüz Go Live 5500'de açık olmalı. Test bir örnek analizi kaydeder ve menü geçişlerini kontrol eder.
