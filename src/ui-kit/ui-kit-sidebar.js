/*! ui-kit 1.2.0 | Licenses: THIRD-PARTY-LICENSES.md
 */
// The side navigation with data-variant="inset": open, as icons or hidden, with a width of its own, and a drawer over the page below 768 px.
// In <head> without defer, so that the stored state applies before the first paint. The state is on <html> (data-sidebar-state, --sidebar-open-width), and src/layouts.css does the rest.
// So a framework can render, replace or remove the navigation at any time. An element of the app is held only while its drawer or its menu is open.
(() => {
  const STATES = ['open', 'icons', 'hidden'];
  const ICONS_WIDTH = 49, MINIMUM = 200, MAXIMUM = 420, NORMAL = 256;
  const ICONS_BELOW = 130, HIDDEN_BELOW = 24; // While dragging
  const STEP = 16, LARGE_STEP = 64;
  const inset = '.app-navigation[data-variant="inset"]';
  const root = document.documentElement;
  const phone = matchMedia('(width < 48rem)');
  const maximum = () => Math.max(MINIMUM, Math.min(MAXIMUM, Math.floor(innerWidth * 0.4)));
  const limit = value => Math.round(Math.min(maximum(), Math.max(MINIMUM, value)));
  const findToggle = () => document.querySelector('[data-sidebar-toggle]:not(.app-navigation *)');
  const hasModal = () => Boolean(document.querySelector('dialog:modal'));

  // ---------- State ----------
  const storageKey = ['ui-kit.sidebar', root.dataset.sidebarKey].filter(Boolean).join('.');
  let stored;
  try { stored = JSON.parse(localStorage.getItem(storageKey)); } catch { /* No storage, or not our text: the start values. */ }
  let state = STATES.includes(stored?.state) ? stored.state : 'open';
  let width = Number(stored?.width) || NORMAL; // As chosen: a small window shows less of it, a larger one all of it again.
  const store = () => { try { localStorage.setItem(storageKey, JSON.stringify({ state, width })); } catch { /* For this page only. */ } };

  function drawHandle(handle) {
    const shownWidth = limit(width);
    handle.setAttribute('aria-valuemax', maximum());
    handle.setAttribute('aria-valuenow', { open: shownWidth, icons: ICONS_WIDTH, hidden: 0 }[state]);
    handle.setAttribute('aria-valuetext', { open: `${shownWidth} px`, icons: handle.dataset.iconsText, hidden: handle.dataset.hiddenText }[state] ?? state);
  }
  function drawButtons() {
    for (const button of document.querySelectorAll('[data-sidebar-toggle]')) {
      // The browser itself tells whether the popover of a button is open.
      if (phone.matches && button.hasAttribute('popovertarget')) button.removeAttribute('aria-expanded');
      else button.setAttribute('aria-expanded', phone.matches ? Boolean(n) : button.dataset.sidebarToggle === 'icons' ? state === 'open' : state !== 'hidden');
    }
  }
  function draw() {
    root.dataset.sidebarState = state;
    root.style.setProperty('--sidebar-open-width', `${limit(width)}px`);
    document.querySelectorAll('sidebar-handle').forEach(drawHandle);
    drawButtons();
  }
  function set(nextState, nextWidth = width) {
    closeMenu();
    hideTip();
    if (nextState === 'hidden' && !phone.matches && document.activeElement?.closest(`${inset} > nav`)) findToggle()?.focus();
    state = nextState;
    width = nextWidth;
    draw();
  }
  const choose = (...values) => { set(...values); store(); };
  const toggle = other => choose(state === 'open' || (other === 'hidden' && state !== 'hidden') ? other : 'open');

  // ---------- The handle ----------
  let drag;
  // While dragging, the width is in this style sheet and goes only to what moves. On <html> each step would compute the style of all elements of the page again.
  const dragStyle = new CSSStyleSheet();
  const drawDrag = () => dragStyle.replaceSync(`:is(${inset} > nav, ${inset} + .app-frame, sidebar-handle), ${inset} + .app-frame::before { transition: none !important; }${state === 'open' ? `
    ${inset} { --sidebar-width: ${width}px; } ${inset} + .app-frame { margin-left: ${width}px; } ${inset} + .app-frame::before { left: ${width}px; }` : ''}`);
  const handleEvents = {
    pointerdown(event) {
      if (event.button !== 0) return;
      event.preventDefault();
      this.setPointerCapture(event.pointerId);
      // From the pointer to the edge, so that the edge does not jump to the pointer.
      drag = { widthBefore: width, distance: state === 'hidden' ? 0 : (state === 'open' ? limit(width) : ICONS_WIDTH) - event.clientX };
      root.classList.add('sidebar-dragging');
      width = limit(width);
      drawDrag();
      document.adoptedStyleSheets.push(dragStyle);
    },
    pointermove(event) {
      if (!drag) return;
      const edge = event.clientX + drag.distance;
      const nextState = edge >= ICONS_BELOW ? 'open' : edge >= HIDDEN_BELOW ? 'icons' : 'hidden';
      const nextWidth = nextState === 'open' ? limit(edge) : width;
      if (nextState === state && nextWidth === width) return;
      drag.hasChanged = true;
      if (nextState === state) {
        width = nextWidth;
        drawHandle(this);
      } else set(nextState, nextWidth);
      drawDrag();
    },
    dblclick() { choose('open', NORMAL); },
    keydown(event) {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const step = event.shiftKey ? LARGE_STEP : STEP, shownWidth = limit(width);
      const keys = {
        ArrowLeft: () => state === 'open' && shownWidth > MINIMUM ? choose('open', limit(shownWidth - step)) : choose(state === 'open' ? 'icons' : 'hidden'),
        ArrowRight: () => state === 'open' ? choose('open', limit(shownWidth + step)) : state === 'icons' ? choose('open', MINIMUM) : choose('icons'),
        Home: () => choose('open', MINIMUM),
        End: () => choose('open', maximum()),
        Enter: () => choose('open', NORMAL),
      };
      if (!Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      keys[event.key]();
    },
  };
  // On the document: there it comes too when a framework removes the handle during a drag.
  document.addEventListener('lostpointercapture', () => {
    if (!drag) return;
    const { widthBefore, hasChanged } = drag;
    drag = null;
    root.classList.remove('sidebar-dragging');
    if (state !== 'open' || !hasChanged) width = widthBefore; // The next opening has the width from before, not the smallest one.
    draw();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== dragStyle);
    if (hasChanged) store();
  });
  customElements.define('sidebar-handle', class extends HTMLElement {
    static observedAttributes = ['data-icons-text', 'data-hidden-text'];
    constructor() {
      super();
      for (const [type, action] of Object.entries(handleEvents)) this.addEventListener(type, action);
    }
    connectedCallback() {
      for (const [name, value] of Object.entries({ role: 'separator', tabindex: 0, 'aria-orientation': 'vertical', 'aria-valuemin': 0, 'aria-controls': this.closest('.sidebar')?.id })) if (value !== undefined) this.setAttribute(name, value);
      drawHandle(this);
    }
    attributeChangedCallback() { drawHandle(this); }
  });

  // ---------- The drawer, below 768 px ----------
  let n = null; // The open drawer, with its name in page-beside-sidebar.js
// Part of the sidebar script of Basecoat and of sidebar-inset.js (build.mjs puts it there; n is the sidebar). While the sidebar is open over the page, everything beside it, on each level up to <body>, is inert: a screen reader does not walk into the covered page.
// Only what is set here is taken back. Dialogs, toasts and live regions that stand beside the sidebar stay reachable.
const elementsMadeInert = new Set();
const makeRestInert = () => {
  for (let element = n; element.parentElement && element !== document.body; element = element.parentElement) {
    // A router can put new content into the page while the sidebar is open.
    newContentObserver.observe(element.parentElement, { childList: true });
    for (const sibling of element.parentElement.children) {
      if (sibling === element || sibling.inert || sibling.matches('dialog, .toaster, [aria-live], [role="status"], [role="alert"], [role="log"], script, style')) continue;
      sibling.inert = true;
      elementsMadeInert.add(sibling);
    }
  }
};
const newContentObserver = new MutationObserver(makeRestInert);
const setRestInert = isInert => {
  if (isInert) return makeRestInert();
  newContentObserver.disconnect();
  for (const element of elementsMadeInert) element.inert = false;
  elementsMadeInert.clear();
};
  // The CSS of Basecoat reads these attributes.
  const markDrawer = (sidebar, isOpen) => {
    sidebar.dataset.sidebarInitialized = 'true';
    sidebar.setAttribute('aria-hidden', !isOpen);
    sidebar.inert = !isOpen;
  };
  function openDrawer() {
    // An app that opens its navigation as a popover does all of this itself.
    n = document.querySelector(`${inset}:not([popover])`);
    if (!n) return;
    markDrawer(n, false);
    void n.offsetWidth; // The place from which it slides in
    markDrawer(n, true);
    setRestInert(true);
    drawButtons();
    [...n.querySelectorAll('[aria-current="page"]'), ...n.querySelectorAll('a, button')].find(element => element.checkVisibility())?.focus();
  }
  function closeDrawer() {
    if (!n) return;
    const sidebar = n;
    n = null;
    setRestInert(false);
    drawButtons();
    if (!sidebar.isConnected) return;
    findToggle()?.focus({ preventScroll: true });
    markDrawer(sidebar, false);
  }
  phone.addEventListener('change', () => {
    // Between the drawer and the sidebar nothing moves: the browser computes the new values once without transitions.
    root.classList.add('sidebar-starting');
    n = null;
    setRestInert(false);
    for (const sidebar of document.querySelectorAll(`${inset}:not([popover])`)) for (const name of ['data-sidebar-initialized', 'aria-hidden', 'inert']) sidebar.removeAttribute(name);
    set(state);
    void root.offsetWidth;
    root.classList.remove('sidebar-starting');
  });
  addEventListener('popstate', closeDrawer);
  // New buttons get their value, and a drawer that a framework removes takes inert from the page with it.
  new MutationObserver(() => {
    if (n && !n.isConnected) closeDrawer();
    drawButtons();
  }).observe(document, { childList: true, subtree: true });

  // ---------- Icons: the entries of a group as a menu beside its icon ----------
  let menu, menuAtPress;
  const ownLists = new WeakSet(), ownToggles = new WeakSet();
  function setOpen(details, isOpen) {
    ownToggles.add(details);
    details.open = isOpen;
  }
  function openMenu(details, list) {
    menu = { details, list, name: details.getAttribute('name'), wasOpen: details.open };
    ownLists.add(list);
    list.popover = 'auto';
    if (!menu.wasOpen) {
      details.removeAttribute('name'); // With it the browser closes the other group of this name.
      setOpen(details, true);
    }
    list.showPopover();
    list.style.top = `${Math.max(8, Math.min(details.getBoundingClientRect().top, innerHeight - list.offsetHeight - 8))}px`;
  }
  function closeMenu() {
    if (!menu) return;
    const { details, list, name, wasOpen } = menu;
    menu = null;
    if (list.matches(':popover-open')) list.hidePopover();
    list.removeAttribute('popover');
    list.style.removeProperty('top');
    if (!list.getAttribute('style')) list.removeAttribute('style');
    if (wasOpen) return;
    setOpen(details, false);
    if (name !== null) details.setAttribute('name', name);
  }
  // An app that remembers its open groups does not see the events of the menu.
  document.addEventListener('toggle', event => {
    if (event.target === menu?.list && !menu.list.matches(':popover-open')) closeMenu();
    if (ownLists.has(event.target) || ownToggles.delete(event.target)) event.stopImmediatePropagation();
  }, true);
  // A press outside of the menu closes it before the click comes: a press on its own icon must not open it again.
  document.addEventListener('pointerdown', () => { menuAtPress = menu?.details; }, true);
  document.addEventListener('click', event => {
    hideTip();
    const details = state === 'icons' && !phone.matches && event.target.closest?.(`${inset} > nav summary`)?.parentElement;
    const list = details && !details.closest('ul[popover]') && details.querySelector(':scope > ul');
    if (!list) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const isOpen = menu?.details === details || (event.detail > 0 && menuAtPress === details);
    closeMenu();
    if (!isOpen) openMenu(details, list);
  }, true);

  // ---------- Icons: the name of an entry beside its icon ----------
  let tip;
  const hideTip = () => tip?.classList.remove('is-visible');
  function textOf(element) {
    const texts = [], walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) texts.push(walker.currentNode.data.trim());
    return texts.filter(Boolean).join(' ');
  }
  function showTip({ target }) {
    const item = state === 'icons' && !phone.matches && target.closest?.(`${inset} > nav :is(a, button, summary, [data-sidebar-tip]):not(ul[popover] *)`);
    const text = item && !item.title && (item.dataset.sidebarTip ?? item.getAttribute('aria-label') ?? textOf(item));
    if (!text) return hideTip();
    tip ??= Object.assign(document.createElement('div'), { className: 'sidebar-tip' });
    tip.setAttribute('aria-hidden', 'true');
    // Not before the first need: a framework can still be reading the HTML.
    if (!tip.isConnected) document.body.append(tip);
    const box = item.getBoundingClientRect();
    tip.textContent = text;
    tip.style.top = `${box.top + box.height / 2}px`;
    tip.classList.add('is-visible');
  }
  document.addEventListener('pointerover', event => { if (event.pointerType !== 'touch') showTip(event); });
  root.addEventListener('pointerleave', hideTip);
  document.addEventListener('focusin', event => { if (event.target.matches(':focus-visible')) showTip(event); });
  document.addEventListener('focusout', hideTip);
  document.addEventListener('scroll', event => {
    hideTip();
    if (event.target.matches?.(`${inset} > nav > section`)) closeMenu();
  }, true);

  // ---------- The page ----------
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-sidebar-toggle]');
    // The path is from before the listeners of the app: these can have replaced the link already.
    const path = event.composedPath();
    const isControl = path.some(element => element.matches?.('a, button'));
    if (button && !phone.matches) {
      event.preventDefault(); // A popover that the button opens on a phone stays closed here.
      toggle(button.dataset.sidebarToggle);
    } else if (menu && isControl && path.includes(menu.list)) closeMenu();
    else if (n && (event.target === n || (isControl && path.includes(n) && !path.some(element => element.matches?.('[data-keep-mobile-sidebar-open]'))))) closeDrawer();
    else if (button && !n) openDrawer();
  });
  // On the window: a listener of the app on the document comes first, and can prevent the event.
  addEventListener('keydown', event => {
    if (event.key === 'Escape') hideTip();
    if (event.defaultPrevented || hasModal()) return;
    if (event.key === 'Escape' && n) {
      event.preventDefault();
      closeDrawer();
    }
    // On a Spanish keyboard [ is AltGr and another key, and Windows reports it as Ctrl and Alt.
    if (phone.matches || event.metaKey || ((event.ctrlKey || event.altKey) && !event.getModifierState('AltGraph'))) return;
    const [target] = event.composedPath();
    const other = { '[': 'hidden', ']': 'icons' }[event.key];
    if (other && !target.isContentEditable && !target.closest?.('input, textarea, select')) toggle(other);
  });
  addEventListener('resize', () => set(state));

  window.uiKitSidebar = {
    set(nextState, { remember = true } = {}) {
      if (!STATES.includes(nextState)) throw new Error(`The side navigation has no state "${nextState}", only ${STATES.join(', ')}`);
      (remember ? choose : set)(nextState);
    },
    closeDrawer,
  };
  draw();
})();
