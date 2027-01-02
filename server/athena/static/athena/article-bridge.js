/* Athena injects this bridge into every HTML article, before the closing body tag. The page has an opaque origin. */
(() => {
  'use strict';
  const root = document.documentElement;
  const post = data => parent.postMessage(data, '*');
  const setTheme = value => { if (value === 'dark' || value === 'light') root.dataset.theme = value; };
  const setLang = value => {
    if (value === 'es' || value === 'en') document.dispatchEvent(new CustomEvent('athena:lang', { detail: value }));
  };
  // The reader puts the current theme and language in the frame URL, so the first paint already matches.
  const query = new URLSearchParams(location.search);
  setTheme(query.get('theme'));
  setLang(query.get('lang'));
  // In Athena the page around the frame can be a sheet, with the ground --surface. Where the document paints html or body with the ground
  // of the window (a color from the reader, '' without a sheet), they get --surface here. Another ground stays.
  let ground = query.get('ground');
  const styles = new CSSStyleSheet();
  document.adoptedStyleSheets.push(styles);
  function paintGround() {
    // First without our color, and without a transition: the computed value is then the one that the document wants.
    styles.replaceSync('html, body { transition: none !important; }');
    const painted = [root, document.body].filter(element => getComputedStyle(element).backgroundColor === ground).map(element => element.localName);
    styles.replaceSync(painted.length ? `${painted} { transition: none !important; background-color: var(--surface) !important; }` : '');
  }
  // An article can change its colors later: with an attribute, or with a style element.
  const colors = new MutationObserver(paintGround);
  for (const element of [root, document.body]) colors.observe(element, { attributes: true });
  colors.observe(document.head, { childList: true, characterData: true, subtree: true });
  paintGround();
  addEventListener('message', event => {
    if (event.source !== parent || !event.data || typeof event.data !== 'object') return;
    const { type, value } = event.data;
    if (type === 'athena:theme') setTheme(value);
    if (type === 'athena:lang') setLang(value);
    if (type === 'athena:theme' || type === 'athena:ground') {
      ground = type === 'athena:ground' ? value : event.data.ground;
      paintGround();
    }
    if (type === 'athena:viewport' && Number.isFinite(value?.top) && Number.isFinite(value?.height)) {
      document.dispatchEvent(new CustomEvent('athena:viewport', { detail: { top: value.top, height: value.height } }));
    }
    if (type === 'athena:images-closed' && Number.isInteger(event.data.index)) {
      document.dispatchEvent(new CustomEvent('athena:images-closed', { detail: { index: event.data.index } }));
    }
    // Live status of the links marked with data-athena-status: {href: {state: 'online'|'offline', checked_at}}.
    // Athena checks them every 5 minutes; a link that Athena did not check is not in the items.
    if (type === 'athena:status' && event.data.items && typeof event.data.items === 'object') {
      document.dispatchEvent(new CustomEvent('athena:status', { detail: event.data.items }));
    }
    if (type === 'athena:focus' && typeof value === 'string') {
      const heading = document.getElementById(value);
      if (!heading?.matches('h2, h3')) return;
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  });
  // The Athena image viewer covers the whole window, outside the frame. Items: [{src, caption, alt}]; Athena accepts
  // only this article's /article-images/<id>/ URLs, at most 50, and sends athena:images-closed with the last index.
  const text = value => typeof value === 'string' ? value : '';
  window.athena = Object.freeze({
    openImages(items, index = 0) {
      post({ type: 'athena:images', items: Array.from(items || [], item => ({ src: text(item?.src), caption: text(item?.caption), alt: text(item?.alt) })), index: Number(index) || 0 });
    }
  });
  // In Athena the frame is as tall as this page, up to 100000 px. Below that it gets no vertical scrollbar of its own:
  // the bar would make the text narrower, and so the page taller than its frame.
  let height = -1;
  function report() {
    // Wide content has a horizontal bar, at most 20 px high: a browser may give other sizes while the user zooms.
    const bar = Math.min(Math.max(innerHeight - visualViewport.height, 0), 20);
    const next = Math.ceil(root.getBoundingClientRect().height + bar);
    if (parent !== window) root.style.overflowY = next > 100000 ? 'auto' : 'hidden';
    if (next !== height) { height = next; post({ type: 'athena:height', value: next }); }
  }
  // Athena draws the page tree ("En esta página") from h2[id] and h3[id]; <meta name="athena-outline" content="off">
  // turns it off. top is the heading top in this document; Athena adds the frame position.
  let outlineSent = null;
  let outlinePending = false;
  function outline() {
    outlinePending = false;
    const off = document.querySelector('meta[name="athena-outline"]')?.getAttribute('content')?.trim().toLowerCase() === 'off';
    const items = off ? [] : Array.from(document.querySelectorAll('h2[id], h3[id]'), heading => ({
      id: heading.id,
      text: heading.textContent.replace(/\s+/g, ' ').trim(),
      level: heading.tagName === 'H2' ? 1 : 2,
      top: Math.round(heading.getBoundingClientRect().top + scrollY)
    }));
    const json = JSON.stringify(items);
    if (json !== outlineSent) { outlineSent = json; post({ type: 'athena:outline', items }); }
  }
  function queueOutline() {
    if (outlinePending) return;
    outlinePending = true;
    requestAnimationFrame(outline);
  }
  new MutationObserver(queueOutline).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['id', 'content'] });
  new ResizeObserver(() => { report(); queueOutline(); }).observe(root);
  addEventListener('load', () => { report(); queueOutline(); paintGround(); });
  document.addEventListener('toggle', () => { report(); queueOutline(); }, true);
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      post({ type: 'athena:search' });
    }
  });
  // The reader sees no input in the frame. After one it does not go back to an old place any more.
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) addEventListener(type, () => post({ type: 'athena:input' }), { capture: true, passive: true });
  // The frame is as tall as its content, so an in-page link scrolls the Athena page instead of the frame.
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href^="#"]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let id = link.getAttribute('href').slice(1);
    try { id = decodeURIComponent(id); } catch { /* Keep a malformed escape as written. */ }
    const target = id && document.getElementById(id);
    if (!target) return;
    event.preventDefault();
    post({ type: 'athena:scroll', value: target.getBoundingClientRect().top });
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  });
  post({ type: 'athena:ready' });
  queueOutline();
})();
