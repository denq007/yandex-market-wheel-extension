const WHEEL_URL = 'https://market.yandex.ru/kolesoprizov?track=menu&source=unknown';
const ALARM_NAME = 'ym_wheel_daily_check';
const SCHEDULE_ALARM_NAME = 'ym_wheel_scheduled_spin';

const DEFAULT_SETTINGS = {
  autoDaily: true,
  autoSpinThreshold: 1000,
  scheduleEnabled: false,
  scheduleTime: '23:00',
  spinWithoutStop: true,
  fastMode: false,
  autoFeedAfterLive: true,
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
    feedStatus: null,
    lastFeedDate: null,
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

async function syncScheduledSpinAlarm() {
  const data = await getStorage();
  await chrome.alarms.clear(SCHEDULE_ALARM_NAME);
  if (!data.settings.scheduleEnabled) return null;

  const match = String(data.settings.scheduleTime || '23:00').match(/^(\d{1,2}):(\d{2})$/);
  const hh = match ? Math.min(23, Math.max(0, parseInt(match[1], 10))) : 23;
  const mm = match ? Math.min(59, Math.max(0, parseInt(match[2], 10))) : 0;

  const now = new Date();
  const next = new Date(now);
  next.setHours(hh, mm, 0, 0);
  if (next.getTime() <= now.getTime() + 1000) {
    next.setDate(next.getDate() + 1);
  }

  chrome.alarms.create(SCHEDULE_ALARM_NAME, { when: next.getTime() });
  const label = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  await chrome.storage.local.set({
    statusText: `Запланирован старт на ${label} (${next.toLocaleDateString('ru-RU')})`
  });
  return { when: next.getTime(), label };
}

async function ensureAlarm() {
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (!existing) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 30 });
  }
  await syncScheduledSpinAlarm();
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
  } else if (alarm.name === SCHEDULE_ALARM_NAME) {
    const data = await getStorage();
    if (!data.settings.scheduleEnabled) return;
    notify('Колесо призов: старт по расписанию', `Запускаю прокрутку (${data.settings.scheduleTime || '23:00'})`);
    await sendToWheelTab({ type: 'START_SPIN', settings: data.settings }, true);
    await syncScheduledSpinAlarm();
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === 'START_SPIN') {
      const data = await getStorage();
      if (data.settings.fastMode) {
        await chrome.storage.local.set({ isRunning: true, fastSpinsDone: 0 });
      }
      const res = await sendToWheelTab({ type: 'START_SPIN', settings: data.settings }, true);
      sendResponse(res);
    } else if (msg.type === 'STOP_SPIN') {
      const res = await sendToWheelTab({ type: 'STOP_SPIN' }, false);
      await chrome.storage.local.set({ isRunning: false, statusText: 'Остановлено пользователем' });
      sendResponse(res);
    } else if (msg.type === 'RUN_DAILY') {
      const res = await runDailyFlowIfNeeded(true);
      sendResponse(res);
    } else if (msg.type === 'UPDATE_SCHEDULE') {
      const info = await syncScheduledSpinAlarm();
      sendResponse({ ok: true, info });
    } else if (msg.type === 'GET_CHEST_LINK') {
      const res = await sendToWheelTab({ type: 'GET_CHEST_LINK' }, true);
      sendResponse(res);
    } else if (msg.type === 'MUTE_CURRENT_TAB') {
      if (sender?.tab?.id) {
        await chrome.tabs.update(sender.tab.id, { muted: true }).catch(() => {});
      }
      sendResponse({ ok: true });
    } else if (msg.type === 'OPEN_FEED_IF_NEEDED') {
      const data = await getStorage();
      const today = todayKey();
      if (data.settings.autoFeedAfterLive === false || data.lastFeedDate === today) {
        sendResponse({ ok: false, skipped: true });
        return;
      }
      await chrome.storage.local.set({ feedRunRequested: true, feedStatus: 'Обзоры: открываю /feed...' });
      const tabs = await chrome.tabs.query({ url: 'https://market.yandex.ru/feed*' });
      if (tabs.length > 0) {
        await chrome.tabs.update(tabs[0].id, { active: false, muted: true });
        chrome.tabs.sendMessage(tabs[0].id, { type: 'START_FEED_WATCH' }).catch(() => {});
      } else {
        const feedTab = await chrome.tabs.create({ url: 'https://market.yandex.ru/feed', active: false });
        await chrome.tabs.update(feedTab.id, { muted: true }).catch(() => {});
      }
      sendResponse({ ok: true });
    } else if (msg.type === 'START_FEED_NOW') {
      await chrome.storage.local.set({
        feedRunRequested: true,
        lastFeedDate: null,
        feedStatus: 'Обзоры: запускаю просмотр 10 постов...'
      });
      const tabs = await chrome.tabs.query({ url: 'https://market.yandex.ru/feed*' });
      if (tabs.length > 0) {
        await chrome.tabs.update(tabs[0].id, { active: true, muted: true });
        try {
          await chrome.tabs.sendMessage(tabs[0].id, { type: 'START_FEED_WATCH' });
        } catch {
          await chrome.tabs.reload(tabs[0].id);
        }
      } else {
        const feedTab = await chrome.tabs.create({ url: 'https://market.yandex.ru/feed', active: true });
        await chrome.tabs.update(feedTab.id, { muted: true }).catch(() => {});
      }
      sendResponse({ ok: true });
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
