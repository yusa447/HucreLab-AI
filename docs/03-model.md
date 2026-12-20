# Model
Upstream: https://github.com/MouseLand/cellpose
Cellpose 4.2.1.1; DINOv3 bağımlılığı sabit commit (requirements.txt); checkpoint cpdino-vitb. İlk çağrıda ağırlık otomatik indirilir; model kaynak reposu kopyalanmaz.
CellposeModel.eval() -> transforms.py (normalizasyon) -> vit.py CPDINO (DINOv3 ViT-B encoder + çıktı başlığı) -> core.py / dynamics.py (akış ve maskeler). Her pozitif instance etiketi ayrı hücre sayılır. Ortalama alan ve kaplama maskeden hesaplanır.
PNG/JPEG/WEBP/tek kare TIFF; maksimum 4 milyon piksel, minimum 32×32, 5 MB. Görüntü RGB'ye dönüştürülür; 3D, çok kare, ham kanallı float araştırma girdileri bu web sürümünde desteklenmez.

Bazı tarayıcılar TIFF önizlemesini desteklemez; model dosyayı okuyabilir ve PNG çıktı gösterebilir.
