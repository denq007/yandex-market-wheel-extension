(() => {
  const TARGET_POSTS = 10;
  const VIEW_DURATION_MS = 6500;
  const MUTE_POLL_MS = 800;

  let isRunningFeed = false;
  let enabledMute = true;
  let debugMode = false;

  const log = (...args) => {
    if (debugMode) console.log('[YM-Feed]', ...args);
  };

  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isCaptchaPresent() {
    if (/showcaptcha|smartcaptcha|captcha/i.test(location.href)) return true;
    const bodyText = document.body?.innerText || '';
    return /подтвердите, что вы не робот|я не робот|вы не робот/i.test(bodyText);
  }

  function forceMuteAll() {
    if (!enabledMute) return 0;
    let mutedClicks = 0;

    // 1. Все кнопки «Выключить звук» на странице (у 2–3 полосочных постов звук может включаться сам!)
    const muteBtns = document.querySelectorAll('button[aria-label="Выключить звук"]');
    for (const btn of muteBtns) {
      if (btn.offsetParent !== null) {
        try {
          btn.click();
          mutedClicks += 1;
        } catch {}
      }
    }

    // 2. Прямой mute на любых <video>/<audio> элементах
    const media = document.querySelectorAll('video, audio');
    for (const el of media) {
      try {
        if (!el.muted) el.muted = true;
        if (el.volume > 0) el.volume = 0;
      } catch {}
    }

    if (mutedClicks > 0) log(`Выключил звук на ${mutedClicks} кнопках`);
    return mutedClicks;
  }

  function findFeedScroller() {
    const candidates = [...document.querySelectorAll('div, main, section')].filter((el) => {
      const cs = getComputedStyle(el);
      return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 200;
    });
    if (candidates.length > 0) {
      candidates.sort((a, b) => b.scrollHeight - a.scrollHeight);
      return candidates[0];
    }
    return document.scrollingElement || document.documentElement;
  }

  function computeScrollStep(scroller) {
    // По реальному DOM /feed кнопки звука идут с шагом ~649px (clientHeight ~625px)
    const muteBtns = [...document.querySelectorAll('button[aria-label="Выключить звук"], button[aria-label="Включить звук"]')]
      .map((b) => b.getBoundingClientRect().top)
      .sort((a, b) => a - b);
    if (muteBtns.length >= 2) {
      const diff = Math.round(muteBtns[1] - muteBtns[0]);
      if (diff >= 350 && diff <= 1200) return diff;
    }
    return Math.max(450, Math.round((scroller.clientHeight || window.innerHeight) + 24));
  }

  async function saveFeedStatus(statusText, extra = {}) {
    try {
      await chrome.storage.local.set({ feedStatus: statusText, ...extra });
    } catch {}
  }

  function sendNotify(title, message) {
    chrome.runtime.sendMessage({ type: 'NOTIFY', title, message }).catch(() => {});
  }

  async function runFeedWatch() {
    if (isRunningFeed) return;
    isRunningFeed = true;

    const today = todayKey();
    await saveFeedStatus(`Обзоры: начинаю (0/${TARGET_POSTS}, звук выкл.)`, { feedRunRequested: false });

    for (let i = 1; i <= TARGET_POSTS; i++) {
      if (isCaptchaPresent()) {
        await saveFeedStatus(`Обзоры: капча на ${i}/${TARGET_POSTS} — стоп`);
        sendNotify('Обзоры (/feed): капча', 'Обнаружена капча — просмотр остановлен.');
        isRunningFeed = false;
        return;
      }

      forceMuteAll();
      await saveFeedStatus(`Обзоры: смотрю ${i}/${TARGET_POSTS} (звук выкл.)`);

      // Пока смотрим пост, несколько раз проверяем mute (звук может включиться сам при смене полоски!)
      const start = Date.now();
      while (Date.now() - start < VIEW_DURATION_MS) {
        forceMuteAll();
        await sleep(800);
      }

      if (i < TARGET_POSTS) {
        const scroller = findFeedScroller();
        const step = computeScrollStep(scroller);
        log(`Листаю к обзору ${i + 1}/${TARGET_POSTS} (step=${step}px)`);
        if (scroller === document.scrollingElement || scroller === document.documentElement) {
          window.scrollBy({ top: step, behavior: 'smooth' });
        } else {
          scroller.scrollBy({ top: step, behavior: 'smooth' });
        }
        await sleep(1000);
        forceMuteAll();
      }
    }

    await saveFeedStatus(`Обзоры: ${TARGET_POSTS}/${TARGET_POSTS} готово (${today})`, {
      lastFeedDate: today,
      feedRunRequested: false
    });
    sendNotify('Обзоры (/feed): готово!', `Просмотрено ${TARGET_POSTS} постов — проверь +10 монет в заданиях.`);
    isRunningFeed = false;
  }

  async function init() {
    let data = {};
    try {
      data = await chrome.storage.local.get({
        settings: {},
        lastFeedDate: null,
        feedRunRequested: false
      });
    } catch {}

    debugMode = Boolean(data.settings?.debug);
    enabledMute = data.settings?.autoFeedAfterLive !== false;

    // Звук глушим всегда на /feed, пока опция включена
    forceMuteAll();
    setInterval(forceMuteAll, MUTE_POLL_MS);

    const observer = new MutationObserver(() => {
      forceMuteAll();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    const today = todayKey();
    if (data.feedRunRequested && data.lastFeedDate !== today) {
      log('Получен запрос на просмотр 10 обзоров (/feed)');
      setTimeout(runFeedWatch, 2500);
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'START_FEED_WATCH') {
      runFeedWatch();
      sendResponse({ ok: true });
    }
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings?.newValue) {
      debugMode = Boolean(changes.settings.newValue.debug);
      enabledMute = changes.settings.newValue.autoFeedAfterLive !== false;
    }
    if (changes.feedRunRequested?.newValue === true) {
      runFeedWatch();
    }
  });

  init();
})();
