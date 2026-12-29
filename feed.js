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

  async function saveFeedStatus(statusText, extra = {}) {
    try {
      await chrome.storage.local.set({ feedStatus: statusText, ...extra });
    } catch {}
  }

  function sendNotify(title, message) {
    chrome.runtime.sendMessage({ type: 'NOTIFY', title, message }).catch(() => {});
  }

  function getProgressBarRows() {
    const scroller = findFeedScroller();
    const sr = scroller === document.scrollingElement || scroller === document.documentElement
      ? { top: 0, bottom: window.innerHeight }
      : scroller.getBoundingClientRect();
    const rows = new Map();

    for (const el of document.querySelectorAll('div[style*="scaleX"], span[style*="scaleX"]')) {
      const r = el.getBoundingClientRect();
      if (r.height < 2 || r.height > 10) continue;
      if (r.bottom < sr.top - 10 || r.top > sr.bottom + 10) continue;
      const m = (el.getAttribute('style') || '').match(/scaleX\(\s*([0-9.]+)\s*\)/i);
      if (!m) continue;
      const key = Math.round(r.top / 16);
      if (!rows.has(key)) rows.set(key, { top: r.top, values: [] });
      rows.get(key).values.push(parseFloat(m[1]));
    }

    return [...rows.values()].sort((a, b) => a.top - b.top);
  }

  function computeScrollStep(scroller) {
    // Точный шаг между соседними постами по реальным полоскам scaleX (напр. -565, 84, 733, 1382 -> ~649px)
    const tops = [...document.querySelectorAll('div[style*="scaleX"], span[style*="scaleX"]')]
      .map((el) => el.getBoundingClientRect().top)
      .sort((a, b) => a - b);
    const uniqueTops = [];
    for (const t of tops) {
      if (uniqueTops.length === 0 || t - uniqueTops[uniqueTops.length - 1] > 100) {
        uniqueTops.push(t);
      }
    }
    if (uniqueTops.length >= 2) {
      const diffs = [];
      for (let i = 1; i < uniqueTops.length; i++) {
        const d = Math.round(uniqueTops[i] - uniqueTops[i - 1]);
        if (d >= 350 && d <= 1200) diffs.push(d);
      }
      if (diffs.length > 0) return diffs[0];
    }
    return Math.max(450, Math.round((scroller.clientHeight || window.innerHeight) + 24));
  }

  async function waitForCurrentPostFinish(postIdx) {
    const start = Date.now();
    let maxSeen = 0;
    let sawBars = false;
    let lastBarCount = 0;
    let lastSnapshot = '';

    while (Date.now() - start < MAX_POST_WAIT_MS) {
      if (isCaptchaPresent()) return 'captcha';
      forceMuteAll();

      const rows = getProgressBarRows();
      const elapsed = Date.now() - start;

      if (rows.length > 0) {
        sawBars = true;
        // Берём СТРОГО один активный пост (нижний видимый ряд в пределах скроллера —
        // если сверху торчит старый застывший пост на top=84, он не мешает!)
        const activeRow = rows[rows.length - 1];
        const bars = activeRow.values;
        lastBarCount = bars.length;
        const avg = bars.reduce((a, b) => a + b, 0) / bars.length;
        const allFull = bars.every((v) => v >= 0.96);
        const lastVal = bars[bars.length - 1];
        const snap = bars.map((v) => v.toFixed(3)).join(',');

        if (elapsed >= MIN_VIEW_MS) {
          // 1) Все полоски (1, 2 или 3) этого поста дошли до конца
          if (allFull) {
            log(`Пост ${postIdx}: все полоски дошли до конца (${bars.length})`);
            await sleep(400);
            return 'done';
          }
          // 2) Единственная полоска этого поста дошла >= 0.97
          if (bars.length === 1 && lastVal >= 0.97) {
            log(`Пост ${postIdx}: полоска дошла до ${lastVal.toFixed(2)}`);
            await sleep(400);
            return 'done';
          }
          // 3) Видео зациклилось (было >= 0.70 и сбросилось <= 0.15)
          if (maxSeen >= 0.70 && avg <= 0.15) {
            log(`Пост ${postIdx}: видео закончилось и пошло по кругу`);
            return 'looped';
          }
        }

        if (snap !== lastSnapshot) {
          lastSnapshot = snap;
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
