// The side navigation (templates/shell/navigation.html) of every page. <html data-rail> is expanded, compact or hidden.
// Wide screens keep the choice in localStorage; narrow screens open the rail as a drawer and never store it.
// The expanded width is draggable on wide screens (athena.rail.width); it sets --rail-drag, which athena.css reads.
// Load it in <head> without defer so the stored state and width apply before the first paint.
(() => {
  const KEY = 'athena.rail';
  const WIDTH_KEY = 'athena.rail.width';
  const WIDTH = { min: 200, max: 420, reset: 256, step: 16, bigStep: 64 };
  const STATES = ['expanded', 'compact', 'hidden'];
  const root = document.documentElement;
  const narrow = matchMedia('(max-width: 1024px)');
  // Icons follow the link label from /_sidebar.md and the admin model names.
  const LABEL_ICONS = {
    Home: 'house', Guides: 'book-open', Updates: 'clock', Tools: 'briefcase', Downloads: 'download', Contribute: 'plus', 'My account': 'user', 'Sign in': 'user', Administration: 'settings', 'API for agents': 'code', Articles: 'file-text', 'API keys': 'key-round', 'Download files': 'folder', 'Logged downloads': 'list', Users: 'users',
    Inicio: 'house', 'Guías': 'book-open', Actualizaciones: 'clock', Herramientas: 'briefcase', Descargas: 'download',
    Contribuir: 'plus', 'Mi cuenta': 'user', Ingresar: 'user', 'Administración': 'settings', 'API para agentes': 'code',
    'Artículos': 'file-text', 'Claves de API': 'key-round', 'Archivos de descarga': 'folder', 'Descargas registradas': 'list', Usuarios: 'users'
  };
  const tip = document.createElement('div');
  tip.className = 'rail-tip';
  tip.setAttribute('aria-hidden', 'true');

  const stored = () => {
    try { return localStorage.getItem(KEY); } catch { return null; }
  };
  const initial = () => (narrow.matches ? 'hidden' : STATES.includes(stored()) ? stored() : 'expanded');

  // Width: the stored preference is clamped to the window (at most 40% of it) but kept as chosen for larger windows.
  const maxWidth = () => Math.max(WIDTH.min, Math.min(WIDTH.max, Math.floor(innerWidth * 0.4)));
  const clampWidth = (value) => Math.round(Math.min(maxWidth(), Math.max(WIDTH.min, value)));
  let preferred = (() => {
    try { return Number(localStorage.getItem(WIDTH_KEY)) || WIDTH.reset; } catch { return WIDTH.reset; }
  })();
  const handle = document.createElement('div');
  handle.className = 'rail-resize';
  handle.tabIndex = 0;
  for (const [name, value] of Object.entries({ role: 'separator', 'aria-orientation': 'vertical', 'aria-controls': 'rail', 'aria-label': 'Ajustar el ancho de la navegación', 'aria-valuemin': WIDTH.min })) handle.setAttribute(name, value);

  function setWidth(value, remember) {
    const width = clampWidth(value);
    if (remember) {
      preferred = width;
      try { localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* private mode: the width lasts for this page only */ }
    }
    root.style.setProperty('--rail-drag', width + 'px');
    handle.setAttribute('aria-valuemax', maxWidth());
    handle.setAttribute('aria-valuenow', width);
    return width;
  }
  const currentWidth = () => Number(handle.getAttribute('aria-valuenow'));

  let dragOffset = 0;
  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    dragOffset = currentWidth() - event.clientX;
    root.classList.add('rail-resizing');
  });
  handle.addEventListener('pointermove', (event) => {
    if (handle.hasPointerCapture(event.pointerId)) setWidth(event.clientX + dragOffset, false);
  });
  handle.addEventListener('lostpointercapture', () => {
    root.classList.remove('rail-resizing');
    setWidth(currentWidth(), true);
  });
  handle.addEventListener('dblclick', () => setWidth(WIDTH.reset, true));
  handle.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? WIDTH.bigStep : WIDTH.step;
    const next = { ArrowLeft: currentWidth() - step, ArrowRight: currentWidth() + step, Home: WIDTH.min, End: WIDTH.max, Enter: WIDTH.reset }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setWidth(next, true);
  });

  // While the narrow drawer is open, everything beside the rail (on its path up to body) is inert.
  let inert = false;
  function setInert(on) {
    const rail = document.querySelector('#rail');
    if (!rail || on === inert) return;
    inert = on;
    for (let node = rail; node.parentElement && node !== document.body; node = node.parentElement) {
      for (const sibling of node.parentElement.children) if (sibling !== node) sibling.inert = on;
    }
  }

  function set(state, remember = !narrow.matches) {
    root.dataset.rail = state;
    if (remember) {
      try { localStorage.setItem(KEY, state); } catch { /* private mode: the state lasts for this page only */ }
    }
    const toggle = document.querySelector('.rail-toggle');
    if (toggle) {
      const action = narrow.matches ? 'Cerrar' : state === 'compact' ? 'Expandir' : 'Contraer';
      toggle.querySelector('.navigation-label').textContent = action;
      toggle.setAttribute('aria-label', action + ' la navegación');
      toggle.setAttribute('aria-expanded', String(state === 'expanded'));
    }
    document.querySelector('.rail-reveal')?.setAttribute('aria-expanded', String(state !== 'hidden'));
    tip.classList.remove('is-visible');
    setInert(narrow.matches && state === 'expanded');
    const rail = document.querySelector('#rail');
    // The kit reads these two: without the first it hides the navigation on phones.
    rail?.setAttribute('data-sidebar-initialized', 'true');
    rail?.setAttribute('aria-hidden', String(state === 'hidden'));
    if (state === 'hidden' && rail?.contains(document.activeElement)) document.querySelector('.rail-reveal')?.focus();
  }

  function decorate(scope = document) {
    scope.querySelectorAll('#rail li > a').forEach((link) => {
      if (link.querySelector(':scope > svg')) return;
      link.insertAdjacentHTML('afterbegin', athenaIcon(LABEL_ICONS[link.textContent.trim()] || 'circle'));
    });
  }

  function showTip(event) {
    const item = event.target.closest?.('#rail li > a, #rail .rail-toggle');
    if (!item || root.dataset.rail !== 'compact') {
      tip.classList.remove('is-visible');
      return;
    }
    const box = item.getBoundingClientRect();
    tip.textContent = item.textContent.trim() || item.getAttribute('aria-label');
    tip.style.top = box.top + box.height / 2 + 'px';
    tip.style.left = box.right + 10 + 'px';
    tip.classList.add('is-visible');
  }

  set(initial(), false);
  setWidth(preferred, false);

  document.addEventListener('DOMContentLoaded', () => {
    decorate();
    document.querySelector('#rail')?.append(handle); // Beside the nav, whose scroll area would clip it.
    document.body.append(tip);
    set(root.dataset.rail, false);
  });
  document.addEventListener('pointerover', showTip);
  document.addEventListener('focusin', showTip);
  document.addEventListener('focusout', () => tip.classList.remove('is-visible'));
  document.addEventListener('scroll', () => tip.classList.remove('is-visible'), true);

  document.addEventListener('click', (event) => {
    const control = event.target.closest('.rail-toggle, .rail-reveal');
    if (control?.matches('.rail-toggle')) {
      set(narrow.matches ? 'hidden' : root.dataset.rail === 'compact' ? 'expanded' : 'compact');
    } else if (control?.matches('.rail-reveal')) {
      set(root.dataset.rail === 'hidden' ? 'expanded' : 'hidden'); // As the key [
      // The drawer opens on the current page item, so the focus ring and the current tint mark one item.
      if (narrow.matches) (document.querySelector('#rail li > a[aria-current="page"]') || document.querySelector('#rail li > a'))?.focus();
    } else if (narrow.matches && root.dataset.rail === 'expanded' && (event.target.closest('#rail a') || !event.target.closest('#rail > nav'))) {
      set('hidden'); // A followed link or a tap outside closes the drawer.
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && narrow.matches && root.dataset.rail === 'expanded') {
      set('hidden');
      document.querySelector('.rail-reveal')?.focus();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest('input, textarea, select, [contenteditable]')) return;
    if (event.key === '[') set(root.dataset.rail === 'hidden' ? 'expanded' : 'hidden');
    if (event.key === ']' && !narrow.matches) set(root.dataset.rail === 'compact' ? 'expanded' : 'compact');
  });

  narrow.addEventListener('change', () => set(initial(), false));
  addEventListener('resize', () => {
    setWidth(preferred, false);
    // Docsify removes inert from the page when the window crosses its own width limit, just after this event.
    if (inert) requestAnimationFrame(() => { if (inert) { inert = false; setInert(true); } });
  });
  window.athenaRail = { decorate, set, closeDrawer() { if (narrow.matches) set('hidden', false); } };
})();
