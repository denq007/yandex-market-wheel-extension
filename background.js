const WHEEL_URL = 'https://market.yandex.ru/kolesoprizov?track=menu&source=unknown';
const ALARM_NAME = 'ym_wheel_daily_check';

const DEFAULT_SETTINGS = {
  autoDaily: true,
  autoSpinThreshold: 1000,
  spinWithoutStop: true,
  autoNextLive: true,
  debug: false
};

function todayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function getStorage() {
  const data = await chrome.storage.local.get({
    settings: DEFAULT_SETTINGS,
    history: [],
    lastDailyClaimDate: null,
    lastBalance: null,
    lastRunAt: null,
    lastChestLink: null,
    liveStatus: null,
    statusText: 'Ожидание',
    isRunning: false
  });
  data.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  return data;
}

function notify(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/j0sAAAAASUVORK5CYII=',
    title,
    message
  });
}

async function findOrOpenWheelTab(activate = false) {
  const tabs = await chrome.tabs.query({ url: 'https://market.yandex.ru/kolesoprizov*' });
  if (tabs.length > 0) {
    const tab = tabs[0];
    if (activate) {
      await chrome.tabs.update(tab.id, { active: true });
    }
    return tab;
  }
  const tab = await chrome.tabs.create({ url: WHEEL_URL, active: activate });
  await waitForTabComplete(tab.id, 25000);
  return tab;
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      setTimeout(resolve, 2500);
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function sendToWheelTab(message, activate = false) {
  const tab = await findOrOpenWheelTab(activate);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await chrome.tabs.sendMessage(tab.id, message);
    } catch (e) {
      await new Promise((r) => setTimeout(r, 1200));
    }
  }
  return { ok: false, error: 'Не удалось связаться со страницей колеса. Обнови вкладку Яндекс Маркета.' };
}

async function runDailyFlowIfNeeded(force = false) {
  const data = await getStorage();
  if (!force && !data.settings.autoDaily) return { ok: false, skipped: 'autoDaily_off' };
  if (!force && data.lastDailyClaimDate === todayKey()) return { ok: false, skipped: 'already_done_today' };

  await chrome.storage.local.set({ statusText: 'Проверка ежедневных монеток...' });
  const res = await sendToWheelTab({
    type: 'RUN_DAILY_AND_MAYBE_SPIN',
    settings: data.settings
  }, false);

  if (res && res.claimedDaily) {
    await chrome.storage.local.set({ lastDailyClaimDate: todayKey() });
  }
  return res;
}

async function ensureAlarm() {
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (!existing) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureAlarm();
  const data = await getStorage();
  await chrome.storage.local.set({ settings: data.settings });
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
  await runDailyFlowIfNeeded(false);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await runDailyFlowIfNeeded(false);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === 'START_SPIN') {
      const data = await getStorage();
      const res = await sendToWheelTab({ type: 'START_SPIN', settings: data.settings }, true);
      sendResponse(res);
    } else if (msg.type === 'STOP_SPIN') {
      const res = await sendToWheelTab({ type: 'STOP_SPIN' }, false);
      await chrome.storage.local.set({ isRunning: false, statusText: 'Остановлено пользователем' });
      sendResponse(res);
    } else if (msg.type === 'RUN_DAILY') {
      const res = await runDailyFlowIfNeeded(true);
      sendResponse(res);
    } else if (msg.type === 'GET_CHEST_LINK') {
      const res = await sendToWheelTab({ type: 'GET_CHEST_LINK' }, true);
      sendResponse(res);
    } else if (msg.type === 'NOTIFY') {
      notify(msg.title || 'Колесо призов', msg.message || '');
      sendResponse({ ok: true });
    } else if (msg.type === 'GET_STATE') {
      const data = await getStorage();
      sendResponse({ ok: true, data });
    }
  })();
  return true;
});
