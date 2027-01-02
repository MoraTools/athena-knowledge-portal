import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const bootSource = read('src/assets/boot.js');
const context = vm.createContext({});
vm.runInContext(bootSource, context);
const boot = context.SuiteBoot;
for (const [stored, dark, expected] of [[null, true, 'dark'], [null, false, 'light'], ['light', true, 'light'], ['dark', false, 'dark'], ['invalid', true, 'dark']]) {
  assert.equal(boot.resolveTheme(stored, dark), expected);
}
for (const [stored, languages, expected] of [[null, ['fr', 'en-US', 'es'], 'en'], [null, ['es-PE', 'en'], 'es'], ['en', ['es'], 'en'], [null, ['fr'], 'es'], ['invalid', ['es-MX'], 'es']]) {
  assert.equal(boot.resolveLang(stored, languages), expected);
}
assert.equal(boot.storedValueAfterToggle('dark', 'dark'), null);
assert.equal(boot.storedValueAfterToggle('en', 'es'), 'en');

// A Descargas file row: the title, file name, note and family heading are content; its size, date and "Notas de la versión"
// link are interface text, so the translator must not skip the whole row (round 6 #7).
{
  const content = read('src/assets/suite-i18n.js').match(/const content = '([^']*)'/)[1].split(',');
  assert.ok(!content.includes('.catalog-item>section'), 'The whole file row is not content.');
  for (const part of ['.catalog-item>section>:is(strong', 'code', 'p)', '.download-archive h3']) assert.ok(content.includes(part), part);
  new Function(read('src/assets/suite-i18n.js'));  // The file parses: a syntax error drops the English interface.
  // Round 6 contract 2: the status chip and the hidden chip destination in a tag row are interface text.
  assert.ok(!content.includes('.tag-list') && content.includes('.tag-list span:not(.status'), 'Only the tag names in a tag row are content.');
}

// An English page is translated once as a whole, then only what changes; the Spanish page is left as it is.
{
  const text = (value) => ({ nodeType: 3, isConnected: true, nodeValue: value });
  const element = (...children) => {
    const node = { nodeType: 1, isConnected: true, children, closest: () => null, matches: () => false, getAttribute: () => null, querySelectorAll: () => [] };
    for (const child of children) child.parentElement = node;
    return node;
  };
  const open = (lang, body, times = []) => {
    const page = { walked: [], listeners: {}, documentElement: { lang, classList: { remove() {} } } };
    const context = {
      Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 }, NodeFilter: { SHOW_TEXT: 4 }, location: { hash: '' },
      MutationObserver: class { constructor(callback) { page.change = callback; } observe() {} disconnect() {} },
      document: {
        body, documentElement: page.documentElement, querySelectorAll: (selector) => (selector.startsWith('time[datetime]') ? times : []), addEventListener: (name, handler) => { page.listeners[name] = handler; },
        createTreeWalker(root) {
          page.walked.push(root);
          const nodes = root.children.filter((node) => node.nodeType === 3);
          return { nextNode() { this.currentNode = nodes.shift(); return this.currentNode; } };
        }
      }
    };
    context.window = context;
    vm.runInNewContext(read('src/assets/suite-i18n.js'), context);
    return page;
  };
  const [title, added, gone] = [text('Detalles'), text('Cancelar'), text('Eliminar')];
  const [body, bar] = [element(title), element(added)];
  const page = open('en', body);
  assert.equal(title.nodeValue, 'Details');
  gone.isConnected = false;
  element(gone);
  page.change([{ type: 'childList', addedNodes: [bar, gone] }]);
  assert.deepEqual([added.nodeValue, gone.nodeValue], ['Cancel', 'Eliminar'], 'A node that already left the page stays as it is.');
  added.nodeValue = 'Eliminar';
  page.change([{ type: 'characterData', target: added }]);
  assert.equal(added.nodeValue, 'Delete');
  added.nodeValue = 'Buscar «$& $1» en todo Athena';
  page.change([{ type: 'characterData', target: added }]);
  assert.equal(added.nodeValue, 'Search «$& $1» in all of Athena', 'The words of the reader stay as written.');
  added.nodeValue = 'Eliminar';
  assert.deepEqual(page.walked.map((root) => [body, bar].indexOf(root)), [0, 1], 'A change does not walk the whole page again.');
  page.documentElement.lang = 'es';
  body.children.push(added);
  page.listeners['suite:lang']();
  assert.deepEqual([title.nodeValue, added.nodeValue], ['Detalles', 'Eliminar']);
  assert.equal(open('es', element(text('Detalles'))).walked.length, 0);
  // The Latin American number format is for numbers only: a Spanish time keeps 24 hours.
  const time = { getAttribute: () => '2026-11-16T15:05', closest: () => null, querySelector: () => null, textContent: '16/11/2026 15:05' };
  for (const [lang, expected] of [['es', '16 nov 2026, 15:05'], ['en', 'Nov 16, 2026, 3:05 PM']]) {
    open(lang, element(), [time]);
    assert.equal(time.textContent.replace(/\s/g, ' '), expected);
  }
}

// The reader loading shell: a failed script or no render after 10 s turns the status line into an error with a reload link.
{
  class Script {}
  const listeners = {};
  const timers = [];
  const status = { dataset: {}, children: [], replaceChildren(...nodes) { this.children = nodes; } };
  let reloaded = 0;
  let translated = 0;
  const page = {
    HTMLScriptElement: Script,
    localStorage: { getItem: () => null },
    matchMedia: () => ({ matches: false }),
    navigator: { languages: ['es'] },
    location: { href: 'https://athena.example.test/#/guides', reload() { reloaded += 1; } },
    setTimeout: (callback, delay) => timers.push([callback, delay]),
    addEventListener: (name, handler, capture) => { listeners[name] = [handler, capture]; },
    AthenaI18n: { translate() { translated += 1; } },
    document: {
      documentElement: { dataset: {}, classList: { add() {} } },
      getElementById: () => null,
      querySelector: (selector) => (selector === '.boot-status' ? status : null),
      createElement: () => ({ listeners: {}, addEventListener(name, handler) { this.listeners[name] = handler; } })
    }
  };
  vm.runInContext(bootSource, vm.createContext({ window: page }));
  assert.equal(listeners.error[1], true, 'Script load errors do not bubble: listen in the capture phase.');
  assert.equal(timers.at(-1)[1], 10000);
  listeners.error[0]({ target: {} });
  assert.equal(status.children.length, 0, 'An image or other resource error leaves the loading line.');
  listeners.error[0]({ target: new Script() });
  const [text, link] = status.children;
  assert.equal(text, 'No se pudo cargar Athena. ');
  assert.equal(link.textContent, 'Volver a cargar');
  assert.equal(link.href, page.location.href);
  let prevented = false;
  link.listeners.click({ preventDefault() { prevented = true; } });
  assert.ok(prevented && reloaded === 1, 'The link reloads the page, also on a hash route.');
  assert.equal(translated, 1);
  timers.at(-1)[0]();
  assert.equal(status.children[1], link, 'The timer after a script error keeps one error line.');
}
// A template with its {% include %} parts in place, for the order of the head.
const templates = 'server/athena/templates/';
const whole = (path) => read(path).replace(/\{% include '(shell\/[^']+)'[^%]*%\}/g, (_match, part) => whole(templates + part));
for (const path of ['src/index.html', 'src/request-access.html', templates + 'registration/login.html', templates + 'registration/password_change_form.html', templates + 'admin/base_site.html']) {
  const source = path.includes('/registration/') ? whole(templates + 'base.html').replace('{% block page %}{% endblock %}', () => whole(path)) : whole(path);
  assert(source.indexOf('/assets/boot.js') < source.indexOf('rel="stylesheet"'), path + ': boot must precede styles');
  assert.equal((source.match(/data-suite-toggle=/g) || []).length, 2, path + ': exactly two toggles');
  assert(!/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(source), path + ': external scripts only');
}
// Anonymous home entry must leave direct article links alone, including share link targets.
{
  const source = read('src/assets/public-entry.js');
  function open(path, mark = null, blocked = false) {
    const location = new URL(path, 'https://athena.example.test');
    const redirects = [];
    let hashchange;
    location.replace = (target) => redirects.push(target);
    const storage = {
      getItem: (key) => key === 'athena.public' ? mark : null,
      setItem: (key, value) => { assert.equal(key, 'athena.public'); mark = value; }
    };
    vm.runInNewContext(source, {
      URL, location,
      get sessionStorage() { if (blocked) throw new Error('Storage blocked'); return storage; },
      history: { replaceState: (_state, _title, url) => { location.href = url; } },
      addEventListener: (event, handler) => { assert.equal(event, 'hashchange'); hashchange = handler; }
    });
    return { location, redirects, mark: () => mark, goHome() { location.hash = '#/'; hashchange(); } };
  }
  const login = ['/accounts/login/'];
  for (const hash of ['', '#', '#/', '#/README', '#/README.md']) assert.deepEqual(open('/' + hash).redirects, login);
  const article = open('/#/content/public-article');
  assert.deepEqual(article.redirects, []);
  article.goHome();
  assert.deepEqual(article.redirects, login);
  assert.deepEqual(open('/#/search?q=recorder').redirects, []);
  const visitor = open('/?keep=1&biblioteca=otra&biblioteca=publica#/content/public-article');
  assert.equal(visitor.location.href, 'https://athena.example.test/?keep=1#/content/public-article');
  assert.equal(visitor.mark(), '1');
  visitor.goHome();
  assert.deepEqual(visitor.redirects, []);
  assert.deepEqual(open('/', visitor.mark()).redirects, []);
  assert.deepEqual(open('/', null, true).redirects, login);
  const blocked = open('/?biblioteca=publica', null, true);
  assert.equal(blocked.location.search, '');
  blocked.goHome();
  assert.deepEqual(blocked.redirects, []);
}
// The three stylesheets in cascade order: Django's layer, the kit, Athena. No page loads the suite tokens, which HTML articles
// and the PDF export read.
for (const path of ['src/index.html', 'server/athena/templates/base.html', 'server/athena/templates/admin/base_site.html']) {
  assert.deepEqual([...whole(path).matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((match) => match[1]),
    ["{% ui 'django.css' %}", "{% ui 'ui-kit/ui-kit.css' %}", "{% ui 'athena.css' %}"], path);
}
const adminBase = read('server/athena/templates/admin/base_site.html');
assert(/suite-i18n\.js[\s\S]*suite\.js[\s\S]*admin-lang\.js[\s\S]*<\/body>/.test(adminBase), 'admin: suite scripts at the end of the body');
// Colour literals and old token names: none in athena.css, which reads the variables of the kit.
{
  const css = read('src/athena.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert(!/#[\da-f]{3,8}\b|\b(?:rgba?|hsla?)\(|:\s*(?:black|white)\b/i.test([...css.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]).join(';')), 'athena.css: colour literal');
  const kit = read('src/ui-kit/ui-kit.css');
  const own = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
  for (const [, name] of css.matchAll(/var\((--[\w-]+)/g)) assert(own.has(name) || kit.includes(name + ':'), 'athena.css: ' + name + ' is not a variable of the kit');
  assert(!/\*\s*\{[^{}]*\btransition(?:-\w+)*:(?!\s*none)/.test(css), 'athena.css: a transition on every element; with the borders of the kit a theme change then stops a long article for a second');
}
const tokenSource = read('src/assets/suite-tokens.css');
const nonTokenSource = tokenSource.replace(/(?:@media[^{}]*\{)?[^{}]*\{[^{}]*--(?:rail|bg):[^{}]*\}/g, '');
assert(!/#[\da-f]{3,8}\b|\brgba?\(/i.test(nonTokenSource), 'Color literals belong only to theme token blocks');
// The colors of the kit under the older names: an HTML article, a PDF and the bar of the browser have the look of the pages.
{
  const kit = read('src/ui-kit/ui-kit.css').match(/:root\{[^}]*--background:[^}]*/)[0];
  const colors = (name) => { const [, light, dark, both] = kit.match(new RegExp(`;--${name}:(?:light-dark\\((#\\w+),(#\\w+)\\)|(#\\w+))`)); return [light || both, dark || both]; };
  const blocks = [...tokenSource.matchAll(/\{color-scheme:(light|dark);([^}]*)\}/g)];
  assert.deepEqual(blocks.map(([, theme]) => theme), ['light', 'dark', 'dark']);
  for (const [name, kitName] of Object.entries({
    rail: 'sidebar', bg: 'background', surface: 'card', 'surface-strong': 'muted', border: 'border', 'border-strong': 'input', text: 'foreground', 'text-muted': 'muted-foreground',
    accent: 'primary', 'accent-edge': 'primary-edge', 'accent-text': 'link-text', 'on-accent': 'primary-foreground', focus: 'ring', ok: 'status-ok', warn: 'status-warning', crit: 'destructive',
    'crit-text': 'destructive', info: 'status-info'
  })) for (const [, theme, block] of blocks) assert.equal(`;${block}`.match(new RegExp(`;--${name}:([^;]+)`))[1], colors(kitName)[theme === 'dark' ? 1 : 0], `suite-tokens.css: --${name}, ${theme}`);
  for (const path of ['server/athena/templates/shell/head.html', 'src/request-access.html']) {
    assert.deepEqual([...read(path).matchAll(/<meta name="theme-color"[^>]*content="([^"]+)"/g)].map((match) => match[1]), colors('background'), path);
  }
}
assert(!/data-variant|URLSearchParams|document\.cookie/.test(bootSource + read('src/assets/suite.js')), 'No preview state or cookies');
console.log('Suite preferences, browser fallbacks, reset rules, public entry, head ordering, CSP and token boundaries passed.');

const urlIndex = process.argv.indexOf('--url');
if (urlIndex === -1) process.exit(0);
const origin = new URL(process.argv[urlIndex + 1]).origin;
const topbar = process.argv.includes('--topbar');
const widths = topbar ? [1440, 960, 390] : [1440, 390];
const sessionIndex = process.argv.indexOf('--session');
const session = sessionIndex === -1 ? '' : process.argv[sessionIndex + 1];
const shotsIndex = process.argv.indexOf('--screenshots');
const shots = shotsIndex === -1 ? null : process.argv[shotsIndex + 1];
const profile = mkdtempSync(join(tmpdir(), 'athena-theme-chrome-'));
const chrome = spawn(process.env.CHROME || 'chromium', ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--lang=es', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let socket;
try {
  let port;
  for (let i = 0; i < 100; i++) {
    try { port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; break; } catch { await delay(100); }
  }
  assert(port, 'Chromium must start');
  const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
  socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let serial = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text + ': ' + (message.params.exceptionDetails.exception?.description || ''));
    if (!message.id) return;
    const item = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) item.reject(new Error(JSON.stringify(message.error)));
    else item.resolve(message.result);
  };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  }
  async function ready(path) {
    for (let i = 0; i < 100; i++) {
      const done = await evaluate(`document.readyState === 'complete' && !!window.AthenaI18n && ${path.includes('#/') ? "!!document.querySelector('.markdown-section h1')" : 'true'}`);
      if (done) { await evaluate('document.fonts.ready'); await delay(150); return; }
      await delay(100);
    }
    throw new Error('Page did not render: ' + path);
  }
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  let init;
  async function navigate(path, theme = 'dark', lang = 'en', width = 1440) {
    if (init) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: init });
    // Admin views reject unknown query parameters: leave the page first, then load the plain URL.
    const admin = path.startsWith('/admin/');
    if (admin) await send('Page.navigate', { url: 'about:blank' });
    const marker = String(Date.now()) + '-' + serial;
    init = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__suiteTestNavigation=${JSON.stringify(marker)};localStorage.setItem('suite.athena.theme',${JSON.stringify(theme)});localStorage.setItem('suite.athena.lang',${JSON.stringify(lang)});for(const key of ['ui-kit.sidebar','athena.rail','athena.rail.width'])localStorage.removeItem(key);` })).identifier;
    await send('Emulation.setDeviceMetricsOverride', { width, height: width === 390 ? 844 : 900, deviceScaleFactor: 1, mobile: width === 390 });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    const target = new URL(origin + path);
    if (!admin) target.searchParams.set('suite-test', marker);
    await send('Page.navigate', { url: target.href });
    for (let i = 0; i < 100; i++) {
      if (await evaluate(`window.__suiteTestNavigation === ${JSON.stringify(marker)} && location.origin === ${JSON.stringify(origin)}`)) break;
      await delay(50);
    }
    await ready(path);
  }
  const routes = topbar ? [
    ['home', '/#/'], ['guides', '/#/guides'], ['article', '/#/content/core-framework'],
    ['search', '/#/search?q=credential+vault'], ['downloads', '/#/downloads']
  ] : [
    ['home', '/#/'], ['guides', '/#/guides'], ['article', '/#/content/domxpath'], ['search', '/#/search?q=recorder'],
    ['tools', '/#/tools'], ['updates', '/#/updates'], ['signin', '/accounts/login/'], ['admin-signin', '/admin/login/']
  ];
  const issues = [];
  const djangoStrings = new Map();
  // Django's own Spanish catalogs: built-in admin strings stay Spanish (manager's decision) and are listed apart.
  const catalog = (() => {
    const django = join(new URL('.venv/lib/', root).pathname, readdirSync(new URL('.venv/lib/', root)).find((name) => name.startsWith('python')) || '', 'site-packages/django');
    const files = ['conf/locale/es/LC_MESSAGES/django.po', 'contrib/admin/locale/es/LC_MESSAGES/django.po', 'contrib/admin/locale/es/LC_MESSAGES/djangojs.po', 'contrib/auth/locale/es/LC_MESSAGES/django.po'].map((file) => join(django, file));
    const sources = [];
    for (const file of files.filter(existsSync)) {
      const unquote = (block) => [...block.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((match) => JSON.parse('"' + match[1] + '"')).join('');
      for (const entry of readFileSync(file, 'utf8').split(/\n\n+/)) {
        const id = entry.match(/^msgid ((?:".*"\n?)+)/m);
        for (const match of entry.matchAll(/^msgstr(?:\[\d\])? ((?:".*"\n?)+)/gm)) {
          const text = unquote(match[1]).trim();
          if (!text || id && unquote(id[1]).trim() === text || text.replace(/%(?:\([^)]+\))?[sd]/g, '').replace(/[^\p{L}]/gu, '').length < 2) continue;
          sources.push('^' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%(?:\\\([^)]+\\\)|\([^)]+\))?[sd]/g, '.+?') + ':?$');
        }
      }
    }
    return sources;
  })();
  assert(catalog.length > 100, 'Django Spanish catalogs must load');
  const spanish = await (async () => {
    await navigate('/?biblioteca=publica#/');
    return evaluate('Object.keys(AthenaI18n.dictionary).filter(x => AthenaI18n.dictionary[x] !== x)');
  })();
  const dictionarySet = JSON.stringify(spanish);
  const catalogSource = JSON.stringify(catalog);
  async function audit(name) {
    const [result, builtIn] = await evaluate(`(() => {
      const spanish = new Set(${dictionarySet});
      const django = ${catalogSource}.map((source) => new RegExp(source, 'iu'));
      const found = new Set();
      const builtIn = new Set();
      const languagePattern = /[¿¡]|\\b(?:el|los|las|una|usted|contraseña|contraseñas|artículos|pública|públicos|guías|sesión|administración|buscar|ingresar|descargar|archivos|lectura|escritura|última|volver|demasiados|intentos|nueva|antigua|debe|puede|necesita|contener|caracteres|introduzca|verificar|obligatorio|ha|con|para|que|no hay|más|añadir|modificar|eliminar|guardar|seleccione|seleccionado|actualmente|cambiar|fecha|hora|hoy|ahora|filtro|ninguno)\\b/i;
      const admin = location.pathname.startsWith('/admin/');
      // Athena's dictionary claims a string first; otherwise a match in Django's catalog is a built-in string.
      const check = (value) => {
        // Row controls name the row's own (user) title after the verb.
        const text = value.trim().replace(/^(?:Go to|View|Edit|Delete|Download): .*/s, '');
        if (!text) return;
        const isDjango = admin && django.some((pattern) => pattern.test(text));
        if (spanish.has(text) || !isDjango && languagePattern.test(text)) found.add(text);
        else if (isDjango) builtIn.add(text);
      };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (AthenaI18n.eligible(node.parentElement) && !node.parentElement.closest('time,.timeline-month>h2,.post-meta,code,.search-result__meta small,.page-title,.markdown-section>h1')) check(node.nodeValue);
      }
      for (const element of document.querySelectorAll('[placeholder],[aria-label],[title],[data-sidebar-tip],input[type=submit]')) {
        if (AthenaI18n.eligible(element)) for (const attr of ['placeholder','aria-label','title','data-icons-text','data-hidden-text','data-sidebar-tip', ...(element.matches('input[type=submit]') ? ['value'] : [])]) check(element.getAttribute(attr) || '');
      }
      return [[...found], [...builtIn]];
    })()`);
    console.log(`English interface audit ${name}: ${result.length ? JSON.stringify(result) : '[]'}`);
    if (builtIn.length) console.log(`  Django built-in strings (expected Spanish) ${name}: ${JSON.stringify(builtIn)}`);
    for (const text of builtIn) djangoStrings.set(text, (djangoStrings.get(text) || 0) + 1);
    issues.push(...result.map((text) => name + ': ' + text));
  }
  // Text contrast of every visible text element on its real, composited background (WCAG 2 ratio, computed colours).
  const contrast = [];
  async function measureContrast(name, theme) {
    const rows = await evaluate(`(() => {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const rgba = (color) => { context.clearRect(0, 0, 1, 1); context.fillStyle = '#000'; context.fillStyle = color; context.fillRect(0, 0, 1, 1); const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
      const over = (top, bottom) => top.slice(0, 3).map((value, index) => value * top[3] + bottom[index] * (1 - top[3])).concat(1);
      const luminance = (color) => { const [r, g, b] = color.slice(0, 3).map((value) => { value /= 255; return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
      function background(element) {
        const layers = [];
        for (let node = element; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (/url\\(/.test(style.backgroundImage)) return null;
          const color = rgba(style.backgroundColor);
          if (color[3] > 0) layers.push(color);
          if (color[3] >= 1) break;
        }
        return layers.reverse().reduce((base, layer) => over(layer, base), rgba(getComputedStyle(document.documentElement).backgroundColor));
      }
      const tokens = Object.fromEntries(['--foreground', '--muted-foreground', '--primary-foreground', '--destructive'].map((name) => [rgba(getComputedStyle(document.documentElement).getPropertyValue(name)).join(), name]));
      function role(element, style) {
        if (element.closest('button,.button,input[type=submit],input[type=button],summary.button,[role=tab]')) return 'button text';
        if (element.closest('a')) return 'links';
        if (style.textTransform === 'uppercase' && /Consolas|monospace/.test(style.fontFamily)) return 'labels';
        return { '--foreground': 'main text', '--muted-foreground': 'muted text', '--destructive': 'error text' }[tokens[rgba(style.color).join()]] || 'other text';
      }
      const rows = [];
      const opaque = (element) => { for (let node = element; node; node = node.parentElement) if (parseFloat(getComputedStyle(node).opacity) < 1) return false; return true; };
      for (const element of document.querySelectorAll('body *')) {
        if (!element.checkVisibility({ visibilityProperty: true }) || ![...element.childNodes].some((node) => node.nodeType === 3 && node.nodeValue.trim())) continue;
        const box = element.getBoundingClientRect();
        if (box.width < 2 || box.height < 2 || element.closest('.sr-only,[aria-hidden=true],:disabled,[aria-disabled=true]') || !opaque(element)) continue;
        const style = getComputedStyle(element);
        const ground = background(element);
        if (!ground) continue;
        const ink = over(rgba(style.color), ground);
        rows.push({ role: role(element, style), ratio: Math.round(ratio(ink, ground) * 100) / 100, sample: element.textContent.trim().slice(0, 40), color: style.color, ground: 'rgb(' + ground.slice(0, 3).map(Math.round).join(' ') + ')' });
      }
      for (const field of document.querySelectorAll('input[placeholder],textarea[placeholder]')) {
        if (!field.checkVisibility() || field.disabled) continue;
        const ground = background(field);
        if (ground) rows.push({ role: 'placeholders', ratio: Math.round(ratio(over(rgba(getComputedStyle(field, '::placeholder').color), ground), ground) * 100) / 100, sample: field.placeholder, color: getComputedStyle(field, '::placeholder').color, ground: 'rgb(' + ground.slice(0, 3).map(Math.round).join(' ') + ')' });
      }
      return rows;
    })()`);
    for (const row of rows) contrast.push({ page: name, theme, ...row });
  }
  async function checkLayout(name, theme, lang, width) {
    const state = await evaluate(`(() => {
      const html = document.documentElement;
      const toggles = [...document.querySelectorAll('[data-suite-toggle]')];
      const boxes = toggles.map(x => x.getBoundingClientRect());
      return { width:html.clientWidth, scroll:html.scrollWidth, theme:html.dataset.theme, lang:html.lang, visible:getComputedStyle(document.body).visibility, smallDisplay:[...document.querySelectorAll('body *')].filter(x=>x.checkVisibility() && !x.matches('html[data-sidebar-state=icons] .app-name span') && [...x.childNodes].some(n=>n.nodeType===3&&n.nodeValue.trim()) && /Cormorant/.test(getComputedStyle(x).fontFamily.split(',')[0]) && parseFloat(getComputedStyle(x).fontSize)<22).map(x=>x.tagName+'.'+x.className+':'+getComputedStyle(x).fontSize), oldFonts:[...document.fonts].filter(f=>/Archivo|Courier|Sigurd/.test(f.family)).map(f=>f.family), clipped:[...document.querySelectorAll('body *')].filter(x=>{ if (!x.checkVisibility({visibilityProperty:true}) || ![...x.childNodes].some(n=>n.nodeType===3&&n.nodeValue.trim())) return false; for (let p=x.parentElement;p&&p!==document.body;p=p.parentElement){ const o=getComputedStyle(p); if (/auto|scroll|hidden|clip/.test(o.overflowX) || o.position==='fixed') return false; } const r=x.getBoundingClientRect(); return r.width>0 && (r.left < -1 || r.right > html.clientWidth + 1); }).map(x=>x.tagName+'.'+x.className+': '+x.textContent.trim().slice(0,30)), lastToggle:toggles.at(-1)?.getBoundingClientRect().right, toggles:boxes.map(x=>({x:x.x,y:x.y,width:x.width,height:x.height})), count:toggles.length, colors:getComputedStyle(html).getPropertyValue('--background').trim() };
    })()`);
    assert.equal(state.theme, theme, name);
    assert.equal(state.lang, lang, name);
    assert.equal(state.visible, 'visible', name);
    assert(state.scroll <= state.width + 1, `${name}: horizontal scroll ${JSON.stringify(state)}`);
    assert.equal(state.count, 2, name);
    assert.deepEqual(state.smallDisplay, [], `${name}: Cormorant below 22px`);
    assert.deepEqual(state.oldFonts, [], `${name}: old font faces`);
    assert.deepEqual(state.clipped, [], `${name}: text clipped at the viewport edge`);
    assert(state.lastToggle >= width - 48, `${name}: toggles must end at the far right`);
    assert(state.toggles.every((box) => box.width > 0 && box.x >= 0 && box.x + box.width <= width && box.y < 52), `${name}: toggles clipped`);
    if (topbar) {
      const bar = await evaluate(`(() => {
        const input = document.querySelector('#athena-search-input'), rect = input.getBoundingClientRect();
        const current = document.querySelector('.reader-breadcrumb [aria-current]');
        const parent = document.querySelector('.breadcrumb-parent');
        return { fields:document.querySelectorAll('input[type=search]').length, inBar:!!input.closest('.top-bar'), visible:input.checkVisibility(), left:rect.left, right:rect.right, width:rect.width, h1:document.querySelectorAll('.markdown-section h1').length, old:!!document.querySelector('#guide-filter,#guide-tag,#download-filter,.rail-search-button,.rail-search-slot,.command-title'), parent:!!parent?.checkVisibility(), linked:[...document.querySelectorAll('.reader-breadcrumb a')].every(a=>a.getAttribute('href')?.startsWith('#/')), current:current?.textContent, heading:document.querySelector('.markdown-section h1')?.textContent, title:document.title, targets:[...document.querySelectorAll('.top-bar button')].filter(e=>e.checkVisibility()).map(e=>e.getBoundingClientRect().height) };
      })()`);
      assert.equal(bar.fields, 1, name + ': one field');
      assert(bar.inBar && bar.visible && bar.left >= 0 && bar.right <= width && bar.width > 40, name + ': visible field');
      assert.equal(bar.h1, 1, name + ': one page heading');
      assert(!bar.old && bar.linked, name + ': old controls gone and crumbs linked');
      assert(bar.title.includes('Athena'), name + ': route title');
      if (name.startsWith('article')) assert.equal(bar.current, bar.heading, 'Authored article title stays literal.');
      if (width <= 760) assert(bar.targets.every(h=>h>=44), name + ': 44px controls');
    }
    if (shots) {
      mkdirSync(shots, { recursive: true });
      const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      writeFileSync(join(shots, `${name}-${theme}-${lang}-${width}.png`), Buffer.from(image.data, 'base64'));
    }
  }
  // Public screens, then the same reader with an isolated test account.
  for (const [name, path] of routes.filter(([name]) => !topbar || name !== 'downloads')) {
    for (const width of widths) for (const theme of ['dark', 'light']) for (const lang of ['es', 'en']) {
      await navigate(path, theme, lang, width);
      await checkLayout(name, theme, lang, width);
      if (lang === 'en' && width === 1440 && theme === 'dark') await audit(name);
      if (lang === 'es' && width === 1440) await measureContrast(name, theme);
    }
  }
  if (session) {
    await send('Network.setCookie', { name: 'sessionid', value: session, url: origin, httpOnly: true, sameSite: 'Lax' });
    for (const [name, path] of (topbar ? routes : [...routes.filter(([name]) => !name.endsWith('signin')), ['downloads', '/#/downloads'], ['account', '/#/account'], ['password', '/accounts/password_change/']])) {
      for (const width of widths) for (const [theme, lang] of (topbar ? [['dark', 'es'], ['dark', 'en'], ['light', 'es'], ['light', 'en']] : [['dark', 'en'], ['light', 'es']])) {
        await navigate(path, theme, lang, width);
        await checkLayout(name + '-account', theme, lang, width);
        if (lang === 'en' && width === 1440) await audit(name + '-account');
        if (width === 1440) await measureContrast(name + '-account', theme);
      }
    }
    if (!topbar) {
    // Admin pages: every combination of width, theme and language.
    await navigate('/admin/athena/article/', 'dark', 'es');
    const articlePath = await evaluate(`new URL(document.querySelector('#result_list a[href*="/change/"]').href).pathname`);
    const adminRoutes = [['admin-index', '/admin/'], ['admin-articles', '/admin/athena/article/'], ['admin-article-form', articlePath],
      ['admin-users', '/admin/auth/user/'], ['admin-api-keys', '/admin/athena/apikey/'], ['admin-password', '/admin/password_change/']];
    for (const [name, path] of adminRoutes) {
      for (const width of widths) for (const theme of ['dark', 'light']) for (const lang of ['es', 'en']) {
        await navigate(path, theme, lang, width);
        await checkLayout(name, theme, lang, width);
        if (lang === 'en' && width === 1440 && theme === 'dark') await audit(name);
        if (lang === 'es' && width === 1440) await measureContrast(name, theme);
      }
    }
    // Admin toggles work in place: theme and language flip, and Athena's own strings follow the language.
    await navigate('/admin/auth/user/', 'dark', 'es');
    await evaluate(`document.querySelector('[data-suite-toggle=theme]').click(); document.querySelector('[data-suite-toggle=lang]').click()`);
    await delay(100);
    assert.deepEqual(await evaluate(`[document.documentElement.dataset.theme, document.documentElement.lang, document.querySelector('#directory-title').textContent, getComputedStyle(document.body).backgroundColor === getComputedStyle(document.documentElement).getPropertyValue('--background').trim() || getComputedStyle(document.body).backgroundColor]`).then((value) => value.slice(0, 3)), ['light', 'en', 'Users']);
    await evaluate(`document.activeElement.blur()`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.deepEqual(await evaluate(`(() => { const style = getComputedStyle(document.activeElement); return [document.activeElement.matches(':focus-visible'), style.outlineWidth, style.outlineStyle]; })()`), [true, '2px', 'solid'], 'admin focus outline');
  }
  }
  if (topbar) {
    assert(session, '--topbar requires an isolated test session');
    await navigate('/#/guides', 'dark', 'es', 390);
    assert.equal(await evaluate(`document.querySelector('#search-scope').hidden`), false);
    await evaluate(`document.querySelector('[data-sidebar-toggle]').click()`);
    await send('Input.dispatchKeyEvent', { type:'keyDown', key:'k', code:'KeyK', modifiers:2, windowsVirtualKeyCode:75 });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'k', code:'KeyK', modifiers:2, windowsVirtualKeyCode:75 });
    assert.deepEqual(await evaluate(`[document.querySelector('#rail').getAttribute('aria-hidden'),document.activeElement.id]`), ['true','athena-search-input']);
    await send('Input.insertText', { text:'framework' });
    const filtered = await evaluate(`document.querySelector('#guide-count').textContent`);
    assert.match(filtered, /^[1-9]/);
    await evaluate(`document.querySelector('[data-suite-toggle=lang]').click()`);
    assert.equal(await evaluate(`document.querySelector('#athena-search-input').value`), 'framework', 'Language switch retains a scoped query.');
    const key = async (key, code=key, modifiers=0) => {
      await send('Input.dispatchKeyEvent', { type:'keyDown', key, code, modifiers, ...(key === 'Enter' ? { windowsVirtualKeyCode:13, text:'\r' } : key === 'Escape' ? { windowsVirtualKeyCode:27 } : {}) });
      await send('Input.dispatchKeyEvent', { type:'keyUp', key, code, modifiers });
    };
    await key('k','KeyK',4);
    assert.equal(await evaluate(`document.querySelector('#athena-search-input').selectionEnd`), 9, 'Cmd+K selects the field.');
    await key('Escape');
    assert.equal(await evaluate(`document.querySelector('#athena-search-input').value`), '');
    assert.equal(await evaluate(`document.activeElement.id`), 'athena-search-input');
    await key('Escape');
    assert.notEqual(await evaluate(`document.activeElement.id`), 'athena-search-input');
    await evaluate(`document.querySelector('#athena-search-input').focus()`);
    await key('Enter');
    assert.equal(await evaluate('location.hash'), '#/guides', 'Empty Enter does nothing.');
    await send('Input.insertText', {text:'no-such-guide-7283'});
    assert.equal(await evaluate(`document.querySelector('#guide-count').textContent`), '0 results');
    assert.equal(await evaluate(`document.querySelector('.library-empty').hidden`), false);
    await evaluate(`document.querySelector('#search-scope').click()`);
    assert.equal(await evaluate(`document.querySelector('#search-scope').hidden`), true);
    assert.notEqual(await evaluate(`document.querySelector('#guide-count').textContent`), '0 results', 'Removing scope restores all guides.');
    await evaluate(`document.querySelector('#athena-search-input').value='credential vault'`);
    await key('Enter'); await delay(500);
    assert.match(await evaluate('location.hash'), /^#\/search\?q=credential\+vault$/);
    await navigate('/#/guides','dark','es',1440);
    await evaluate(`document.querySelector('#athena-search-input').focus()`);
    await send('Input.insertText',{text:'framework'}); await key('Enter'); await delay(500);
    assert.match(await evaluate('location.hash'), /type=guide/);
    assert.equal(await evaluate(`document.querySelector('#athena-search-type').value`),'guide');
    await navigate('/#/downloads','light','en',960);
    assert.equal(await evaluate(`document.querySelector('#search-scope span').textContent`),'In Downloads');
    await evaluate(`document.querySelector('#athena-search-input').focus()`);
    await send('Input.insertText',{text:'no-such-file-7283'});
    assert.equal(await evaluate(`document.querySelector('#download-count').textContent`),'0 files');
    await evaluate(`document.querySelector('#search-scope').click()`);
    assert.notEqual(await evaluate(`document.querySelector('#download-count').textContent`),'0 files');
    await navigate('/#/content/core-framework','dark','es',1040);
    assert.deepEqual(await evaluate(`[document.querySelector('.reader-breadcrumb ol').classList.contains('is-collapsed'), document.querySelector('.top-bar').scrollWidth <= document.querySelector('.top-bar').clientWidth + 1]`),[true,true],'Long crumbs collapse beside the open navigation.');
    await evaluate(`document.querySelector('.crumb-collapse summary').click()`);
    assert.equal(await evaluate(`document.querySelector('.crumb-menu a').checkVisibility()`),true);
    if(shots) { const image=await send('Page.captureScreenshot',{format:'png'}); writeFileSync(join(shots,'article-crumb-menu-dark-es-1040.png'),Buffer.from(image.data,'base64')); }
    for(const route of ['/#/tools','/#/updates','/#/account','/#/api','/#/missing-route','/#/content/missing-article']) {
      await navigate(route,'light','en',390);
      await checkLayout(route.split('/').at(-1),'light','en',390);
    }
    await navigate('/#/guides','dark','es',390);
    await evaluate(`document.querySelector('.skip-link').focus()`); await key('Enter');
    assert.equal(await evaluate('location.hash'),'#/guides','Skip link must not change the reader route.');
    assert.equal(await evaluate(`document.activeElement.matches('#page-content')`),true,'Skip link focuses the main content.');
    console.log('Top bar scopes, counts, Enter, empty Enter, Ctrl/Cmd+K, drawer, Escape, collapsed crumbs, route headings and skip link passed.');
  }
  await navigate('/#/guides', 'light', 'en');
  // Toggles must persist overrides, clear browser-equivalent choices, and translate repeat renders.
  await evaluate(`localStorage.removeItem('suite.athena.theme');document.querySelector('[data-suite-toggle=theme]').click()`);
  assert.equal(await evaluate(`localStorage.getItem('suite.athena.theme')`), 'dark');
  await send('Page.reload'); await ready('/#/guides');
  // The init script selects light on navigation; remove it before checking persistent reload behavior.
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: init }); init = null;
  await evaluate(`document.querySelector('[data-suite-toggle=theme]').click()`);
  await send('Page.reload'); await ready('/#/guides');
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'dark');
  await evaluate(`document.querySelector('[data-suite-toggle=theme]').click()`);
  assert.equal(await evaluate(`localStorage.getItem('suite.athena.theme')`), null);
  const browserLang = await evaluate('SuiteBoot.resolveLang(null,navigator.languages)');
  await evaluate(`document.querySelector('[data-suite-toggle=lang]').click()`);
  const nextLang = await evaluate('document.documentElement.lang');
  assert.equal(await evaluate(`localStorage.getItem('suite.athena.lang')`), nextLang === browserLang ? null : nextLang);
  await send('Page.reload'); await ready('/#/guides');
  assert.equal(await evaluate('document.documentElement.lang'), nextLang);
  await evaluate(`document.querySelector('[data-suite-toggle=lang]').click()`);
  await evaluate(`document.activeElement.blur()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  const focus = await evaluate(`(() => { const style = getComputedStyle(document.activeElement); return [document.activeElement.matches(':focus-visible'), style.outlineWidth, style.outlineOffset]; })()`);
  assert.deepEqual(focus, [true, '2px', '2px']);
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-suite-toggle=lang]')).transitionDuration`), '0s');
  if (djangoStrings.size) console.log(`Django built-in strings left in Spanish (not failures): ${JSON.stringify([...djangoStrings.keys()])}`);
  const summary = {};
  for (const row of contrast) {
    const key = row.theme + ' · ' + row.role;
    summary[key] = summary[key] || { pairs: 0, min: Infinity, sample: '' };
    summary[key].pairs += 1;
    if (row.ratio < summary[key].min) Object.assign(summary[key], { min: row.ratio, sample: `${row.page}: "${row.sample}" ${row.color} on ${row.ground}` });
  }
  console.log('Contrast (minimum ratio per theme and role):');
  for (const [key, value] of Object.entries(summary).sort()) console.log(`  ${key}: ${value.pairs} pairs, min ${value.min}:1 (${value.sample})`);
  const low = contrast.filter((row) => row.ratio < 4.5);
  for (const row of low) console.log(`  under 4.5:1 ${row.page} ${row.theme} ${row.role} ${row.ratio}:1 "${row.sample}" ${row.color} on ${row.ground}`);
  assert.deepEqual(errors, [], 'No browser runtime errors');
  assert.deepEqual(issues, [], 'No untranslated Spanish interface strings');
  assert.equal(low.length, 0, 'Every text pair must reach 4.5:1');
  console.log('Headless Chrome layout matrix, English interface audit, storage, reload, focus and reduced-motion checks passed.');
} finally {
  socket?.close();
  chrome.kill('SIGTERM');
  await new Promise((resolve) => chrome.once('exit', resolve));
  // Chromium helpers can still write to the profile just after the browser exits.
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
