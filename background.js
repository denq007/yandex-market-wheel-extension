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
  stopOnChest: true,
  autoNextLive: true,
  autoFeedAfterLive: true,
  vkWatchEnabled: false,
  vkWatchIntervalSec: 45,
  missingPets: 'Ириска, Пломбир, Дон Педро, Жерар, Дзэнни, Аристарх, Нудлс',
  rarePets: 'Пиксель, Конспирун, Семечка, Ириска, Пломбир, Дон Педро, Жерар, Дзэнни, Аристарх, Нудлс',
  debug: false
};
const DEFAULT_VK_PAGES = [
  'https://vk.ru/topic-189443731_71086804?offset=last',
  'https://vk.ru/topic-189443731_71151304?offset=last',
  'https://vk.ru/4e_3a_qpujibm',
  'https://vk.ru/change_animals',
  'https://vk.ru/zverkiyandex',
  'https://vk.ru/club244056039',
  'https://vk.ru/obmenzverkami',
  'https://vk.ru/club244083132',
  'https://vk.ru/obmen_zveri',
  'https://vk.ru/club240279076'
];
const VERIFY_GAP_MS = 2800;
const verifyQueue = [];
let activeVerify = null; // { item, tabId, vkTabId, timer }
let verifyStoppedByCaptcha = false;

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
    vkStatus: null,
    vkPostText: '',
    rareDuplicates: [],
    statusText: 'Ожидание',
    isRunning: false
  });
  data.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  return data;
}

function notify(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icon128.png'),
    title,
    message
  }, () => {
    void chrome.runtime.lastError;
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
    // Переставляем будильник на следующий день
    await syncScheduledSpinAlarm();
  }
});

async function saveCheckedPet(petCode, record) {
  const { checkedPetCodes = {} } = await chrome.storage.local.get({ checkedPetCodes: {} });
  checkedPetCodes[petCode] = record;
  // Ограничиваем кэш 500 последними записями
  const keys = Object.keys(checkedPetCodes);
  if (keys.length > 500) {
    keys.sort((a, b) => (checkedPetCodes[a].checkedAt || 0) - (checkedPetCodes[b].checkedAt || 0));
    for (const k of keys.slice(0, keys.length - 500)) delete checkedPetCodes[k];
  }
  await chrome.storage.local.set({ checkedPetCodes });
}

function sendBadgeUpdate(vkTabId, petCode, result) {
  if (!vkTabId) return;
  chrome.tabs.sendMessage(vkTabId, { type: 'PET_BADGE_UPDATE', petCode, result }).catch(() => {});
}

async function processNextVerify() {
  if (activeVerify || verifyStoppedByCaptcha || verifyQueue.length === 0) return;
  const entry = verifyQueue.shift();
  const { item, vkTabId } = entry;

  const { checkedPetCodes = {} } = await chrome.storage.local.get({ checkedPetCodes: {} });
  if (checkedPetCodes[item.petCode]) {
    sendBadgeUpdate(vkTabId, item.petCode, checkedPetCodes[item.petCode]);
    setTimeout(processNextVerify, 200);
    return;
  }

  let tab;
  try {
    tab = await chrome.tabs.create({ url: item.url, active: false });
  } catch (e) {
    setTimeout(processNextVerify, VERIFY_GAP_MS);
    return;
  }

  const timer = setTimeout(async () => {
    if (!activeVerify || activeVerify.tabId !== tab.id) return;
    const record = {
      actualPet: null,
      claimedPet: item.claimedPet,
      status: 'unknown',
      mismatch: false,
      checkedAt: Date.now()
    };
    await saveCheckedPet(item.petCode, record);
    sendBadgeUpdate(vkTabId, item.petCode, record);
    chrome.tabs.remove(tab.id).catch(() => {});
    activeVerify = null;
    setTimeout(processNextVerify, VERIFY_GAP_MS);
  }, 15000);

  activeVerify = { item, tabId: tab.id, vkTabId, timer };
}

async function removePetFromMissingList(petName) {
  if (!petName) return;
  const data = await getStorage();
  const target = petName.trim().toLowerCase();
  const list = String(data.settings.missingPets || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  // Учитываем синоним Дзэнни / Дзенни
  const filtered = list.filter((name) => {
    const n = name.toLowerCase();
    if (target === 'дзэнни' && (n === 'дзенни' || n === 'дзэнни')) return false;
    return n !== target;
  });
  if (filtered.length !== list.length) {
    await chrome.storage.local.set({
      settings: { ...data.settings, missingPets: filtered.join(', ') }
    });
  }
}

async function handlePetVerifyResult(msg, senderTabId) {
  if (!activeVerify || activeVerify.item.petCode !== msg.petCode) {
    return { shouldClaim: false };
  }

  const { item, tabId, vkTabId, timer } = activeVerify;
  clearTimeout(timer);
  activeVerify = null;

  const actualPet = msg.actualPet || null;
  const status = msg.status || 'unknown';
  const mismatch = Boolean(actualPet && item.claimedPet && actualPet !== item.claimedPet);
  const record = {
    actualPet,
    claimedPet: item.claimedPet,
    status,
    mismatch,
    checkedAt: Date.now()
  };

  await saveCheckedPet(item.petCode, record);
  sendBadgeUpdate(vkTabId, item.petCode, record);

  const from = item.source ? ` из vk.ru${item.source}` : '';

  if (status === 'captcha') {
    verifyStoppedByCaptcha = true;
    verifyQueue.length = 0;
    chrome.tabs.update(tabId, { active: true }).catch(() => {});
    if (vkTabId) chrome.tabs.sendMessage(vkTabId, { type: 'VK_VERIFY_PAUSED', reason: 'капча на Маркете' }).catch(() => {});
    notify('Капча на Яндекс Маркете!', 'Очередь проверки остановлена — пройди капчу вручную.');
    await chrome.storage.local.set({ vkStatus: 'Маркет: капча — очередь остановлена!' });
    return { shouldClaim: false };
  }

  if (!mismatch && status === 'free' && actualPet === item.claimedPet) {
    // ПОДТВЕРЖДЕНО! Фокусируем вкладку, убираем зверька из списка поиска и шлём уведомление
    await removePetFromMissingList(actualPet);
    chrome.tabs.update(tabId, { active: true }).catch(() => {});
    notify(`✅ Подтверждён ${actualPet}!`, `Настоящая свободная ссылка${from} (убран из поиска)`);
    await chrome.storage.local.set({ vkStatus: `✅ Найден ${actualPet}${from} — убран из поиска!` });
    setTimeout(processNextVerify, VERIFY_GAP_MS);
    return { shouldClaim: true };
  }

  // Не совпал / уже забрали / истёк / уже есть — сразу закрываем фоновую вкладку
  chrome.tabs.remove(tabId).catch(() => {});
  if (mismatch) {
    await chrome.storage.local.set({ vkStatus: `❌ Фейк (${item.claimedPet} → ${actualPet})${from}` });
  } else if (status === 'claimed' || status === 'expired') {
    await chrome.storage.local.set({ vkStatus: `⌛ Забрали: ${actualPet || item.claimedPet}${from}` });
  } else if (status === 'own') {
    await chrome.storage.local.set({ vkStatus: `ℹ️ Уже есть: ${actualPet || item.claimedPet}${from}` });
  }

  setTimeout(processNextVerify, VERIFY_GAP_MS);
  return { shouldClaim: false };
}

async function findOrOpenPetsTab() {
  const tabs = await chrome.tabs.query({ url: 'https://market.yandex.ru/pets*' });
  if (tabs.length > 0) return { tab: tabs[0], created: false };
  const tab = await chrome.tabs.create({ url: 'https://market.yandex.ru/pets', active: false });
  await waitForTabComplete(tab.id, 20000);
  return { tab, created: true };
}

async function sendToPetsTab(tabId, message, allowReload = false) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } catch {
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  if (allowReload) {
    // Если вкладка /pets была открыта до обновления расширения — перезагружаем её сами,
    // чтобы подтянулись свежие pets.js и pets_interceptor.js.
    await chrome.tabs.reload(tabId);
    await waitForTabComplete(tabId, 20000);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return await chrome.tabs.sendMessage(tabId, message);
      } catch {
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }
  return { ok: false, error: 'Не удалось связаться со страницей /pets. Обнови вкладку.' };
}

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
    } else if (msg.type === 'BUILD_DUPLICATES') {
      await chrome.storage.local.set({ vkStatus: 'Собираю актуальные дубли со страницы /pets...' });
      let createdTabId = null;
      try {
        const { tab, created } = await findOrOpenPetsTab();
        if (created) createdTabId = tab.id;
        const listRes = await sendToPetsTab(tab.id, { type: 'LIST_DUPLICATES' }, !created);
        if (!listRes || !listRes.ok) {
          const err = listRes?.error || 'Не удалось прочитать /pets';
          await chrome.storage.local.set({ vkStatus: err });
          sendResponse({ ok: false, error: err });
          return;
        }
        const items = listRes.items || [];
        if (!items.length) {
          const err = 'Дублей с кнопкой «Отдать» на /pets не найдено';
          await chrome.storage.local.set({ vkStatus: err });
          sendResponse({ ok: false, error: err });
          return;
        }

        const storageData = await getStorage();
        const rareSet = new Set(
          String(storageData.settings.rarePets || '')
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
        );
        const lines = ['Отдам дубли (прямые ссылки):'];
        const rareDuplicates = [];
        let collected = 0;
        let lastErr = '';
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          await chrome.storage.local.set({ vkStatus: `Копирую ${i + 1}/${items.length}: ${it.name}...` });
          const copyRes = await sendToPetsTab(tab.id, { type: 'CLICK_DUPLICATE_COPY', idx: it.idx });
          if (!copyRes || !copyRes.ok) {
            lastErr = copyRes?.error || 'ошибка клика';
            continue;
          }
          const url = String(copyRes.url || '').trim();
          if (/^https:\/\/market\.yandex\.ru\/pets\?.*pet_code=/i.test(url)) {
            const isRare = rareSet.has(String(it.name || '').trim().toLowerCase());
            if (isRare) {
              rareDuplicates.push({ name: it.name, qty: it.qty || '', url });
            } else {
              lines.push(`• ${it.name}${it.qty ? ` (${it.qty})` : ''}: ${url}`);
            }
            collected += 1;
          } else {
            lastErr = 'ссылка не перехвачена после клика';
          }
        }

        if (collected === 0) {
          const err = `Найдено кнопок: ${items.length}, но ссылки не перехвачены${lastErr ? ` (${lastErr})` : ' — обнови вкладку /pets (Cmd+R)'}`;
          await chrome.storage.local.set({ vkStatus: err, rareDuplicates: [] });
          sendResponse({ ok: false, error: err });
          return;
        }

        const normalCount = collected - rareDuplicates.length;
        const text = normalCount > 0 ? lines.join('\n') : '';
        let summary;
        if (rareDuplicates.length > 0) {
          const rareNames = rareDuplicates.map((r) => `${r.name}${r.qty ? ` (${r.qty})` : ''}`).join(', ');
          summary = `⚠️ РЕДКИЕ убраны из ВК: ${rareNames} | Обычных: ${normalCount}`;
          notify('⚠️ Редкие дубли!', `НЕ добавлены в ВК: ${rareNames}`);
        } else {
          summary = `Собрано свежих дублей: ${collected}/${items.length} — редких нет, можно отправлять!`;
        }
        await chrome.storage.local.set({ vkPostText: text, vkStatus: summary, rareDuplicates });
        sendResponse({ ok: true, text, collected, normalCount, rareDuplicates, total: items.length, summary });
      } catch (e) {
        const err = `Ошибка сбора дублей: ${e.message}`;
        await chrome.storage.local.set({ vkStatus: err });
        sendResponse({ ok: false, error: err });
      } finally {
        if (createdTabId) chrome.tabs.remove(createdTabId).catch(() => {});
      }
    } else if (msg.type === 'LIST_DUPLICATES') {
      const { tab, created } = await findOrOpenPetsTab();
      const res = await sendToPetsTab(tab.id, { type: 'LIST_DUPLICATES' });
      sendResponse({ ...res, tabId: tab.id, created });
    } else if (msg.type === 'CLICK_DUPLICATE_COPY') {
      const res = await sendToPetsTab(msg.tabId, { type: 'CLICK_DUPLICATE_COPY', idx: msg.idx });
      sendResponse(res);
    } else if (msg.type === 'CLOSE_TAB') {
      if (msg.tabId) chrome.tabs.remove(msg.tabId).catch(() => {});
      sendResponse({ ok: true });
    } else if (msg.type === 'ENQUEUE_PET_VERIFY') {
      verifyStoppedByCaptcha = false;
      const vkTabId = sender?.tab?.id || null;
      const items = Array.isArray(msg.items) ? msg.items : [];
      for (const item of items) {
        if (!item?.petCode || !item?.url) continue;
        const dupInQueue = verifyQueue.some((q) => q.item.petCode === item.petCode);
        const dupActive = activeVerify && activeVerify.item.petCode === item.petCode;
        if (!dupInQueue && !dupActive) {
          verifyQueue.push({ item, vkTabId });
        }
      }
      processNextVerify();
      sendResponse({ ok: true, queued: verifyQueue.length });
    } else if (msg.type === 'PET_VERIFY_RESULT') {
      const res = await handlePetVerifyResult(msg, sender?.tab?.id || null);
      sendResponse(res);
    } else if (msg.type === 'OPEN_PET_LINK') {
      if (msg.url && /^https:\/\/market\.yandex\.ru\/pets\?pet_code=/i.test(msg.url)) {
        await chrome.tabs.create({ url: msg.url, active: true });
        const from = msg.source ? ` из vk.ru${msg.source}` : '';
        notify(`Найден ${msg.name || 'зверёк'}!`, `Открываю ссылку${from}...`);
      }
      sendResponse({ ok: true });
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
    } else if (msg.type === 'OPEN_VK_TOPIC') {
      let opened = 0;
      let existed = 0;
      const errors = [];
      for (const targetUrl of DEFAULT_VK_PAGES) {
        try {
          const base = targetUrl.split('?')[0];
          const baseCom = base.replace('://vk.ru/', '://vk.com/');
          const existing = await chrome.tabs.query({ url: [`${base}*`, `${baseCom}*`] });
          if (existing.length > 0) {
            existed += 1;
          } else {
            await chrome.tabs.create({ url: targetUrl, active: false });
            opened += 1;
            await new Promise((r) => setTimeout(r, 80));
          }
        } catch (e) {
          errors.push(e.message || 'err');
        }
      }
      const summary = `ВК: открыто новых ${opened}, уже было ${existed} (всего ${DEFAULT_VK_PAGES.length})${errors.length ? ` · ошибок: ${errors.length}` : ''}`;
      await chrome.storage.local.set({ vkStatus: summary });
      sendResponse({ ok: true, count: DEFAULT_VK_PAGES.length, opened, existed, errors, summary });
    } else if (msg.type === 'POST_TO_VK_TABS') {
      const text = String(msg.text || '').trim();
      if (!text) {
        sendResponse({ ok: false, error: 'Пустой текст' });
        return;
      }
      const tabs = await chrome.tabs.query({ url: ['https://vk.ru/*', 'https://vk.com/*'] });
      let sent = 0;
      let skipped = 0;
      let stoppedCaptcha = false;
      const details = [];
      for (const tab of tabs) {
        if (!tab.url || !/\/(topic-|4e_3a_qpujibm|club244056039|zverkiyandex|obmenzverkami|club244083132|obmen_zveri|club240279076|change_animals)(\/|$|\?)/i.test(tab.url)) {
          continue;
        }
        const slug = tab.url.replace(/^https:\/\/vk\.(ru|com)\//, '').split('?')[0];
        try {
          const r = await chrome.tabs.sendMessage(tab.id, { type: 'VK_POST_COMMENT', text });
          console.log('[YM-VK-Post]', slug, r);
          if (r && r.reason === 'captcha') {
            stoppedCaptcha = true;
            details.push(`${slug}: капча`);
            notify('Рассылка ВК: капча!', `Остановлено на ${slug}`);
            break;
          }
          if (r && r.ok) {
            sent += 1;
            details.push(`${slug}: OK (${r.via || 'send'})`);
          } else {
            skipped += 1;
            details.push(`${slug}: ${r?.reason || 'skip'}`);
          }
        } catch (e) {
          skipped += 1;
          const shortErr = /receiving end does not exist/i.test(e.message) ? 'обнови вкладку' : e.message.slice(0, 35);
          console.log('[YM-VK-Post]', slug, 'ERR:', e.message);
          details.push(`${slug}: ${shortErr}`);
        }
        await new Promise((r) => setTimeout(r, 3500));
      }
      if (details.length === 0) {
        details.push('нет открытых отслеживаемых вкладок ВК');
      }
      const summary = stoppedCaptcha
        ? `Капча! OK: ${sent}, пропуск: ${skipped} | ${details.join('; ')}`
        : `OK: ${sent}, пропуск: ${skipped} | ${details.join('; ')}`;
      await chrome.storage.local.set({ vkStatus: summary });
      sendResponse({ ok: true, sent, skipped, stoppedCaptcha, summary, details });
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
