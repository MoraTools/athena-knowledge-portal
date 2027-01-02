// Blocking head script: resolve preferences before styles or page content can paint.
(function (root) {
  'use strict';
  const prefix = 'suite.athena.';
  const resolveTheme = (stored, dark) => stored === 'dark' || stored === 'light' ? stored : dark ? 'dark' : 'light';
  function resolveLang(stored, languages) {
    if (stored === 'en' || stored === 'es') return stored;
    for (const language of languages || []) {
      const match = String(language).toLowerCase().match(/^(en|es)(?:-|$)/);
      if (match) return match[1];
    }
    return 'es';
  }
  function read(key) {
    try { return root.localStorage.getItem(prefix + key); } catch { return null; }
  }
  const storedValueAfterToggle = (next, browser) => next === browser ? null : next;
  root.SuiteBoot = { resolveTheme, resolveLang, storedValueAfterToggle, read };
  if (!root.document) return;
  const html = root.document.documentElement;
  // The choice that a reader made for the side navigation before UI kit 1.2.0, once. The old keys stay: 1.28.1 reads them after a rollback.
  try {
    const state = root.localStorage.getItem('athena.rail');
    const width = root.localStorage.getItem('athena.rail.width');
    if (!root.localStorage.getItem('ui-kit.sidebar') && (state || width)) {
      root.localStorage.setItem('ui-kit.sidebar', JSON.stringify({ state: state === 'compact' ? 'icons' : state === 'hidden' ? state : 'open', width: Number(width) || 256 }));
    }
  } catch { /* No storage: the navigation starts open. */ }
  // An icon of the UI kit as HTML, the same as {% icon %} in a template; {% script_icons %} lists the names.
  const icons = root.document.getElementById('script-icons')?.content;
  root.athenaIcon = (name) => icons?.getElementById(name)?.innerHTML || '';
  // The ground of the window while the page is a sheet on it, else ''. An HTML article with this ground takes the one of the sheet (article-bridge.js).
  root.athenaWindowGround = () => (parseFloat(root.getComputedStyle(root.document.querySelector('.app-frame')).getPropertyValue('--sheet-edge'))
    ? root.getComputedStyle(html).backgroundColor : '');
  html.dataset.theme = resolveTheme(read('theme'), root.matchMedia('(prefers-color-scheme: dark)').matches);
  html.lang = resolveLang(read('lang'), root.navigator.languages);
  if (html.lang === 'en') {
    html.classList.add('suite-translating');
    root.setTimeout(() => html.classList.remove('suite-translating'), 1500);
  }
  // Reader shell only: a script that fails to load, or no render after 10 s, turns the loading line into an error.
  function failBoot() {
    const status = root.document.querySelector('.boot-status');
    if (!status || 'failed' in status.dataset) return;
    status.dataset.failed = '';
    const reload = root.document.createElement('a');
    reload.href = root.location.href;
    reload.className = 'text-link';
    reload.textContent = 'Volver a cargar';
    // A same-page link with a hash does not reload by itself.
    reload.addEventListener('click', (event) => { event.preventDefault(); root.location.reload(); });
    status.replaceChildren('No se pudo cargar Athena. ', reload);
    if (root.AthenaI18n) root.AthenaI18n.translate();
  }
  root.addEventListener('error', (event) => { if (event.target instanceof root.HTMLScriptElement) failBoot(); }, true);
  root.setTimeout(failBoot, 10000);
})(typeof window === 'undefined' ? globalThis : window);
