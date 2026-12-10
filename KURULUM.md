# Windows / VS Code Kurulumu (Taşınabilir ALMS Paketi)

Gereksinimler: Node.js 24+, Python 3.11 (`py -3.11`), Git, PostgreSQL, (GPU için) NVIDIA RTX ekran kartı ve güncel NVIDIA sürücüsü (PyTorch `2.11.0+cu128` tüm RTX 20xx/30xx/40xx/50xx serilerini destekler; NVIDIA GPU yoksa otomatik CPU moduna geçilir).

## 0. Yeni Bilgisayarda Hızlı Kurulum (Önerilen)
Proje klasörünü herhangi bir dizine açın (hiçbir mutlak yol bağımlılığı yoktur):
1. **`KURULUM.bat`** dosyasına çift tıklayın — eksik sistem gereksinimlerini kontrol eder, onayınızla kurar, yerel `.local/services.config.json` + `backend/.env` (`SEED_DEMO_ADMIN=true`) oluşturur, `npm ci`, `npm run db:setup` ve Python AI ortamını (`ai_service/setup.ps1`) hazırlar.
2. **`BASLAT_YEREL.bat`** dosyasına çift tıklayın — tüm servisleri (PostgreSQL, Express, FastAPI AI, Frontend) başlatır ve tarayıcıda `http://127.0.0.1:5500/index.html` adresini açar.
3. Kapatmak için **`DURDUR.bat`**, durum görmek için **`DURUM.bat`** çalıştırın.
4. Yerel ders demosu yönetici girişi: **`admin` / `1234`**.

> **Not:** Temiz bir veritabanını doğrudan `database/export-demo.sql` dosyasından kurmak için `database/export-restore.ps1 -Action restore-test -TestDb hasta_sesi_test` veya `psql -d hasta_sesi -f database/export-demo.sql` kullanabilirsiniz; mevcut kayıtlar silinmez.

## 1. Veritabanı (`database/`)
Mevcut PostgreSQL sunucunuz varsa yeniden kurmayın; `backend/.env` dosyasını yerel bağlantı bilgilerinizle oluşturun (GitHub'a yüklemeyin).

Temiz kurulum için PostgreSQL'de `hasta_sesi` (uygulama) ve `hasta_sesi_test` (izole test) veritabanlarını oluşturun:
- Windows için resmi dağıtım: https://www.postgresql.org/download/windows/
- Taşınabilir `.local/pgsql/bin` kullanıyorsanız proje kökünden:
```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\database\local-postgres.ps1 init
```
Anonim demo export ve boş test veritabanına restore için:
```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\database\export-restore.ps1 -Action restore-test -TestDb hasta_sesi_test
```

## 2. Node.js API (`backend/`)
```powershell
cd backend
Copy-Item .env.example .env # Yalnızca .env mevcut değilse
# .env içine yerel PGPASSWORD değerini yazın.
# Yerel ders demosu için admin / 1234 hesabını oluşturmak isterseniz:
#   SEED_DEMO_ADMIN=true
# (İnternete açık ortamda ASLA true bırakmayın.)
npm.cmd ci
npm.cmd run db:setup
npm.cmd start
```
- API sağlık kontrolü: `http://127.0.0.1:3000/api/health`
- `db:setup` mevcut tabloları/kayıtları korur, `001_auth_and_labs.sql` migration'ını ve kurmaca laboratuvar verilerini ekler.
- Eski hastane değerlendirme API uçları varsayılan olarak kapalıdır (`ENABLE_LEGACY_API=false`).

## 3. Google OAuth 2.0 Kurulumu (Opsiyonel)
Google kimlik bilgileri yapılandırılmadığında uygulama **sahte giriş yapmaz**; "Google ile devam et" düğmesi açıklayıcı uyarı verir. Gerçek Google girişi için:
1. Google Cloud Console → **APIs & Services → Credentials → Create Credentials → OAuth client ID (Web application)**.
2. **Authorized JavaScript origins:** `http://127.0.0.1:5500`
3. **Authorized redirect URIs:** `http://127.0.0.1:3000/api/auth/google/callback`
4. `backend/.env` içine `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` ve `GOOGLE_REDIRECT_URI` değerlerini yazıp backend'i yeniden başlatın.

## 4. Python AI Servisi (`ai_service/`)
```powershell
cd ai_service
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\setup.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```
- `setup.ps1` RTX 3050 + Python 3.11 + CUDA 12.8 üzerinde doğrulanmış `torch==2.11.0`, `torchvision==0.26.0`, `cellpose==4.2.1.1` ve sabit commit `dinov3` sürümlerini kurar.
- CPU alternatifi: her iki komuta `-Device cpu` ekleyin.
- 4 GB VRAM OOM durumunda başlatmadan önce `$env:CELLPOSE_TILE = '256'` ayarlayabilirsiniz (baseline varsayılanı `384` sessizce değiştirilmez).
- AI sağlık kontrolü: `http://127.0.0.1:8001/health`

## 5. Tek Komutla Servis Yönetimi (`START.ps1` / `STOP.ps1` / `STATUS.ps1`)
Tüm servisleri (PostgreSQL, Express, FastAPI CUDA AI ve Frontend) ayrı terminallerde elle açmak yerine `scripts/` klasöründeki yönetim scriptlerini kullanabilirsiniz:
1. Gerekirse `config/services.config.example.json` dosyasını `.local/services.config.json` olarak kopyalayıp yerel `pgBinDir`, `pgDataDir` ve `aiPythonExe` yollarını yazın (`.local/` `.gitignore` kapsamındadır; makineye özel yollar kaynak koda gömülmez).
2. Başlatma, durum kontrolü ve durdurma:
```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\START.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\STATUS.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\STOP.ps1
```
- `START.ps1` zaten çalışan doğru servisleri yeniden başlatmaz, port çakışmalarını güvenli biçimde raporlar, servisleri terminal/CLI kapansa da çalışacak şekilde bağımsız (WMI detached) başlatır ve tarayıcıda `http://127.0.0.1:5500/index.html` adresini açar (`-NoBrowser` ile tarayıcı açmadan başlatılabilir).
- `STOP.ps1` yalnızca Hasta Sesi projesine ait doğrulanmış süreçleri ve yapılandırılan PostgreSQL veri dizinini güvenle durdurur.
- İsterseniz VS Code Go Live (`http://127.0.0.1:5500/index.html`) kullanmaya devam edebilirsiniz; port 5500 zaten Hasta Sesi sunuyorsa `START.ps1` ek frontend sunucusu başlatmaz.

## 6. İzole Test Ortamı
Mevcut `hasta_sesi` veritabanına yazmamak için `backend/.env.test.example` dosyasını referans alarak ayrı `hasta_sesi_test` veritabanı ve `PORT=3099` kullanın:
```powershell
$env:TEST_API_BASE = 'http://127.0.0.1:3099/api'
python tests/test_api.py
```

## İsteğe Bağlı İnternet Üzerinden Erişim (Public Mod)

Bilgisayarı isteğe bağlı olarak geçici web ve yapay zekâ sunucusu olarak kullanmak için proje kökündeki başlatıcılar kullanılabilir:

- `BASLAT_YEREL.bat` — Yalnızca yerel mod (`127.0.0.1:5500` + `3000`).
- `BASLAT_INTERNET.bat` — İzole `hucrelab_ai_public` veritabanı, tek-origin `127.0.0.1:8080` ağ geçidi ve ngrok HTTPS tüneli (`--inspect=false`).
- `DURDUR.bat` — Önce ngrok tünelini, ardından tüm proje servislerini kapatır.
- `DURUM.bat` — Yerel servislerin, Public Gateway'in ve tünelin durumunu gösterir.

Ayrıntılı güvenlik kuralları ve Google Cloud Console OAuth public kurulum adımları için [docs/12-public-erisim.md](docs/12-public-erisim.md) belgesine bakın.
