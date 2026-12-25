(() => {
  'use strict';

  // On-demand CSS bridge for Document PiP windows (ISOLATED world fetch is exempt from page CSP
  // and avoids exposing styles.css in web_accessible_resources).
  let cachedCss = '';

  window.addEventListener('dy-im-anchor:need-css', async () => {
    try {
      if (!cachedCss && typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
        const res = await fetch(chrome.runtime.getURL('styles.css'));
        if (res.ok) cachedCss = await res.text();
      }
    } catch (_) {}
    try {
      window.dispatchEvent(new CustomEvent('dy-im-anchor:css-ready', { detail: cachedCss || '' }));
    } catch (_) {}
  });
})();
