const els = {
  balanceBadge: document.getElementById('balanceBadge'),
  statusText: document.getElementById('statusText'),
  metaText: document.getElementById('metaText'),
  startBtn: document.getElementById('startBtn'),
  stopBtn: document.getElementById('stopBtn'),
  dailyBtn: document.getElementById('dailyBtn'),
  chestBtn: document.getElementById('chestBtn'),
  chestBox: document.getElementById('chestBox'),
  chestLinkText: document.getElementById('chestLinkText'),
  copyChestBtn: document.getElementById('copyChestBtn'),
  autoDaily: document.getElementById('autoDaily'),
  threshold: document.getElementById('threshold'),
  scheduleEnabled: document.getElementById('scheduleEnabled'),
  scheduleTime: document.getElementById('scheduleTime'),
  stopOnValuable: document.getElementById('spinWithoutStop'),
  fastMode: document.getElementById('fastMode'),
  stopOnChest: document.getElementById('stopOnChest'),
  autoNextLive: document.getElementById('autoNextLive'),
  debugMode: document.getElementById('debugMode'),
  vkWatchEnabled: document.getElementById('vkWatchEnabled'),
  vkInterval: document.getElementById('vkInterval'),
  missingPets: document.getElementById('missingPets'),
  vkStatus: document.getElementById('vkStatus'),
  openVkBtn: document.getElementById('openVkBtn'),
  buildDuplicatesBtn: document.getElementById('buildDuplicatesBtn'),
  vkPostText: document.getElementById('vkPostText'),
  sendVkPostBtn: document.getElementById('sendVkPostBtn'),
  historyList: document.getElementById('historyList'),
  clearHistoryBtn: document.getElementById('clearHistoryBtn')
};

function fmtTime(iso) {
  if (!iso) return 'никогда';
  const d = new Date(iso);
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function render(state) {
  const { settings, history = [], lastBalance, lastRunAt, lastDailyClaimDate, lastChestLink, liveStatus, vkStatus, vkPostText, statusText, isRunning } = state;

  els.balanceBadge.textContent = lastBalance !== null && lastBalance !== undefined ? `${lastBalance} 🪙` : '— 🪙';
  els.statusText.textContent = statusText || 'Ожидание';
  els.metaText.textContent = `Последний запуск: ${fmtTime(lastRunAt)} · Ежедневные: ${lastDailyClaimDate || '—'}${liveStatus ? ` · ${liveStatus}` : ''}`;

  if (lastChestLink) {
    els.chestBox.hidden = false;
    els.chestLinkText.textContent = lastChestLink;
  } else {
    els.chestBox.hidden = true;
  }

  els.startBtn.disabled = Boolean(isRunning);
  els.stopBtn.disabled = !isRunning;
  els.chestBtn.disabled = Boolean(isRunning);

  if (document.activeElement !== els.threshold) {
    els.threshold.value = settings.autoSpinThreshold ?? 1000;
  }
  if (document.activeElement !== els.scheduleTime) {
    els.scheduleTime.value = settings.scheduleTime ?? '23:00';
  }
  els.scheduleEnabled.checked = Boolean(settings.scheduleEnabled);
  els.autoDaily.checked = Boolean(settings.autoDaily);
  els.stopOnValuable.checked = settings.spinWithoutStop !== false;
  els.fastMode.checked = Boolean(settings.fastMode);
  els.stopOnChest.checked = settings.stopOnChest !== false;
  els.autoNextLive.checked = settings.autoNextLive !== false;
  els.debugMode.checked = Boolean(settings.debug);
  els.vkWatchEnabled.checked = Boolean(settings.vkWatchEnabled);
  if (document.activeElement !== els.vkInterval) {
    els.vkInterval.value = settings.vkWatchIntervalSec ?? 45;
  }
  if (document.activeElement !== els.missingPets) {
    els.missingPets.value = settings.missingPets ?? '';
  }
  if (document.activeElement !== els.vkPostText) {
    els.vkPostText.value = vkPostText ?? '';
  }
  els.vkStatus.textContent = vkStatus || (settings.vkWatchEnabled ? 'ВК: включено — обнови открытые вкладки ВК (Cmd+R)' : 'ВК: выключено');

  els.historyList.innerHTML = '';
  if (!history.length) {
    const empty = document.createElement('li');
    empty.className = 'history-item';
    empty.textContent = 'Пока пусто — нажми «Крутить сейчас».';
    els.historyList.appendChild(empty);
    return;
  }

  for (const item of history.slice(0, 60)) {
    const li = document.createElement('li');
    li.className = 'history-item' + (item.valuable ? ' valuable' : '') + (item.chest ? ' chest' : '');

    const top = document.createElement('div');
    top.className = 'item-top';
    const deltaStr = item.delta !== null && item.delta !== undefined
      ? (item.delta > 0 ? `+${item.delta}` : `${item.delta}`)
      : '';
    top.innerHTML = `<span>${fmtTime(item.ts)}</span><span>${item.before ?? '?'} → ${item.after ?? '?'} ${deltaStr ? `(${deltaStr})` : ''}</span>`;
    li.appendChild(top);

    const text = document.createElement('div');
    text.textContent = item.prize || '';
    li.appendChild(text);

    if (item.promo) {
      const row = document.createElement('div');
      row.className = 'promo-row';
      const code = document.createElement('span');
      code.className = 'promo-code';
      code.textContent = item.promo;
      const btn = document.createElement('button');
      btn.className = 'copy-btn';
      btn.textContent = 'Копировать';
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(item.promo);
          btn.textContent = 'Скопировано!';
          setTimeout(() => { btn.textContent = 'Копировать'; }, 1200);
        } catch (e) {
          btn.textContent = 'Ошибка';
        }
      });
      row.appendChild(code);
      row.appendChild(btn);
      li.appendChild(row);
    }

    els.historyList.appendChild(li);
  }
}

async function saveSettings() {
  const settings = {
    autoDaily: els.autoDaily.checked,
    autoSpinThreshold: Math.max(10, parseInt(els.threshold.value, 10) || 1000),
    scheduleEnabled: els.scheduleEnabled.checked,
    scheduleTime: els.scheduleTime.value || '23:00',
    spinWithoutStop: els.stopOnValuable.checked,
    fastMode: els.fastMode.checked,
    stopOnChest: els.stopOnChest.checked,
    autoNextLive: els.autoNextLive.checked,
    debug: els.debugMode.checked,
    vkWatchEnabled: els.vkWatchEnabled.checked,
    vkWatchIntervalSec: Math.max(30, parseInt(els.vkInterval.value, 10) || 45),
    missingPets: els.missingPets.value.trim()
  };
  await chrome.storage.local.set({ settings });
}

async function refresh() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (res && res.ok) render(res.data);
}

els.autoDaily.addEventListener('change', saveSettings);
els.threshold.addEventListener('change', saveSettings);
els.scheduleEnabled.addEventListener('change', async () => {
  await saveSettings();
  await chrome.runtime.sendMessage({ type: 'UPDATE_SCHEDULE' });
  refresh();
});
els.scheduleTime.addEventListener('change', async () => {
  await saveSettings();
  await chrome.runtime.sendMessage({ type: 'UPDATE_SCHEDULE' });
  refresh();
});
els.stopOnValuable.addEventListener('change', saveSettings);
els.fastMode.addEventListener('change', saveSettings);
els.stopOnChest.addEventListener('change', saveSettings);
els.autoNextLive.addEventListener('change', saveSettings);
els.debugMode.addEventListener('change', saveSettings);
els.vkWatchEnabled.addEventListener('change', saveSettings);
els.vkInterval.addEventListener('change', saveSettings);
els.missingPets.addEventListener('change', saveSettings);

els.openVkBtn.addEventListener('click', async () => {
  els.openVkBtn.disabled = true;
  els.vkStatus.textContent = 'Открываю 10 групп ВК...';
  try {
    const res = await chrome.runtime.sendMessage({ type: 'OPEN_VK_TOPIC' });
    if (res && res.summary) {
      els.vkStatus.textContent = res.summary;
    }
  } catch (e) {
    els.vkStatus.textContent = `Ошибка открытия ВК: ${e.message}`;
  } finally {
    els.openVkBtn.disabled = false;
  }
  refresh();
});

els.buildDuplicatesBtn.addEventListener('click', async () => {
  els.buildDuplicatesBtn.disabled = true;
  els.vkStatus.textContent = 'Собираю актуальные дубли со страницы /pets...';
  let createdTabId = null;
  try {
    const listRes = await chrome.runtime.sendMessage({ type: 'LIST_DUPLICATES' });
    if (!listRes || !listRes.ok) {
      els.vkStatus.textContent = listRes?.error || 'Не удалось прочитать /pets';
      return;
    }
    if (listRes.created) createdTabId = listRes.tabId;
    const items = listRes.items || [];
    if (!items.length) {
      els.vkStatus.textContent = 'Дублей с кнопкой «Отдать» на /pets не найдено';
      return;
    }

    const lines = ['Отдам дубли (прямые ссылки):'];
    let collected = 0;
    let lastErr = '';
    let prevClip = '';
    try { prevClip = (await navigator.clipboard.readText()).trim(); } catch {}

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      els.vkStatus.textContent = `Копирую ${i + 1}/${items.length}: ${it.name}...`;
      const copyRes = await chrome.runtime.sendMessage({
        type: 'CLICK_DUPLICATE_COPY',
        tabId: listRes.tabId,
        idx: it.idx
      });
      if (!copyRes || !copyRes.ok) {
        lastErr = copyRes?.error || 'ошибка клика';
        continue;
      }

      let url = (copyRes.url || '').trim();
      if (!/^https:\/\/market\.yandex\.ru\/pets\?.*pet_code=/i.test(url)) {
        for (let r = 0; r < 3; r++) {
          try {
            const clip = (await navigator.clipboard.readText()).trim();
            if (/^https:\/\/market\.yandex\.ru\/pets\?.*pet_code=/i.test(clip) && clip !== prevClip) {
              url = clip;
              prevClip = clip;
              break;
            }
          } catch (e) {
            lastErr = `буфер: ${e.message}`;
          }
          await new Promise((res) => setTimeout(res, 200));
        }
      }

      if (/^https:\/\/market\.yandex\.ru\/pets\?.*pet_code=/i.test(url)) {
        lines.push(`• ${it.name}${it.qty ? ` (${it.qty})` : ''}: ${url}`);
        collected += 1;
      }
    }

    if (collected === 0) {
      const msg = `Найдено кнопок: ${items.length}, но ссылки не получены${lastErr ? ` (${lastErr})` : ' (возможно фоновая вкладка блокирует копирование — держи /pets активной или обнови вкладку)'}`;
      els.vkStatus.textContent = msg;
      await chrome.storage.local.set({ vkStatus: msg });
      return;
    }

    const text = lines.join('\n');
    els.vkPostText.value = text;
    await chrome.storage.local.set({
      vkPostText: text,
      vkStatus: `Собрано свежих дублей: ${collected}/${items.length} — можно отправлять!`
    });
    refresh();
  } catch (e) {
    els.vkStatus.textContent = `Ошибка сбора дублей: ${e.message}`;
  } finally {
    if (createdTabId) {
      chrome.runtime.sendMessage({ type: 'CLOSE_TAB', tabId: createdTabId }).catch(() => {});
    }
    els.buildDuplicatesBtn.disabled = false;
  }
});

els.vkPostText.addEventListener('change', async () => {
  await chrome.storage.local.set({ vkPostText: els.vkPostText.value });
});

els.sendVkPostBtn.addEventListener('click', async () => {
  const text = els.vkPostText.value.trim();
  if (!text) {
    els.vkStatus.textContent = 'Сначала вставь текст сообщения';
    return;
  }
  await chrome.storage.local.set({ vkPostText: text });
  els.sendVkPostBtn.disabled = true;
  els.vkStatus.textContent = 'Рассылаю по открытым вкладкам ВК...';
  const res = await chrome.runtime.sendMessage({ type: 'POST_TO_VK_TABS', text });
  els.sendVkPostBtn.disabled = false;
  if (res && res.summary) {
    els.vkStatus.textContent = res.summary;
  } else if (res && res.error) {
    els.vkStatus.textContent = res.error;
  }
  refresh();
});

els.startBtn.addEventListener('click', async () => {
  await saveSettings();
  const res = await chrome.runtime.sendMessage({ type: 'START_SPIN' });
  if (res && !res.ok && res.error) {
    els.statusText.textContent = res.error;
  }
  refresh();
});

els.stopBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_SPIN' });
  refresh();
});

els.dailyBtn.addEventListener('click', async () => {
  await saveSettings();
  els.statusText.textContent = 'Проверяю ежедневные монетки...';
  const res = await chrome.runtime.sendMessage({ type: 'RUN_DAILY' });
  if (res && !res.ok && res.error) {
    els.statusText.textContent = res.error;
  }
  refresh();
});

els.chestBtn.addEventListener('click', async () => {
  els.chestBtn.disabled = true;
  els.statusText.textContent = 'Ищу закрытый сундук в «Призах»...';
  const res = await chrome.runtime.sendMessage({ type: 'GET_CHEST_LINK' });
  els.chestBtn.disabled = false;
  if (!res || !res.ok) {
    els.statusText.textContent = res?.error || 'Не удалось получить ссылку на сундук';
    return;
  }
  try {
    const clip = (await navigator.clipboard.readText()).trim();
    if (/^https:\/\/market\.yandex\.ru\/cc\//i.test(clip)) {
      await chrome.storage.local.set({
        lastChestLink: clip,
        statusText: 'Ссылка на сундук получена и скопирована!'
      });
    } else {
      els.statusText.textContent = 'Ссылка скопирована в буфер — вставь (Cmd+V / Ctrl+V)';
    }
  } catch (e) {
    els.statusText.textContent = 'Ссылка скопирована в буфер — вставь (Cmd+V / Ctrl+V)';
  }
  refresh();
});

els.copyChestBtn.addEventListener('click', async () => {
  const link = els.chestLinkText.textContent.trim();
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    els.copyChestBtn.textContent = 'Скопировано!';
    setTimeout(() => { els.copyChestBtn.textContent = 'Копировать'; }, 1200);
  } catch (e) {
    els.copyChestBtn.textContent = 'Ошибка';
  }
});

els.clearHistoryBtn.addEventListener('click', async () => {
  await chrome.storage.local.set({ history: [] });
  refresh();
});

chrome.storage.onChanged.addListener(() => refresh());
refresh();
