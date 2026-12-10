# 12 — İsteğe Bağlı İnternet Üzerinden Erişim (Public Mod)

Bu belge, HücreLab AI V2 platformunun yerel bilgisayardan isteğe bağlı olarak HTTPS üzerinden güvenli biçimde yayınlanmasını açıklar.

## 1. Tek-Origin Mimari

Yerel çalışma modu (`5500` + `3000` + `8001` + `5432`) aynen korunur. Public mod açıldığında yalnızca **`127.0.0.1:8080`** üzerinde tek-origin bir Express ağ geçidi (`backend/src/public-server.js`) başlatılır:

- Statik frontend dosyaları (`/`, `/index.html`, `/assets/*`) sıkı uzantı izin listesi ve `realpathSync` kök kilidiyle sunulur.
- Tüm `/api/*` uç noktaları aynı origin üzerinden çalışır (`frontend/app.js` ve `frontend/nabiz.js` otomatik olarak `window.location.origin + '/api'` kullanır).
- Ngrok yalnızca `127.0.0.1:8080` portunu `--inspect=false` ile yayınlar.
- PostgreSQL (`5432`), FastAPI (`8001`), yerel backend (`3000`) ve yerel frontend (`5500`) doğrudan internete açılmaz. Modem port yönlendirmesi veya güvenlik duvarı kapatma gerekmez.

## 2. Başlatıcılar

Proje kökünde dört başlatıcı bulunur:

| Dosya | İşlev |
| --- | --- |
| `BASLAT_YEREL.bat` | Yalnızca yerel modda (`5500` + `3000` + `8001` + `5432`) çalıştırır (`scripts/START.ps1`). |
| `BASLAT_INTERNET.bat` | PostgreSQL, FastAPI CUDA ve Public Gateway (`8080`) başlatır; tüm sağlık ve güvenlik kontrollerini doğrular; yalnızca hepsi geçerse ngrok HTTPS tünelini açar (`scripts/START_PUBLIC.ps1`). |
| `DURDUR.bat` | Önce ngrok tünelini kapatır, ardından Public Gateway ve yerel proje servislerini güvenli biçimde durdurur (`scripts/STOP.ps1`). |
| `DURUM.bat` | Yerel servislerin, Public Gateway'in ve ngrok tünelinin durumunu gösterir (`scripts/STATUS.ps1`). |

> `BASLAT_INTERNET.bat` veya `scripts/START_PUBLIC.ps1` herhangi bir sağlık veya güvenlik kontrolünde başarısız olursa ngrok tünelini açmaz ve o oturumda başlattığı servisleri temizler.

## 3. İzole Public Veritabanı (`hucrelab_ai_public`)

- Public mod yalnızca `hucrelab_ai_public` veritabanına ve sınırlı yetkili `hucrelab_public_app` rolüne bağlanır (`backend/scripts/setup-public-db.js`).
- Yerel `hucrelab_ai` veya V1 `hasta_sesi` veritabanlarından hiçbir kullanıcı veya analiz kaydı kopyalanmaz.
- `SEED_DEMO_ADMIN=false` ve `PUBLIC_MODE=true` nedeniyle yerel `admin/1234` demo girişi public ortamda kapalıdır.
- Public yapılandırma dosyası `.local/public.env` konumundadır (Git dışındadır; şablonu `backend/.env.public.example`).

## 4. Güvenlik Önlemleri

- **Çerezler:** `NODE_ENV=production` altında `HttpOnly; SameSite=Lax; Secure`.
- **Proxy Güveni:** `trust proxy: 'loopback'` (yalnızca yerel ngrok ajanından gelen `X-Forwarded-*` başlıklarına güvenilir).
- **CSRF ve CORS:** Kısıtlı `FRONTEND_ORIGIN`; durum değiştiren `/api/*` isteklerinde `Origin` / `Referer` doğrulaması.
- **Statik Dosya Koruması:** `.env`, `backend/.env`, `ngrok.yml`, `.local/public.env`, `database/*` ve dizin geçiş (`..`) istekleri `404` döndürür.
- **Hız Sınırları:** Giriş/kayıt hız sınırı, GPU tek eşzamanlı çıkarım kilidi (`maxInFlight=1` ve `segmenter.queue_gate`) ve Gemini için hem kullanıcı başına (`6/dk`, `30/gün`) hem genel (`20/dk`, `150/gün`) kota.
- **Ngrok Ücretsiz Katman Uyarı Sayfası:** Ngrok free-tier ilk tarayıcı ziyaretinde tek seferlik onay sayfası ("Visit Site") gösterebilir. Kullanıcı onayladıktan sonra aynı HTTPS origin üzerinden yapılan `fetch('/api/...')` çağrıları normal JSON yanıtları alır.

## 5. Google OAuth Public Yapılandırması (Google Cloud Console)

Public adres üzerinde "Google ile Giriş Yap" ve "Google Hesabı Bağla" özelliklerini etkinleştirmek için:

1. Google Cloud Console → **APIs & Services → Credentials** bölümüne gidin.
2. İlgili OAuth 2.0 Client ID kaydını açın (veya public ortam için ayrı bir Web Application Client ID oluşturun).
3. **Authorized JavaScript origins** listesine ekleyin:
   - `https://squash-thinly-cresting.ngrok-free.dev`
4. **Authorized redirect URIs** listesine ekleyin:
   - `https://squash-thinly-cresting.ngrok-free.dev/api/auth/google/callback`
5. Elde ettiğiniz `GOOGLE_CLIENT_ID` ve `GOOGLE_CLIENT_SECRET` değerlerini yalnızca yerel makinedeki `.local/public.env` dosyasına yazın (asla Git'e eklemeyin).
6. Google OAuth değerleri girilmemişse `/api/auth/config` `googleEnabled: false` döndürür ve sahte bağlantı kurulmaz.

## 6. Doğrulama Sınırları

- Yerel `127.0.0.1:8080` tek-origin gateway üzerinde güvenlik, kayıt/giriş, avatar yükleme, RTX 3050 CUDA hücre segmentasyonu, 2 kullanıcı izolasyonu ve yetkisiz erişim testleri gerçek ortamda doğrulanmıştır.
- Canlı dış ağ (internet) üzerinden ngrok erişimi ve canlı Google OAuth akışı güvenlik gereği otomatik test kapsamında çalıştırılmamıştır; Google Cloud Console ayarları tamamlandıktan sonra kullanıcı tarafından `BASLAT_INTERNET.bat` ile canlı doğrulanmalıdır.
