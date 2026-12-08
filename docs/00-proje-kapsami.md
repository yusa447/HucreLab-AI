# Proje kapsamı ve görev tablosu
## Aktif kapsam
- Ana Sayfa, karşılama ve 3D Nabız: mevcut görsel yapı korunur, yeni konu metinleri.
- Hücre Analizi: anonim 2D görüntü yükleme veya örnek; gerçek CellposeDINO inference; overlay, sayım, piksel alanı, süre.
- Analiz Geçmişi: PostgreSQL'de kullanıcı bazlı analiz geçmişi; anonim kayıtlar ayrı tutulur.
- Model Performansı: önceki CPU ve RTX 3050 #9 test metrikleri; tek örnek, klinik başarı değil.
- Giriş/Kayıt: Aurora üzerindeki giriş/kayıt kartları; PostgreSQL kontrollü üyelik, sunucu oturumları, yönetici rolü ve yapılandırılabilir Google OAuth.
- Eski hastane ekranları ve API'ler geriye uyumluluk için kaynakta tutuldu; yeni ana menüde gösterilmez.

## Kararlar
Baseline: Cellpose 4.2.1.1, DINOv3 ViT-B, orijinal cpdino-vitb ağırlığı, batch 1, tile 384; GPU desteklenir. Yüklenen RGB görüntü, özgün çok kanallı float araştırma verisiyle aynı olmayabilir. Web prototipi kullanıcıya teşhis vermez.

## Daha sonra
V2.0: eğitim/veri lisansı ve bağımsız ayrımlar doğrulandıktan sonra TTA, LoRA/adapters, domain adaptation veya quantization. Model seçimi ve yöntemler henüz deneysel; bir başarı garantisi yoktur. Google OAuth canlı yapılandırması ve varlık izinleri ayrıca doğrulanmalıdır.
