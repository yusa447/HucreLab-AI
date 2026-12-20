// Shared public product copy only. Never add user/session/image/result data here.
export const ASSISTANT_ROLE = 'Hücre ve Doku Analizi Asistanı';
export const PAGE_GUIDES = Object.freeze({
  home: 'HücreLab AI, hücre ve doku görüntülerini incelemek için hazırlanmış bir eğitim ve araştırma platformudur. Sol menüden Hücre Analizi veya yerel modda H&E Doku Analizi sayfasını açarak başlayabilir, Veri Setleri sayfasından örnekleri keşfedebilirsin.',
  cells: 'Hazır örneği veya veri setinden bir görüntüyü seçebilir, anonim bir 2D mikroskop görüntüsü yükleyebilirsin. Analiz Et ile CellposeDINO hücre maskelerini ve sayımını üretir; tamamlanan sonuçları indirme düğmelerinden dışa aktarabilirsin.',
  'he-preview': 'Yalnızca yerel modda PanNuke veya MoNuSeg örneği seçebilir ya da kendi tek kare PNG/JPEG/WEBP doku görüntünü (256×256 px, en fazla 5 MB) yükleyip CellViT ile analiz edebilirsin; public modda H&E uçları kapalıdır. Orijinal ve CellViT Tahmini görünümlerini inceleyebilir ve sonucu PNG/CSV/XLSX olarak indirebilirsin. Sınıf payı tanı olasılığı değildir; kişisel dosyada ve MoNuSeg referansında sınıf doğruluğu bulunmaz.',
  history: 'Burada hesabına kaydedilmiş sayısal CellposeDINO analiz sonuçlarını görebilirsin. Arama, tarih, model ve cihaz filtreleriyle kayıtları daraltabilir, sonuçları karşılaştırabilir veya dışa aktarabilirsin; H&E sonuçları bu geçmişe kaydedilmez.',
  datasets: 'Hücre veya doku örneklerini veri setlerinden seçebilir ya da ilgili analiz ekranına kendi görüntünüzü yükleyebilirsiniz.',
  account: 'Hesabım sayfasında profil bilgilerini ve profil fotoğrafını güncelleyebilir, hesap bağlantısı seçeneklerini inceleyebilirsin. Güvenli çıkış yaparak oturumunu ve geçici Nabız sohbetini sonlandırabilirsin.',
  admin: 'Bu panel yalnızca yönetici yetkisi olan hesaplara açıktır. Yetkin varsa kullanıcıları, analiz kayıtlarını, model ve servis özetlerini inceleyebilir, kurmaca araştırma laboratuvarı kayıtlarını yönetebilirsin.',
  login: 'Kayıtlı kullanıcı adın veya e-posta adresin ve parolanla giriş yapabilirsin. Google ile devam etme seçeneği sunucu yapılandırmasına bağlıdır; hesabın yoksa kayıt kartını açabilirsin.',
  register: 'Kullanıcı adı, e-posta, kullanıcı türü ve parolanla hesap oluşturabilirsin. Kayıt olmak yönetici yetkisi vermez; giriş yaptıktan sonra kendi analiz geçmişine erişebilirsin.',
  'admin-login': 'Bu giriş kartı yönetici yetkili hesaplar içindir. Normal kullanıcı hesabıyla Admin Paneli açılmaz; standart giriş kartından kendi hesabına devam edebilirsin.',
});

export function safeGuideRoute(route, { authenticated = false, isAdmin = false } = {}) {
  const key = Object.hasOwn(PAGE_GUIDES, route) ? route : 'home';
  if (key === 'admin' && (!authenticated || !isAdmin)) return authenticated ? 'home' : 'admin-login';
  if (!authenticated && ['cells', 'he-preview', 'history', 'datasets', 'account'].includes(key)) return 'login';
  return key;
}

export function getPageGuide(route, access) {
  return PAGE_GUIDES[safeGuideRoute(route, access)];
}

export function answerAnalysisTerm(question) {
  const q = String(question).toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
  if (/(sinif.*pay|payda|neoplastik|neoplastic)/.test(q)) return 'Sınıf payı, o sınıftaki tahmini çekirdek adedinin toplam sınıflandırılmış çekirdek sayısına bölünmesidir. Sınıfsız/arka plan tahminleri payda dışında gösterilir; bu oran tanı, kanser olasılığı veya model güven skoru değildir.';
  if (/\b(dice|iou)\b/.test(q)) return 'Dice ve IoU, tahmin maskesi ile referans maskenin örtüşmesini ölçer; büyük değer daha fazla örtüşme demektir. Referans varsa hesaplanır; tek örnekteki değer klinik başarıyı veya tüm veri setindeki performansı göstermez.';
  if (/\b(tp|fp|fn)\b/.test(q)) return 'TP referansla eşleşen tahmin, FP eşleşmeyen tahmin, FN kaçırılan referans çekirdektir. H&E karşılaştırmasında çekirdekler IoU en az 0,50 olduğunda bire bir eşleştirilir; bu sayılar klinik tanı değildir.';
  if (/(cikarim suresi|inference|kaplama|ortalama.*alan)/.test(q)) return 'Çıkarım süresi modelin hesaplama süresidir; dosya yükleme ve hazırlama nedeniyle toplam bekleme daha uzun olabilir. Hücre Analizi ekranındaki kaplama maskeli piksel oranını, ortalama alan hücre başına piksel alanını gösterir; bunlar klinik ölçüm değildir.';
  return null;
}
