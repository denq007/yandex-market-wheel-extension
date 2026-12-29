const els = {
  balanceBadge: document.getElementById('balanceBadge'),
  statusText: document.getElementById('statusText'),
  metaText: document.getElementById('metaText'),
  startBtn: document.getElementById('startBtn'),
  stopBtn: document.getElementById('stopBtn'),
  dailyBtn: document.getElementById('dailyBtn'),
  chestBtn: document.getElementById('chestBtn'),
  feedBtn: document.getElementById('feedBtn'),
  chestBox: document.getElementById('chestBox'),
  chestLinkText: document.getElementById('chestLinkText'),
  copyChestBtn: document.getElementById('copyChestBtn'),
  autoDaily: document.getElementById('autoDaily'),
  threshold: document.getElementById('threshold'),
  scheduleEnabled: document.getElementById('scheduleEnabled'),
  scheduleTime: document.getElementById('scheduleTime'),
  stopOnValuable: document.getElementById('spinWithoutStop'),
  fastMode: document.getElementById('fastMode'),
  autoFeedAfterLive: document.getElementById('autoFeedAfterLive'),
  debugMode: document.getElementById('debugMode'),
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
  const { settings, history = [], lastBalance, lastRunAt, lastDailyClaimDate, lastChestLink, liveStatus, feedStatus, statusText, isRunning } = state;

  els.balanceBadge.textContent = lastBalance !== null && lastBalance !== undefined ? `${lastBalance} 🪙` : '— 🪙';
  els.statusText.textContent = statusText || 'Ожидание';
  els.metaText.textContent = `Последний запуск: ${fmtTime(lastRunAt)} · Ежедневные: ${lastDailyClaimDate || '—'}${liveStatus ? ` · ${liveStatus}` : ''}${feedStatus ? ` · ${feedStatus}` : ''}`;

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
  els.autoFeedAfterLive.checked = settings.autoFeedAfterLive !== false;
  els.debugMode.checked = Boolean(settings.debug);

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
    autoFeedAfterLive: els.autoFeedAfterLive.checked,
    debug: els.debugMode.checked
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
els.autoFeedAfterLive.addEventListener('change', saveSettings);
els.debugMode.addEventListener('change', saveSettings);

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

els.feedBtn.addEventListener('click', async () => {
  els.feedBtn.disabled = true;
  try {
    await chrome.runtime.sendMessage({ type: 'START_FEED_NOW' });
    refresh();
  } finally {
    els.feedBtn.disabled = false;
  }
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
