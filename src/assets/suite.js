(() => {
  'use strict';
  const html = document.documentElement;
  const { resolveTheme, resolveLang, storedValueAfterToggle, read } = window.SuiteBoot;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const browserTheme = () => resolveTheme(null, media.matches);
  const browserLang = () => resolveLang(null, navigator.languages);
  function save(key, value) {
    try {
      if (value === null) localStorage.removeItem('suite.athena.' + key);
      else localStorage.setItem('suite.athena.' + key, value);
    } catch { /* A blocked store keeps the choice for this page only. */ }
  }
  function labels() {
    const es = html.lang === 'es';
    for (const button of document.querySelectorAll('[data-suite-toggle]')) {
      const theme = button.dataset.suiteToggle === 'theme';
      const light = html.dataset.theme === 'dark';
      const label = theme
        ? es ? `Cambiar a tema ${light ? 'claro' : 'oscuro'}` : `Switch to ${light ? 'light' : 'dark'} theme`
        : es ? 'Switch the language to English' : 'Cambiar el idioma a español';
      button.setAttribute('aria-label', label);
      button.title = theme ? label : es ? 'English' : 'Español';
    }
  }
  // The media metas serve the first paint; a stored choice overrides the system theme. Not from a computed style: that
  // makes the browser lay out the page once more.
  const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
  const colors = Object.fromEntries(metas.map((meta) => [/dark/.test(meta.media) ? 'dark' : 'light', meta.content]));
  function applyTheme(theme) {
    html.dataset.theme = theme;
    labels();
    metas.forEach((meta) => { meta.content = colors[theme]; });
    document.dispatchEvent(new CustomEvent('suite:theme', { detail: { theme } }));
  }
  function applyLang(lang) {
    html.lang = lang;
    labels();
    document.dispatchEvent(new CustomEvent('suite:lang', { detail: { lang } }));
  }
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-suite-toggle]');
    if (!button) return;
    if (button.dataset.suiteToggle === 'theme') {
      const next = html.dataset.theme === 'dark' ? 'light' : 'dark';
      save('theme', storedValueAfterToggle(next, browserTheme()));
      applyTheme(next);
    } else {
      const next = html.lang === 'en' ? 'es' : 'en';
      save('lang', storedValueAfterToggle(next, browserLang()));
      applyLang(next);
    }
  });
  media.addEventListener('change', () => { if (!read('theme')) applyTheme(browserTheme()); });
  window.addEventListener('languagechange', () => { if (!read('lang')) applyLang(browserLang()); });
  window.addEventListener('storage', (event) => {
    if (event.key === 'suite.athena.theme') applyTheme(resolveTheme(read('theme'), media.matches));
    if (event.key === 'suite.athena.lang') applyLang(resolveLang(read('lang'), navigator.languages));
  });
  applyTheme(html.dataset.theme); // boot.js set the language and suite-i18n.js has just translated the page.
})();
