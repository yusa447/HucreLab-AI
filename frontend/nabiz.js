import * as THREE from './vendor/three/three.module.min.js';
import { GLTFLoader } from './vendor/three/GLTFLoader.js';
import {
  answerClientFaq,
  detectClientSensitiveOrMedical,
  getClientSuggestions,
} from './nabiz-faq.js';

const MODEL_URL = './assets/nabiz/nabiz.glb';
const ASSISTANT_API = 'http://127.0.0.1:3000/api/assistant/ask';
const ASSISTANT_RESET_API = 'http://127.0.0.1:3000/api/assistant/reset';
const CHAT_RECT_STORAGE_KEY = 'hasta_sesi_nabiz_chat_rect_v1';
const POS_STORAGE_KEY = 'hasta_sesi_nabiz_pos_v1';
const WALK_DURATION_MS = 760;
const MAX_HEAD_YAW = 0.34;
const MAX_HEAD_PITCH = 0.18;
const DRAG_THRESHOLD_PX = 6;
const DRAG_MARGIN = 10;
const SPRING_K = 140;
const SPRING_D = 14;
const MAX_LEAN_ROLL = 0.34;
const MAX_LEAN_YAW = 0.22;
const MAX_LEAN_PITCH = 0.14;
const PASSWORD_COVER_DURATION = 0.38;
const CHAT_MIN_W = 320;
const CHAT_MIN_H = 380;
const CHAT_DEFAULT_W = 400;
const CHAT_DEFAULT_H = 520;
const CHAT_MARGIN = 12;

export const WELCOME_MESSAGE =
  'Merhaba! Ben Nabız, Hasta Sesi’nin küçük rehberiyim. Burada mikroskop görüntülerini analiz edebilir, hücre sayısını ve model performansını inceleyebilirsin. Hadi birlikte keşfedelim!';

export const PAGE_GUIDES = {
  cells: 'Örnek görüntüyü seç veya anonim mikroskop görüntüsü yükle. Analiz Et düğmesi modeli çalıştırır ve hücre maskelerini gösterir.',
  history: 'Son 30 analiz kaydını burada inceleyebilirsin. Oturum açtıysan kendi kayıtlarını görürsün; görüntüler saklanmaz.',
  model: 'Bu sayfa CellposeDINO modelimizin CPU ve RTX 3050 ilk test sonuçlarını ve baseline manifest bilgilerini gösterir.',
  gallery: 'Bu ekranda kayan görselleri, 2×2 analiz akışını, etkileşimli haritayı, hızlı rehberi ve PostgreSQL’den çekilen laboratuvar formunu inceleyebilirsin.',
  account: 'Hesabım ekranında profil bilgilerini (ad, telefon, adres, doğum tarihi, görsel) güncelleyebilir veya güvenli çıkış yapabilirsin.',
  'admin-login': 'Bu ekran yalnızca yönetici (admin) rolüne sahip yerel demo hesabı içindir.',
  admin: 'Admin Paneli üzerinden kayıtlı kullanıcıları, gerçek analizleri, model istatistiklerini ve servis durumlarını izleyebilirsin.',
  home: 'Burada Hasta Sesi’nin özelliklerini keşfedebilirsin. İhtiyacın olan işlemi kartlardan ya da sol menüden açabilirsin.',
  evaluate: 'Hastaneni, branşını, doktorunu ve ziyaret tarihini seç. Yedi kısa soruyu yanıtlayarak deneyimini paylaş ve sonuçları gör.',
  hospitals: 'Bu ekran henüz hazırlık aşamasında. Tamamlandığında hastaneleri adına göre arayabilir, doktorlarını, adresini ve konumunu inceleyebilirsin.',
  compare: 'Bu ekran henüz hazırlık aşamasında. Tamamlandığında aynı branşta iki hastaneyi bekleme süresi, temizlik ve iletişim ölçütleriyle karşılaştırabilirsin.',
  'issue-new': 'Bu ekran henüz hazırlık aşamasında. Tamamlandığında yaşadığın sorunu uygun bir başlıkla bildirip takip numarası alabileceksin.',
  'issue-track': 'Bu ekran henüz hazırlık aşamasında. Tamamlandığında takip numaranla bildiriminin durumunu ve kurum yanıtını inceleyebileceksin.',
  login: 'E-posta veya kullanıcı adınla giriş yaparak hücre analiz laboratuvarına geçebilirsin.',
  register: 'Yeni hesap oluşturarak kendi analiz geçmişini ve profil bilgilerini güvenle saklayabilirsin.',
};

const SOURCE_LABELS = {
  intro: 'Nabız · Dijital Asistan',
  gemini: 'Yapay zekâ rehberi · Gemini',
  faq: 'Yerel kural tabanlı rehber',
  guard: 'Gizlilik ve kapsam uyarısı',
};

function formatSourceLabel(source, fallbackReason = null) {
  if (source === 'faq' && fallbackReason) {
    if (fallbackReason === 'quota_exceeded' || fallbackReason === 'rate_limited') {
      return 'Yerel rehber yedeği (API limiti)';
    }
    if (fallbackReason !== 'missing_key') {
      return 'Yerel rehber yedeği (API erişilemedi)';
    }
  }
  return SOURCE_LABELS[source] || '';
}

export function initNabiz({
  initialRoute = 'home',
  initialMode = 'corner',
  modelUrl = MODEL_URL,
  assistantApi = ASSISTANT_API,
} = {}) {
  const host = document.getElementById('nabiz-assistant');
  if (!host) {
    return {
      setMode() {},
      transitionToCorner() {},
      setRoute() {},
      getDebugState: () => null,
      dispose() {},
    };
  }

  const bubble = document.getElementById('nabiz-bubble');
  const bubbleTitle = document.getElementById('nabiz-bubble-title');
  const bubbleText = document.getElementById('nabiz-bubble-text');
  const bubbleClose = document.getElementById('nabiz-bubble-close');
  const chatPanel = document.getElementById('nabiz-chat');
  const chatHead = document.getElementById('nabiz-chat-head');
  const chatMinimize = document.getElementById('nabiz-chat-minimize');
  const chatMaximize = document.getElementById('nabiz-chat-maximize');
  const chatClose = document.getElementById('nabiz-chat-close');
  const chatLog = document.getElementById('nabiz-chat-log');
  const suggestionsToggle = document.getElementById('nabiz-suggestions-toggle');
  const chatSuggestions = document.getElementById('nabiz-chat-suggestions');
  const chatForm = document.getElementById('nabiz-chat-form');
  const chatInput = document.getElementById('nabiz-chat-input');
  const chatSend = document.getElementById('nabiz-chat-send');
  const dock = document.getElementById('nabiz-dock');
  const menu = document.getElementById('nabiz-menu');
  const introBtn = document.getElementById('nabiz-intro-btn');
  const askBtn = document.getElementById('nabiz-ask-btn');
  const resetPosBtn = document.getElementById('nabiz-reset-pos-btn');
  const minimizeBtn = document.getElementById('nabiz-minimize-btn');
  const triggerBtn = document.getElementById('nabiz-trigger');
  const restoreBtn = document.getElementById('nabiz-restore');
  const canvas = document.getElementById('nabiz-canvas');
  const fallbackImg = document.getElementById('nabiz-fallback');

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarsePointerQuery = window.matchMedia('(hover: none), (pointer: coarse)');
  const mobileViewportQuery = window.matchMedia('(max-width: 700px)');

  let mode = initialMode; // 'welcome' | 'walking' | 'corner'
  let routeKey = initialRoute;
  let minimized = false;
  let menuOpen = false;
  let bubbleOpen = false;
  let chatOpen = false;
  let chatInitialized = false;
  let chatMaximized = false;
  let chatRect = null;
  let chatDragState = null;
  let suggestionsCollapsed = false;
  let hasUserSentMessage = false;
  let sending = false;
  let conversationId = createConversationId();
  let activeAskController = null;
  let userTyping = false;
  let seatedAtDesk = false;
  let closeHoverTimer = null;
  let walkTimer = null;
  let disposed = false;
  let lastInteractionWasKeyboard = false;
  let suppressFocusOpen = false;
  let openedByHoverAt = 0;

  // Three.js state
  let renderer = null;
  let scene = null;
  let camera = null;
  let mixer = null;
  let pivotGroup = null;
  let modelRoot = null;
  let headSwivel = null;
  let armL = null;
  let armR = null;
  let armLRestPos = null;
  let armRRestPos = null;
  let armLRestQuat = null;
  let armRRestQuat = null;
  const armLCoverPos = new THREE.Vector3(-0.30, 1.56, 0.62);
  const armRCoverPos = new THREE.Vector3(0.30, 1.56, 0.62);
  const armLCoverQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.65, 0.35, -0.35, 'XYZ'));
  const armRCoverQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.65, -0.35, 0.35, 'XYZ'));
  let passwordCoverTarget = 0;
  let passwordCoverProgress = 0;
  let clock = null;
  let rafId = null;
  let resizeRafId = null;
  let activeAction = null;
  let activeClipName = null;
  let nextQueuedClip = null;
  let rendererMode = 'initializing'; // 'webgl' | 'fallback'
  let resizeObserver = null;
  let headTargetYaw = 0;
  let headTargetPitch = 0;
  let headCurrentYaw = 0;
  let headCurrentPitch = 0;
  let appliedHeadYaw = 0;
  let appliedHeadPitch = 0;
  let cachedTriggerRect = null;
  let lastCanvasW = 0;
  let lastCanvasH = 0;
  let lastCanvasDpr = 0;
  let dprScale = 1.0;
  let emaFrameMs = 16.0;
  let slowFrames = 0;
  let fastFrames = 0;
  const clipsByName = new Map();

  // Sürüklenebilir Nabız & prosedürel eğilme fiziği durumu
  let posOffsetX = 0;
  let posOffsetY = 0;
  let dragState = null;
  let dragRafId = null;
  let suppressNextClick = false;
  let suppressClickTimer = null;
  let dragVelX = 0;
  let dragVelY = 0;
  let lastDragMoveAt = 0;
  let leanRoll = 0;
  let leanRollVel = 0;
  let leanYaw = 0;
  let leanYawVel = 0;
  let leanPitch = 0;
  let leanPitchVel = 0;

  function isReducedMotion() {
    return reducedMotionQuery.matches;
  }

  function isTouchLike() {
    return coarsePointerQuery.matches;
  }

  function isTypingClip(clipName) {
    return clipName === 'TypeStart' || clipName === 'TypeLoop' || clipName === 'TypeEnd' || clipName === 'Type';
  }

  function setFallbackMode() {
    rendererMode = 'fallback';
    host.dataset.renderer = 'fallback';
    host.dataset.clip = '';
    stopRenderLoop();
    if (canvas) canvas.hidden = true;
    if (fallbackImg) fallbackImg.hidden = false;
  }

  function setWebGLVisible() {
    rendererMode = 'webgl';
    host.dataset.renderer = 'webgl';
    if (fallbackImg) fallbackImg.hidden = true;
    if (canvas) canvas.hidden = false;
  }

  function clearHoverTimer() {
    if (closeHoverTimer !== null) {
      window.clearTimeout(closeHoverTimer);
      closeHoverTimer = null;
    }
  }

  function clearWalkTimer() {
    if (walkTimer !== null) {
      window.clearTimeout(walkTimer);
      walkTimer = null;
    }
  }

  function renderBubble(title, text) {
    if (chatOpen) closeChat({ focusTrigger: false });
    bubbleTitle.textContent = title;
    bubbleText.textContent = text;
    bubbleOpen = true;
    bubble.hidden = false;
  }

  function closeBubble() {
    bubbleOpen = false;
    bubble.hidden = true;
  }

  function setMenuOpen(open) {
    if (mode === 'welcome' || minimized) {
      menuOpen = false;
    } else {
      menuOpen = Boolean(open);
    }
    if (!menuOpen) openedByHoverAt = 0;
    menu.hidden = !menuOpen;
    triggerBtn.setAttribute('aria-expanded', String(menuOpen));
  }

  function focusTriggerQuietly() {
    if (minimized || !triggerBtn) return;
    suppressFocusOpen = true;
    try {
      triggerBtn.focus();
    } finally {
      suppressFocusOpen = false;
    }
  }

  function setMinimized(nextMinimized, { focusRestore = false, focusTrigger = false } = {}) {
    minimized = Boolean(nextMinimized);
    if (minimized) {
      setMenuOpen(false);
      closeBubble();
      closeChat({ focusTrigger: false });
      dock.hidden = true;
      restoreBtn.hidden = false;
      stopRenderLoop();
      if (focusRestore) restoreBtn.focus();
    } else {
      restoreBtn.hidden = true;
      dock.hidden = false;
      syncRendererSize();
      syncAnimationLoop();
      if (focusTrigger) focusTriggerQuietly();
    }
  }

  function pickBaseClip() {
    if (mode === 'welcome') return clipsByName.has('Wave') ? 'Wave' : 'Idle';
    if (mode === 'walking') return clipsByName.has('Walk') ? 'Walk' : 'Idle';
    return 'Idle';
  }

  function playClip(name, { fadeSeconds = 0.22, loop = true, followWith = null } = {}) {
    if (!mixer || !clipsByName.size) return;
    const targetName = clipsByName.has(name)
      ? name
      : (clipsByName.has('Idle') ? 'Idle' : clipsByName.keys().next().value);
    if (!targetName) return;

    nextQueuedClip = followWith;

    if (activeClipName === targetName && activeAction && loop) return;

    const clip = clipsByName.get(targetName);
    const nextAction = mixer.clipAction(clip);
    nextAction.reset();
    if (loop) {
      nextAction.setLoop(THREE.LoopRepeat, Infinity);
      nextAction.clampWhenFinished = false;
    } else {
      nextAction.setLoop(THREE.LoopOnce, 1);
      nextAction.clampWhenFinished = true;
    }
    nextAction.play();

    if (activeAction && activeAction !== nextAction && !isReducedMotion()) {
      activeAction.crossFadeTo(nextAction, fadeSeconds, false);
    } else if (activeAction && activeAction !== nextAction) {
      activeAction.stop();
    }

    activeAction = nextAction;
    activeClipName = targetName;
    host.dataset.clip = targetName;

    if (targetName === 'TypeStart' || targetName === 'TypeLoop') {
      seatedAtDesk = true;
    } else if (targetName === 'Idle' || targetName === 'Wave' || targetName === 'Walk' || targetName === 'Happy' || targetName === 'Think') {
      seatedAtDesk = false;
    }

    if (isReducedMotion()) {
      mixer.setTime(0);
      renderStaticFrame();
    }
  }

  function handleMixerFinished(event) {
    if (disposed || isReducedMotion()) return;
    if (event.action !== activeAction) return;

    if (activeClipName === 'TypeStart') {
      if (sending || userTyping) {
        playClip('TypeLoop', { fadeSeconds: 0.14, loop: true });
      } else {
        playClip('TypeEnd', { fadeSeconds: 0.16, loop: false, followWith: nextQueuedClip || 'Idle' });
      }
      return;
    }

    if (activeClipName === 'TypeEnd') {
      const next = nextQueuedClip || pickBaseClip();
      nextQueuedClip = null;
      if (next === 'Happy' && clipsByName.has('Happy')) {
        playClip('Happy', { fadeSeconds: 0.18, loop: false, followWith: 'Idle' });
      } else {
        playClip(next, { fadeSeconds: 0.2, loop: true });
      }
      return;
    }

    if (activeClipName === 'Happy' || activeClipName === 'Think') {
      const next = nextQueuedClip || pickBaseClip();
      nextQueuedClip = null;
      playClip(next, { fadeSeconds: 0.24, loop: true });
    }
  }

  function enterTypingPosture() {
    if (isReducedMotion() || rendererMode !== 'webgl') return;
    if (activeClipName === 'TypeLoop' || activeClipName === 'TypeStart') return;
    if (clipsByName.has('TypeStart')) {
      playClip('TypeStart', { fadeSeconds: 0.18, loop: false });
    } else if (clipsByName.has('TypeLoop')) {
      playClip('TypeLoop', { fadeSeconds: 0.18, loop: true });
    }
  }

  function exitTypingPosture({ happy = false } = {}) {
    if (isReducedMotion() || rendererMode !== 'webgl') return;
    const targetAfter = happy && clipsByName.has('Happy') ? 'Happy' : pickBaseClip();
    if (seatedAtDesk && clipsByName.has('TypeEnd')) {
      playClip('TypeEnd', { fadeSeconds: 0.16, loop: false, followWith: targetAfter });
    } else if (happy && clipsByName.has('Happy')) {
      playClip('Happy', { fadeSeconds: 0.18, loop: false, followWith: pickBaseClip() });
    } else {
      playClip(pickBaseClip(), { fadeSeconds: 0.22, loop: true });
    }
  }

  function renderStaticFrame() {
    if (!renderer || !scene || !camera || rendererMode !== 'webgl') return;
    renderer.render(scene, camera);
  }

  function stopRenderLoop() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function shouldAnimate() {
    return (
      !disposed &&
      rendererMode === 'webgl' &&
      !minimized &&
      !document.hidden &&
      !isReducedMotion()
    );
  }

  function applyHeadTracking(delta) {
    if (!headSwivel) return;
    const coveringEyes = passwordCoverProgress > 0.05 || passwordCoverTarget > 0;
    const allowTrack =
      !isReducedMotion() &&
      !isTouchLike() &&
      !dragState?.moved &&
      !coveringEyes &&
      (mode === 'corner' || mode === 'welcome') &&
      !isTypingClip(activeClipName);
    const goalYaw = allowTrack ? headTargetYaw : 0;
    const goalPitch = coveringEyes ? 0.08 * passwordCoverProgress : (allowTrack ? headTargetPitch : 0);
    const ease = 1 - Math.exp(-delta * 8);
    headCurrentYaw += (goalYaw - headCurrentYaw) * ease;
    headCurrentPitch += (goalPitch - headCurrentPitch) * ease;
    appliedHeadYaw = headCurrentYaw;
    appliedHeadPitch = headCurrentPitch;
    headSwivel.rotation.y += appliedHeadYaw;
    headSwivel.rotation.x += appliedHeadPitch;
  }

  function applyPasswordEyeCover(delta) {
    if (!armL || !armR) return;
    if (isReducedMotion()) {
      passwordCoverProgress = passwordCoverTarget;
    } else if (passwordCoverProgress !== passwordCoverTarget) {
      const step = delta / PASSWORD_COVER_DURATION;
      if (passwordCoverProgress < passwordCoverTarget) {
        passwordCoverProgress = Math.min(passwordCoverTarget, passwordCoverProgress + step);
      } else {
        passwordCoverProgress = Math.max(passwordCoverTarget, passwordCoverProgress - step);
      }
    }
    const p = passwordCoverProgress;
    if (p <= 0.0005) return;
    // Yumusak cubic smoothstep gecisi (300-500 ms araligi)
    const t = p * p * (3 - 2 * p);
    armL.position.lerp(armLCoverPos, t);
    armR.position.lerp(armRCoverPos, t);
    armL.quaternion.slerp(armLCoverQuat, t);
    armR.quaternion.slerp(armRCoverQuat, t);
  }

  function applyProceduralLean(delta) {
    if (!pivotGroup) return;
    if (isReducedMotion()) {
      leanRoll = leanRollVel = leanYaw = leanYawVel = leanPitch = leanPitchVel = 0;
      pivotGroup.rotation.set(0, 0, 0);
      return;
    }
    const now = performance.now();
    const movingRecently = Boolean(dragState?.moved) && (now - lastDragMoveAt < 90);
    if (!movingRecently) {
      dragVelX *= Math.exp(-delta * 18);
      dragVelY *= Math.exp(-delta * 18);
      if (Math.abs(dragVelX) < 4) dragVelX = 0;
      if (Math.abs(dragVelY) < 4) dragVelY = 0;
    }
    // Sola suruklerken (+Z) sola, saga suruklerken (-Z) saga egilir; hiza orantilidir.
    const targetRoll = Math.max(-MAX_LEAN_ROLL, Math.min(MAX_LEAN_ROLL, -dragVelX * 0.00042));
    const targetYaw = Math.max(-MAX_LEAN_YAW, Math.min(MAX_LEAN_YAW, dragVelX * 0.00024));
    const targetPitch = Math.max(-MAX_LEAN_PITCH, Math.min(MAX_LEAN_PITCH, dragVelY * 0.00016));

    const aRoll = (targetRoll - leanRoll) * SPRING_K - leanRollVel * SPRING_D;
    leanRollVel += aRoll * delta;
    leanRoll += leanRollVel * delta;

    const aYaw = (targetYaw - leanYaw) * SPRING_K - leanYawVel * SPRING_D;
    leanYawVel += aYaw * delta;
    leanYaw += leanYawVel * delta;

    const aPitch = (targetPitch - leanPitch) * SPRING_K - leanPitchVel * SPRING_D;
    leanPitchVel += aPitch * delta;
    leanPitch += leanPitchVel * delta;

    pivotGroup.rotation.set(leanPitch, leanYaw, leanRoll);
  }

  function adaptNabizDpr(rawMs) {
    if (rawMs <= 0 || rawMs > 250) return;
    emaFrameMs = emaFrameMs * 0.9 + rawMs * 0.1;
    if (emaFrameMs > 22 && dprScale > 0.75) {
      slowFrames++;
      fastFrames = 0;
      if (slowFrames >= 30) {
        slowFrames = 0;
        dprScale = Math.max(0.75, +(dprScale - 0.125).toFixed(3));
        syncRendererSize();
      }
    } else if (emaFrameMs < 17.5 && dprScale < 1.0) {
      fastFrames++;
      slowFrames = 0;
      if (fastFrames >= 90) {
        fastFrames = 0;
        dprScale = Math.min(1.0, +(dprScale + 0.125).toFixed(3));
        syncRendererSize();
      }
    } else {
      slowFrames = 0;
      fastFrames = 0;
    }
  }

  function tick() {
    if (!shouldAnimate()) {
      stopRenderLoop();
      return;
    }
    const rawDelta = clock.getDelta();
    adaptNabizDpr(rawDelta * 1000);
    const delta = Math.min(rawDelta, 0.05);
    // Kafa ve kol transformlarinin kareler arasinda birikmesini onlemek icin mixer oncesi sifirla.
    if (headSwivel) {
      headSwivel.rotation.y -= appliedHeadYaw;
      headSwivel.rotation.x -= appliedHeadPitch;
      appliedHeadYaw = 0;
      appliedHeadPitch = 0;
    }
    if (armL && armLRestPos && armLRestQuat) {
      armL.position.copy(armLRestPos);
      armL.quaternion.copy(armLRestQuat);
    }
    if (armR && armRRestPos && armRRestQuat) {
      armR.position.copy(armRRestPos);
      armR.quaternion.copy(armRRestQuat);
    }
    if (mixer) mixer.update(delta);
    applyHeadTracking(delta);
    applyPasswordEyeCover(delta);
    applyProceduralLean(delta);
    renderer.render(scene, camera);
    rafId = window.requestAnimationFrame(tick);
  }

  function syncAnimationLoop() {
    if (rendererMode !== 'webgl' || minimized || disposed) {
      stopRenderLoop();
      return;
    }
    if (isReducedMotion()) {
      stopRenderLoop();
      headCurrentYaw = 0;
      headCurrentPitch = 0;
      dragVelX = 0;
      dragVelY = 0;
      leanRoll = leanRollVel = leanYaw = leanYawVel = leanPitch = leanPitchVel = 0;
      if (pivotGroup) pivotGroup.rotation.set(0, 0, 0);
      if (mixer && clipsByName.has('Idle')) {
        playClip('Idle', { fadeSeconds: 0, loop: true });
      }
      if (armL && armLRestPos && armLRestQuat) {
        armL.position.copy(armLRestPos);
        armL.quaternion.copy(armLRestQuat);
      }
      if (armR && armRRestPos && armRRestQuat) {
        armR.position.copy(armRRestPos);
        armR.quaternion.copy(armRRestQuat);
      }
      applyPasswordEyeCover(PASSWORD_COVER_DURATION);
      renderStaticFrame();
      return;
    }
    if (!document.hidden && rafId === null) {
      clock.getDelta();
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function refreshTriggerRect() {
    if (!triggerBtn) return;
    const r = triggerBtn.getBoundingClientRect();
    if (r.width && r.height) {
      cachedTriggerRect = { left: r.left, top: r.top, width: r.width, height: r.height };
    }
  }

  function syncRendererSize() {
    if (!renderer || !camera || !triggerBtn || rendererMode !== 'webgl') return;
    refreshTriggerRect();
    const width = Math.max(64, Math.round(cachedTriggerRect?.width || 104));
    const height = Math.max(64, Math.round(cachedTriggerRect?.height || 104));
    const targetDpr = Math.min(window.devicePixelRatio || 1, 1.5) * dprScale;
    if (width === lastCanvasW && height === lastCanvasH && Math.abs(targetDpr - lastCanvasDpr) < 0.01) {
      return;
    }
    lastCanvasW = width;
    lastCanvasH = height;
    lastCanvasDpr = targetDpr;
    renderer.setPixelRatio(targetDpr);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderStaticFrame();
  }

  function scheduleRendererSize() {
    if (disposed || resizeRafId !== null) return;
    resizeRafId = window.requestAnimationFrame(() => {
      resizeRafId = null;
      syncRendererSize();
    });
  }

  function findHeadSwivelNode(root) {
    if (!root) return null;
    const direct = root.getObjectByName('Head_swivel') || root.getObjectByName('Head swivel');
    if (direct) return direct;
    let found = null;
    root.traverse(obj => {
      if (!found && typeof obj.name === 'string' && obj.name.replace(/\s+/g, '_') === 'Head_swivel') {
        found = obj;
      }
    });
    return found;
  }

  function frameModel(root) {
    const bodyRig = root.getObjectByName('Body rig') || root;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(bodyRig);
    if (box.isEmpty()) {
      box.setFromObject(root);
    }
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 1);
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const distance = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.42;

    camera.position.set(center.x, center.y + size.y * 0.04, center.z + distance);
    camera.lookAt(center.x, center.y, center.z);
    camera.updateProjectionMatrix();
  }

  function disposeObject3D(root) {
    if (!root) return;
    root.traverse(obj => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          for (const value of Object.values(mat)) {
            if (value && typeof value.dispose === 'function' && value.isTexture) {
              value.dispose();
            }
          }
          mat.dispose();
        }
      }
    });
  }

  function initWebGL() {
    if (!canvas) {
      setFallbackMode();
      return;
    }

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'low-power',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.setClearColor(0x000000, 0);
    } catch {
      setFallbackMode();
      return;
    }

    canvas.addEventListener('webglcontextlost', handleContextLost, false);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    clock = new THREE.Clock();

    const hemi = new THREE.HemisphereLight(0xf6fff9, 0x164a3e, 1.55);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.45);
    keyLight.position.set(2.5, 4.2, 4.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x78c99a, 0.72);
    rimLight.position.set(-2.6, 2.2, -2.5);
    scene.add(rimLight);

    const loader = new GLTFLoader();
    loader.load(
      modelUrl,
      gltf => {
        if (disposed) {
          disposeObject3D(gltf.scene);
          return;
        }
        modelRoot = gltf.scene;
        headSwivel = findHeadSwivelNode(modelRoot);
        armL = modelRoot.getObjectByName('Arm L') || modelRoot.getObjectByName('Arm_L');
        armR = modelRoot.getObjectByName('Arm R') || modelRoot.getObjectByName('Arm_R');
        if (armL) {
          armLRestPos = armL.position.clone();
          armLRestQuat = armL.quaternion.clone();
        }
        if (armR) {
          armRRestPos = armR.position.clone();
          armRRestQuat = armR.quaternion.clone();
        }
        host.dataset.headFound = String(Boolean(headSwivel));
        host.dataset.armsFound = String(Boolean(armL && armR));
        pivotGroup = new THREE.Group();
        pivotGroup.add(modelRoot);
        scene.add(pivotGroup);

        mixer = new THREE.AnimationMixer(modelRoot);
        mixer.addEventListener('finished', handleMixerFinished);
        for (const clip of gltf.animations || []) {
          clipsByName.set(clip.name, clip);
        }

        frameModel(modelRoot);
        setWebGLVisible();
        syncRendererSize();
        playClip(isReducedMotion() ? 'Idle' : pickBaseClip(), { fadeSeconds: 0, loop: true });
        syncAnimationLoop();
      },
      undefined,
      () => {
        if (!disposed) setFallbackMode();
      }
    );

    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        scheduleRendererSize();
      });
      resizeObserver.observe(triggerBtn);
    }
  }

  function handleContextLost(event) {
    event.preventDefault();
    setFallbackMode();
  }

  // ===== SOHBET PANELİ (SORU SOR) — TAŞINABİLİR / BOYUTLANDIRILABİLİR PENCERE =====
  function isMobileViewport() {
    return mobileViewportQuery.matches;
  }

  function getMaxChatBounds() {
    const maxW = Math.max(240, window.innerWidth - CHAT_MARGIN * 2);
    const maxH = Math.max(200, window.innerHeight - CHAT_MARGIN * 2);
    return { maxW, maxH };
  }

  function clampChatRect(raw) {
    const { maxW, maxH } = getMaxChatBounds();
    const minW = Math.min(CHAT_MIN_W, maxW);
    const minH = Math.min(CHAT_MIN_H, maxH);
    const width = Math.round(Math.max(minW, Math.min(maxW, Number(raw?.width) || CHAT_DEFAULT_W)));
    const height = Math.round(Math.max(minH, Math.min(maxH, Number(raw?.height) || CHAT_DEFAULT_H)));
    const defaultLeft = window.innerWidth - width - 22;
    const defaultTop = window.innerHeight - height - 134;
    const rawLeft = Number.isFinite(Number(raw?.left)) ? Number(raw.left) : defaultLeft;
    const rawTop = Number.isFinite(Number(raw?.top)) ? Number(raw.top) : defaultTop;
    const left = Math.round(Math.max(CHAT_MARGIN, Math.min(window.innerWidth - width - CHAT_MARGIN, rawLeft)));
    const top = Math.round(Math.max(CHAT_MARGIN, Math.min(window.innerHeight - height - CHAT_MARGIN, rawTop)));
    return { left, top, width, height };
  }

  function loadSavedChatGeometry() {
    try {
      const raw = window.sessionStorage.getItem(CHAT_RECT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          rect: clampChatRect(parsed),
          maximized: Boolean(parsed.maximized),
        };
      }
    } catch {
      // sessionStorage kapalıysa bellek içi değerler kullanılır.
    }
    return null;
  }

  function saveChatGeometry() {
    if (!chatRect) return;
    try {
      window.sessionStorage.setItem(
        CHAT_RECT_STORAGE_KEY,
        JSON.stringify({ ...chatRect, maximized: chatMaximized })
      );
    } catch {
      // Yalnızca pencere boyutu/konumu saklanır; sohbet içeriği asla yazılmaz.
    }
  }

  function syncMaximizeButton() {
    if (!chatMaximize) return;
    chatMaximize.setAttribute('aria-pressed', String(chatMaximized));
    chatMaximize.setAttribute('aria-label', chatMaximized ? 'Sohbet penceresini eski boyuta döndür' : 'Sohbet penceresini büyüt');
    chatMaximize.title = chatMaximized ? 'Eski boyuta dön' : 'Büyüt';
    chatMaximize.textContent = chatMaximized ? '❐' : '□';
  }

  function applyChatGeometry() {
    if (!chatPanel) return;
    if (isMobileViewport()) {
      chatPanel.classList.remove('is-maximized');
      chatPanel.style.left = '';
      chatPanel.style.top = '';
      chatPanel.style.width = '';
      chatPanel.style.height = '';
      syncMaximizeButton();
      return;
    }

    if (!chatRect) {
      const saved = loadSavedChatGeometry();
      if (saved) {
        chatRect = saved.rect;
        chatMaximized = saved.maximized;
      } else {
        chatRect = clampChatRect(null);
        chatMaximized = false;
      }
    } else {
      chatRect = clampChatRect(chatRect);
    }

    chatPanel.classList.toggle('is-maximized', chatMaximized);
    syncMaximizeButton();

    if (chatMaximized) {
      const { maxW, maxH } = getMaxChatBounds();
      chatPanel.style.left = `${CHAT_MARGIN}px`;
      chatPanel.style.top = `${CHAT_MARGIN}px`;
      chatPanel.style.width = `${maxW}px`;
      chatPanel.style.height = `${maxH}px`;
    } else {
      chatPanel.style.left = `${chatRect.left}px`;
      chatPanel.style.top = `${chatRect.top}px`;
      chatPanel.style.width = `${chatRect.width}px`;
      chatPanel.style.height = `${chatRect.height}px`;
    }
  }

  function setChatMaximized(nextMaximized) {
    if (isMobileViewport()) return;
    chatMaximized = Boolean(nextMaximized);
    applyChatGeometry();
    saveChatGeometry();
  }

  function setSuggestionsCollapsed(collapsed) {
    suggestionsCollapsed = Boolean(collapsed);
    if (chatSuggestions) chatSuggestions.hidden = suggestionsCollapsed;
    if (suggestionsToggle) suggestionsToggle.setAttribute('aria-expanded', String(!suggestionsCollapsed));
  }

  function appendChatMessage(role, text, source = null, fallbackReason = null) {
    if (!chatLog) return;
    const item = document.createElement('div');
    item.className = `nabiz-msg ${role === 'user' ? 'nabiz-msg-user' : 'nabiz-msg-bot'}`;
    if (role === 'bot' && source) {
      item.dataset.source = source;
      if (fallbackReason) item.dataset.fallbackReason = fallbackReason;
    }
    item.textContent = text;
    const label = role === 'bot' && source ? formatSourceLabel(source, fallbackReason) : '';
    if (label) {
      const meta = document.createElement('span');
      meta.className = 'nabiz-msg-meta';
      meta.textContent = label;
      item.append(meta);
    }
    chatLog.append(item);
    chatLog.scrollTop = chatLog.scrollHeight;
  }

  function renderSuggestions(list) {
    if (!chatSuggestions) return;
    const items = Array.isArray(list) && list.length ? list : getClientSuggestions(routeKey);
    chatSuggestions.replaceChildren();
    for (const label of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nabiz-chip';
      btn.textContent = label;
      btn.disabled = sending;
      btn.dataset.suggestion = label;
      chatSuggestions.append(btn);
    }
  }

  function setChatBusy(busy) {
    sending = Boolean(busy);
    if (chatSend) chatSend.disabled = sending;
    if (chatInput) chatInput.disabled = sending;
    if (chatSuggestions) {
      for (const btn of chatSuggestions.querySelectorAll('button')) {
        btn.disabled = sending;
      }
    }
  }

  function createConversationId() {
    try {
      if (typeof window.crypto?.randomUUID === 'function') {
        return window.crypto.randomUUID().replace(/-/g, '');
      }
    } catch {}
    return `nbz_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function resetConversation({ notifyServer = false } = {}) {
    const prevId = conversationId;
    conversationId = createConversationId();
    if (activeAskController) {
      try { activeAskController.abort(); } catch {}
      activeAskController = null;
    }
    setChatBusy(false);
    chatInitialized = false;
    hasUserSentMessage = false;
    if (chatLog) chatLog.replaceChildren();
    setSuggestionsCollapsed(false);
    renderSuggestions(getClientSuggestions(routeKey));
    if (notifyServer) {
      const resetUrl = assistantApi.endsWith('/ask')
        ? `${assistantApi.slice(0, -4)}/reset`
        : ASSISTANT_RESET_API;
      fetch(resetUrl, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: prevId }),
      }).catch(() => {});
    }
  }

  function openChat() {
    if (!chatPanel) return;
    closeBubble();
    setMenuOpen(false);
    chatOpen = true;
    applyChatGeometry();
    chatPanel.hidden = false;
    if (!chatInitialized) {
      chatInitialized = true;
      appendChatMessage(
        'bot',
        'Merhaba! Ben Nabız. Bulunduğun ekran, hücre analizi, CellposeDINO, analiz geçmişi ya da merak ettiğin her konuda benimle sohbet edebilirsin!',
        'intro'
      );
      setSuggestionsCollapsed(false);
    }
    renderSuggestions(getClientSuggestions(routeKey));
    if (!isReducedMotion() && !sending && !userTyping && clipsByName.has('Think')) {
      playClip('Think', { fadeSeconds: 0.2, loop: false, followWith: 'Idle' });
    }
    chatInput?.focus();
  }

  function closeChat({ focusTrigger = false } = {}) {
    if (!chatPanel || !chatOpen) return;
    endChatPointerInteraction();
    chatOpen = false;
    chatPanel.hidden = true;
    userTyping = false;
    if (!sending) {
      exitTypingPosture({ happy: false });
    }
    if (focusTrigger) focusTriggerQuietly();
  }

  function endChatPointerInteraction() {
    if (!chatDragState) return;
    const { captureEl, pointerId } = chatDragState;
    chatDragState = null;
    if (chatPanel) chatPanel.classList.remove('is-interacting');
    if (captureEl) {
      try {
        if (captureEl.hasPointerCapture?.(pointerId)) {
          captureEl.releasePointerCapture(pointerId);
        }
      } catch {}
    }
    saveChatGeometry();
  }

  function handleChatPointerDown(event) {
    if (!chatPanel || !chatOpen || isMobileViewport() || event.button !== 0) return;

    const resizeHandle = event.target.closest?.('[data-resize]');
    if (resizeHandle && !chatMaximized) {
      event.preventDefault();
      if (!chatRect) chatRect = clampChatRect(null);
      chatDragState = {
        kind: 'resize',
        dir: resizeHandle.dataset.resize,
        pointerId: event.pointerId,
        captureEl: chatPanel,
        startX: event.clientX,
        startY: event.clientY,
        startRect: { ...chatRect },
      };
      chatPanel.classList.add('is-interacting');
      try { chatPanel.setPointerCapture(event.pointerId); } catch {}
      return;
    }

    const inHead = chatHead && chatHead.contains(event.target);
    if (inHead && !event.target.closest?.('button') && !chatMaximized) {
      event.preventDefault();
      if (!chatRect) chatRect = clampChatRect(null);
      chatDragState = {
        kind: 'drag',
        pointerId: event.pointerId,
        captureEl: chatPanel,
        startX: event.clientX,
        startY: event.clientY,
        startRect: { ...chatRect },
      };
      chatPanel.classList.add('is-interacting');
      try { chatPanel.setPointerCapture(event.pointerId); } catch {}
    }
  }

  function handleChatPointerMove(event) {
    if (!chatDragState || event.pointerId !== chatDragState.pointerId || isMobileViewport()) return;
    const dx = event.clientX - chatDragState.startX;
    const dy = event.clientY - chatDragState.startY;
    const s = chatDragState.startRect;
    const { maxW, maxH } = getMaxChatBounds();

    if (chatDragState.kind === 'drag') {
      chatRect = clampChatRect({
        left: s.left + dx,
        top: s.top + dy,
        width: s.width,
        height: s.height,
      });
      applyChatGeometry();
      return;
    }

    if (chatDragState.kind === 'resize') {
      const dir = chatDragState.dir;
      const minW = Math.min(CHAT_MIN_W, maxW);
      const minH = Math.min(CHAT_MIN_H, maxH);
      let left = s.left;
      let top = s.top;
      let right = s.left + s.width;
      let bottom = s.top + s.height;

      if (dir.includes('e')) {
        right = Math.min(window.innerWidth - CHAT_MARGIN, Math.max(left + minW, right + dx));
      }
      if (dir.includes('s')) {
        bottom = Math.min(window.innerHeight - CHAT_MARGIN, Math.max(top + minH, bottom + dy));
      }
      if (dir.includes('w')) {
        left = Math.max(CHAT_MARGIN, Math.min(right - minW, left + dx));
      }
      if (dir.includes('n')) {
        top = Math.max(CHAT_MARGIN, Math.min(bottom - minH, top + dy));
      }

      const width = Math.min(maxW, Math.max(minW, right - left));
      const height = Math.min(maxH, Math.max(minH, bottom - top));
      chatRect = clampChatRect({ left, top, width, height });
      applyChatGeometry();
    }
  }

  function handleChatPointerUp(event) {
    if (!chatDragState || event.pointerId !== chatDragState.pointerId) return;
    endChatPointerInteraction();
  }

  // ===== SÜRÜKLENEBİLİR NABIZ (TRANSFORM + rAF + SINIR + KALICILIK) =====
  function syncResetPosButton() {
    if (!resetPosBtn) return;
    resetPosBtn.hidden = (Math.abs(posOffsetX) < 2 && Math.abs(posOffsetY) < 2);
  }

  function syncPopupAlignment() {
    refreshTriggerRect();
    if (!cachedTriggerRect) return;
    const cx = cachedTriggerRect.left + cachedTriggerRect.width / 2;
    const cy = cachedTriggerRect.top + cachedTriggerRect.height / 2;
    host.dataset.alignX = cx < window.innerWidth * 0.45 ? 'left' : 'right';
    host.dataset.alignY = cy < window.innerHeight * 0.38 ? 'top' : 'bottom';
  }

  function computeDragBounds() {
    const r = triggerBtn.getBoundingClientRect();
    const w = r.width || 104;
    const h = r.height || 104;
    const anchorLeft = r.left - posOffsetX;
    const anchorTop = r.top - posOffsetY;
    const minX = DRAG_MARGIN - anchorLeft;
    const maxX = window.innerWidth - DRAG_MARGIN - w - anchorLeft;
    const minY = DRAG_MARGIN - anchorTop;
    const maxY = window.innerHeight - DRAG_MARGIN - h - anchorTop;
    return {
      minX: Math.min(minX, maxX),
      maxX: Math.max(minX, maxX),
      minY: Math.min(minY, maxY),
      maxY: Math.max(minY, maxY),
    };
  }

  function clampMascotOffset(rawX, rawY, bounds = computeDragBounds()) {
    return {
      x: Math.round(Math.max(bounds.minX, Math.min(bounds.maxX, Number(rawX) || 0))),
      y: Math.round(Math.max(bounds.minY, Math.min(bounds.maxY, Number(rawY) || 0))),
    };
  }

  function applyMascotTransform() {
    if (posOffsetX === 0 && posOffsetY === 0) {
      host.style.transform = '';
    } else {
      host.style.transform = `translate3d(${posOffsetX}px, ${posOffsetY}px, 0)`;
    }
    syncResetPosButton();
  }

  function scheduleMascotTransform() {
    if (dragRafId !== null || disposed) return;
    dragRafId = window.requestAnimationFrame(() => {
      dragRafId = null;
      applyMascotTransform();
    });
  }

  function saveMascotPosition() {
    try {
      if (Math.abs(posOffsetX) < 2 && Math.abs(posOffsetY) < 2) {
        window.localStorage.removeItem(POS_STORAGE_KEY);
      } else {
        window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify({ x: posOffsetX, y: posOffsetY }));
      }
    } catch {}
  }

  function loadMascotPosition() {
    try {
      const raw = window.localStorage.getItem(POS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && Number.isFinite(Number(parsed.x)) && Number.isFinite(Number(parsed.y))) {
        const clamped = clampMascotOffset(parsed.x, parsed.y);
        posOffsetX = clamped.x;
        posOffsetY = clamped.y;
        applyMascotTransform();
        syncPopupAlignment();
      }
    } catch {}
  }

  function resetPosition() {
    posOffsetX = 0;
    posOffsetY = 0;
    dragVelX = 0;
    dragVelY = 0;
    applyMascotTransform();
    saveMascotPosition();
    syncPopupAlignment();
    setMenuOpen(false);
  }

  function handleWindowResize() {
    if (chatOpen) {
      applyChatGeometry();
      saveChatGeometry();
    } else if (chatRect) {
      chatRect = clampChatRect(chatRect);
    }
    if (posOffsetX !== 0 || posOffsetY !== 0) {
      const clamped = clampMascotOffset(posOffsetX, posOffsetY);
      posOffsetX = clamped.x;
      posOffsetY = clamped.y;
      applyMascotTransform();
      saveMascotPosition();
    }
    syncPopupAlignment();
    scheduleRendererSize();
  }

  async function requestAssistantReply(question, reqConvId) {
    // Hassas kişisel veri veya tıbbi tavsiye soruları asla ağa/Gemini'ye gönderilmez.
    const localGuard = detectClientSensitiveOrMedical(question);
    if (localGuard.blocked) {
      return {
        reply: localGuard.reply,
        source: 'guard',
        suggestions: getClientSuggestions(routeKey),
      };
    }

    const controller = new AbortController();
    activeAskController = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 22000);
    try {
      const response = await fetch(assistantApi, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, route: routeKey, conversationId: reqConvId }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      if (payload?.data?.reply) {
        return payload.data;
      }
    } catch {
      if (reqConvId !== conversationId) return null;
      // Backend kapalı veya erişilemiyorsa istemci tarafı yerel FAQ yedeği devreye girer.
    } finally {
      window.clearTimeout(timeoutId);
      if (activeAskController === controller) activeAskController = null;
    }
    return { ...answerClientFaq(question, routeKey), fallbackReason: 'api_unavailable' };
  }

  async function submitQuestion(rawText) {
    const question = String(rawText || '').trim();
    if (!question || sending || disposed) return;

    const reqConvId = conversationId;
    appendChatMessage('user', question);
    if (!hasUserSentMessage) {
      hasUserSentMessage = true;
      setSuggestionsCollapsed(true);
    }
    if (chatInput) chatInput.value = '';
    userTyping = false;
    setChatBusy(true);
    enterTypingPosture();

    try {
      const result = await requestAssistantReply(question, reqConvId);
      if (disposed || reqConvId !== conversationId || !result) return;
      appendChatMessage('bot', result.reply, result.source || 'faq', result.fallbackReason || null);
      renderSuggestions(result.suggestions);
      setChatBusy(false);
      exitTypingPosture({ happy: result.source !== 'guard' });
      if (chatOpen) chatInput?.focus();
    } catch {
      if (disposed || reqConvId !== conversationId) return;
      const fallback = answerClientFaq(question, routeKey);
      appendChatMessage('bot', fallback.reply, fallback.source, 'api_unavailable');
      renderSuggestions(fallback.suggestions);
      setChatBusy(false);
      exitTypingPosture({ happy: false });
      if (chatOpen) chatInput?.focus();
    }
  }

  function setMode(nextMode, { preserveHappy = false } = {}) {
    clearWalkTimer();
    mode = nextMode;
    host.dataset.mode = mode;

    if (mode === 'welcome') {
      setMinimized(false);
      setMenuOpen(false);
      closeChat({ focusTrigger: false });
      renderBubble('Nabız', WELCOME_MESSAGE);
      triggerBtn.setAttribute('aria-label', 'Nabız karşılama rehberi');
    } else if (mode === 'walking') {
      setMenuOpen(false);
      closeBubble();
      closeChat({ focusTrigger: false });
      triggerBtn.setAttribute('aria-label', 'Nabız dijital asistan menüsü');
    } else {
      triggerBtn.setAttribute('aria-label', 'Nabız dijital asistan menüsü');
    }

    if (!isReducedMotion()) {
      if (!(preserveHappy && activeClipName === 'Happy')) {
        playClip(pickBaseClip(), { fadeSeconds: 0.25, loop: true });
      }
    } else if (clipsByName.has('Idle')) {
      playClip('Idle', { fadeSeconds: 0, loop: true });
    }
    syncRendererSize();
    syncAnimationLoop();
  }

  function setPasswordPrivacy(active) {
    const next = active ? 1 : 0;
    if (passwordCoverTarget === next) return;
    passwordCoverTarget = next;
    if (next) {
      host.dataset.privacy = 'eyes-covered';
    } else {
      delete host.dataset.privacy;
    }
    if (isReducedMotion() && rendererMode === 'webgl') {
      if (armL && armLRestPos && armLRestQuat) {
        armL.position.copy(armLRestPos);
        armL.quaternion.copy(armLRestQuat);
      }
      if (armR && armRRestPos && armRRestQuat) {
        armR.position.copy(armRRestPos);
        armR.quaternion.copy(armRRestQuat);
      }
      applyPasswordEyeCover(PASSWORD_COVER_DURATION);
      renderStaticFrame();
    }
  }

  function playHappy() {
    if (disposed || isReducedMotion() || rendererMode !== 'webgl') return;
    if (clipsByName.has('Happy')) {
      playClip('Happy', { fadeSeconds: 0.2, loop: false, followWith: 'Idle' });
    }
  }

  function transitionToCorner() {
    clearWalkTimer();
    if (isReducedMotion()) {
      closeBubble();
      setMode('corner');
      return;
    }
    setMode('walking', { preserveHappy: true });
    walkTimer = window.setTimeout(() => {
      walkTimer = null;
      if (!disposed && mode === 'walking') {
        setMode('corner', { preserveHappy: true });
      }
    }, WALK_DURATION_MS);
  }

  function setRoute(nextRouteKey) {
    const changed = routeKey !== nextRouteKey;
    routeKey = nextRouteKey;
    if (changed && mode !== 'welcome') {
      closeBubble();
      setMenuOpen(false);
      if (chatOpen) {
        renderSuggestions(getClientSuggestions(routeKey));
      }
    }
  }

  function openCurrentPageGuide() {
    const text = PAGE_GUIDES[routeKey] || PAGE_GUIDES.home;
    renderBubble('Sayfa tanıtımı', text);
    setMenuOpen(false);
  }

  // Event listeners
  function handleDocumentPointerDown() {
    lastInteractionWasKeyboard = false;
  }

  function handleTriggerPointerDown(event) {
    lastInteractionWasKeyboard = false;
    if (dragState || event.isPrimary === false) return;
    if (suppressClickTimer !== null) {
      window.clearTimeout(suppressClickTimer);
      suppressClickTimer = null;
    }
    suppressNextClick = false;
    if (disposed || minimized || mode === 'walking') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      lastTime: performance.now(),
      startOffsetX: posOffsetX,
      startOffsetY: posOffsetY,
      bounds: computeDragBounds(),
      moved: false,
    };
    try { triggerBtn.setPointerCapture(event.pointerId); } catch {}
  }

  function handleTriggerPointerMove(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const totalDx = event.clientX - dragState.startX;
    const totalDy = event.clientY - dragState.startY;
    if (!dragState.moved) {
      if (Math.hypot(totalDx, totalDy) < DRAG_THRESHOLD_PX) return;
      dragState.moved = true;
      suppressNextClick = true;
      clearHoverTimer();
      setMenuOpen(false);
      closeBubble();
      host.classList.add('is-dragging');
    }
    const now = performance.now();
    const dt = Math.max((now - dragState.lastTime) / 1000, 0.004);
    const stepDx = event.clientX - dragState.lastX;
    const stepDy = event.clientY - dragState.lastY;
    dragState.lastX = event.clientX;
    dragState.lastY = event.clientY;
    dragState.lastTime = now;
    lastDragMoveAt = now;

    // Yumusatilmis surukleme hizi (prosedurel egilme fizigine aktarilir)
    const instVx = stepDx / dt;
    const instVy = stepDy / dt;
    dragVelX = dragVelX * 0.55 + instVx * 0.45;
    dragVelY = dragVelY * 0.55 + instVy * 0.45;

    const clamped = clampMascotOffset(dragState.startOffsetX + totalDx, dragState.startOffsetY + totalDy, dragState.bounds);
    posOffsetX = clamped.x;
    posOffsetY = clamped.y;
    scheduleMascotTransform();
  }

  function endTriggerDrag(event) {
    if (!dragState) return;
    if (event && event.pointerId !== undefined && event.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    const pid = dragState.pointerId;
    dragState = null;
    try {
      if (triggerBtn.hasPointerCapture?.(pid)) triggerBtn.releasePointerCapture(pid);
    } catch {}
    host.classList.remove('is-dragging');
    if (wasMoved) {
      applyMascotTransform();
      saveMascotPosition();
      syncPopupAlignment();
      if (suppressClickTimer !== null) window.clearTimeout(suppressClickTimer);
      suppressClickTimer = window.setTimeout(() => {
        suppressClickTimer = null;
        suppressNextClick = false;
      }, 120);
    }
  }

  function handleWindowPointerMove(event) {
    if (disposed || isReducedMotion() || isTouchLike() || minimized || dragState?.moved) return;
    if (event.pointerType === 'touch') return;
    if (!cachedTriggerRect) refreshTriggerRect();
    if (!cachedTriggerRect || !cachedTriggerRect.width || !cachedTriggerRect.height) return;
    const cx = cachedTriggerRect.left + cachedTriggerRect.width / 2;
    const cy = cachedTriggerRect.top + cachedTriggerRect.height / 2;
    const dx = (event.clientX - cx) / Math.max(window.innerWidth * 0.5, 240);
    const dy = (event.clientY - cy) / Math.max(window.innerHeight * 0.5, 240);
    headTargetYaw = Math.max(-MAX_HEAD_YAW, Math.min(MAX_HEAD_YAW, dx * MAX_HEAD_YAW));
    headTargetPitch = Math.max(-MAX_HEAD_PITCH, Math.min(MAX_HEAD_PITCH, dy * MAX_HEAD_PITCH));
  }

  function handleWindowBlur() {
    headTargetYaw = 0;
    headTargetPitch = 0;
  }

  function handleDockPointerEnter(event) {
    if (mode !== 'corner' || minimized || isTouchLike() || dragState?.moved) return;
    if (event.pointerType && event.pointerType !== 'mouse') return;
    clearHoverTimer();
    if (!menuOpen) {
      openedByHoverAt = performance.now();
      setMenuOpen(true);
    }
  }

  function handleDockPointerLeave(event) {
    if (mode !== 'corner' || minimized || isTouchLike()) return;
    if (event.pointerType && event.pointerType !== 'mouse') return;
    clearHoverTimer();
    closeHoverTimer = window.setTimeout(() => {
      if (!dock.contains(document.activeElement)) {
        setMenuOpen(false);
      }
    }, 180);
  }

  function handleDockFocusIn() {
    if (mode !== 'corner' || minimized) return;
    if (suppressFocusOpen || !lastInteractionWasKeyboard) return;
    clearHoverTimer();
    setMenuOpen(true);
  }

  function handleDockFocusOut(event) {
    if (mode !== 'corner' || minimized) return;
    if (dock.contains(event.relatedTarget)) return;
    setMenuOpen(false);
  }

  function handleTriggerClick() {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (mode === 'welcome') {
      if (bubbleOpen) closeBubble();
      else renderBubble('Nabız', WELCOME_MESSAGE);
      return;
    }
    if (mode !== 'corner') return;
    clearHoverTimer();
    if (menuOpen && performance.now() - openedByHoverAt < 400) {
      openedByHoverAt = 0;
      return;
    }
    openedByHoverAt = 0;
    setMenuOpen(!menuOpen);
  }

  function handleMinimizeClick() {
    setMinimized(true, { focusRestore: true });
  }

  function handleRestoreClick() {
    setMinimized(false, { focusTrigger: true });
  }

  function handleBubbleCloseClick() {
    closeBubble();
    focusTriggerQuietly();
  }

  function handleChatCloseClick() {
    closeChat({ focusTrigger: true });
  }

  function handleChatMinimizeClick() {
    closeChat({ focusTrigger: true });
  }

  function handleChatMaximizeClick() {
    setChatMaximized(!chatMaximized);
  }

  function handleSuggestionsToggleClick() {
    setSuggestionsCollapsed(!suggestionsCollapsed);
  }

  function handleChatInput() {
    if (!chatInput || sending) return;
    const hasText = chatInput.value.trim().length > 0;
    if (hasText && !userTyping) {
      userTyping = true;
      enterTypingPosture();
    } else if (!hasText && userTyping) {
      userTyping = false;
      exitTypingPosture({ happy: false });
    }
  }

  function handleChatSubmit(event) {
    event.preventDefault();
    if (!chatInput) return;
    submitQuestion(chatInput.value);
  }

  function handleSuggestionClick(event) {
    const btn = event.target.closest('button[data-suggestion]');
    if (!btn || btn.disabled) return;
    submitQuestion(btn.dataset.suggestion);
  }

  function handleDocumentClick(event) {
    if (mode !== 'corner' || minimized) return;
    if (!host.contains(event.target) && menuOpen) {
      setMenuOpen(false);
    }
  }

  function handlePasswordFocusIn(event) {
    // Yalnizca focus durumu dinlenir; parola degeri asla okunmaz veya saklanmaz.
    if (event.target instanceof HTMLInputElement && event.target.type === 'password') {
      setPasswordPrivacy(true);
    }
  }

  function handlePasswordFocusOut(event) {
    if (event.target instanceof HTMLInputElement && event.target.type === 'password') {
      const next = event.relatedTarget;
      const stillPassword = next instanceof HTMLInputElement && next.type === 'password';
      if (!stillPassword) setPasswordPrivacy(false);
    }
  }

  function handleKeyDown(event) {
    if (event.key === 'Tab' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      lastInteractionWasKeyboard = true;
    }
    if (event.key !== 'Escape') return;
    if (chatOpen || bubbleOpen || menuOpen) {
      event.preventDefault();
      clearHoverTimer();
      const hadFocusInside = host.contains(document.activeElement) || Boolean(chatPanel?.contains(document.activeElement));
      if (chatOpen) closeChat({ focusTrigger: false });
      closeBubble();
      setMenuOpen(false);
      if (!minimized && hadFocusInside) {
        focusTriggerQuietly();
      }
    }
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      stopRenderLoop();
    } else {
      syncAnimationLoop();
    }
  }

  function handleReducedMotionChange() {
    syncAnimationLoop();
  }

  function handlePageHide(event) {
    if (event?.persisted) {
      endChatPointerInteraction();
      stopRenderLoop();
      return;
    }
    dispose();
  }

  function handlePageShow(event) {
    if (!disposed && event?.persisted) {
      syncRendererSize();
      syncAnimationLoop();
    }
  }

  dock.addEventListener('pointerenter', handleDockPointerEnter);
  dock.addEventListener('pointerleave', handleDockPointerLeave);
  dock.addEventListener('focusin', handleDockFocusIn);
  dock.addEventListener('focusout', handleDockFocusOut);
  triggerBtn.addEventListener('pointerdown', handleTriggerPointerDown);
  triggerBtn.addEventListener('pointermove', handleTriggerPointerMove);
  triggerBtn.addEventListener('pointerup', endTriggerDrag);
  triggerBtn.addEventListener('pointercancel', endTriggerDrag);
  triggerBtn.addEventListener('click', handleTriggerClick);
  introBtn.addEventListener('click', openCurrentPageGuide);
  askBtn.addEventListener('click', openChat);
  if (resetPosBtn) resetPosBtn.addEventListener('click', resetPosition);
  minimizeBtn.addEventListener('click', handleMinimizeClick);
  restoreBtn.addEventListener('click', handleRestoreClick);
  bubbleClose.addEventListener('click', handleBubbleCloseClick);
  if (chatClose) chatClose.addEventListener('click', handleChatCloseClick);
  if (chatMinimize) chatMinimize.addEventListener('click', handleChatMinimizeClick);
  if (chatMaximize) chatMaximize.addEventListener('click', handleChatMaximizeClick);
  if (suggestionsToggle) suggestionsToggle.addEventListener('click', handleSuggestionsToggleClick);
  if (chatPanel) {
    chatPanel.addEventListener('pointerdown', handleChatPointerDown);
  }
  if (chatInput) chatInput.addEventListener('input', handleChatInput);
  if (chatForm) chatForm.addEventListener('submit', handleChatSubmit);
  if (chatSuggestions) chatSuggestions.addEventListener('click', handleSuggestionClick);
  document.addEventListener('pointerdown', handleDocumentPointerDown, true);
  document.addEventListener('focusin', handlePasswordFocusIn);
  document.addEventListener('focusout', handlePasswordFocusOut);
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleKeyDown);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  reducedMotionQuery.addEventListener('change', handleReducedMotionChange);
  window.addEventListener('pointermove', handleWindowPointerMove, { passive: true });
  window.addEventListener('pointermove', handleChatPointerMove);
  window.addEventListener('pointerup', handleChatPointerUp);
  window.addEventListener('pointercancel', handleChatPointerUp);
  window.addEventListener('resize', handleWindowResize, { passive: true });
  window.addEventListener('blur', handleWindowBlur);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pageshow', handlePageShow);

  setMode(initialMode);
  loadMascotPosition();
  initWebGL();

  function dispose() {
    if (disposed) return;
    disposed = true;
    endTriggerDrag();
    endChatPointerInteraction();
    clearHoverTimer();
    clearWalkTimer();
    stopRenderLoop();
    if (resizeRafId !== null) { window.cancelAnimationFrame(resizeRafId); resizeRafId = null; }
    if (dragRafId !== null) { window.cancelAnimationFrame(dragRafId); dragRafId = null; }
    if (suppressClickTimer !== null) { window.clearTimeout(suppressClickTimer); suppressClickTimer = null; }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (canvas) canvas.removeEventListener('webglcontextlost', handleContextLost);
    dock.removeEventListener('pointerenter', handleDockPointerEnter);
    dock.removeEventListener('pointerleave', handleDockPointerLeave);
    dock.removeEventListener('focusin', handleDockFocusIn);
    dock.removeEventListener('focusout', handleDockFocusOut);
    triggerBtn.removeEventListener('pointerdown', handleTriggerPointerDown);
    triggerBtn.removeEventListener('pointermove', handleTriggerPointerMove);
    triggerBtn.removeEventListener('pointerup', endTriggerDrag);
    triggerBtn.removeEventListener('pointercancel', endTriggerDrag);
    triggerBtn.removeEventListener('click', handleTriggerClick);
    introBtn.removeEventListener('click', openCurrentPageGuide);
    askBtn.removeEventListener('click', openChat);
    if (resetPosBtn) resetPosBtn.removeEventListener('click', resetPosition);
    minimizeBtn.removeEventListener('click', handleMinimizeClick);
    restoreBtn.removeEventListener('click', handleRestoreClick);
    bubbleClose.removeEventListener('click', handleBubbleCloseClick);
    if (chatClose) chatClose.removeEventListener('click', handleChatCloseClick);
    if (chatMinimize) chatMinimize.removeEventListener('click', handleChatMinimizeClick);
    if (chatMaximize) chatMaximize.removeEventListener('click', handleChatMaximizeClick);
    if (suggestionsToggle) suggestionsToggle.removeEventListener('click', handleSuggestionsToggleClick);
    if (chatPanel) {
      chatPanel.removeEventListener('pointerdown', handleChatPointerDown);
    }
    if (chatInput) chatInput.removeEventListener('input', handleChatInput);
    if (chatForm) chatForm.removeEventListener('submit', handleChatSubmit);
    if (chatSuggestions) chatSuggestions.removeEventListener('click', handleSuggestionClick);
    document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
    document.removeEventListener('focusin', handlePasswordFocusIn);
    document.removeEventListener('focusout', handlePasswordFocusOut);
    document.removeEventListener('click', handleDocumentClick);
    document.removeEventListener('keydown', handleKeyDown);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    reducedMotionQuery.removeEventListener('change', handleReducedMotionChange);
    window.removeEventListener('pointermove', handleWindowPointerMove);
    window.removeEventListener('pointermove', handleChatPointerMove);
    window.removeEventListener('pointerup', handleChatPointerUp);
    window.removeEventListener('pointercancel', handleChatPointerUp);
    window.removeEventListener('resize', handleWindowResize);
    window.removeEventListener('blur', handleWindowBlur);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('pageshow', handlePageShow);

    if (mixer) {
      mixer.removeEventListener('finished', handleMixerFinished);
      mixer.stopAllAction();
      mixer = null;
    }
    disposeObject3D(modelRoot);
    pivotGroup = null;
    modelRoot = null;
    headSwivel = null;
    armL = null;
    armR = null;
    clipsByName.clear();
    activeAction = null;
    activeClipName = null;
    if (renderer) {
      renderer.dispose();
      renderer = null;
    }
    scene = null;
    camera = null;
  }

  return {
    setMode,
    transitionToCorner,
    setRoute,
    openCurrentPageGuide,
    openChat,
    resetConversation,
    resetPosition,
    setPasswordPrivacy,
    playHappy,
    dispose,
    getDebugState() {
      return {
        mode,
        rendererMode,
        loadedClips: Array.from(clipsByName.keys()),
        activeClip: activeClipName,
        minimized,
        menuOpen,
        bubbleOpen,
        chatOpen,
        sending,
        routeKey,
        position: { x: posOffsetX, y: posOffsetY },
        lean: { roll: +leanRoll.toFixed(4), yaw: +leanYaw.toFixed(4), pitch: +leanPitch.toFixed(4) },
        passwordCover: { target: passwordCoverTarget, progress: +passwordCoverProgress.toFixed(3) },
        headCurrent: { yaw: +headCurrentYaw.toFixed(4), pitch: +headCurrentPitch.toFixed(4) },
        headTarget: { yaw: headTargetYaw, pitch: headTargetPitch },
      };
    },
  };
}
