(() => {
  const PET_DICT = [
    { name: 'Гошан', re: /гошан[ауеыом]?/i },
    { name: 'Ари', re: /(^|[^а-яёa-z])(ари|арчи)(?=[^а-яёa-z]|$)/i },
    { name: 'Зефирка', re: /зефирк[аиуео]?/i },
    { name: 'Ломтик', re: /ломтик[ауеом]?/i },
    { name: 'Конспирун', re: /конспирун[ауеом]?/i },
    { name: 'Васаби', re: /васаби/i },
    { name: 'Пиксель', re: /пиксел[ьяеюиём]?/i },
    { name: 'Геннадий', re: /ген+ади[йяюе]/i },
    { name: 'Ириска', re: /ириск[аиуео]?/i },
    { name: 'Пломбир', re: /пломбир[ауеом]?/i },
    { name: 'Борисовна', re: /борисовн[аиуеыо]?/i },
    { name: 'Дон Педро', re: /(дон\s*)?педро/i },
    { name: 'Жерар', re: /жерар[ауеом]?/i },
    { name: 'Семечка', re: /семечк[аиуео]?/i },
    { name: 'Дзэнни', re: /дз[эе]н+и/i },
    { name: 'Аристарх', re: /аристарх[ауеом]?/i },
    { name: 'Нудлс', re: /нудлс[ауеом]?/i }
  ];

  function detectPetName(text) {
    if (!text) return null;
    for (const entry of PET_DICT) {
      if (entry.re.test(text)) return entry.name;
    }
    return null;
  }

  function isCaptchaPage() {
    if (/showcaptcha|smartcaptcha|captcha/i.test(location.href)) return true;
    const body = document.body?.innerText || '';
    return /подтвердите, что вы не робот|я не робот|вы не робот/i.test(body);
  }

  function readModalText() {
    const modals = [...document.querySelectorAll('[role="dialog"], [class*="modal" i], [class*="popup" i]')]
      .map((m) => (m.innerText || '').replace(/\s+/g, ' ').trim())
      .filter((t) => t.length > 5 && t.length < 350);
    return modals[0] || '';
  }

  function findClaimButton() {
    const btns = [...document.querySelectorAll('button')];
    for (const b of btns) {
      if (b.offsetParent === null || b.disabled) continue;
      const t = (b.innerText || b.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (/^(Забрать|Добавить|Принять|Получить|Забрать зверька|Добавить в коллекцию)$/i.test(t)) {
        return b;
      }
    }
    return null;
  }

  function waitForModalOrTimeout(timeoutMs = 8500) {
    return new Promise((resolve) => {
      const check = () => {
        if (isCaptchaPage()) {
          observer.disconnect();
          clearTimeout(timer);
          resolve({ modal: '', captcha: true });
          return true;
        }
        const m = readModalText();
        if (m) {
          observer.disconnect();
          clearTimeout(timer);
          resolve({ modal: m, captcha: false });
          return true;
        }
        return false;
      };

      const observer = new MutationObserver(() => check());
      observer.observe(document.documentElement, { childList: true, subtree: true });

      const timer = setTimeout(() => {
        observer.disconnect();
        resolve({ modal: readModalText(), captcha: isCaptchaPage() });
      }, timeoutMs);

      setTimeout(check, 600);
    });
  }

  function parseStatus(modalText) {
    if (!modalText) return 'unknown';
    if (/уже забрали/i.test(modalText)) return 'claimed';
    if (/истек|не найдена|недействительн|не работает/i.test(modalText)) return 'expired';
    if (/у вас уже есть/i.test(modalText)) return 'own';
    if (/поделился|в коллекцию|поймали|добав|забрать|поздравля/i.test(modalText)) return 'free';
    return 'unknown';
  }

  async function inspectPetLink() {
    const initialUrl = location.href;
    const codeMatch = initialUrl.match(/pet_code=([0-9a-f-]{36})/i);
    if (!codeMatch) return;
    const petCode = codeMatch[1].toLowerCase();

    const { modal, captcha } = await waitForModalOrTimeout(8500);
    if (captcha) {
      chrome.runtime.sendMessage({
        type: 'PET_VERIFY_RESULT',
        petCode,
        actualPet: null,
        status: 'captcha',
        modal: ''
      }).catch(() => {});
      return;
    }

    const actualPet = detectPetName(modal);
    const status = parseStatus(modal);

    // Если это реально свободный зверёк — спрашиваем background (он проверит actualPet === claimedPet)
    // и только при подтверждении нажмёт «Забрать»!
    chrome.runtime.sendMessage({
      type: 'PET_VERIFY_RESULT',
      petCode,
      actualPet,
      status,
      modal
    }, (resp) => {
      if (resp && resp.shouldClaim) {
        const btn = findClaimButton();
        if (btn) btn.click();
      }
    });
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function getDuplicateButtons() {
    return [...document.querySelectorAll('button')].filter(
      (b) => b.offsetParent !== null && (b.textContent || '').trim() === 'Отдать'
    );
  }

  function extractCardInfo(btn, idx) {
    let p = btn.parentElement;
    for (let d = 0; d < 6 && p; d++) {
      const t = (p.innerText || '').replace(/\s+/g, ' ').trim();
      const pet = detectPetName(t);
      if (pet) {
        const qtyMatch = t.match(/X(\d+)/i);
        return { idx, name: pet, qty: qtyMatch ? `×${qtyMatch[1]}` : '' };
      }
      p = p.parentElement;
    }
    return { idx, name: `Зверёк ${idx + 1}`, qty: '' };
  }

  async function closeShareModal() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    await sleep(300);
    const closeBtn = [...document.querySelectorAll('button')].find(
      (b) => b.offsetParent !== null && /^Закрыть$/i.test((b.getAttribute('aria-label') || b.textContent || '').trim())
    );
    if (closeBtn) {
      closeBtn.click();
      await sleep(300);
    }
  }

  async function waitForDuplicateButtons(timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const btns = getDuplicateButtons();
      if (btns.length > 0) return btns;
      await sleep(300);
    }
    return getDuplicateButtons();
  }

  function findPetUrlInDom() {
    for (const inp of document.querySelectorAll('input, textarea')) {
      const v = String(inp.value || '');
      const m = v.match(/https:\/\/market\.yandex\.ru\/pets\?[^\s"']*pet_code=[0-9a-f-]{36}[^\s"']*/i);
      if (m) return m[0];
    }
    for (const a of document.querySelectorAll('a[href*="pet_code="]')) {
      const h = String(a.href || '');
      const m = h.match(/https:\/\/market\.yandex\.ru\/pets\?[^\s"']*pet_code=[0-9a-f-]{36}[^\s"']*/i);
      if (m) return m[0];
    }
    const textMatch = (document.body?.innerText || '').match(/https:\/\/market\.yandex\.ru\/pets\?[^\s"']*pet_code=[0-9a-f-]{36}[^\s"']*/i);
    return textMatch ? textMatch[0] : '';
  }

  let lastInterceptedUrl = '';
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== 'YM_PETS_INTERCEPTOR') return;
    if (event.data.type === 'PET_URL_CAPTURED' && event.data.url) {
      lastInterceptedUrl = String(event.data.url);
    }
  });

  async function clickDuplicateCopy(idx) {
    lastInterceptedUrl = '';
    await closeShareModal();
    const btns = await waitForDuplicateButtons(4000);
    const btn = btns[idx];
    if (!btn) return { ok: false, error: `Кнопка «Отдать» #${idx + 1} не найдена (всего ${btns.length})` };

    btn.scrollIntoView({ behavior: 'auto', block: 'center' });
    await sleep(150);
    btn.click();

    let copyEl = null;
    let directUrl = '';
    for (let i = 0; i < 10; i++) {
      await sleep(250);
      directUrl = lastInterceptedUrl || findPetUrlInDom();
      if (directUrl) break;
      const isCopyMatch = (el) => {
        if (el.offsetParent === null) return false;
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        return /^(с)?копировать ссылку$/i.test(txt);
      };
      // Строго сначала ищем настоящий <button>, чтобы не кликать по обёртке <div class="cia-vs">
      copyEl = [...document.querySelectorAll('button')].find(isCopyMatch)
        || [...document.querySelectorAll('a, [role="button"], span')].find(isCopyMatch);
      if (copyEl) break;
    }

    if (directUrl) {
      await closeShareModal();
      return { ok: true, url: directUrl };
    }

    if (!copyEl) {
      await closeShareModal();
      return { ok: false, error: 'Не нашёл «Копировать ссылку»' };
    }

    copyEl.click();
    for (let i = 0; i < 8; i++) {
      await sleep(150);
      if (lastInterceptedUrl) break;
    }
    directUrl = lastInterceptedUrl || findPetUrlInDom();
    await closeShareModal();
    return { ok: true, url: directUrl || '' };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'LIST_DUPLICATES') {
      waitForDuplicateButtons(8000).then((btns) => {
        const list = btns.map((b, idx) => extractCardInfo(b, idx));
        sendResponse({ ok: true, items: list });
      });
      return true;
    } else if (msg.type === 'CLICK_DUPLICATE_COPY') {
      clickDuplicateCopy(msg.idx).then(sendResponse).catch((e) => sendResponse({ ok: false, error: e.message }));
      return true;
    }
  });

  // Автоперезапись missingPets отключена, чтобы не затирать ручной список в popup.
  inspectPetLink();
})();
