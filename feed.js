(() => {
  const TARGET_POSTS = 10;
  const MIN_VIEW_MS = 3500;
  const MAX_POST_WAIT_MS = 65000;
  const MUTE_POLL_MS = 600;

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

  function getVisibleProgressBars() {
    const vh = window.innerHeight;
    const bars = [];
    for (const el of document.querySelectorAll('div[style*="scaleX"], span[style*="scaleX"]')) {
      const r = el.getBoundingClientRect();
      if (r.top < 80 || r.bottom > vh || r.height < 2 || r.height > 10) continue;
      const m = (el.getAttribute('style') || '').match(/scaleX\(\s*([0-9.]+)\s*\)/i);
      if (!m) continue;
      bars.push(parseFloat(m[1]));
    }
    return bars;
  }

  async function waitForCurrentPostFinish(postIdx) {
    const start = Date.now();
    let maxSeen = 0;
    let sawBars = false;
    let lastBarCount = 0;

    while (Date.now() - start < MAX_POST_WAIT_MS) {
      if (isCaptchaPresent()) return 'captcha';
      forceMuteAll();

      const bars = getVisibleProgressBars();
      const elapsed = Date.now() - start;

      if (bars.length > 0) {
        sawBars = true;
        lastBarCount = bars.length;
        const avg = bars.reduce((a, b) => a + b, 0) / bars.length;
        const allFull = bars.every((v) => v >= 0.97);
        const lastVal = bars[bars.length - 1];

        if (elapsed >= MIN_VIEW_MS) {
          // 1) Все полоски (1, 2 или 3) дошли до конца
          if (allFull) {
            log(`Пост ${postIdx}: все полоски дошли до конца (${bars.length})`);
            await sleep(400);
            return 'done';
          }
          // 2) Одиночное/финальное видео дошло >= 0.98
          if (bars.length === 1 && lastVal >= 0.98) {
            log(`Пост ${postIdx}: полоска дошла до ${lastVal.toFixed(2)}`);
            await sleep(400);
            return 'done';
          }
          // 3) Пост зациклился (средний прогресс был >= 0.80 и резко сбросился <= 0.15)
          if (maxSeen >= 0.80 && avg <= 0.15) {
            log(`Пост ${postIdx}: видео закончилось и пошло по кругу`);
            return 'looped';
          }
        }
        if (avg > maxSeen) maxSeen = avg;
      } else if (!sawBars && elapsed >= 12000) {
        // Пост без видео/полосок (статичное фото)
        log(`Пост ${postIdx}: без полосок прогресса — перехожу дальше`);
        return 'no_bars';
      }

      await saveFeedStatus(
        `Обзоры: ${postIdx}/${TARGET_POSTS} · ${sawBars ? `жду досмотра (${Math.round(maxSeen * 100)}%, полосок: ${lastBarCount})` : 'загрузка...'} · звук выкл.`
      );
      await sleep(500);
    }

    log(`Пост ${postIdx}: таймаут ${MAX_POST_WAIT_MS / 1000}с — перехожу дальше`);
    return 'timeout';
  }

  async function runFeedWatch() {
    if (isRunningFeed) return;
    isRunningFeed = true;

    const today = todayKey();
    await saveFeedStatus(`Обзоры: начинаю (0/${TARGET_POSTS}, звук выкл.)`, { feedRunRequested: false });

    for (let i = 1; i <= TARGET_POSTS; i++) {
      forceMuteAll();
      const reason = await waitForCurrentPostFinish(i);
      if (reason === 'captcha') {
        await saveFeedStatus(`Обзоры: капча на ${i}/${TARGET_POSTS} — стоп`);
        sendNotify('Обзоры (/feed): капча', 'Обнаружена капча — просмотр остановлен.');
        isRunningFeed = false;
        return;
      }

      if (i < TARGET_POSTS) {
        const scroller = findFeedScroller();
        const step = computeScrollStep(scroller);
        log(`Листаю к обзору ${i + 1}/${TARGET_POSTS} (step=${step}px, причина=${reason})`);
        if (scroller === document.scrollingElement || scroller === document.documentElement) {
          window.scrollBy({ top: step, behavior: 'auto' });
        } else {
          scroller.scrollTop += step;
        }
        await sleep(700);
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

    // Звук глушим всегда на /feed, пока опция включена (в т.ч. на уровне вкладки Chrome)
    if (enabledMute) {
      chrome.runtime.sendMessage({ type: 'MUTE_CURRENT_TAB' }).catch(() => {});
    }
    forceMuteAll();
    setInterval(forceMuteAll, MUTE_POLL_MS);

    const observer = new MutationObserver(() => {
      forceMuteAll();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    const today = todayKey();
    const shouldAutoRun = (data.feedRunRequested || enabledMute) && data.lastFeedDate !== today;
    if (shouldAutoRun) {
      log('Автозапуск просмотра 10 обзоров (/feed)');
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
