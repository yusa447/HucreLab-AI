import express from 'express';
import {
  answerFromFaq,
  detectSensitiveOrMedicalContent,
  getSuggestionsForRoute,
} from './assistant-faq.js';
import { askGemini, hasGeminiKey } from './gemini-service.js';
import { requireAuth } from './auth.js';
import { PAGE_GUIDES } from '../../frontend/assistant-guide.js';

const MAX_QUESTION_LENGTH = 300;
const MAX_HISTORY_MESSAGES = 10;
const CONVERSATION_TTL_MS = 30 * 60_000;
const MAX_CONVERSATIONS = 500;
const CONVERSATION_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

const ALLOWED_ROUTES = new Set(Object.keys(PAGE_GUIDES));

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

export function createConversationStore({
  maxMessages = MAX_HISTORY_MESSAGES,
  ttlMs = CONVERSATION_TTL_MS,
  maxSessions = MAX_CONVERSATIONS,
} = {}) {
  const store = new Map();
  const epochs = new Map();
  let globalEpoch = 0;

  function prune(now = Date.now()) {
    for (const [key, entry] of store.entries()) {
      if (now - entry.updatedAt > ttlMs) {
        store.delete(key);
      }
    }
    if (store.size > maxSessions) {
      const oldest = Array.from(store.entries()).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
      const excess = store.size - maxSessions;
      for (let i = 0; i < excess; i++) {
        store.delete(oldest[i][0]);
      }
    }
  }

  function getScopeEpoch(key) {
    if (!key) return 0;
    const exact = epochs.get(key) || 0;
    const firstColon = key.indexOf(':');
    const secondColon = firstColon >= 0 ? key.indexOf(':', firstColon + 1) : -1;
    const prefix = secondColon > firstColon ? key.slice(0, secondColon + 1) : '';
    const prefixEpoch = prefix ? (epochs.get(prefix) || 0) : 0;
    return Math.max(exact, prefixEpoch);
  }

  return {
    getEpoch(key) {
      return getScopeEpoch(key);
    },
    get(key, now = Date.now()) {
      if (!key) return [];
      const entry = store.get(key);
      if (!entry) return [];
      if (now - entry.updatedAt > ttlMs) {
        store.delete(key);
        return [];
      }
      return entry.messages.slice(-maxMessages);
    },
    append(key, userText, assistantText, now = Date.now(), expectedEpoch = null) {
      if (!key) return false;
      if (expectedEpoch !== null && getScopeEpoch(key) !== expectedEpoch) {
        // İstek sürerken çıkış/reset yapıldıysa eski yanıt hafızaya geri yazılmaz.
        return false;
      }
      prune(now);
      const existing = store.get(key)?.messages || [];
      const next = [
        ...existing,
        { role: 'user', text: String(userText || '').slice(0, MAX_QUESTION_LENGTH) },
        { role: 'assistant', text: String(assistantText || '').slice(0, 600) },
      ].slice(-maxMessages);
      store.set(key, { messages: next, updatedAt: now });
      return true;
    },
    clear(key) {
      if (!key) return;
      epochs.set(key, ++globalEpoch);
      if (epochs.size > maxSessions * 2) {
        const oldestKey = epochs.keys().next().value;
        if (oldestKey !== undefined) epochs.delete(oldestKey);
      }
      store.delete(key);
    },
    clearByPrefix(prefix) {
      if (!prefix) return;
      epochs.set(prefix, ++globalEpoch);
      if (epochs.size > maxSessions * 2) {
        const oldestKey = epochs.keys().next().value;
        if (oldestKey !== undefined) epochs.delete(oldestKey);
      }
      for (const key of store.keys()) {
        if (key.startsWith(prefix)) store.delete(key);
      }
    },
  };
}

export const defaultConversationStore = createConversationStore();

export function clearAssistantConversationForUser(userId) {
  if (userId === undefined || userId === null) return;
  defaultConversationStore.clearByPrefix(`user:${userId}:`);
}

export function createRateLimiter({
  perMinute = Number(process.env.ASSISTANT_PER_MINUTE ?? process.env.ASSISTANT_RPM_LIMIT ?? 10),
  perDay = Number(process.env.ASSISTANT_PER_DAY ?? process.env.ASSISTANT_DAILY_LIMIT ?? 60),
  globalPerMinute = Number(process.env.ASSISTANT_GLOBAL_PER_MINUTE ?? 0),
  globalPerDay = Number(process.env.ASSISTANT_GLOBAL_PER_DAY ?? 0),
} = {}) {
  const rpmLimit = Number.isInteger(perMinute) && perMinute > 0 ? perMinute : 10;
  const dailyLimit = Number.isInteger(perDay) && perDay > 0 ? perDay : 60;
  const globalRpmLimit = Number.isInteger(globalPerMinute) && globalPerMinute > 0 ? globalPerMinute : null;
  const globalDailyLimit = Number.isInteger(globalPerDay) && globalPerDay > 0 ? globalPerDay : null;

  const perUserMinute = new Map();
  const perUserDay = new Map();
  const globalMinuteHits = [];
  const globalDailyHits = [];

  function prune(list, cutoff) {
    while (list.length && list[0] <= cutoff) list.shift();
  }

  return {
    rpmLimit,
    dailyLimit,
    globalRpmLimit,
    globalDailyLimit,
    check(clientKey, now = Date.now()) {
      prune(globalMinuteHits, now - MINUTE_MS);
      prune(globalDailyHits, now - DAY_MS);

      const minuteBucket = perUserMinute.get(clientKey) || [];
      prune(minuteBucket, now - MINUTE_MS);
      const dayBucket = perUserDay.get(clientKey) || [];
      prune(dayBucket, now - DAY_MS);

      const userMinuteExceeded = minuteBucket.length >= rpmLimit;
      const userDayExceeded = dayBucket.length >= dailyLimit;
      const globalMinuteExceeded = globalRpmLimit !== null && globalMinuteHits.length >= globalRpmLimit;
      const globalDayExceeded = globalDailyLimit !== null && globalDailyHits.length >= globalDailyLimit;
      // Geriye uyumluluk: globalDailyLimit tanımlı değilse günlük toplam da dailyLimit ile korunur.
      const fallbackGlobalDayExceeded = globalDailyLimit === null && globalDailyHits.length >= dailyLimit;

      if (userMinuteExceeded || userDayExceeded || globalMinuteExceeded || globalDayExceeded || fallbackGlobalDayExceeded) {
        if (minuteBucket.length) perUserMinute.set(clientKey, minuteBucket);
        else perUserMinute.delete(clientKey);
        if (dayBucket.length) perUserDay.set(clientKey, dayBucket);
        else perUserDay.delete(clientKey);
        return {
          allowed: false,
          reason: (globalMinuteExceeded || globalDayExceeded) ? 'global_rate_limited' : 'rate_limited',
        };
      }

      minuteBucket.push(now);
      perUserMinute.set(clientKey, minuteBucket);
      dayBucket.push(now);
      perUserDay.set(clientKey, dayBucket);
      globalMinuteHits.push(now);
      globalDailyHits.push(now);

      // Bellek büyümesini önlemek için eski boş anahtarları temizle
      if (perUserMinute.size > 500) {
        for (const [key, timestamps] of perUserMinute.entries()) {
          prune(timestamps, now - MINUTE_MS);
          if (!timestamps.length) perUserMinute.delete(key);
        }
      }
      if (perUserDay.size > 500) {
        for (const [key, timestamps] of perUserDay.entries()) {
          prune(timestamps, now - DAY_MS);
          if (!timestamps.length) perUserDay.delete(key);
        }
      }
      return { allowed: true };
    },
  };
}

function resolveConversationKey(req) {
  const rawConvId = typeof req.body?.conversationId === 'string' ? req.body.conversationId.trim() : '';
  const safeConvId = CONVERSATION_ID_RE.test(rawConvId) ? rawConvId : '';

  if (req.user?.id) {
    // Oturumlu kullanıcılar "user:<id>:" önekiyle kesin izole edilir (user:1: ile user:10: asla çakışmaz).
    return `user:${req.user.id}:${safeConvId || 'default'}`;
  }
  // Anonim isteklerde geçerli conversationId yoksa IP paylaşılmaz; durumsuz (tek turlu) çalışılır.
  return safeConvId ? `anon:${safeConvId}` : null;
}

export function createAssistantRoutes({
  geminiAsk = askGemini,
  rateLimiter = createRateLimiter(),
  conversationStore = defaultConversationStore,
} = {}) {
  const router = express.Router();

  // V2: Misafir erişimi kaldırıldı; Nabız API uçları yalnızca oturum açmış kullanıcılar içindir.
  router.get('/status', requireAuth, (_req, res) => {
    res.json({
      data: {
        mode: hasGeminiKey() ? 'gemini-with-faq-fallback' : 'faq-only',
        rateLimit: {
          perMinute: rateLimiter.rpmLimit,
          perDay: rateLimiter.dailyLimit,
          ...(rateLimiter.globalRpmLimit ? { globalPerMinute: rateLimiter.globalRpmLimit } : {}),
          ...(rateLimiter.globalDailyLimit ? { globalPerDay: rateLimiter.globalDailyLimit } : {}),
        },
      },
    });
  });

  router.post('/reset', requireAuth, (req, res) => {
    conversationStore.clearByPrefix(`user:${req.user.id}:`);
    return res.json({ data: { ok: true } });
  });

  router.post('/ask', requireAuth, async (req, res) => {
    const rawQuestion = req.body?.question;
    if (typeof rawQuestion !== 'string' || !rawQuestion.trim()) {
      return res.status(400).json({ error: 'Lütfen bir soru yazın.' });
    }
    const question = rawQuestion.trim();
    if (question.length > MAX_QUESTION_LENGTH) {
      return res.status(400).json({ error: `Soru en fazla ${MAX_QUESTION_LENGTH} karakter olabilir.` });
    }

    const rawRoute = typeof req.body?.route === 'string' ? req.body.route.trim() : 'home';
    const routeKey = ALLOWED_ROUTES.has(rawRoute) ? rawRoute : 'home';
    if (routeKey === 'admin' && req.user.sistem_yetkisi !== 'yonetici') {
      return res.status(403).json({ error: 'Admin sayfa bağlamı yalnızca yönetici hesaplarına açıktır.' });
    }
    const suggestions = getSuggestionsForRoute(routeKey);

    // 1. Zorunlu gizlilik ve tıbbi içerik koruması: hassas/sağlık verisi asla Gemini'ye gönderilmez ve hafızaya alınmaz.
    const guard = detectSensitiveOrMedicalContent(question);
    if (guard.blocked) {
      return res.json({
        data: {
          reply: guard.reply,
          source: 'guard',
          suggestions,
        },
      });
    }

    const convKey = resolveConversationKey(req);
    const convEpoch = conversationStore.getEpoch(convKey);
    const history = conversationStore.get(convKey);

    // 2. Mevcut kullanım sınırlarına uygun hız limiti + Gemini bağlantısı
    const clientKey = req.user?.id ? `user:${req.user.id}` : (req.ip || req.socket?.remoteAddress || 'local');
    let fallbackReason = 'missing_key';

    if (hasGeminiKey()) {
      const limit = rateLimiter.check(clientKey);
      if (!limit.allowed) {
        fallbackReason = 'rate_limited';
      } else {
        const ai = await geminiAsk({ question, routeKey, history });
        if (ai.ok && ai.reply) {
          conversationStore.append(convKey, question, ai.reply, Date.now(), convEpoch);
          return res.json({
            data: {
              reply: ai.reply,
              source: 'gemini',
              suggestions,
            },
          });
        }
        fallbackReason = ai.reason || 'api_unavailable';
      }
    }

    // 3. API kullanılamıyorsa, anahtar yoksa veya limit aşıldıysa yerel FAQ + küçük sohbet yedeğine geç.
    const faq = answerFromFaq(question, routeKey);
    conversationStore.append(convKey, question, faq.reply, Date.now(), convEpoch);
    return res.json({
      data: {
        reply: faq.reply,
        source: 'faq',
        fallbackReason,
        suggestions: faq.suggestions,
      },
    });
  });

  return router;
}

export const assistantRoutes = createAssistantRoutes();
