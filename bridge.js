(() => {
  'use strict';

  // On-demand CSS bridge for Document PiP windows. The MAIN-world floating.js cannot read
  // content-script CSS (it never appears in document.styleSheets), so this ISOLATED-world
  // script fetches styles.css (declared in web_accessible_resources, douyin-only,
  // use_dynamic_url) and hands the text back via a window event.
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

  window.addEventListener('dy-im-anchor:need-css', async () => {
    const css = await loadCss();
    try {
      window.dispatchEvent(new CustomEvent('dy-im-anchor:css-ready', { detail: css || '' }));
    } catch (_) {}
  });
})();
