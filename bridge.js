(() => {
  'use strict';

  // On-demand CSS bridge for Document PiP windows. The MAIN-world floating.js cannot read
  // content-script CSS (it never appears in document.styleSheets), so this ISOLATED-world
  // script pre-fetches styles.css (declared in web_accessible_resources, douyin-only,
  // use_dynamic_url) and hands the text back via a primitive string CustomEvent.detail
  // (Chrome/Blink nulls cross-world Objects) prefixed with the per-request nonce.
  let cachedCss = '';
  let inflight = null;

  function loadCss() {
    if (cachedCss) return Promise.resolve(cachedCss);
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
          const res = await fetch(chrome.runtime.getURL('styles.css'));
          if (res.ok) cachedCss = await res.text();
        }
      } catch (_) {}
      inflight = null;
      return cachedCss;
    })();
    return inflight;
  }

  // Pre-fetch immediately at startup so cachedCss is ready synchronously when PiP opens.
  loadCss();

  function dispatchCssReady(css, nonce) {
    const payload = nonce ? `${nonce}\n${css || ''}` : (css || '');
    try {
      window.dispatchEvent(new CustomEvent('dy-im-anchor:css-ready', { detail: payload }));
    } catch (_) {}
  }

  window.addEventListener('dy-im-anchor:need-css', (e) => {
    let nonce = typeof e?.detail === 'string' ? e.detail : '';
    if (!nonce) {
      try {
        nonce = document.documentElement?.dataset?.dyCssNonce || '';
      } catch (_) {}
    }
    if (cachedCss) {
      dispatchCssReady(cachedCss, nonce);
      return;
    }
    loadCss().then((css) => dispatchCssReady(css, nonce));
  });
})();
