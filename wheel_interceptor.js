(() => {
  if (window.__ymWheelInterceptorInstalled) return;
  window.__ymWheelInterceptorInstalled = true;

  let captureUntil = 0;

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== 'YM_WHEEL_EXT') return;
    if (event.data.type === 'ARM_SPIN_CAPTURE') {
      captureUntil = Date.now() + (event.data.ttlMs || 8000);
    } else if (event.data.type === 'DISARM_SPIN_CAPTURE') {
      captureUntil = 0;
    }
  });

  function shouldInspect(url) {
    if (Date.now() > captureUntil) return false;
    return typeof url === 'string' && !/\.(png|jpe?g|webp|svg|css|js|woff2?)(\?|$)/i.test(url);
  }

  function emitResponse(url, status, bodyText) {
    if (!bodyText || bodyText.length < 2) return;
    const trimmed = bodyText.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return;
    try {
      const json = JSON.parse(trimmed);
      window.postMessage(
        {
          source: 'YM_WHEEL_INTERCEPTOR',
          type: 'SPIN_RESPONSE',
          url,
          status,
          payload: json
        },
        '*'
      );
    } catch (_) {
      // не JSON — игнорируем
    }
  }

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      if (shouldInspect(url)) {
        res.clone().text().then((text) => emitResponse(url, res.status, text)).catch(() => {});
      }
    } catch (_) {}
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__ymUrl = typeof url === 'string' ? url : String(url || '');
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      try {
        if (shouldInspect(this.__ymUrl) && (!this.responseType || this.responseType === 'text')) {
          emitResponse(this.__ymUrl, this.status, this.responseText);
        }
      } catch (_) {}
    });
    return origSend.apply(this, args);
  };
})();
