(() => {
  if (window.__ymPetsInterceptorInstalled) return;
  window.__ymPetsInterceptorInstalled = true;

  const PET_URL_RE = /https:\/\/market\.yandex\.ru\/pets\?[^\s"']*pet_code=[0-9a-f-]{36}[^\s"']*/i;

  function emitUrl(raw) {
    const m = String(raw || '').match(PET_URL_RE);
    if (!m) return;
    window.postMessage(
      {
        source: 'YM_PETS_INTERCEPTOR',
        type: 'PET_URL_CAPTURED',
        url: m[0]
      },
      '*'
    );
  }

  // Перехват navigator.clipboard.writeText (работает даже в фоновой вкладке без фокуса!)
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    const origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = function (text) {
      try {
        emitUrl(text);
      } catch (_) {}
      return origWriteText(text);
    };
  }

  // Перехват navigator.clipboard.write (ClipboardItem)
  if (navigator.clipboard && typeof navigator.clipboard.write === 'function') {
    const origWrite = navigator.clipboard.write.bind(navigator.clipboard);
    navigator.clipboard.write = function (items) {
      try {
        for (const item of items || []) {
          if (item && typeof item.getType === 'function' && item.types?.includes('text/plain')) {
            item.getType('text/plain').then((blob) => blob.text()).then(emitUrl).catch(() => {});
          }
        }
      } catch (_) {}
      return origWrite(items);
    };
  }

  // Перехват DataTransfer.prototype.setData (работает для copy-event библиотек вроде copy-to-clipboard)
  if (window.DataTransfer && typeof DataTransfer.prototype.setData === 'function') {
    const origSetData = DataTransfer.prototype.setData;
    DataTransfer.prototype.setData = function (format, data) {
      try {
        emitUrl(data);
      } catch (_) {}
      return origSetData.call(this, format, data);
    };
  }

  // Запасной перехват для старых способов копирования через execCommand('copy')
  const origExecCommand = document.execCommand;
  if (typeof origExecCommand === 'function') {
    document.execCommand = function (cmd, ...args) {
      try {
        if (String(cmd || '').toLowerCase() === 'copy') {
          const sel = window.getSelection ? String(window.getSelection() || '') : '';
          emitUrl(sel);
          const active = document.activeElement;
          if (active && typeof active.value === 'string') {
            emitUrl(active.value);
          }
        }
      } catch (_) {}
      return origExecCommand.call(this, cmd, ...args);
    };
  }
})();
