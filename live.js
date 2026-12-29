(() => {
  const CHECK_INTERVAL_MS = 5000;
  const STALL_LIMIT_SEC = 35;
  const NO_VIDEO_LIMIT_SEC = 30;
  const SWITCH_COOLDOWN_MS = 12000;
  const DAILY_LIVE_MAX = 250;
  const LIVE_INDEX_URL = 'https://market.yandex.ru/live?pip=false&page=ENTRY_PAGE_WHEEL';

  let enabled = true;
  let debugMode = false;
  let lastVideoTime = null;
  let lastProgressAt = Date.now();
  let lastSwitchAt = 0;
  let lastStreamId = null;
  let maxNotifiedDate = null;
  let lastSavedCoins = null;
  let timerId = null;

  const log = (...args) => {
    if (debugMode) console.log('[YM-Live]', ...args);
  };

  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getStreamId() {
    try {
      return new URL(location.href).searchParams.get('id') || location.href;
    } catch {
      return location.href;
    }
  }

  function isCaptchaPresent() {
    if (/showcaptcha|smartcaptcha|captcha/i.test(location.href)) return true;
    const bodyText = document.body?.innerText || '';
    return /подтвердите, что вы не робот|я не робот|вы не робот/i.test(bodyText);
  }

  function isMaxCoinsReached(liveCoins) {
    if (liveCoins !== null && liveCoins >= DAILY_LIVE_MAX) return true;
    const bodyText = document.body?.innerText || '';
    return /у вас максимум монеток на сегодня|ждем вас завтра за новыми|ждём вас завтра за новыми/i.test(bodyText);
  }

  function isStreamEndedTextPresent() {
    const overlays = [...document.querySelectorAll('div, span, h1, h2, h3, p')].filter((el) => {
      if (el.children.length > 1) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const txt = (el.textContent || '').trim();
      if (txt.length > 100) return false;
      return /(эфир|трансляция|стрим)\s+(заверш|оконч)|прямой эфир законч|трансляция прервал/i.test(txt);
    });
    return overlays.length > 0;
  }

  function getActiveVideo() {
    const videos = [...document.querySelectorAll('video')];
    if (!videos.length) return null;
    const vh = window.innerHeight;
    let best = null;
    let bestScore = -1;
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width < 100 || r.height < 100) continue;
      const visH = Math.max(0, Math.min(vh, r.bottom) - Math.max(0, r.top));
      if (visH > bestScore) {
        bestScore = visH;
        best = v;
      }
    }
    return best || videos[0];
  }

  function getLiveCoinsCount() {
    const btn = document.querySelector('button[aria-label="Монетки за просмотр"]');
    if (!btn) return null;
    const m = (btn.innerText || '').match(/\d+/);
    return m ? parseInt(m[0], 10) : null;
  }

  async function saveLiveStatus(statusText, extra = {}) {
    try {
      await chrome.storage.local.set({ liveStatus: statusText, ...extra });
    } catch {}
  }

  function sendNotify(title, message) {
    chrome.runtime.sendMessage({ type: 'NOTIFY', title, message }).catch(() => {});
  }

  async function switchToNextStream(reason) {
    const now = Date.now();
    if (now - lastSwitchAt < SWITCH_COOLDOWN_MS) return;
    lastSwitchAt = now;
    const prevId = getStreamId();
    log(`Переключаю эфир (причина: ${reason})...`);
    await saveLiveStatus(`Эфир завершён (${reason}) — ищу новый...`);

    const nextBtn = document.querySelector('button[aria-label="Следующий эфир"]');
    if (nextBtn && !nextBtn.disabled && nextBtn.getBoundingClientRect().height > 0) {
      nextBtn.click();
      setTimeout(async () => {
        const newId = getStreamId();
        const v = getActiveVideo();
        const stillSame = newId === prevId;
        const stillDead = !v || v.ended || isStreamEndedTextPresent();
        if (stillSame && stillDead) {
          log('Кнопка «Следующий эфир» не помогла — перезагружаю на свежий эфир');
          await saveLiveStatus('Перезагружаю страницу для нового эфира...');
          location.href = LIVE_INDEX_URL;
        } else {
          lastProgressAt = Date.now();
          lastVideoTime = v ? v.currentTime : null;
          lastStreamId = newId;
          await saveLiveStatus(`Смотрю новый эфир (${newId.slice(0, 8)})`);
        }
      }, 5000);
    } else {
      log('Нет кнопки «Следующий эфир» — перезагружаю на список эфиров');
      await saveLiveStatus('Нет следующего эфира — обновляю страницу...');
      location.href = LIVE_INDEX_URL;
    }
  }

  async function loadSettings() {
    try {
      const data = await chrome.storage.local.get({ settings: {}, liveMaxReachedDate: null });
      enabled = data.settings?.autoNextLive !== false;
      debugMode = Boolean(data.settings?.debug);
      maxNotifiedDate = data.liveMaxReachedDate || null;
    } catch {}
  }

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings?.newValue) {
      enabled = changes.settings.newValue.autoNextLive !== false;
      debugMode = Boolean(changes.settings.newValue.debug);
      log('Настройки обновлены:', { enabled, debugMode });
    }
  });

  async function tick() {
    if (!enabled) return;
    if (isCaptchaPresent()) {
      await saveLiveStatus('Эфир: капча — остановил автопереключение');
      return;
    }

    const curId = getStreamId();
    if (lastStreamId !== curId) {
      lastStreamId = curId;
      lastVideoTime = null;
      lastProgressAt = Date.now();
    }

    const liveCoins = getLiveCoinsCount();
    const today = todayKey();

    // Если уже набран суточный максимум 250 монет — НЕ обновляем, НЕ пишем в storage и полностью останавливаем таймер!
    if (isMaxCoinsReached(liveCoins)) {
      const label = liveCoins !== null ? liveCoins : DAILY_LIVE_MAX;
      if (maxNotifiedDate !== today) {
        maxNotifiedDate = today;
        await saveLiveStatus(`Максимум за эфир на сегодня (${label} 🪙) — не обновляю`, {
          lastLiveCoins: label,
          liveMaxReachedDate: today
        });
        sendNotify('Эфир: максимум на сегодня', `Собрано ${label} монет за просмотр. Автопереключение остановлено до завтра.`);
        chrome.runtime.sendMessage({ type: 'OPEN_FEED_IF_NEEDED' }).catch(() => {});
      }
      if (timerId) {
        clearInterval(timerId);
        timerId = null;
      }
      log('Достигнут суточный максимум за эфир — таймер остановлен:', label);
      return;
    }

    if (liveCoins !== null && liveCoins !== lastSavedCoins) {
      lastSavedCoins = liveCoins;
      await saveLiveStatus(`Эфир идёт · монеток: ${liveCoins}/${DAILY_LIVE_MAX}`, { lastLiveCoins: liveCoins });
    }

    // 1. Текст окончания трансляции
    if (isStreamEndedTextPresent()) {
      await switchToNextStream('текст завершения');
      return;
    }

    // 2. Анализ видеопотока
    const video = getActiveVideo();
    if (!video) {
      if ((Date.now() - lastProgressAt) / 1000 >= NO_VIDEO_LIMIT_SEC) {
        await switchToNextStream('нет видео');
      }
      return;
    }

    if (video.ended) {
      await switchToNextStream('видео закончилось');
      return;
    }

    const curTime = video.currentTime;
    if (lastVideoTime === null || Math.abs(curTime - lastVideoTime) > 0.25) {
      lastVideoTime = curTime;
      lastProgressAt = Date.now();
      return;
    }

    const stalledSec = (Date.now() - lastProgressAt) / 1000;
    if (stalledSec >= STALL_LIMIT_SEC) {
      await switchToNextStream(`поток завис ${Math.round(stalledSec)}с`);
    }
  }

  (async () => {
    await loadSettings();
    lastStreamId = getStreamId();
    log('Запущен мониторинг эфира:', lastStreamId, { enabled });
    if (maxNotifiedDate === todayKey()) {
      log('Сегодня уже набран максимум 250 монет — мониторинг не запускаю');
      return;
    }
    timerId = setInterval(tick, CHECK_INTERVAL_MS);
  })();
})();
