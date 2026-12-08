# Arayüz ve Nabız
- Mevcut Aurora karşılama görünümü, Ana Sayfa kart/carousel düzeni, Nabız 3D maskotu (Three.js + GLB + PNG yedeği) ve temel CSS korunmuştur.
- Karşılama ekranındaki "Hadi Başlayalım" düğmesi yerine tasarım diliyle uyumlu 4 üyelik seçeneği eklenmiştir: **Google ile devam et**, **E-posta ile giriş yap**, **Yeni hesap oluştur**, **Admin girişi**.
- Aktif hash rotaları: `#/ana-sayfa`, `#/hucre-analizi`, `#/analiz-gecmisi`, `#/model-performansi`, `#/hucre-galerisi`, `#/giris`, `#/hesap-olustur`, `#/admin-giris`, `#/hesabim` (oturum zorunlu), `#/admin` (yalnızca `admin` rolü).
- Eski hastane rotaları (`#/hastaneler`, `#/degerlendir`, `#/karsilastir`, `#/sorun-bildirimi/*`) aktif menüden gizlidir ve doğrudan erişimde `#/ana-sayfa`'ya yönlendirilir.
- Nabız varsayılan olarak yerel FAQ ile çalışır; PII/tıbbi içerik kural tabanlı filtresi çekimli ad/şifre ifadelerini de yakalayacak biçimde güçlendirilmiştir (kusursuz olmadığı açıkça belgelenir).
