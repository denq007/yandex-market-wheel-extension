(() => {
  const MIN_INTERVAL_SEC = 30;
  const BAD_CONTEXT_RE = /(продам|продаж[аи]|обменяю|обмен на|в\s*лс|куплю|ищу|нужен|нужна)/i;
  const ALLOWED_PATHS_RE = /^\/(topic-189443731_71086804|topic-|wall-136481372_72646|4e_3a_qpujibm|club244056039|zverkiyandex|obmenzverkami|club244083132|obmen_zveri|club240279076|change_animals)(\/|$)/i;

  // Словарь всех 17 зверьков с учётом падежей и частых опечаток
  const PET_DICT = [
    { name: 'Гошан', re: /гошан[ауеыом]?/i },
    { name: 'Ари', re: /(^|[^а-яёa-z])(ари|арчи)(?=[^а-яёa-z]|$)/i },
    { name: 'Зефирка', re: /зефирк[аиуео]?|зефир(?=[^а-яёa-z]|$)/i },
    { name: 'Ломтик', re: /ломтик[ауеом]?|ломоть/i },
    { name: 'Конспирун', re: /конспирун[ауеом]?/i },
    { name: 'Васаби', re: /васаби/i },
    { name: 'Пиксель', re: /пиксел[ьяеюиём]?/i },
    { name: 'Геннадий', re: /ген+ади[йяюе]|ген[ауы](?=[^а-яёa-z]|$)/i },
    { name: 'Ириска', re: /ириск[аиуео]?/i },
    { name: 'Пломбир', re: /пломбир[ауеом]?/i },
    { name: 'Борисовна', re: /борисовн[аиуеыо]?/i },
    { name: 'Дон Педро', re: /(дон\s*)?педро/i },
    { name: 'Жерар', re: /жерар[ауеом]?/i },
    { name: 'Семечка', re: /семечк[аиуео]?|семк[аиуе]?/i },
    { name: 'Дзэнни', re: /дз[эе]н+и/i },
    { name: 'Аристарх', re: /аристарх[ауеом]?/i },
    { name: 'Нудлс', re: /нудлс[ауеом]?/i }
  ];

  let settings = {
    vkWatchEnabled: false,
    vkWatchIntervalSec: 45,
    missingPets: 'Пиксель, Конспирун, Ириска, Пломбир, Дон Педро, Жерар, Дзэнни, Аристарх, Нудлс',
    debug: false
  };
  let timerId = null;
  let pausedByError = false;
  const linkElementsByCode = new Map();

  const log = (...args) => {
    if (settings.debug) console.log('[YM-VK-Watch]', ...args);
  };

  function isWatchedPage() {
    return ALLOWED_PATHS_RE.test(location.pathname);
  }

  function isContextAlive() {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function sendNotify(title, message) {
    if (!isContextAlive()) return;
    chrome.runtime.sendMessage({ type: 'NOTIFY', title, message }).catch(() => {});
  }

  async function saveVkStatus(text) {
    if (!isContextAlive()) return;
    try {
      await chrome.storage.local.set({ vkStatus: text });
    } catch {}
  }

  function normalizePetName(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    for (const entry of PET_DICT) {
      if (entry.re.test(s)) return entry.name;
    }
    return null;
  }

  function getWantedSet(listStr) {
    const wanted = new Set();
    for (const part of String(listStr || '').split(',')) {
      const norm = normalizePetName(part);
      if (norm) wanted.add(norm);
    }
    return wanted;
  }

  function renderBadge(code, result) {
    const els = linkElementsByCode.get(code);
    if (!els || !els.length) return;

    let text = '';
    let bg = '#6e7781';
    let color = '#ffffff';

    if (result.status === 'captcha') {
      text = '⚠ Капча';
      bg = '#d97706';
    } else if (result.mismatch) {
      text = `❌ На самом деле: ${result.actualPet || '?'}`;
      bg = '#cf222e';
    } else if (result.status === 'claimed' || result.status === 'expired') {
      text = '⌛ Забрали';
      bg = '#6e7781';
    } else if (result.status === 'own') {
      text = `ℹ️ Уже есть (${result.actualPet || '?'})`;
      bg = '#57606a';
    } else if (result.status === 'free' && result.actualPet) {
      text = `✅ ${result.actualPet}`;
      bg = '#1a7f37';
    } else {
      text = `❓ ${result.actualPet || 'неясно'}`;
      bg = '#8c959f';
    }

    for (const a of els) {
      let badge = a.nextElementSibling;
      if (!badge || !badge.classList.contains('ym-pet-badge')) {
        badge = document.createElement('span');
        badge.className = 'ym-pet-badge';
        badge.style.cssText = 'display:inline-block;margin-left:5px;padding:1px 6px;border-radius:999px;font-size:11px;font-weight:600;line-height:1.4;vertical-align:middle;';
        a.insertAdjacentElement('afterend', badge);
      }
      badge.textContent = text;
      badge.style.background = bg;
      badge.style.color = color;
    }
  }

  function extractCandidatesFromLiveDom(wantedSet) {
    const hits = [];
    const seenInScan = new Set();
    linkElementsByCode.clear();

    for (const a of document.querySelectorAll('a[href]')) {
      let href = a.href || '';
      if (href.includes('away.php')) {
        try {
          href = new URL(href).searchParams.get('to') || href;
        } catch {}
      }
      // Строго ТОЛЬКО прямые ссылки pet_code= (игнорируем /cc/ -> 1rub_iphone)
      const m = href.match(/market\.yandex\.ru\/pets\?[^\s]*pet_code=([0-9a-f-]{36})/i);
      if (!m) continue;
      const petCode = m[1].toLowerCase();

      if (!linkElementsByCode.has(petCode)) linkElementsByCode.set(petCode, []);
      linkElementsByCode.get(petCode).push(a);

      if (seenInScan.has(petCode)) continue;

      let before = '';
      let after = '';
      let cur = a.previousSibling;
      while (cur && cur.nodeName !== 'A' && before.length < 40) {
        before = (cur.textContent || '') + before;
        cur = cur.previousSibling;
      }
      cur = a.nextSibling;
      while (cur && cur.nodeName !== 'A' && after.length < 40) {
        after += cur.textContent || '';
        cur = cur.nextSibling;
      }

      const adj = `${before} ${after}`.replace(/\s+/g, ' ').trim();
      const claimedPet = normalizePetName(after) || normalizePetName(before);
      if (!claimedPet || !wantedSet.has(claimedPet)) continue;

      let block = a.parentElement;
      while (block && block.parentElement && (block.textContent || '').length < 50) {
        block = block.parentElement;
      }
      const blockText = (block?.textContent || '').replace(/\s+/g, ' ').trim();
      if (BAD_CONTEXT_RE.test(adj) || (blockText.length < 220 && BAD_CONTEXT_RE.test(blockText))) {
        log('Пропущен (продажа/обмен/поиск):', petCode, adj);
        continue;
      }

      seenInScan.add(petCode);
      hits.push({
        petCode,
        claimedPet,
        url: `https://market.yandex.ru/pets?pet_code=${petCode}&utm_campaign=sharing_mechanics&utm_content=wheel_pets&utm_medium=sharing`,
        source: location.pathname
      });
    }
    return hits;
  }

  async function scanCurrentPage() {
    if (!isContextAlive() || !settings.vkWatchEnabled || pausedByError || !isWatchedPage()) return;
    const bodyText = document.body?.innerText || '';
    if (/captcha|подтвердите, что вы не робот|введите символы с картинки/i.test(bodyText) && !document.querySelector('a[href*="pet_code="]')) {
      pausedByError = true;
      await saveVkStatus('ВК: капча — пауза! Пройди вручную');
      sendNotify('Ловец ВК: капча', 'Обнаружена капча ВК — мониторинг приостановлен.');
      return;
    }

    const wantedSet = getWantedSet(settings.missingPets);
    if (wantedSet.size === 0) {
      await saveVkStatus('ВК: список «Кого ищем» пуст');
      return;
    }

    const hits = extractCandidatesFromLiveDom(wantedSet);
    let checkedPetCodes = {};
    try {
      if (!isContextAlive()) return;
      const stored = await chrome.storage.local.get({ checkedPetCodes: {} });
      checkedPetCodes = stored.checkedPetCodes || {};
    } catch {
      return;
    }

    // Сразу рисуем закэшированные бейджи для всех уже проверенных ссылок на странице
    for (const [code, res] of Object.entries(checkedPetCodes)) {
      if (linkElementsByCode.has(code)) {
        renderBadge(code, res);
      }
    }

    const fresh = hits.filter((h) => !checkedPetCodes[h.petCode]);
    if (fresh.length > 0) {
      log('Отправляю на строгую сверку:', fresh);
      chrome.runtime.sendMessage({
        type: 'ENQUEUE_PET_VERIFY',
        items: fresh
      }).catch(() => {});
      const nowStr = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      await saveVkStatus(`ВК [${location.pathname.slice(1, 18)}]: сверяю ${fresh.map((f) => f.claimedPet).join(', ')} (${nowStr})`);
    } else {
      const nowStr = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      await saveVkStatus(`ВК [${location.pathname.slice(1, 18)}]: ${nowStr} · новых нет (проверено: ${hits.length})`);
    }
  }

  function scheduleReload() {
    if (timerId) clearTimeout(timerId);
    if (!isContextAlive() || !settings.vkWatchEnabled || pausedByError || !isWatchedPage()) return;
    const baseSec = Math.max(MIN_INTERVAL_SEC, Number(settings.vkWatchIntervalSec) || 45);
    const delayMs = (baseSec + Math.floor(Math.random() * 15)) * 1000;
    timerId = setTimeout(() => {
      if (!isContextAlive() || !settings.vkWatchEnabled || pausedByError || !isWatchedPage()) return;
      const isTopic = /^\/topic-/i.test(location.pathname);
      location.href = isTopic
        ? `${location.origin}${location.pathname}?offset=last`
        : `${location.origin}${location.pathname}`;
    }, delayMs);
  }

  async function postCommentOnCurrentPage(text) {
    const bodyText = document.body?.innerText || '';
    if (/подтвердите, что вы не робот|введите символы с картинки/i.test(bodyText)) {
      return { ok: false, reason: 'captcha' };
    }

    const isTopic = /^\/topic-/i.test(location.pathname);
    let box = null;

    if (isTopic) {
      const candidates = [...document.querySelectorAll('#reply_field, .reply_field[contenteditable="true"], [contenteditable="true"][role="textbox"]')];
      box = candidates.reverse().find((el) => el.getBoundingClientRect().height > 0) || null;
    } else {
      const visibleBoxes = [...document.querySelectorAll('[contenteditable="true"][role="textbox"], .reply_field[contenteditable="true"]')].filter((el) => el.getBoundingClientRect().height > 0);
      box = visibleBoxes[0] || null;
      if (!box) {
        const placeholder = [...document.querySelectorAll('div, span')].find((el) =>
          el.children.length === 0 && /^Написать комментарий/i.test((el.textContent || '').trim()) && el.getBoundingClientRect().height > 0
        );
        if (placeholder) {
          placeholder.scrollIntoView({ behavior: 'auto', block: 'center' });
          placeholder.click();
          await new Promise((r) => setTimeout(r, 500));
          box = [...document.querySelectorAll('[contenteditable="true"][role="textbox"], .reply_field[contenteditable="true"]')].find((el) => el.getBoundingClientRect().height > 0) || null;
        }
      }
    }

    if (!box) return { ok: false, reason: 'no_input' };

    box.scrollIntoView({ behavior: 'auto', block: 'center' });
    box.focus();
    await new Promise((r) => setTimeout(r, 200));

    // Очищаем поле, если там остался черновик
    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);
    const inserted = document.execCommand('insertText', false, text);
    if (!inserted) {
      box.textContent = text;
      box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
    await new Promise((r) => setTimeout(r, 450));

    const sendBtn = isTopic
      ? (document.querySelector('#reply_button') || [...document.querySelectorAll('button')].reverse().find((b) => /^Отправить$/i.test((b.innerText || '').trim()) && b.getBoundingClientRect().height > 0))
      : [...document.querySelectorAll('button[aria-label*="Отправить"], .reply_send_button, button')].find((b) => {
          if (b.getBoundingClientRect().height === 0 || b.disabled) return false;
          const label = (b.getAttribute('aria-label') || b.innerText || '').trim();
          return /Отправить/i.test(label) && b.getBoundingClientRect().width > 0;
        });

    if (sendBtn && !sendBtn.disabled) {
      sendBtn.click();
      await new Promise((r) => setTimeout(r, 1200));
      const leftText = (box.innerText || '').trim();
      return { ok: true, via: leftText.length < text.length ? 'btn_cleared' : 'btn_clicked' };
    }

    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: isTopic, bubbles: true }));
    await new Promise((r) => setTimeout(r, 1200));
    return { ok: true, via: 'enter_key' };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'PET_BADGE_UPDATE' && msg.petCode && msg.result) {
      renderBadge(msg.petCode, msg.result);
    } else if (msg.type === 'VK_VERIFY_PAUSED') {
      pausedByError = true;
      saveVkStatus(`ВК: пауза (${msg.reason || 'капча'})`);
    } else if (msg.type === 'VK_POST_COMMENT') {
      postCommentOnCurrentPage(msg.text || '').then(sendResponse).catch((e) => sendResponse({ ok: false, reason: e.message }));
      return true;
    }
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (!isWatchedPage()) return;
    if (changes.settings?.newValue) {
      const prevEnabled = settings.vkWatchEnabled;
      settings = { ...settings, ...changes.settings.newValue };
      if (settings.vkWatchEnabled && !prevEnabled) {
        pausedByError = false;
        saveVkStatus(`ВК: сканирую ${location.pathname.slice(0, 22)}...`);
        scanCurrentPage().then(scheduleReload);
      } else if (!settings.vkWatchEnabled && timerId) {
        clearTimeout(timerId);
        timerId = null;
        saveVkStatus('ВК: выключено');
      }
    }
  });

  async function init() {
    if (!isWatchedPage()) return;
    try {
      const data = await chrome.storage.local.get({ settings: {} });
      settings = { ...settings, ...(data.settings || {}) };
    } catch {}

    if (settings.vkWatchEnabled) {
      log('Ловец ВК активен (strict verify) на', location.href);
      saveVkStatus(`ВК: жду прогрузки ${location.pathname.slice(0, 22)}...`);
      setTimeout(async () => {
        await scanCurrentPage();
        scheduleReload();
      }, 2500);
    } else {
      log('Ловец ВК выключен в настройках');
    }
  }

  init();
})();
