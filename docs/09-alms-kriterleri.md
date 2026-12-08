# ALMS 30 Değerlendirme Kriteri — Dosya ve Satır Kanıtları

Bu belge, mevcut Aurora ana sayfa tasarımı ve Nabız 3D maskotu korunarak 30 ALMS kriterinin ve ek veritabanı/responsive gereksinimlerinin kaynak koddaki yerlerini belgeler.

| # | Kriter | Durum | Dosya ve Satır Kanıtı |
|---:|---|---|---|
| 1 | Başlıklar | Mevcut | `frontend/index.html` (`<h1>`–`<h3>`: L103, L115, L169, L197, L201, L229) |
| 2 | Saydam arka plan | Mevcut | `frontend/welcome-nabiz.css` (L101–L108 `rgba`), `frontend/cells.css` (`.lab-side-panel`, `.quadrant-box` `rgba`) |
| 3 | Veritabanından beslenen tablo | Mevcut | `frontend/index.html` (L198 `#history-rows`, `#admin-users-rows`, `#admin-analyses-rows`), `frontend/cells.js` (L68–L107), `backend/src/cell-analysis.js` (L128–L148) |
| 4 | Tablo verilerinde kalın yazı | Mevcut | `frontend/index.html` (L209–L213 `<strong>`), `frontend/cells.js` (L80–L90 `<strong>`) |
| 5 | Linkler | Mevcut | `frontend/index.html` (L34–L44 iç linkler, L192 indirme linki, L220 dış link) |
| 6 | Kayan resimler | Mevcut | `frontend/index.html` (L248–L261 `#gallery-image-slider`), `frontend/gallery-labs.js` (L5–L34) |
| 7 | Kayan yazılar | Mevcut | `frontend/index.html` (L233–L235 `.ticker-track`), `frontend/cells.css` (`@keyframes hsTicker`) |
| 8 | Tablo verilerinde italik | Mevcut | `frontend/index.html` (L207–L213 `<em>`), `frontend/cells.js` (L81–L94 `<em>`), `frontend/cells.css` (`.cell-table em`) |
| 9 | Tablo verilerinde altı çizili yazı | Mevcut | `frontend/index.html` (L209–L212 `<u>`), `frontend/cells.css` (`.cell-table u`) |
| 10 | Tablo verilerinde üstü çizili yazı | Mevcut | `frontend/index.html` (L209–L210 `<del>`), `frontend/cells.css` (`.cell-table del`) |
| 11 | Tablo verilerinde alta hizalama | Mevcut | `frontend/index.html` (L198, L206 `.cell-table-bottom`), `frontend/cells.css` (`.cell-table-bottom td { vertical-align:bottom; }`) |
| 12 | Üst genel başlıklar | Mevcut | `frontend/index.html` (L17–L20 `.mobile-header`, L82–L98 `.topbar`, L101 `.page-header`) |
| 13 | Sol menü | Mevcut | `frontend/index.html` (L24–L82 `#sidebar`), `frontend/navigation.js` |
| 14 | Sağ açıklama bölümü | Mevcut | `frontend/index.html` (L352–L358 `<aside class="lab-side-panel">`), `frontend/cells.css` (`.gallery-layout`) |
| 15 | Sol menüden en az 3–4 sayfa geçişi | Mevcut | `frontend/index.html` (L34–L44: 5+ aktif ekran), `frontend/navigation.js` (L3–L18) |
| 16 | Sağ tarafta paragraflar | Mevcut | `frontend/index.html` (L355–L357 `.lab-side-panel p` ve `<main>` paragrafları) |
| 17 | Başlık altında yatay çizgi | Mevcut | `frontend/index.html` (L169, L197, L201, L203, L229 `<hr class="heading-rule">`), `frontend/cells.css` (`.heading-rule`) |
| 18 | Büyük yazı tipi | Mevcut | `frontend/styles.css` (`h1`), `frontend/cells.css` (`.cell-metrics strong`) |
| 19 | Küçük yazı tipi | Mevcut | `frontend/index.html` (L78 `.demo-note`, L185–L188 `<small>`, `.muted`) |
| 20 | Iframe | Mevcut | `frontend/index.html` (L348 `<iframe class="lab-iframe" src="lab-guide-frame.html">`), `frontend/lab-guide-frame.html` |
| 21 | Veritabanı kontrollü gerçek üyelik | Mevcut | `database/migrations/001_auth_and_labs.sql`, `backend/src/auth.js`, `frontend/auth-admin.js`, `frontend/index.html` (`#login-form`, `#register-form`, `#admin-login-form`, `#account-form`) |
| 22 | Çoklu boşluk yazdırma | Mevcut | `frontend/index.html` (L204 `&nbsp;&nbsp;&nbsp;`, L217 `<pre class="code-spec">`), `frontend/cells.css` (`.code-spec`) |
| 23 | Aynı sayfada aşağıya bağlantı | Mevcut | `frontend/index.html` (L237–L242 `a[data-scroll-target]`), `frontend/gallery-labs.js` (L37–L46) |
| 24 | Resmin farklı bölgelerine link (`map`/`area`) | Mevcut | `frontend/index.html` (L293–L298 `usemap="#cellpose-regions-map"`, `<map>`, `<area>`) |
| 25 | Pencerenin 2×2 dört bölüme ayrılması | Mevcut | `frontend/index.html` (L268–L285 `.quadrant-grid`), `frontend/cells.css` (`.quadrant-grid`) |
| 26 | Form | Mevcut | `frontend/index.html` (`#cells-form`, `#lab-info-form`, `#login-form`, `#register-form`, `#admin-login-form`, `#account-form`, `#nabiz-chat-form`) |
| 27 | Renkli çerçeve | Mevcut | `frontend/cells.css` (`.ticker-bar`, `.quadrant-box`, `.lab-side-panel`, `.map-wrap img`), `frontend/welcome-nabiz.css` |
| 28 | Harici CSS | Mevcut | `frontend/index.html` (L8–L11: `styles.css`, `welcome-nabiz.css`, `aurora.css`, `cells.css`) |
| 29 | DIV kullanımı | Mevcut | `frontend/index.html` (yapısal `<div>` kapsayıcıları) |
| 30 | Orijinal uzantılı kaynak kod ve DB export | Mevcut | Tüm kaynak dosyalar orijinal uzantılıdır; `database/export-demo.sql` ve `database/export-restore.ps1` anonim export ve test restore sağlar. |

## Ek Gereksinimler
- **Responsive ve Flex tasarım:** `frontend/styles.css` ve `frontend/cells.css` (`display: flex`, `display: grid`, `@media` kırılım noktaları: `1500px`, `1050px`, `960px`, `820px`, `700px`).
- **PostgreSQL'den metin, sayı, tarih, resim, adres ve telefon verilerinin farklı formlara çekilmesi:**
  - Form 1 (`#lab-info-form`, `frontend/gallery-labs.js` ↔ `GET/PATCH /api/labs` ↔ `research_labs` tablosu): kurmaca laboratuvarın **metin** (`name`, `description`), **sayı** (`sample_count`), **tarih** (`established_date`), **resim** (`image_url`), **adres** (`address`), **telefon** (`phone`) alanları.
  - Form 2 (`#account-form`, `frontend/auth-admin.js` ↔ `GET /api/auth/me`, `PATCH /api/auth/profile` ↔ `users` tablosu): kullanıcının **metin** (`full_name`), **tarih** (`birth_date`), **resim** (`avatar_url`), **adres** (`address`), **telefon** (`phone`) alanları.
