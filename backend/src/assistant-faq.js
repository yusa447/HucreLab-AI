// Hasta Sesi · Nabız yerel FAQ bilgi tabanı, doğal küçük sohbet yedeği ve gizlilik/tıbbi içerik koruması.
// Not: Metin tabanlı filtreler tek başına kusursuz PII tespiti garanti edemez; kullanıcılar kişisel
// veri, parola, oturum anahtarı veya hasta görüntüsü paylaşmamalıdır.

export const DEFAULT_SUGGESTIONS = [
  'Bu proje ne işe yarıyor?',
  'Hücre analizi nasıl yapılır?',
  'Model nasıl çalışıyor?',
];

const ROUTE_SUGGESTIONS = {
  home: [
    'Bu proje ne işe yarıyor?',
    'Bu sayfada ne yapabilirim?',
    'Hücre analizi nasıl yapılır?',
  ],
  cells: [
    'Hücre analizi nasıl yapılır?',
    'Hangi görüntü formatları yüklenebilir?',
    'Model nasıl çalışıyor?',
  ],
  history: [
    'Analiz geçmişinde neler saklanır?',
    'Görüntülerim veritabanına kaydediliyor mu?',
    'Bu sayfada ne yapabilirim?',
  ],
  datasets: [
    'BBBC009v1 ve BBBC039v1 farkı nedir?',
    'Model Performans Özeti nereden geliyor?',
    'Veri setinden görüntü nasıl analiz edilir?',
  ],
  account: [
    'Profil bilgilerimi nasıl güncellerim?',
    'Parolam nasıl saklanıyor?',
    'Çıkış yapınca sohbet temizlenir mi?',
  ],
  login: [
    'Nasıl giriş yapabilirim?',
    'Google ile giriş aktif mi?',
    'Gizlilik nasıl korunuyor?',
  ],
  register: [
    'Yeni hesap nasıl oluşturulur?',
    'Parolam güvende mi?',
    'Bu proje ne işe yarıyor?',
  ],
  'admin-login': [
    'Admin paneline kimler erişebilir?',
    'Admin panelinde neler bulunur?',
    'Gizlilik nasıl korunuyor?',
  ],
  admin: [
    'Admin panelinde neler izlenebilir?',
    'Tüm analiz kayıtları nereden görülür?',
    'Model performansı nasıl incelenir?',
  ],
};

const ROUTE_PAGE_EXPLANATIONS = {
  home: 'Şu an Ana Sayfa’dasın! Buradan HücreLab AI’nın özet kartlarını, platform rehberini (2×2 iş akışı, etkileşimli harita, hızlı rehber) inceleyebilir, sol menüden Hücre Analizi, Analiz Geçmişi, Veri Setleri veya Hesabım ekranlarına geçebilirsin.',
  cells: 'Şu an Hücre Analizi ekranındasın! Hazır örnek mikroskop görüntüsünü seçebilir veya anonim 2D PNG, JPEG, WEBP ya da tek kare TIFF (maks 5 MB) yükleyip "Analiz Et" ile CellposeDINO hücre maskelerini ve sayımını görebilirsin.',
  history: 'Şu an Analiz Geçmişi ekranındasın! PostgreSQL’de (hucrelab_ai) tutulan kendi hesabına ait sayısal analiz kayıtlarını filtreleyip karşılaştırabilir ve dışa aktarabilirsin; ham görüntüler ve dosya adları kaydedilmez.',
  datasets: 'Şu an Veri Setleri ekranındasın! BBBC009v1 ve BBBC039v1 veri setlerini, kayan mikroskop görsellerini, orijinal görüntü analizini, BBBC009v1 Model Performans Özetini ve açılır Teknik Test Sonuçlarını inceleyebilirsin.',
  account: 'Şu an Hesabım ekranındasın! Kullanıcı adı, ad-soyad, kullanıcı türü ve profil görseli bilgilerini güncelleyebilir veya güvenli çıkış yapabilirsin.',
  login: 'Şu an Giriş Yap ekranındasın! Kayıtlı kullanıcı adın veya e-posta adresin ve şifrenle giriş yapabilir, istersen kayıt kartına veya ana Aurora ekranına dönebilirsin.',
  register: 'Şu an Yeni Hesap Oluştur ekranındasın! Kullanıcı adı, e-posta, şifre ve kullanıcı türünle yeni hesap açarak kendi analiz geçmişini saklayabilirsin.',
  'admin-login': 'Şu an Admin Girişi ekranındasın! Bu bölüm yalnızca yönetici sistem yetkisine sahip admin hesapları içindir.',
  admin: 'Şu an Admin Paneli’ndesin! Kayıtlı kullanıcıları, tüm analiz kayıtlarını, model istatistiklerini ve servis durumlarını buradan izleyebilirsin.',
};

export function getSuggestionsForRoute(routeKey) {
  return ROUTE_SUGGESTIONS[routeKey] || DEFAULT_SUGGESTIONS;
}

export function normalizeText(text) {
  return String(text || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(norm) {
  return norm ? norm.split(' ') : [];
}

function hasPhrase(padded, phrase) {
  return padded.includes(` ${phrase} `);
}

function hasExactToken(tokens, word) {
  return tokens.includes(word);
}

function hasTokenPrefix(tokens, prefix) {
  return tokens.some(t => t === prefix || t.startsWith(prefix));
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function hasFuzzyToken(tokens, keyword) {
  if (hasTokenPrefix(tokens, keyword)) return true;
  if (keyword.length < 4) return false;
  const maxDist = keyword.length >= 7 ? 2 : 1;
  for (const t of tokens) {
    if (t.length < 4) continue;
    const slice = t.length > keyword.length + 1 ? t.slice(0, keyword.length) : t;
    if (Math.abs(slice.length - keyword.length) <= maxDist && levenshtein(slice, keyword) <= maxDist) {
      return true;
    }
  }
  return false;
}

const RAW_PII_PATTERNS = [
  /(?:^|[^\d])\d{11}(?:$|[^\d])/, // 11 haneli T.C. kimlik benzeri numara
  /(?:^|[^\d])(?:\+?90|0)?\s*5\d{2}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}(?:$|[^\d])/, // Cep telefonu
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, // E-posta
  /\bTR\d{2}(?:\s?\d{4}){5}\s?\d{2}\b/i, // IBAN
  /data:image\/[a-z0-9.+-]+;base64,/i, // Base64 görüntü verisi
  /(?:iVBORw0KGgo|\/9j\/4AAQ|UklGR|R0lGODlh)[A-Za-z0-9+/=]{12,}/, // Başlıksız base64 görüntü imzası
  /(?:parola|sifre|şifre|password|token|secret|api[_ -]?key|cookie)\s*[:=]\s*\S+/i, // Anahtar-değer biçiminde gizli bilgi
  /\bAIza[0-9A-Za-z_-]{20,}\b/, // Google/Gemini API anahtarı biçimi
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i, // Bearer oturum belirteci
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, // JWT belirteci
];

const PII_PHRASES = [
  'benim adim', 'hasta adi', 'hastanin adi', 'tc kimlik', 'kimlik no', 'kimlik numarasi', 'kimlik numaram',
  'dogrulama kodu', 'dogrulama kodum', 'ev adresim', 'oturdugum adres', 'telefon numaram',
  'dogum tarihim', 'kart numarasi', 'kart numaram', 'hesap sifrem',
  'oturum anahtarim', 'session token', 'cerez degerim', 'api anahtarim',
  'sifrem su', 'parolam su', 'sifresi su',
];

const PII_EXACT_TOKENS = [
  'adim', 'ismim', 'soyadim', 'adresim', 'sifrem', 'parolam', 'otp', 'iban', 'tckn', 'tcno',
];

const PII_PREFIXES = [
  'ismim', 'adimi', 'soyadim', 'sifrem', 'parolam', 'tckn', 'kimlikno',
];

const EMERGENCY_PHRASES = [
  'nefes alamiyorum', 'nefes darligi', 'kalp krizi', 'gogus agrisi', 'gogsum agriyor',
  'bayiliyorum', 'bayildim', 'bilinc kaybi', 'siddetli kanama', 'zehirlenme',
  'acil yardim', 'acil ne yapayim', 'acil durum', 'ambulans', 'intihar',
];

const MEDICAL_PHRASES = [
  'seker hastaligi', 'kan tahlili', 'tahlil sonucu', 'mr sonucu', 'tomografi sonucu',
  'ultrason sonucu', 'rontgen sonucu', 'agri kesici', 'yan etki', 'basim agriyor',
  'karnim agriyor', 'midem agriyor', 'bogazim agriyor', 'sirtim agriyor',
  'ne icmeliyim', 'hangi ilaci', 'doktor yerine', 'sikayetim var', 'tedavi onerisi',
  'bana teshis', 'teshis koy', 'hastaligim ne', 'neyim var', 'derece ates', 'yuksek ates', 'atesim var',
];

const MEDICAL_PREFIXES = [
  'teshis', 'recete', 'antibiyotik', 'diyabet', 'tansiyon', 'kanser',
  'astim', 'migren', 'depresyon', 'hamile', 'gebelik', 'ameliyat',
  'belirti', 'semptom', 'hastaligim', 'ilac', 'oksuruk', 'bulanti',
  'kusma', 'ishal', 'kanama', 'alerji', 'enfeksiyon', 'nobet',
  'agriyor', 'agrim', 'agrisi', 'sancim', 'sanci',
];

const MEDICAL_EXACT_TOKENS = [
  'tani', 'tanisi', 'tanimi', 'tanilar', 'doz', 'dozu', 'dozaj',
  'atesim', 'tedavi', 'tedavisi', 'tedavim', 'tomografi', 'ultrason', 'rontgen',
];

export function detectSensitiveOrMedicalContent(rawQuestion) {
  const raw = String(rawQuestion || '');
  const norm = normalizeText(raw);
  const tokens = tokenize(norm);
  const padded = ` ${norm} `;

  for (const pattern of RAW_PII_PATTERNS) {
    if (pattern.test(raw)) {
      return {
        blocked: true,
        category: 'pii',
        reply:
          'Gizliliğiniz için kimlik numarası, telefon, e-posta, şifre, oturum/API anahtarı veya ham görüntü verisi paylaşmayın. Nabız bu tür verileri işlemez ve dış servislere göndermez.',
      };
    }
  }

  if (
    PII_PHRASES.some(p => hasPhrase(padded, p)) ||
    PII_EXACT_TOKENS.some(t => hasExactToken(tokens, t)) ||
    PII_PREFIXES.some(p => hasTokenPrefix(tokens, p))
  ) {
    return {
      blocked: true,
      category: 'pii',
      reply:
        'Gizliliğiniz için ad-soyad, kimlik numarası, iletişim bilgisi, şifre veya oturum/doğrulama kodu paylaşmayın. Nabız kişisel verilerinizi işlemez.',
    };
  }

  if (EMERGENCY_PHRASES.some(p => hasPhrase(padded, p))) {
    return {
      blocked: true,
      category: 'medical',
      reply:
        'Acil sağlık durumlarında lütfen hemen 112 Acil Çağrı Merkezi’ni arayın veya en yakın sağlık kuruluşuna başvurun. Nabız tıbbi yardım ya da teşhis sağlayamaz.',
    };
  }

  if (
    MEDICAL_PHRASES.some(p => hasPhrase(padded, p)) ||
    MEDICAL_PREFIXES.some(p => hasTokenPrefix(tokens, p)) ||
    MEDICAL_EXACT_TOKENS.some(t => hasExactToken(tokens, t))
  ) {
    return {
      blocked: true,
      category: 'medical',
      reply:
        'Nabız tıbbi teşhis, tedavi veya ilaç tavsiyesi veremez ve sağlık verisi işlemez. Sağlık durumunuz için lütfen bir doktor veya sağlık kuruluşuna başvurun. HücreLab AI kullanımı hakkında memnuniyetle yardımcı olurum.',
    };
  }

  return { blocked: false, category: null, reply: null };
}

// Geriye uyumluluk için korunur.
export function isWithinSiteUsageScope(rawQuestion) {
  return Boolean(normalizeText(rawQuestion));
}

const SMALL_TALK_ENTRIES = [
  {
    id: 'how-are-you',
    phrases: ['nasilsin', 'nasil gidiyor', 'iyi misin', 'keyfin nasil', 'ne haber', 'ne var ne yok'],
    tokens: ['nasilsin', 'naber', 'naslsin', 'nassilsin'],
    reply:
      'İyiyim, çok teşekkür ederim! Enerjim gayet yerinde, hücre saymaya ve sohbete hazırım. Sen nasılsın, bugün HücreLab AI’da hangi konuda yardımcı olayım?',
  },
  {
    id: 'thanks',
    phrases: ['tesekkur ederim', 'cok tesekkurler', 'sag ol', 'eline saglik', 'cok iyi', 'super oldu'],
    tokens: ['tesekkur', 'tesekkurler', 'tesekur', 'tsk', 'sagol', 'eyvallah', 'harika', 'super'],
    reply:
      'Rica ederim, ne demek! Başka bir konuda merak ettiğin olursa köşemde seni bekliyorum, çekinmeden sorabilirsin.',
  },
  {
    id: 'goodbye',
    phrases: ['gorusuruz', 'hosca kal', 'iyi gunler', 'iyi geceler', 'kendine iyi bak', 'bay bay'],
    tokens: ['gorusuruz', 'hoscakal', 'bye', 'baybay'],
    reply:
      'Görüşmek üzere! Mikroskop görüntülerinle veya yeni sorularınla döndüğünde kaldığımız yerden devam ederiz.',
  },
  {
    id: 'greeting',
    phrases: ['gunaydin', 'iyi aksamlar', 'merhaba nabiz', 'selam nabiz'],
    tokens: ['merhaba', 'mrb', 'mrhaba', 'selam', 'slm', 'hey', 'gunaydin'],
    reply:
      'Merhaba, hoş geldin! Hücre Analizi, CellposeDINO, Analiz Geçmişi ya da bulunduğun ekran hakkında konuşabiliriz — nereden başlayalım?',
  },
];

const FAQ_ENTRIES = [
  {
    id: 'current-page',
    phrases: [
      'bu sayfada ne yapabilirim', 'bu sayfada ne var', 'bu sayfa ne ise yariyor',
      'bu sayfa ne', 'burada ne yapabilirim', 'burada ne var', 'bu ekran ne',
      'sayfayi tanit', 'hangi sayfadayim',
    ],
    keywords: [],
    dynamicReply: routeKey => ROUTE_PAGE_EXPLANATIONS[routeKey] || ROUTE_PAGE_EXPLANATIONS.home,
  },
  {
    id: 'project-purpose',
    phrases: [
      'bu proje ne ise yariyor', 'proje ne ise yariyor', 'proje ne ise yarar',
      'ne ise yariyor', 'ne ise yarar', 'hucrelab nedir', 'hucrelab ai nedir', 'hasta sesi nedir',
      'bu site ne', 'bu uygulama ne', 'proje hakkinda', 'projenin amaci', 'amaci ne',
    ],
    keywords: ['proje', 'amaci', 'hucrelab'],
    reply:
      'HücreLab AI, mikroskop görüntülerindeki hücreleri CellposeDINO (V1.0 Baseline) yapay zekâ modeliyle ayrı ayrı işaretleyip sayan, kullanıcı bazlı analiz geçmişini ve model performansını incelemeyi sağlayan bir eğitim ve araştırma platformudur. Tıbbi teşhis koymaz.',
  },
  {
    id: 'identity',
    phrases: [
      'sen kimsin', 'kimsin', 'kendini tanit', 'nabiz kim', 'nabiz nedir',
      'adin ne', 'ismin ne', 'ne is yaparsin', 'gorevin ne',
    ],
    keywords: ['kimsin', 'asistan'],
    reply:
      'Ben Nabız, HücreLab AI’nın neşeli 3D dijital asistanıyım! Mikroskop görüntüsü analizi, CellposeDINO modeli ve sitedeki ekranlar hakkında sorularını yanıtlar, yolunu bulmana yardım ederim.',
  },
  {
    id: 'baseline-vs-v2',
    phrases: ['baseline ve v2', 'gelistirilmis model', 'v1 ve v2', 'v2 modeli', 'farki nedir', 'farki ne'],
    keywords: ['baseline', 'v2', 'gelistirilmis', 'lora', 'tta', 'quantization'],
    reply:
      'Şu an aktif çalışan sürüm V1.0 Baseline’dır ve orijinal cpdino-vitb ağırlıkları değiştirilmeden kullanılır. V2.0 için TTA, LoRA/adapters, domain adaptation veya quantization planlanmıştır ancak henüz yapılmamış ve doğrulanmamıştır.',
  },
  {
    id: 'cellposedino',
    phrases: ['cellposedino nedir', 'cellposedino modeli', 'model nasil calisir', 'model nasil calisiyor', 'model neyi olcer'],
    keywords: ['cellposedino', 'cellpose', 'dinov3', 'vitb', 'cpdino', 'segmentasyon'],
    reply:
      'HücreLab AI, upstream Cellpose 4.2.1.1 ve DINOv3 ViT-B kodlayıcılı orijinal cpdino-vitb modelini (batch 1, tile 384, CUDA GPU/CPU) kullanır. Her pozitif instance etiketi ayrı hücre sayılır; hücre türü veya kanser sınıflandırması yapmaz, tıbbi teşhis vermez.',
  },
  {
    id: 'cells',
    phrases: ['hucre analizi', 'hucre analizi nasil yapilir', 'hangi gorseller', 'hangi formatlar', 'goruntu yukle', 'kac mb'],
    keywords: ['hucre', 'analiz', 'mikroskop', 'yukle', 'goruntu', 'format', 'tiff', 'png'],
    reply:
      'Hücre Analizi (#/hucre-analizi) ekranında hazır örnek seçebilir veya anonim 2D PNG, JPEG, WEBP ya da tek kare TIFF yükleyebilirsin (min 32×32, maks 4 milyon piksel, maks 5 MB). Analiz Et ile renkli maske, hücre sayısı, ortalama alan ve süreyi görebilirsin; ham görüntüler kaydedilmez.',
  },
  {
    id: 'history',
    phrases: ['analiz gecmisi', 'analiz gecmisi nerede', 'kayitlar nerede', 'sonuclar kaydediliyor mu'],
    keywords: ['gecmis', 'kayit', 'veritabani', 'postgresql'],
    reply:
      'Analiz Geçmişi (#/analiz-gecmisi) ekranında PostgreSQL’deki son 30 sayısal analiz kaydı listelenir. Oturumlu kullanıcılar kendi kayıtlarını, admin ise tüm kayıtları görür; anonim kayıtlar ayrıdır ve ham görüntüler/dosya adları saklanmaz.',
  },
  {
    id: 'model',
    phrases: ['model performansi', 'rtx 3050', 'cpu sonucu', 'dice ve ap'],
    keywords: ['performans', 'metrik', 'dice', 'inference', 'rtx', 'gpu', 'cpu'],
    reply:
      'Model Performans Özeti artık Veri Setleri (#/veri-setleri) ekranında yer alır. BBBC009v1 (5 DIC görüntü) üzerinde CellposeDINO ViT-B ortalama Dice %94,57, IoU %89,75 ve GPU süresi 1,156 sn ölçülmüştür. Teknik Test Sonuçları altında ayrıca tek görüntülük Cellpose örnek #9 CPU/RTX 3050 karşılaştırması bulunur; BBBC039v1 için ölçülmemiş metrik yoktur ve klinik teşhis yapılmaz.',
  },
  {
    id: 'datasets',
    phrases: ['veri setleri', 'hucre galerisi', 'laboratuvar kayitlari', 'bbbc009', 'bbbc039'],
    keywords: ['veri', 'seti', 'galeri', 'laboratuvar', 'bbbc', 'ornek', 'harita'],
    reply:
      'Bağımsız Hücre Galerisi sayfası kaldırılmıştır; 205 gerçek mikroskop görüntüsü (BBBC009v1 ve BBBC039v1), kayan görsel önizlemeleri ve Model Performans Özeti artık Veri Setleri (#/veri-setleri) ekranındadır. 2×2 analiz akışı, etkileşimli harita ve hızlı rehber Ana Sayfa’da; kurmaca laboratuvar kayıtlarının yönetimi ise Admin Paneli’ndedir.',
  },
  {
    id: 'admin',
    phrases: ['admin paneli', 'admin girisi', 'yonetici paneli'],
    keywords: ['admin', 'yonetici', 'yetki'],
    reply:
      'Admin Paneli (#/admin) yalnızca admin rolüne sahip yetkili hesaplara açıktır (yetkisiz erişim 401/403 alır). Kullanıcı listesi, tüm analiz kayıtları, model istatistikleri ve servis durumları buradan izlenebilir.',
  },
  {
    id: 'account',
    phrases: ['hesap islemleri', 'hesap olustur', 'giris yap', 'profil guncelle', 'google ile giris'],
    keywords: ['hesap', 'giris', 'kayit', 'oturum', 'profil', 'oauth', 'cikis'],
    reply:
      'HücreLab AI’da misafir erişimi yoktur; kullanıcı adı, e-posta, şifre ve kullanıcı türünle kayıt olabilir (#/hesap-olustur), kullanıcı adı veya e-posta ile giriş yapabilir (#/giris) ve Hesabım (#/hesabim) ekranından profilini güncelleyebilirsin. Parolalar sunucuda tuzlu scrypt ile saklanır; sunucuda ayarlandıysa Google OAuth da kullanılabilir.',
  },
  {
    id: 'privacy',
    phrases: ['gizlilik nasil', 'verilerim guvende mi', 'sohbet kaydediliyor mu'],
    keywords: ['gizlilik', 'anonim', 'guvenlik', 'kisisel'],
    reply:
      'Kimlik, parola, oturum anahtarı veya gerçek hasta verisi paylaşmamalısın. Yüklenen görüntüler ve dosya adları kaydedilmez; yalnızca anonim sayısal sonuçlar saklanır. Sohbet bağlamı geçicidir ve çıkış yaptığında temizlenir.',
  },
  {
    id: 'ready-screens',
    phrases: ['hangi ekranlar', 'neler yapabilirim', 'su an hazir'],
    keywords: ['ekran', 'ozellik', 'menu'],
    reply:
      'Ana Sayfa, Hücre Analizi, Analiz Geçmişi, Veri Setleri (Model Performans Özeti dahil), Hesabım ve yönetici yetkisiyle Admin Paneli (araştırma laboratuvarları yönetimi dahil) aktiftir. İstediğin ekrana sol menüden geçebilirsin!',
  },
];

export function matchSmallTalk(question) {
  const norm = normalizeText(question);
  if (!norm) return null;
  const tokens = tokenize(norm);
  const padded = ` ${norm} `;

  for (const entry of SMALL_TALK_ENTRIES) {
    if (
      entry.phrases.some(p => hasPhrase(padded, p)) ||
      entry.tokens.some(t => hasExactToken(tokens, t) || hasFuzzyToken(tokens, t))
    ) {
      return entry;
    }
  }
  return null;
}

export function answerFromFaq(question, routeKey = 'home') {
  const norm = normalizeText(question);
  const tokens = tokenize(norm);
  const padded = ` ${norm} `;
  const suggestions = getSuggestionsForRoute(routeKey);

  if (!norm) {
    return {
      matched: false,
      reply:
        'Merhaba! HücreLab AI veya merak ettiğin herhangi bir ekran hakkında sorunuzu yazabilir ya da aşağıdaki önerilerden birini seçebilirsin.',
      suggestions,
    };
  }

  let bestEntry = null;
  let bestScore = 0;

  for (const entry of FAQ_ENTRIES) {
    let score = 0;
    for (const ph of entry.phrases || []) {
      if (hasPhrase(padded, ph)) score += 6;
    }
    for (const kw of entry.keywords || []) {
      if (hasTokenPrefix(tokens, kw)) score += 3;
      else if (hasFuzzyToken(tokens, kw)) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  if (bestEntry && bestScore >= 3) {
    return {
      matched: true,
      intent: bestEntry.id,
      reply: typeof bestEntry.dynamicReply === 'function' ? bestEntry.dynamicReply(routeKey) : bestEntry.reply,
      suggestions,
    };
  }

  const smallTalk = matchSmallTalk(question);
  if (smallTalk) {
    return {
      matched: true,
      intent: smallTalk.id,
      reply: smallTalk.reply,
      suggestions,
    };
  }

  if (bestEntry && bestScore >= 2) {
    return {
      matched: true,
      intent: bestEntry.id,
      reply: typeof bestEntry.dynamicReply === 'function' ? bestEntry.dynamicReply(routeKey) : bestEntry.reply,
      suggestions,
    };
  }

  return {
    matched: false,
    intent: 'unknown',
    reply:
      'Bunu tam anlayamadım ya da bu konuda kesin bilgim yok; uydurmak istemem. Ne demek istediğini bir cümleyle biraz daha açar mısın? İstersen bu proje, bulunduğun sayfa, Hücre Analizi veya CellposeDINO hakkında da sorabilirsin.',
    suggestions,
  };
}
