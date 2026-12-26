(() => {
  let stopRequested = false;
  let running = false;
  let debugMode = false;

  let pendingSpinResolve = null;

  function looksLikeWheelSpinPayload(url, payload) {
    if (!payload || typeof payload !== 'object') return false;
    const raw = JSON.stringify(payload);
    const urlMatch = /spin|wheel|koleso|prize|reward|resolve|game|lottery/i.test(url || '');
    const bodyMatch = /закрытый сундук|промокод|скидка|монет|звер|приз|reward|promo|prize|wheel/i.test(raw);
    return urlMatch && bodyMatch;
  }

  function parseSpinPayload(payload) {
    const raw = JSON.stringify(payload || {});
    const textParts = [];
    const promoCandidates = [];

    (function walk(node, keyName = '') {
      if (!node) return;
      if (typeof node === 'string') {
        const clean = node.replace(/\s+/g, ' ').trim();
        if (!clean) return;
        if (/promo|promocode|code|voucher/i.test(keyName)) {
          promoCandidates.push(clean);
        }
        if (/title|name|label|text|description|prize|reward|subtitle/i.test(keyName) && clean.length <= 160) {
          textParts.push(clean);
        }
      } else if (Array.isArray(node)) {
        for (const item of node) walk(item, keyName);
      } else if (typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) walk(v, k);
      }
    })(payload);

    const uniqueTexts = [...new Set(textParts)];
    const prizeText = uniqueTexts.join(' · ').slice(0, 220) || 'Приз (фаст-мод)';
    const promo =
      promoCandidates.find((c) => /^[A-Z0-9]{6,16}$/i.test(c)) ||
      extractPromoCode(prizeText) ||
      extractPromoCode(raw) ||
      null;

    return {
      prizeText,
      promo,
      valuable: isValuablePrize(prizeText),
      chest: isClosedChest(prizeText) || isClosedChest(raw)
    };
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== 'YM_WHEEL_INTERCEPTOR') return;
    if (event.data.type !== 'SPIN_RESPONSE') return;

    const { url, payload } = event.data;
    log('SPIN_RESPONSE:', url, payload);

    if (pendingSpinResolve && looksLikeWheelSpinPayload(url, payload)) {
      const resolve = pendingSpinResolve;
      pendingSpinResolve = null;
      resolve({ url, payload });
    }
  });

  function waitForSpinResponse(timeoutMs = 7000) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pendingSpinResolve === onData) pendingSpinResolve = null;
        resolve(null);
      }, timeoutMs);
      const onData = (data) => {
        clearTimeout(timer);
        resolve(data);
      };
      pendingSpinResolve = onData;
    });
  }


  const log = (...args) => {
    if (debugMode) console.log('[YM-Wheel]', ...args);
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function getWidgetRoot() {
    const h1 = document.querySelector('h1');
    return h1 ? h1.parentElement : document.body;
  }

  function getCoinBalance() {
    const root = getWidgetRoot();
    const el = [...root.querySelectorAll('span')].find(
      (s) => s.children.length === 0 && /^\d+$/.test(s.textContent.trim())
    );
    if (el) return parseInt(el.textContent.trim(), 10);

    // Fallback: header badge near "Колесо призов"
    const headerLink = [...document.querySelectorAll('a')].find((a) =>
      /kolesoprizov/i.test(a.getAttribute('href') || '') && /\d+/.test(a.innerText)
    );
    if (headerLink) {
      const m = headerLink.innerText.match(/\d+/);
      if (m) return parseInt(m[0], 10);
    }
    return null;
  }

  function getSpinButton() {
    const root = getWidgetRoot();
    const img = root.querySelector('img[alt*="Вращать"]') || document.querySelector('img[alt*="Вращать"]');
    return img ? img.closest('button') : null;
  }

  function isCaptchaPresent() {
    if (/showcaptcha|smartcaptcha|captcha/i.test(location.href)) return true;
    const bodyText = document.body?.innerText || '';
    return /подтвердите, что вы не робот|я не робот|вы не робот/i.test(bodyText);
  }

  function findButtonByExactText(regex, scope = null) {
    const root = scope || getWidgetRoot();
    const btns = [...root.querySelectorAll('button')];
    for (const b of btns) {
      if (b.offsetParent === null || b.disabled) continue;
      const aria = (b.getAttribute('aria-label') || '').trim();
      const text = (b.textContent || '').replace(/\s+/g, ' ').trim();
      if (regex.test(aria) || regex.test(text)) return b;
    }
    return null;
  }

  function readModalText() {
    const root = getWidgetRoot();
    const toWheel = [...root.querySelectorAll('button')].find((b) =>
      /К колесу/i.test(b.textContent || '')
    );
    const container = toWheel ? toWheel.closest('div')?.parentElement?.parentElement : null;
    const fallbackClose = [...root.querySelectorAll('button')].find((b) =>
      /^(Закрыть|К колесу)$/i.test((b.getAttribute('aria-label') || b.textContent || '').trim())
    );
    const node = container || fallbackClose?.parentElement || null;
    return node ? node.innerText.replace(/\s+/g, ' ').trim() : '';
  }

  function extractPromoCode(text) {
    if (!text) return null;
    // Match uppercase alphanumeric promo codes like XBES0D7G, 2XZ3RENZ, 0TT8AK02 (6-16 chars with at least 1 digit)
    const matches = text.match(/\b(?=[A-Z0-9]{6,16}\b)(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]+\b/g);
    if (!matches) return null;
    const blacklist = new Set(['KT1004', 'KT7166']);
    return matches.find((code) => !blacklist.has(code)) || null;
  }

  function isValuablePrize(text) {
    if (!text) return false;
    const cleaned = text.replace(/Не более\s+[\d\s]+₽/gi, '');
    if (/пригласите друга|закрытый сундук|отдать зверька/i.test(cleaned)) return false;

    const isDiscount = /скидка|промокод/i.test(cleaned);
    if (
      !isDiscount &&
      /iphone|айфон|macbook|ipad|станция|алиса|телевизор|ноутбук|смартфон|playstation|dyson|airpods|apple watch|наушники|сертификат|бесплатно|суперприз|главный приз/i.test(cleaned)
    ) {
      return true;
    }

    const pctMatch = cleaned.match(/(\d{2,3})\s*%/);
    if (pctMatch && parseInt(pctMatch[1], 10) >= 50) return true;

    const coinMatch = cleaned.match(/(\d+)\s+монет/i);
    if (coinMatch && parseInt(coinMatch[1], 10) >= 50) return true;

    return false;
  }

  function isClosedChest(text) {
    return /закрытый сундук/i.test(text || '');
  }

  async function saveState(patch) {
    await chrome.storage.local.set(patch);
  }

  async function pushHistory(entry) {
    const { history = [] } = await chrome.storage.local.get({ history: [] });
    history.unshift(entry);
    if (history.length > 300) history.length = 300;
    await chrome.storage.local.set({ history });
  }

  function sendNotify(title, message) {
    chrome.runtime.sendMessage({ type: 'NOTIFY', title, message }).catch(() => {});
  }

  // Проверенные вживую селекторы модалки «Монетки за вход»:
  //   кнопка открытия: button[data-auto="control_button_daily"]
  //   кнопка сбора:    button[data-auto="take_reward"] (aria-label="Получить награду", внутри картинка без текста)
  //   кнопка закрытия: К колесу / Закрыть
  async function tryClaimDailyCoins() {
    if (isCaptchaPresent()) {
      sendNotify('Колесо призов: капча', 'Нужно пройти проверку вручную.');
      await saveState({ statusText: 'Остановлено: капча' });
      return { ok: false, claimedDaily: false, reason: 'captcha' };
    }

    const root = getWidgetRoot();
    const dailyBtn =
      root.querySelector('button[data-auto="control_button_daily"]') ||
      [...root.querySelectorAll('button')].find((b) =>
        /Монетки\s*за\s*вход/i.test(b.innerText || '')
      );

    if (!dailyBtn) {
      log('Кнопка «Монетки за вход» не найдена');
      await saveState({ statusText: 'Кнопка «Монетки за вход» не найдена' });
      return { ok: false, claimedDaily: false, reason: 'no_daily_btn' };
    }

    const btnText = (dailyBtn.innerText || '').replace(/\s+/g, ' ').trim();
    // Если на кнопке активный таймер HH:MM:SS — ещё рано
    if (/\d{1,2}:\d{2}:\d{2}/.test(btnText)) {
      log('Ежедневные монетки на таймере:', btnText);
      const timerMatch = btnText.match(/\d{1,2}:\d{2}:\d{2}/);
      await saveState({
        statusText: `До ежедневных монеток: ${timerMatch[0]}`,
        lastBalance: getCoinBalance()
      });
      return { ok: true, claimedDaily: false, reason: 'timer_active', timer: timerMatch[0] };
    }

    if (dailyBtn.disabled) {
      return { ok: true, claimedDaily: false, reason: 'daily_btn_disabled' };
    }

    // Закрываем любую открытую модалку, если она мешает
    const leftover = findButtonByExactText(/^(К колесу|Закрыть|Ладно)$/i);
    if (leftover && !root.querySelector('button[data-auto="take_reward"]')) {
      leftover.click();
      await sleep(450);
    }

    const before = getCoinBalance();
    // Открываем модалку «Монетки за вход», если ещё не открыта
    let takeBtn = root.querySelector('button[data-auto="take_reward"], button[aria-label="Получить награду"]');
    if (!takeBtn) {
      log('Нажимаем «Монетки за вход»...');
      dailyBtn.click();
      for (let i = 0; i < 10; i++) {
        await sleep(400);
        takeBtn =
          document.querySelector('button[data-auto="take_reward"]') ||
          document.querySelector('button[aria-label="Получить награду"]');
        if (takeBtn) break;
      }
    }

    if (!takeBtn) {
      log('Кнопка «Получить награду» (take_reward) не появилась');
      await saveState({ statusText: 'Не нашёл кнопку «Получить награду» в модалке' });
      return { ok: false, claimedDaily: false, reason: 'no_take_reward_btn' };
    }

    if (takeBtn.disabled) {
      const waitText = (takeBtn.innerText || '').replace(/\s+/g, ' ').trim();
      const tMatch = waitText.match(/\d{1,2}:\d{2}:\d{2}/);
      await saveState({
        statusText: tMatch ? `До ежедневных монеток: ${tMatch[0]}` : 'Ежедневная награда уже забрана',
        lastBalance: getCoinBalance()
      });
      const closeBtn = findButtonByExactText(/^К колесу$/i) || findButtonByExactText(/^Закрыть$/i);
      if (closeBtn) closeBtn.click();
      return { ok: true, claimedDaily: false, reason: 'already_claimed', timer: tMatch?.[0] || null };
    }

    log('Нажимаем «Получить награду»...');
    takeBtn.click();

    // Ждём начисления монеток (обновления баланса или отключения кнопки take_reward)
    let after = before;
    for (let i = 0; i < 12; i++) {
      await sleep(400);
      after = getCoinBalance();
      if ((after !== null && before !== null && after > before) || takeBtn.disabled) {
        break;
      }
    }

    // Аккуратно закрываем модалку через «К колесу» / «Закрыть»
    await sleep(300);
    const closeAfter = findButtonByExactText(/^К колесу$/i) || findButtonByExactText(/^Закрыть$/i);
    if (closeAfter) {
      closeAfter.click();
      await sleep(450);
    }

    const diff = before !== null && after !== null ? after - before : null;
    const claimed = Boolean((diff !== null && diff > 0) || takeBtn.disabled);

    await saveState({
      lastBalance: after,
      lastRunAt: new Date().toISOString(),
      statusText: diff !== null && diff > 0
        ? `Собрано ежедневных: +${diff} 🪙 (баланс: ${after})`
        : claimed
          ? `Ежедневная награда получена (баланс: ${after})`
          : `Ежедневные проверены (баланс: ${after})`
    });

    if (claimed) {
      const gained = diff !== null && diff > 0 ? diff : 0;
      await pushHistory({
        ts: new Date().toISOString(),
        before,
        after,
        delta: gained,
        prize: gained > 0 ? `Ежедневные монетки (+${gained})` : 'Ежедневные монетки (получено)',
        promo: null,
        valuable: false
      });
      sendNotify('Колесо призов', gained > 0 ? `Собраны ежедневные монетки: +${gained} (баланс: ${after})` : 'Ежедневные монетки получены!');
    }

    return { ok: true, claimedDaily: claimed, before, after, delta: diff };
  }

  async function waitForResultModal(timeoutMs = 45000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (stopRequested) return { kind: 'stopped' };
      if (isCaptchaPresent()) return { kind: 'captcha' };

      const backBtn = findButtonByExactText(/^К колесу$/i);
      if (backBtn) return { kind: 'modal', btn: backBtn, label: 'К колесу' };

      const closeBtn = findButtonByExactText(/^Закрыть$/i);
      if (closeBtn) return { kind: 'modal', btn: closeBtn, label: 'Закрыть' };

      const spinBtn = getSpinButton();
      if (Date.now() - start > 4000 && spinBtn && !spinBtn.disabled) {
        return { kind: 'no_modal' };
      }

      await sleep(250);
    }
    return { kind: 'timeout' };
  }

  async function runSpinLoop(settings) {
    if (running) return { ok: false, error: 'Уже крутится' };
    running = true;
    stopRequested = false;
    debugMode = Boolean(settings?.debug);

    let spinsDone = 0;
    let stopReason = 'done';
    const startBalance = getCoinBalance();
    await saveState({ isRunning: true, lastBalance: startBalance, lastRunAt: new Date().toISOString(), statusText: `Старт прокрутки (баланс: ${startBalance})` });

    try {
      while (!stopRequested) {
        if (isCaptchaPresent()) {
          stopReason = 'captcha';
          sendNotify('Колесо призов: капча', 'Обнаружена капча — прокрутка остановлена.');
          break;
        }

        const before = getCoinBalance();
        await saveState({ lastBalance: before });
        if (before === null || before < 10) {
          stopReason = 'insufficient_coins';
          await saveState({ statusText: `Готово: осталось ${before ?? '?'} монет` });
          break;
        }

        // Закрываем случайно открытую модалку перед спином
        const leftoverClose = findButtonByExactText(/^(К колесу|Закрыть)$/i);
        if (leftoverClose) {
          leftoverClose.click();
          await sleep(500);
        }

        const spinBtn = getSpinButton();
        if (!spinBtn) {
          stopReason = 'no_spin_button';
          break;
        }
        if (spinBtn.disabled) {
          await sleep(2000);
          if (spinBtn.disabled) {
            stopReason = 'spin_button_disabled';
            break;
          }
        }

        spinsDone += 1;
        await saveState({ statusText: `Спин #${spinsDone} (баланс: ${before})...` });
        log(`Спин #${spinsDone}, баланс: ${before}`);
        spinBtn.click();

        const res = await waitForResultModal(45000);
        if (res.kind === 'stopped') {
          stopReason = 'stopped';
          break;
        }
        if (res.kind === 'captcha') {
          stopReason = 'captcha';
          sendNotify('Колесо призов: капча', 'Обнаружена капча — прокрутка остановлена.');
          break;
        }
        if (res.kind !== 'modal') {
          stopReason = res.kind;
          log('Не дождались модалки:', res.kind);
          break;
        }

        await sleep(350);
        const modalText = readModalText();
        const promo = extractPromoCode(modalText);
        const valuable = isValuablePrize(modalText);
        const chest = isClosedChest(modalText);
        const afterNow = getCoinBalance();

        await pushHistory({
          ts: new Date().toISOString(),
          before,
          after: afterNow,
          delta: before !== null && afterNow !== null ? afterNow - before : null,
          prize: modalText || 'Без описания',
          promo,
          valuable,
          chest
        });

        log('Результат:', modalText, { promo, valuable, chest, afterNow });

        if (chest) {
          sendNotify('Колесо призов: сундук!', 'Выпал закрытый сундук на 150 монет — открой «Призы», чтобы скопировать ссылку.');
          if (settings?.stopOnChest) {
            stopReason = 'closed_chest';
            break;
          }
        }

        if (valuable) {
          sendNotify('Ценный приз!', modalText.slice(0, 140));
          const shouldStop = settings?.spinWithoutStop === false;
          if (shouldStop) {
            stopReason = 'valuable_prize';
            await saveState({
              lastBalance: afterNow,
              statusText: `ПАУЗА! Ценный приз: ${modalText.slice(0, 80)}`
            });
            break;
          }
        }

        // Закрываем модалку ТОЛЬКО кнопками "К колесу" / "Закрыть"
        const closeBtn = findButtonByExactText(/^К колесу$/i) || findButtonByExactText(/^Закрыть$/i);
        if (closeBtn) {
          closeBtn.click();
          await sleep(550);
        }

        const after = getCoinBalance();
        await saveState({ lastBalance: after });
      }
    } catch (e) {
      stopReason = 'error: ' + e.message;
      log('Ошибка:', e);
    } finally {
      running = false;
      const finalBalance = getCoinBalance();
      const statusMap = {
        insufficient_coins: `Готово (${spinsDone} спинов). Осталось ${finalBalance ?? '?'} монет`,
        stopped: `Остановлено (${spinsDone} спинов). Баланс: ${finalBalance ?? '?'}`,
        captcha: `Капча! Прокрутка остановлена (${spinsDone} спинов)`,
        valuable_prize: `ПАУЗА: выпал ценный приз! (${spinsDone} спинов)`,
        closed_chest: `Прокрутка остановлена: выпал закрытый сундук (150 🪙). Спинов: ${spinsDone}`
      };
      await saveState({
        isRunning: false,
        lastBalance: finalBalance,
        lastRunAt: new Date().toISOString(),
        statusText: statusMap[stopReason] || `Остановка: ${stopReason} (${spinsDone} спинов)`
      });
    }

    return { ok: true, spinsDone, stopReason, finalBalance: getCoinBalance() };
  }

  async function getChestReferralLink() {
    if (isCaptchaPresent()) {
      return { ok: false, error: 'Обнаружена капча — пройди её вручную.' };
    }
    if (running) {
      return { ok: false, error: 'Сначала останови прокрутку.' };
    }

    const root = getWidgetRoot();
    // Закрываем открытую модалку, если есть
    const existingClose = findButtonByExactText(/^(К колесу|Закрыть|Ладно)$/i);
    if (existingClose) {
      existingClose.click();
      await sleep(450);
    }

    // Открываем «Призы», если кнопка «Пригласить друга» ещё не видна
    let inviteBtn = findButtonByExactText(/Пригласить друга/i);
    if (!inviteBtn) {
      const prizesBtn =
        root.querySelector('button[data-auto="control_button_gifts"]') ||
        [...root.querySelectorAll('button')].find((b) =>
          /^Призы$/i.test((b.innerText || '').trim())
        );
      if (!prizesBtn) {
        return { ok: false, error: 'Кнопка «Призы» не найдена.' };
      }
      prizesBtn.click();
      await sleep(1200);
      inviteBtn = findButtonByExactText(/Пригласить друга/i);
    }

    if (!inviteBtn) {
      return { ok: false, error: 'Закрытый сундук на 150 монет не найден в «Призах».' };
    }

    inviteBtn.scrollIntoView({ behavior: 'auto', block: 'center' });
    await sleep(250);
    inviteBtn.click();
    await sleep(1000);

    // Ищем «Копировать ссылку» в модалке шаринга (иногда это button или div/a)
    let copyEl = null;
    for (let i = 0; i < 6; i++) {
      copyEl = [...document.querySelectorAll('button, a, div')].find((el) => {
        if (el.offsetParent === null) return false;
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        return /^Копировать ссылку$/i.test(txt) && el.children.length <= 2;
      });
      if (copyEl) break;
      await sleep(350);
    }

    if (!copyEl) {
      return { ok: false, error: 'Не нашёл кнопку «Копировать ссылку».' };
    }

    copyEl.click();
    await sleep(600);

    await saveState({ statusText: 'Ссылка на сундук скопирована в буфер обмена' });
    return { ok: true, copiedToClipboard: true };
  }


  async function waitForWheelReady(timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (isCaptchaPresent()) return { ready: false, reason: 'captcha' };
      const btn = getSpinButton();
      const bal = getCoinBalance();
      if (btn && bal !== null) return { ready: true, btn, balance: bal };
      await sleep(300);
    }
    return { ready: false, reason: 'timeout' };
  }

  async function runSingleFastSpin(settings) {
    if (running) return;
    running = true;
    stopRequested = false;
    debugMode = Boolean(settings?.debug);

    const ready = await waitForWheelReady(15000);
    if (!ready.ready) {
      running = false;
      await saveState({
        isRunning: false,
        statusText: ready.reason === 'captcha' ? 'Капча! Фаст-мод остановлен' : 'Колесо не загрузилось (таймаут)'
      });
      if (ready.reason === 'captcha') {
        sendNotify('Колесо призов: капча', 'Обнаружена капча — фаст-мод остановлен.');
      }
      return;
    }

    const st = await chrome.storage.local.get({ isRunning: false, fastSpinsDone: 0 });
    if (!st.isRunning || stopRequested) {
      running = false;
      return;
    }

    const before = getCoinBalance();
    if (before === null || before < 10) {
      running = false;
      await saveState({
        isRunning: false,
        lastBalance: before,
        statusText: `Готово (фаст-мод, ${st.fastSpinsDone} спинов). Осталось ${before ?? '?'} монет`
      });
      return;
    }

    const leftoverClose = findButtonByExactText(/^(К колесу|Закрыть)$/i);
    if (leftoverClose) {
      leftoverClose.click();
      await sleep(300);
    }

    const spinBtn = getSpinButton();
    if (!spinBtn || spinBtn.disabled) {
      running = false;
      await saveState({ isRunning: false, statusText: 'Кнопка вращения недоступна' });
      return;
    }

    const nextSpinNum = (st.fastSpinsDone || 0) + 1;
    await saveState({
      lastBalance: before,
      lastRunAt: new Date().toISOString(),
      statusText: `Фаст-спин #${nextSpinNum} (баланс: ${before})...`
    });

    window.postMessage({ source: 'YM_WHEEL_EXT', type: 'ARM_SPIN_CAPTURE', ttlMs: 8000 }, '*');
    const responsePromise = waitForSpinResponse(6500);
    spinBtn.click();

    const intercepted = await responsePromise;
    window.postMessage({ source: 'YM_WHEEL_EXT', type: 'DISARM_SPIN_CAPTURE' }, '*');

    let parsed = {
      prizeText: 'Фаст-мод (ответ не распознан — проверь Призы)',
      promo: null,
      valuable: false,
      chest: false
    };

    if (intercepted) {
      parsed = parseSpinPayload(intercepted.payload);
      log('Распарсенный приз:', parsed);
    } else {
      const waitStart = Date.now();
      while (Date.now() - waitStart < 3500) {
        const cur = getCoinBalance();
        if (cur !== null && before !== null && cur !== before) break;
        if (getSpinButton()?.disabled) {
          await sleep(600);
          break;
        }
        await sleep(180);
      }
    }

    const afterNow = getCoinBalance();
    await pushHistory({
      ts: new Date().toISOString(),
      before,
      after: afterNow,
      delta: before !== null && afterNow !== null ? afterNow - before : null,
      prize: parsed.prizeText,
      promo: parsed.promo,
      valuable: parsed.valuable,
      chest: parsed.chest
    });

    await chrome.storage.local.set({ fastSpinsDone: nextSpinNum, lastBalance: afterNow });

    if (parsed.chest) {
      sendNotify('Колесо призов: сундук!', 'Выпал закрытый сундук на 150 монет.');
      if (settings?.stopOnChest) {
        running = false;
        await saveState({ isRunning: false, statusText: `Стоп: выпал закрытый сундук (спинов: ${nextSpinNum})` });
        return;
      }
    }

    if (parsed.valuable) {
      sendNotify('Ценный приз!', parsed.prizeText.slice(0, 140));
      if (settings?.spinWithoutStop === false) {
        running = false;
        await saveState({ isRunning: false, statusText: `ПАУЗА! Ценный приз: ${parsed.prizeText.slice(0, 80)}` });
        return;
      }
    }

    const latest = await chrome.storage.local.get({ isRunning: false });
    if (!latest.isRunning || stopRequested) {
      running = false;
      return;
    }

    await sleep(700 + Math.floor(Math.random() * 500));
    location.reload();
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    (async () => {
      if (msg.type === 'PING') {
        sendResponse({ ok: true, balance: getCoinBalance(), running });
      } else if (msg.type === 'STOP_SPIN') {
        stopRequested = true;
        sendResponse({ ok: true });
      } else if (msg.type === 'START_SPIN') {
        if (running) {
          sendResponse({ ok: false, error: 'Уже запущено' });
          return;
        }
        // Не блокируем ответ popup на долгий цикл
        if (msg.settings?.fastMode) {
          await saveState({ isRunning: true });
          runSingleFastSpin(msg.settings || {});
        } else {
          runSpinLoop(msg.settings || {});
        }
        sendResponse({ ok: true, started: true });
      } else if (msg.type === 'GET_CHEST_LINK') {
        const res = await getChestReferralLink();
        sendResponse(res);
      } else if (msg.type === 'RUN_DAILY_AND_MAYBE_SPIN') {
        debugMode = Boolean(msg.settings?.debug);
        const daily = await tryClaimDailyCoins();
        const bal = getCoinBalance();
        const threshold = Number(msg.settings?.autoSpinThreshold ?? 1000);
        if (daily.ok && bal !== null && bal >= threshold && bal >= 10 && !running) {
          log(`Баланс ${bal} >= порога ${threshold}, запускаю автопрокрутку`);
          if (msg.settings?.fastMode) {
            await saveState({ isRunning: true, fastSpinsDone: 0 });
            runSingleFastSpin(msg.settings || {});
          } else {
            runSpinLoop(msg.settings || {});
          }
          sendResponse({ ...daily, autoSpinStarted: true, balance: bal });
        } else {
          sendResponse({ ...daily, autoSpinStarted: false, balance: bal });
        }
      }
    })();
    return true;
  });

  // Автопродолжение фаст-мода после location.reload()
  chrome.storage.local.get({ isRunning: false, settings: {} }).then((st) => {
    if (st.isRunning && st.settings?.fastMode) {
      runSingleFastSpin(st.settings);
    }
  });
})();
