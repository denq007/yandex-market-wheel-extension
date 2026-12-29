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
  stopOnChest: document.getElementById('stopOnChest'),
  autoNextLive: document.getElementById('autoNextLive'),
  autoFeedAfterLive: document.getElementById('autoFeedAfterLive'),
  debugMode: document.getElementById('debugMode'),
  vkWatchEnabled: document.getElementById('vkWatchEnabled'),
  vkInterval: document.getElementById('vkInterval'),
  missingPets: document.getElementById('missingPets'),
  rarePets: document.getElementById('rarePets'),
  rareBox: document.getElementById('rareBox'),
  rareList: document.getElementById('rareList'),
  copyAllRareBtn: document.getElementById('copyAllRareBtn'),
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
  const { settings, history = [], lastBalance, lastRunAt, lastDailyClaimDate, lastChestLink, liveStatus, feedStatus, vkStatus, vkPostText, rareDuplicates = [], statusText, isRunning } = state;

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
  els.stopOnChest.checked = settings.stopOnChest !== false;
  els.autoNextLive.checked = settings.autoNextLive !== false;
  els.autoFeedAfterLive.checked = settings.autoFeedAfterLive !== false;
  els.debugMode.checked = Boolean(settings.debug);
  els.vkWatchEnabled.checked = Boolean(settings.vkWatchEnabled);
  if (document.activeElement !== els.vkInterval) {
    els.vkInterval.value = settings.vkWatchIntervalSec ?? 45;
  }
  if (document.activeElement !== els.missingPets) {
    els.missingPets.value = settings.missingPets ?? '';
  }
  if (document.activeElement !== els.rarePets) {
    els.rarePets.value = settings.rarePets ?? '';
  }
  els.rareList.innerHTML = '';
  if (Array.isArray(rareDuplicates) && rareDuplicates.length > 0) {
    els.rareBox.hidden = false;
    for (const r of rareDuplicates) {
      const row = document.createElement('div');
      row.className = 'rare-item';
      const label = document.createElement('span');
      label.textContent = `⭐ ${r.name}${r.qty ? ` (${r.qty})` : ''}`;
      const btn = document.createElement('button');
      btn.className = 'copy-btn';
      btn.textContent = 'Копировать';
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(`${r.name}: ${r.url}`);
          btn.textContent = 'Скопировано!';
          setTimeout(() => { btn.textContent = 'Копировать'; }, 1200);
        } catch {
          btn.textContent = 'Ошибка';
        }
      });
      row.appendChild(label);
      row.appendChild(btn);
      els.rareList.appendChild(row);
    }
    els.copyAllRareBtn.onclick = async () => {
      const allText = rareDuplicates.map((r) => `• ${r.name}${r.qty ? ` (${r.qty})` : ''}: ${r.url}`).join('\n');
      try {
        await navigator.clipboard.writeText(allText);
        els.copyAllRareBtn.textContent = 'Скопировано!';
        setTimeout(() => { els.copyAllRareBtn.textContent = 'Скопировать все редкие (для TG)'; }, 1200);
      } catch {
        els.copyAllRareBtn.textContent = 'Ошибка';
      }
    };
  } else {
    els.rareBox.hidden = true;
  }
  if (document.activeElement !== els.vkPostText || !els.vkPostText.value.trim()) {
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
    autoFeedAfterLive: els.autoFeedAfterLive.checked,
    debug: els.debugMode.checked,
    vkWatchEnabled: els.vkWatchEnabled.checked,
    vkWatchIntervalSec: Math.max(30, parseInt(els.vkInterval.value, 10) || 45),
    missingPets: els.missingPets.value.trim(),
    rarePets: els.rarePets.value.trim()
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
els.autoFeedAfterLive.addEventListener('change', saveSettings);
els.debugMode.addEventListener('change', saveSettings);
els.vkWatchEnabled.addEventListener('change', saveSettings);
els.vkInterval.addEventListener('change', saveSettings);
els.missingPets.addEventListener('change', saveSettings);
els.rarePets.addEventListener('change', saveSettings);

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
  try {
    const res = await chrome.runtime.sendMessage({ type: 'BUILD_DUPLICATES' });
    if (res && res.ok) {
      els.vkPostText.value = res.text || '';
      els.vkStatus.textContent = res.summary || 'Готово!';
    } else if (res && res.error) {
      els.vkStatus.textContent = res.error;
    }
    refresh();
  } catch (e) {
    els.vkStatus.textContent = `Ошибка сбора дублей: ${e.message}`;
  } finally {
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
  const rareNames = els.rarePets.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const foundRare = rareNames.filter((name) => new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(text));
  if (foundRare.length > 0) {
    const ok = confirm(`⚠️ В тексте для ВК есть РЕДКИЕ зверьки: ${foundRare.join(', ')}.\n\nВсё равно отправить в ВК?`);
    if (!ok) {
      els.vkStatus.textContent = `Отправка отменена: найдены редкие (${foundRare.join(', ')})`;
      return;
    }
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
