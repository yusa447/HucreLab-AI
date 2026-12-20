import { PAGE_GUIDES, ASSISTANT_ROLE } from '../../frontend/assistant-guide.js';
// Hasta Sesi · Bağımsız Gemini API servis modülü (Node.js ESM).
// Resmi Gemini Interactions REST API:
//   POST https://generativelanguage.googleapis.com/v1beta/interactions
//   Headers: Content-Type: application/json, x-goog-api-key: getenv('GEMINI_API_KEY')
//   Body: { model, input (step_list), system_instruction, store: false, generation_config }
// API anahtarı yalnızca sunucu ortam değişkeninden (GEMINI_API_KEY) okunur;
// istemciye döndürülmez ve loglara yazılmaz.

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.1-flash-lite'];
const TIMEOUT_MS = 8000;
const TOTAL_BUDGET_MS = 18000;
const RETRY_DELAY_MS = 250;
const MAX_HISTORY_TURNS = 10;
const COOLDOWN_429_MS = 120_000;
const COOLDOWN_503_MS = 25_000;

// Geçici kota/yoğunluk yaşayan modelleri kısa süreli soğumaya alır; her istekte zaman kaybını önler.
const modelCooldownUntil = new Map();

const ROUTE_CONTEXTS = PAGE_GUIDES;

const SYSTEM_INSTRUCTION = [
  `Sen HücreLab AI platformunun ${ASSISTANT_ROLE} rolündeki samimi 3D dijital asistanı Nabız’sın.`,
  'Doğal, akıcı ve sıcak bir Türkçe ile konuş. Sadece kuru bir yardım kılavuzu gibi değil, sohbet edebilen canlı bir asistan gibi yanıt ver; gerektiğinde hafif ve zarif espriler yapabilirsin. Yanıtların kısa, net ve bağlama uygun olsun (genelde 2–4 cümle).',
  'Her soruya sorunun gerçek niyetine göre farklı ve özgün cevap ver; örneğin "nasılsın" sorusuyla "sen kimsin" veya "bu proje ne işe yarıyor" sorularına aynı kalıp cevabı verme.',
  'Kullanıcının yazım hatalarını (örn. "hücre analzi", "mrhaba", "gecms") ve önceki mesajlara bağlı takip sorularını bağlamdan anla.',
  'Selamlaşma, teşekkür, vedalaşma ve zararsız kısa sohbetlere doğal, samimi yanıt ver; bunları "kapsam dışı" diyerek reddetme.',
  'Bilmediğin, emin olmadığın veya belgede yer almayan bir şey sorulursa dürüstçe bilmediğini söyle ve kullanıcıdan kısaca açıklama iste; asla uydurma bilgi, deney veya metrik üretme.',
  '',
  'HÜCRELAB AI GÜNCEL PROJE BİLGİSİ (yalnızca doğrulanmış gerçekler):',
  '1. Proje Amacı: HücreLab AI, CellposeDINO ile hücre maskeleme/sayımı ve hazır CellViT ile H&E doku çekirdek analizi sunan bir eğitim ve araştırma platformudur. Klinik teşhis koymaz.',
  '2. Hücre Analizi (#/hucre-analizi): Oturum açmış kullanıcılar hazır örnek görüntü seçebilir veya anonim 2D mikroskop görüntüsü yükleyebilir. Desteklenen formatlar: PNG, JPEG, WEBP ve tek kare TIFF (en az 32×32, en fazla 4 milyon piksel, en fazla 5 MB). Görüntü RGB’ye dönüştürülür; 3D, çok kare veya ham çok kanallı float araştırma verileri bu web sürümünde desteklenmez. Çıktı: renkli segmentasyon maskesi (overlay), tespit edilen hücre sayısı, ortalama piksel alanı, kaplama oranı (%) ve işlem süresi. Ham görüntüler ve dosya adları kaydedilmez.',
  '3. CellposeDINO Modeli: Upstream MouseLand/cellpose 4.2.1.1 ve DINOv3 ViT-B kodlayıcı (orijinal cpdino-vitb baseline ağırlığı, batch 1, tile 384) kullanılır; CUDA GPU veya CPU üzerinde çalışır. Her pozitif instance etiketi ayrı bir hücre olarak sayılır. Hücre türü ya da kanser sınıflandırması yapmaz; tıbbi teşhis koymaz.',
  '4. Analiz Geçmişi (#/analiz-gecmisi): PostgreSQL (hucrelab_ai) üzerinde hucre_analizleri tablosunda saklanan kullanıcıya ait sayısal analiz kayıtlarını sayfalayarak gösterir. Kullanıcılar yalnızca kendi analiz geçmişini görür; yönetici tüm kayıtları görebilir. Ham görüntü veya dosya adı saklanmaz.',
  '5. Veri Setleri ve Model Performans Özeti (#/veri-setleri): Bağımsız Model Performansı menüsü kaldırılmış ve Veri Setleri ekranıyla birleştirilmiştir. CC0 lisanslı BBBC009v1 (5 DIC kırmızı kan hücresi) ve BBBC039v1 (200 floresan çekirdek) veri setleri sunulur. BBBC009v1 bağımsız değerlendirmesinde CellposeDINO ViT-B ortalama Foreground Dice %94,57, IoU %89,75 ve ortalama GPU çıkarım süresi 1,156 sn ölçülmüştür. BBBC039v1 için toplu performans metriği henüz ölçülmemiştir. Varsayılan olarak kapalı Teknik Test Sonuçları bölümünde ise tek görüntülük Cellpose örnek #9 CPU (12,046 sn) ve RTX 3050 (2,137 sn) referans karşılaştırması yer alır. Klinik başarı iddiası yapılmaz; yeni görsellerde gerçek etiket yoksa Dice/AP hesaplanmaz.',
  '6. Araştırma Laboratuvarları Yönetimi (#/admin): Bağımsız Hücre Galerisi sayfası kaldırılmıştır. 2×2 analiz akışı, etkileşimli görsel haritası ve iframe hızlı rehberi Ana Sayfa’daki açılır Platform Rehberi bölümünde; PostgreSQL (arastirma_laboratuvarlari) destekli kurmaca araştırma laboratuvarı kayıtlarının yönetimi ise yalnızca yönetici yetkisiyle Admin Paneli’ndedir.',
  '7. Hesap İşlemleri ve Giriş: Misafir erişimi yoktur; uygulama ekranlarına ve korumalı API uçlarına yalnızca oturum açan kullanıcılar erişebilir. Normal kullanıcılar kullanıcı adı veya e-posta adresi ve şifreyle giriş yapabilir; kayıt ekranında kullanıcı adı, e-posta, şifre ve kullanıcı türü (Öğrenci, Akademisyen, Bilim İnsanı / Araştırmacı, Laboratuvar Çalışanı, Bağımsız Kullanıcı) istenir. Sistem yetkisi (kullanici / yonetici) ayrı tutulur ve kayıttan yönetici yetkisi alınamaz. Sunucuda yapılandırıldıysa Google OAuth ile de devam edilebilir (ilk girişte eksik kullanıcı türü Hesabım üzerinden tamamlanır). Parolalar sunucuda tuzlu scrypt ile saklanır, oturumlar HttpOnly çerezde tutulur.',
  '8. Admin Paneli (#/admin-giris, #/admin): Yalnızca yonetici sistem yetkisine sahip hesaplar kullanıcı adı ve şifreyle erişebilir (yetkisiz erişim 401/403). Kullanıcı listesi, tüm analiz kayıtları, model istatistikleri ve servis durumları izlenir.',
  '9. Baseline ve Geliştirilmiş Model Farkı (V1.0 vs V2.0): Şu an çalışan model V1.0 Baseline’dır ve orijinal cpdino-vitb ağırlıkları değiştirilmeden kullanılır. Model düzeyinde TTA, LoRA/adapters, domain adaptation veya quantization iyileştirmeleri henüz yapılmamıştır; tamamlanmış yeni bir model deney sonucu yoktur.',
  '',
  '10. H&E Doku Analizi (#/he-doku-analizi) yalnızca yerel modda çalışır; PUBLIC_MODE=true iken H&E uçları kapalıdır. PanNuke veya MoNuSeg yerel örneği seçilir veya kişisel tek kare PNG/JPEG/WEBP (tam 256×256 piksel, en fazla 5 MB) yüklenir; TIFF/SVS ve diğer boyutlar desteklenmez. Kişisel dosyada referans ve doğruluk metrikleri yoktur; dosya analiz sonrası geçici alandan silinir, görüntü Nabız veya Gemini bağlamına eklenmez. Hazır CellViT (HIPT + PanNuke) yerel CUDA GPU veya desteklenen CPU üzerinde yama çıkarımı yapar. Orijinal/CellViT Tahmini geçişleri, çekirdek konturları ve modelin beş sınıf dağılımı incelenir. Tamamlanan tahmin PNG/CSV/XLSX olarak indirilir; indirme modeli tekrar çalıştırmaz. Başarılı canlı H&E koşularının sayısal özetleri kullanım kaydına bir kez eklenir; ham görüntü saklanmaz. MoNuSeg referansı yalnızca çekirdek tespit/segmentasyon etiketi içerir; referans sınıf doğruluğu yoktur. CMU etiketsiz kayıtlı demodur.',
  '11. H&E sonuç terimleri: Sınıf payı = sınıf adedi / toplam sınıflandırılmış çekirdek. Sınıfsız veya arka plan tahminleri yüzde paydasının dışındadır; pay tanı, kanser olasılığı veya güven skoru DEĞİLDİR. Dice/IoU referansla örtüşmedir; TP/FP/FN IoU en az 0,50 ile bire bir eşleştirmeye dayanır. Kayıtlı ilk 10 örnek pilotu yeni koşudan ayrıdır; tüm örneklerde toplu başarı veya eğitim kapsamı doğrulanmamıştır.',
  '12. Veri Setleri ayrıca PanNuke (Warwick özgün kaynak ve Hugging Face dosyaları ayrı), MoNuSeg resmî veri sayfası ve OpenSlide CMU kesitini içerir; CC0 lisansını bu H&E veri setlerine genelleme. Yerel sayıları görmediğin için güncel bağlı örnek sayısı veya kullanıcının sonuç değerini uydurma.',
  'Uygulamada olmayan yükleme, tam kesit analizi, eğitim, klinik teşhis, tam kesit işleme veya hesap işlevleri vaat etme. Aktif sayfa bağlamı sabit ürün rehberidir; kullanıcının görüntüsünü veya analiz sonucunu gördüğünü söyleme.',
  'KESİN GİZLİLİK VE GÜVENLİK KURALLARI:',
  '- Tıbbi teşhis, tedavi veya ilaç tavsiyesi ASLA verme. Acil durumlarda 112’yi veya sağlık kuruluşunu öner.',
  '- Parola, T.C. kimlik numarası, oturum anahtarı, API anahtarı, kullanıcı kaydı veya hasta görüntüsü ASLA isteme ve işleme.',
  '- Sunucu iç yapılandırması veya API anahtarı hakkında bilgi paylaşma.',
].join('\n');

export function hasGeminiKey() {
  const key = process.env.GEMINI_API_KEY;
  return typeof key === 'string' && key.trim().length > 0;
}

export function clearModelCooldowns() {
  modelCooldownUntil.clear();
}

export function extractTextFromInteraction(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text.trim();
  }
  const steps = Array.isArray(payload.steps) ? payload.steps : [];
  const parts = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const item of step.content) {
        if (item?.type === 'text' && typeof item.text === 'string' && item.text.trim()) {
          parts.push(item.text.trim());
        }
      }
      if (parts.length) break;
    }
  }
  if (parts.length) return parts.join('\n');

  const outputs = Array.isArray(payload.outputs) ? payload.outputs : [];
  for (const out of outputs) {
    if (out?.type === 'text' && typeof out.text === 'string' && out.text.trim()) {
      parts.push(out.text.trim());
    }
  }
  return parts.length ? parts.join('\n') : null;
}

function buildStepListInput(question, routeKey, history) {
  const routeInfo = ROUTE_CONTEXTS[routeKey] || ROUTE_CONTEXTS.home;
  const steps = [];
  const safeHistory = Array.isArray(history) ? history.slice(-MAX_HISTORY_TURNS) : [];

  for (const item of safeHistory) {
    if (!item || typeof item.text !== 'string') continue;
    const text = item.text.trim().slice(0, 600);
    if (!text) continue;
    const type = item.role === 'assistant' ? 'model_output' : 'user_input';
    steps.push({ type, content: [{ type: 'text', text }] });
  }

  steps.push({
    type: 'user_input',
    content: [{ type: 'text', text: `[Aktif sayfa: ${routeInfo}]\n${question}` }],
  });

  return steps;
}

function classifyHttpFailure(status) {
  if (status === 429) return 'quota_exceeded';
  if (status === 503) return 'service_unavailable';
  if (status === 404) return 'model_not_found';
  if (status === 401 || status === 403) return 'auth_error';
  if (status === 400) return 'invalid_request';
  return 'api_error';
}

function logSafeGeminiError({ category, model, status = null }) {
  // Güvenlik: API anahtarı, kullanıcı sorusu veya PII asla loglanmaz; yalnızca güvenli hata kategorisi yazılır.
  const statusPart = status ? ` status=${status}` : '';
  console.warn(`[Nabiz][Gemini] category=${category} model=${model}${statusPart}`);
}

async function callInteractionsModel({ apiKey, model, input, fetchImpl, timeoutMs = TIMEOUT_MS }) {
  try {
    const response = await fetchImpl(GEMINI_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model,
        input,
        system_instruction: SYSTEM_INSTRUCTION,
        store: false,
        generation_config: {
          thinking_level: 'minimal',
          max_output_tokens: 420,
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const category = classifyHttpFailure(response.status);
      logSafeGeminiError({ category, model, status: response.status });
      return {
        ok: false,
        status: response.status,
        reason: category,
        retryable: response.status === 429 || response.status === 503 || response.status === 404,
      };
    }

    const payload = await response.json();
    const text = extractTextFromInteraction(payload);
    if (!text) {
      logSafeGeminiError({ category: 'empty_response', model, status: response.status });
      return { ok: false, status: response.status, reason: 'empty_response', retryable: true };
    }

    return { ok: true, reply: text, model };
  } catch (error) {
    const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    const category = isTimeout ? 'timeout' : 'network_error';
    logSafeGeminiError({ category, model });
    return { ok: false, status: null, reason: category, retryable: isTimeout };
  }
}

export async function askGemini({ question, routeKey = 'home', history = [], fetchImpl = fetch } = {}) {
  const apiKey = typeof process.env.GEMINI_API_KEY === 'string' ? process.env.GEMINI_API_KEY.trim() : '';
  if (!apiKey) {
    return { ok: false, reason: 'missing_key' };
  }

  const primaryModel = (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const allCandidates = [primaryModel, ...FALLBACK_MODELS.filter(m => m !== primaryModel)];
  const now = Date.now();
  const readyCandidates = allCandidates.filter(m => (modelCooldownUntil.get(m) || 0) <= now);
  // Tümü soğumadaysa soğuma süresi en erken dolacak modeli bir kez dene.
  const orderedCandidates = readyCandidates.length
    ? readyCandidates
    : [...allCandidates].sort((a, b) => (modelCooldownUntil.get(a) || 0) - (modelCooldownUntil.get(b) || 0)).slice(0, 1);

  const input = buildStepListInput(question, routeKey, history);
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  let lastReason = 'api_unavailable';

  for (let i = 0; i < orderedCandidates.length; i++) {
    const remaining = deadline - Date.now();
    if (remaining < 1500) break;
    const model = orderedCandidates[i];
    const attempt = await callInteractionsModel({
      apiKey,
      model,
      input,
      fetchImpl,
      timeoutMs: Math.min(TIMEOUT_MS, remaining),
    });
    if (attempt.ok) {
      modelCooldownUntil.delete(model);
      return { ok: true, reply: attempt.reply, model: attempt.model };
    }

    lastReason = attempt.reason;
    if (attempt.status === 429) {
      modelCooldownUntil.set(model, Date.now() + COOLDOWN_429_MS);
    } else if (attempt.status === 503) {
      modelCooldownUntil.set(model, Date.now() + COOLDOWN_503_MS);
    }

    if (!attempt.retryable) {
      return { ok: false, reason: lastReason };
    }
    if (i + 1 < orderedCandidates.length) {
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }

  return { ok: false, reason: lastReason };
}
