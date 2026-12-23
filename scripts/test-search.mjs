import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const handlers = {};
const readerShell = {};
let outlineResize;
let outlineObserved;
const context = vm.createContext({
  URL,
  URLSearchParams,
  console,
  location: { hash: '#/', href: 'https://athena.moratechnology.com/#/', pathname: '/', origin: 'https://athena.moratechnology.com' },
  history: { state: null, replaceState(_state, _title, url) {
    context.location.href = url.href;
    context.location.hash = url.hash;
  } },
  matchMedia: () => ({ matches: false }),
  ResizeObserver: class {
    constructor(handler) { this.handler = handler; outlineResize = handler; }
    // As in a browser, the first report comes without a change of size. The other observers do not need it here.
    observe(target) {
      outlineObserved = target;
      if (/table-container/.test(target.className)) this.handler([{ target: Object.assign(target, { isConnected: true }) }]);
    }
  },
  navigator: { clipboard: { writeText() {} } },
  setTimeout() {}, clearTimeout() {}, Element: class {},
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  document: {
    addEventListener(name, handler) { handlers[name] = handler; },
    querySelector(selector) { return selector === '#page-content' ? readerShell : null; },
    querySelectorAll() { return []; },
    getElementsByTagName() { return []; },
    head: {}, documentElement: {}, readyState: 'loading', currentScript: null,
    body: {
      clientWidth: 1000,
      append() {},
      classList: { add() {}, remove() {}, toggle() {} }
    }
  },
  window: { addEventListener() {} }
});

context.window.document = context.document;
context.window.location = context.location;
vm.runInContext(readFileSync(new URL('../node_modules/docsify/dist/docsify.min.js', import.meta.url), 'utf8'), context);
assert.equal(context.window.Docsify.version, '5.0.0');
vm.runInContext(readFileSync(new URL('../src/config.js', import.meta.url), 'utf8'), context);
assert.equal(context.window.$docsify.skipLink, false, 'Athena supplies its own accessible skip link.');
vm.runInContext(readFileSync(new URL('../src/app.js', import.meta.url), 'utf8'), context);
assert.equal(outlineObserved, readerShell, 'Reader width changes must observe the content area beside the rail.');

const duplicateIds = context.docsifyHeadingIds('Repeated', [
  { level: 4, title: 'Detail', text: '' },
  { level: 2, title: 'Repeated', text: '' },
  { level: 3, title: 'Detail', text: '' }
]);
assert.equal(duplicateIds.map(({ level, id }) => level + ':' + id).join(','), '2:repeated-1,3:detail-1');

// Compare parsed heading sequences with the actual shipped compiler.
const readerCases = [
  '# Intro\n\n## Guide\n\nneedle',
  '# Guide\n\n```sh\n## Deploy\n```\n\n~~~\n## Deploy\n~~~\n\n## Deploy\n\nneedle',
  '# Intro\n\n## **Guide** and [Help](https://example.test)\n\nneedle\n\nGuide\n-----\n\nneedle',
  '# Intro\n\n> ## Guide\n>\n> needle\n\n#### Guide\n\n## Guide\n\nneedle',
  '## _Deploy_ `code` &amp; [Guide][ref]\n\nneedle\n\n[ref]: https://example.test',
  '# Intro\n\n## Café 👩‍💻  Guide--end\n\nneedle\n\n## Cafe\u0301 👩‍💻  Guide--end\n\nneedle',
  '# Intro\n\n## Guide :id=custom-anchor\n\nneedle'
];
const root = fileURLToPath(new URL('..', import.meta.url));
let readerEntries = { entries: [], pages: [] };
if (process.argv.includes('--reader-integration')) {
  const dataDir = mkdtempSync(join(tmpdir(), 'athena-reader-search-'));
  try {
    const result = spawnSync(join(root, '.venv/bin/python'), ['-c', `
import json, sys
from datetime import date, datetime, timezone
from types import SimpleNamespace
sys.path.insert(0, 'server')
import django
django.setup()
from athena.views import article_body, search_entry
from django.template.loader import render_to_string
from athena.models import Article
entries = []
for body in json.load(sys.stdin):
    article = SimpleNamespace(title='Guide', slug='guide', kind='guide', summary='Summary', author='Author',
                              date=date(2026, 10, 9), tags=[], body=body, pdf_name='', published=True, format='markdown',
                              updated_at=datetime(2026, 10, 9, 12, tzinfo=timezone.utc))
    entries.append(search_entry(article) | {'markdown': article_body(article)})
pages = []
sample = Article(title='Guide', slug='guide', kind='guide', summary='Summary', author='Author',
                 date=date(2026, 10, 9), tags=['RPA'], body='# Guide', published=True,
                 updated_at=datetime(2026, 10, 9, 12, tzinfo=timezone.utc))
for authenticated in (False, True):
    user = SimpleNamespace(is_authenticated=authenticated, get_username=lambda: 'Reader', last_login=None)
    for template in ('search.md', 'home.md', 'not-found.md', 'account.md'):
        pages.append({'name': template, 'authenticated': authenticated, 'markdown': render_to_string(template, {
            'user': user, 'has_articles': True, 'show_contribute': True, 'keys': [], 'is_admin': False
        })})
    for section in ('guides', 'tools', 'updates'):
        pages.append({'name': 'library.md', 'section': section, 'authenticated': authenticated,
                      'markdown': render_to_string('library.md', {
                          'user': user, 'section': section, 'articles': [sample], 'tags': ['RPA']
                      })})
pages.append({'name': 'downloads.md', 'markdown': render_to_string('downloads.md', {
    'sections': [('framework', 'Framework', [SimpleNamespace(title='File', filename='file.zip', size=100, section='framework',
                                                          slug='file', note='Download note', family='File', family_key='file', family_sort='00-file', notes_slug='file-notes')]),
                 ('previous', 'Versiones anteriores', [
                     SimpleNamespace(title='Paquete 2.0', filename='p2.zip', size=10, section='previous', slug='p2', note='', family='Paquete', family_key='paquete', family_sort='01-paquete', notes_slug=''),
                     SimpleNamespace(title='Old', filename='old.zip', size=10, section='previous', slug='old', note='', family='Old', family_key='old', family_sort='01-old', notes_slug=''),
                     SimpleNamespace(title='Paquete 1.0', filename='p1.zip', size=10, section='previous', slug='p1', note='', family='Paquete', family_key='paquete', family_sort='01-paquete', notes_slug='')])],
    'latest_url': 'https://athena.test/downloads/framework/latest'
})})
print(json.dumps({'entries': entries, 'pages': pages}))
  `], { cwd: root, input: JSON.stringify(readerCases), encoding: 'utf8', env: {
      ...process.env, DJANGO_SETTINGS_MODULE: 'athena.settings', ATHENA_SECRET_KEY: 'local-test-only-secret',
      ATHENA_DEBUG: '1', ATHENA_DATA_DIR: dataDir
    } });
    assert.equal(result.status, 0, result.stderr);
    readerEntries = JSON.parse(result.stdout);
  } finally {
    rmSync(dataDir, { recursive: true });
  }
}
const router = {
  getBasePath: () => '/', getCurrentPath: () => '/content/guide',
  parse: () => ({ file: '/content/guide.md' }), toURL: path => '#' + path
};
const legacySource = readFileSync(new URL('./build.ps1', import.meta.url), 'utf8');
const legacyParser = legacySource.match(/\$parser = @'\r?\n([\s\S]*?)\r?\n'@/)[1];
for (const body of readerCases) {
  const markdown = '# Migrated guide\n\n' + body;
  const html = new context.window.DocsifyCompiler(context.window.$docsify, router).compile(markdown);
  const renderedIds = [...html.matchAll(/<h([23]) id="([^"]+)"/g)].map((match) => match[2]);
  assert.doesNotMatch(html, /class="anchor"/, 'Headings keep their ids without a self-link tab stop.');
  const legacy = spawnSync(process.execPath, ['--input-type=module', '--eval', legacyParser,
    join(root, 'node_modules/marked/lib/marked.esm.js')], { input: JSON.stringify(markdown), encoding: 'utf8' });
  assert.equal(legacy.status, 0, legacy.stderr);
  const legacyHeadings = context.docsifyHeadingIds('Migrated guide', JSON.parse(legacy.stdout));
  assert.equal(legacyHeadings.map((heading) => heading.id).join(','), renderedIds.join(','), markdown);
}
for (const entry of readerEntries.entries) {
  const compiler = new context.window.DocsifyCompiler(context.window.$docsify, router);
  const html = compiler.compile(entry.markdown);
  const renderedIds = [...html.matchAll(/<h([23]) id="([^"]+)"/g)].map((match) => match[2]);
  const prepared = context.prepareSearchEntry(entry);
  assert.equal(prepared.headings.map((heading) => heading.id).join(','), renderedIds.join(','), entry.markdown);
  const snippet = context.findSnippet(prepared, context.searchTerms('needle'));
  assert.match(snippet.text, /needle/, entry.markdown);
  // The first section is the top of the article: no "Ir a" link to it.
  assert.ok(snippet.heading ? renderedIds.includes(snippet.heading.id) && snippet.heading !== prepared.headings[0] : true, entry.markdown);
}
for (const page of readerEntries.pages) {
  const compiler = new context.window.DocsifyCompiler(context.window.$docsify, router);
  const html = compiler.compile(page.markdown);
  assert.ok(!/<pre><code[^>]*>\s*&lt;/.test(html), `${page.name}: ${html}`);
  if (page.name === 'search.md') {
    for (const id of ['athena-search-type', 'search-result-count', 'search-results']) {
      assert.ok(html.includes(`id="${id}"`), `${page.name}: missing ${id}`);
    }
    assert.ok(html.includes('<option value="pdf">PDF</option>'));
    assert.equal(html.includes('<option value="download">Descargas</option>'), page.authenticated);
  }
  if (page.name === 'library.md') {
    assert.ok(html.includes(page.section === 'guides' ? '<article class="guide-row' : 'class="library-card'), `${page.name}: ${html}`);
    if (page.section === 'guides') {
      assert.ok(html.includes('<div id="guide-source" hidden>'));
      assert.ok(html.includes('<div id="guide-topics" class="guide-topics"></div>'));
      for (const removed of ['guide-index', 'guide-table', 'guide-scroll-hint', 'data-guide-view']) assert.ok(!html.includes(removed));
    }
  }
  if (page.name === 'home.md') assert.ok(!html.includes('home-search-slot'), 'Home keeps no second search field.');
  if (page.name === 'account.md') assert.ok(html.includes('action="/accounts/logout/"'), `${page.name}: ${html}`);
  if (page.name === 'downloads.md') {
    assert.ok(html.includes('href="/downloads/file"'), `${page.name}: ${html}`);
    // The section row links survive the sanitizer and name the section ids; the archive summary has both states.
    for (const key of ['framework', 'previous']) {
      assert.ok(html.includes(`href="#/downloads?id=download-${key}" data-download-jump="${key}"`), `${page.name}: ${html}`);
      // Section names are interface text: the row is not .guide-topic-jumps (author topics that suite-i18n.js skips).
      assert.ok(html.includes('<nav class="download-jumps"'), html);
      assert.ok(html.includes(`id="download-${key}"`), `${page.name}: ${html}`);
    }
    assert.ok(html.includes('<summary><span class="archive-closed">Mostrar 3 archivos</span><span class="archive-open">Ocultar archivos</span></summary>'), html);
    // Contract 2 (round 5 #35): a file row ends its meta line with its release notes; Versiones anteriores has one h3 per
    // package family, each keeping the newest-first order of its files.
    // Round 6 #14: the separator and the link are one nowrap part, so a wrapped line never ends on a lone "·".
    assert.ok(html.includes('<span class="release-notes"> · <a href="#/content/file-notes">Notas de la versión</a></span></small>'), html);
    assert.deepEqual([...html.matchAll(/<h3[^>]*>([^<]+)<\/h3>|id="download-file-(p\d|old)"/g)].map((match) => match[1] || match[2]), ['Old', 'old', 'Paquete', 'p2', 'p1'], html);
    assert.equal((html.match(/<h3/g) || []).length, 2, 'Only Versiones anteriores is grouped.');
    assert.ok(!html.includes('download-section"><option'), 'The section select is gone.');
    // Contract 3: each file row has an id, so a "Ver en Descargas" link can name it.
    for (const slug of ['file', 'old']) assert.ok(html.includes(`<article class="catalog-item" id="download-file-${slug}"`), html);
  }
}

const filler = 'relleno '.repeat(60);
const fold = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const excerptEntry = context.prepareSearchEntry({
  kind: 'guide',
  title: 'Ejemplo',
  summary: 'Resumen breve',
  author: 'Test',
  tags: ['Solución de problemas'],
  text: 'de ' + filler + 'problemas importantes y solución comprobada',
  prose: 'de ' + filler + 'problemas importantes y solución comprobada',
  headings: [{ level: 2, title: 'Introducción', text: 'de ' + filler, prose: 'de ' + filler }]
});
const excerpt = context.findSnippet(excerptEntry, context.searchTerms('Solución de problemas'));
assert.match(fold(excerpt.text), /problemas/);
assert.equal(excerpt.source, '');

const headingEntry = context.prepareSearchEntry({
  kind: 'guide',
  title: 'Resolver problemas',
  summary: 'Resumen breve',
  author: 'Test',
  tags: ['Solución de problemas'],
  text: 'de detalles adicionales',
  prose: 'de detalles adicionales',
  headings: [{ level: 2, title: 'Solución', text: 'de detalles adicionales', prose: 'de detalles adicionales' }]
});
const headingExcerpt = context.findSnippet(headingEntry, context.searchTerms('Solución de problemas'));
assert.match(fold(headingExcerpt.text), /solucion/);

// Code and paths are never the excerpt: a match only in code links its section with no excerpt line.
const codeEntry = context.prepareSearchEntry({
  kind: 'guide', title: 'Lectura de archivos', summary: 'Pasos para leer archivos', author: 'Test', tags: [],
  text: 'Abra el proceso. Guarde la evidencia en evidencias/excel-1 y revise. $ruta = "C:\\Bots\\excel"',
  prose: 'Abra el proceso. Guarde la evidencia en … y revise.',
  headings: [
    { level: 2, title: 'Antes de empezar', text: 'Abra el proceso.', prose: 'Abra el proceso.' },
    { level: 2, title: 'Pasos', text: 'Guarde la evidencia en evidencias/excel-1 y revise. $ruta = "C:\\Bots\\excel"', prose: 'Guarde la evidencia en … y revise.' }
  ]
});
const codeOnly = context.findSnippet(codeEntry, context.searchTerms('excel'));
assert.equal(codeOnly.text, '', 'A match only in code shows no excerpt.');
assert.equal(codeOnly.heading.title, 'Pasos');
const prosePick = context.findSnippet(codeEntry, context.searchTerms('evidencia'));
assert.equal(prosePick.text, 'Pasos. Guarde la evidencia en … y revise.', 'The excerpt is the prose of the matched section.');
assert.equal(context.findSnippet(codeEntry, context.searchTerms('abra')).heading, null, 'The first section gets no "Ir a" link.');
const shownOnly = context.findSnippet(codeEntry, context.searchTerms('archivos'));
assert.deepEqual([shownOnly.text, shownOnly.heading, shownOnly.source], ['', null, ''], 'Terms the title and summary show need no excerpt.');

const metadataEntry = context.prepareSearchEntry({
  kind: 'guide',
  title: 'Ejemplo',
  summary: 'Resumen breve',
  author: 'Test',
  tags: ['Especial'],
  text: 'Contenido sin la etiqueta',
  headings: []
});
const metadata = context.findSnippet(metadataEntry, context.searchTerms('Especial'));
assert.equal(metadata.text, '');
assert.equal(metadata.source, 'Coincidencia en: etiqueta');

// Round 4 #10: the excerpt never joins two text blocks (each "\n" line of the index prose is one block).
const blockEntry = context.prepareSearchEntry({ kind: 'guide', title: 'Bloques', summary: 'Resumen', author: 'Test', tags: [], text: '',
  prose: 'Primer bloque sin el término.\nSegundo bloque con aguja en medio.\nTercer bloque aparte.', headings: [] });
assert.equal(context.findSnippet(blockEntry, context.searchTerms('aguja')).text, 'Segundo bloque con aguja en medio.',
  'The excerpt is the block that holds the match, not its neighbours.');
// Round 4 #10, contract 2: an HTML article's sections keep the element ids of the index; "Ir a" only for a later section.
const htmlEntry = context.prepareSearchEntry({ kind: 'guide', route: '#/content/demos', title: 'Demos', summary: 'Resumen', author: 'Test', tags: [],
  text: 'Inicio de la página. Lee la cola de cuotas vencidas.', prose: 'Inicio de la página.\nLee la cola de cuotas vencidas.',
  headings: [{ level: 2, raw: 'Inicio', title: 'Inicio', text: 'Inicio de la página.', prose: 'Inicio de la página.', id: 'inicio' },
    { level: 3, raw: 'Cobranzas automáticas', title: 'Cobranzas automáticas', text: 'Lee la cola de cuotas vencidas.', prose: 'Lee la cola de cuotas vencidas.', id: 'demo-cobranzas' }] });
assert.deepEqual(htmlEntry.headings.map((heading) => heading.id), ['inicio', 'demo-cobranzas'], 'HTML sections keep their element ids.');
const htmlSnippet = context.findSnippet(htmlEntry, context.searchTerms('vencidas'));
assert.deepEqual([htmlSnippet.heading?.id, htmlSnippet.text], ['demo-cobranzas', 'Cobranzas automáticas. Lee la cola de cuotas vencidas.']);
assert.equal(context.findSnippet(htmlEntry, context.searchTerms('pagina')).heading, null, 'The first section gets no "Ir a" link.');
// A route to a frame section (#/content/demos?id=<id>) scrolls to it and focuses it once the frame reports its outline
// and its height, in either order (the bridge can send the outline first, while the page is still too short to scroll).
{
  const posted = [];
  const scrolls = [];
  const classes = new Set();
  vm.runInContext('htmlFrame = { isConnected: true, style: {}, classList: frameClasses, getBoundingClientRect: () => ({ top: 300 }), contentWindow: { postMessage: (data) => postedFrame.push(data) } }',
    Object.assign(context, { postedFrame: posted, frameClasses: { add: (name) => classes.add(name), contains: (name) => classes.has(name) } }));
  Object.assign(context.window, { scrollY: 0, scrollTo: (options) => scrolls.push(options.top) });
  context.requestAnimationFrame = () => 0;
  context.location.hash = '#/content/demos?id=demo-cobranzas';
  const outline = [{ id: 'inicio', text: 'Inicio', level: 1, top: 40 }, { id: 'demo-cobranzas', text: 'Cobranzas automáticas', level: 2, top: 900 }];
  context.updateHtmlOutline(outline);
  assert.equal(scrolls.length, 0, 'No scroll before the frame has its height.');
  const frame = vm.runInContext('htmlFrame', context);
  for (const value of [2400, 2600]) context.handleHtmlFrameMessage({ source: frame.contentWindow, data: { type: 'athena:height', value } });
  context.updateHtmlOutline(outline);
  assert.deepEqual(JSON.parse(JSON.stringify([scrolls, posted.filter(({ type }) => type === 'athena:focus')])), [[1200 - 16], [{ type: 'athena:focus', value: 'demo-cobranzas' }]],
    'The section shows below the command bar and takes focus, once.');
  vm.runInContext('htmlFrame = null; htmlOutline = []; htmlViewportPending = false', context);
  delete context.requestAnimationFrame;
  context.location.hash = '#/';
}

// One copy flow for page, link and code: copied state, the status line, the accessible name, then back after 2 s.
{
  const status = { textContent: '' };
  const label = { textContent: 'Copiar' };
  const icon = { href: '/ui/1/icons.svg#i-copy', getAttribute() { return this.href; }, setAttribute(_name, value) { this.href = value; } };
  const classes = new Set();
  const attributes = new Map([['aria-label', 'Copiar código']]);
  const button = {
    isConnected: true, querySelector: (selector) => (selector === 'use' ? icon : label),
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name) },
    getAttribute: (name) => attributes.get(name) ?? null, setAttribute: (name, value) => attributes.set(name, value)
  };
  const copied = [];
  const timers = [];
  const querySelector = context.document.querySelector;
  context.navigator.clipboard.writeText = async (text) => { copied.push(text); };
  context.setTimeout = (callback) => timers.push(callback);
  context.document.querySelector = (selector) => (selector === '#copy-status' ? status : null);
  await context.copyWith(button, async () => 'code text', 'Copiar', 'Código copiado');
  assert.deepEqual([copied, label.textContent, classes.has('copied'), attributes.get('aria-label'), status.textContent],
    [['code text'], 'Copiado', true, 'Código copiado', 'Código copiado']);
  assert.equal(icon.href, '/ui/1/icons.svg#i-check');
  await context.copyWith(button, async () => 'again', 'Copiar', 'Código copiado');
  assert.equal(copied.length, 1, 'A second press while the button shows Copiado does nothing.');
  timers.forEach((callback) => callback());
  assert.deepEqual([label.textContent, classes.has('copied'), attributes.get('aria-label'), status.textContent], ['Copiar', false, 'Copiar código', '']);
  assert.equal(icon.href, '/ui/1/icons.svg#i-copy');
  await context.copyWith(button, async () => { throw new Error('denied'); }, 'Copiar', 'Código copiado');
  assert.deepEqual([label.textContent, status.textContent], ['No se pudo copiar', 'No se pudo copiar']);
  context.setTimeout = () => {};
  context.navigator.clipboard.writeText = () => {};
  context.document.querySelector = querySelector;
}

// Crumb parents come from the article kind, not from the current section. Round 5 #36: an article's crumbs end at its
// parent section (the h1 and document.title carry the title), so the title is not repeated in the bar.
for (const [kind, parent] of [['guide', '#/guides'], ['tool', '#/tools'], ['announcement', '#/updates'], ['release', '#/updates']]) {
  const levels = context.commandLevels('/content/example', '<Exact title>', kind);
  assert.equal(levels.at(-1).href, parent);
  assert.ok(levels.every((level) => level.label !== '<Exact title>'), 'No crumb repeats the article title.');
  // Biblioteca has no page, so it is text; every other level is a link.
  assert.ok(levels.every((level) => Boolean(level.href) === (level.label !== 'Biblioteca')));
  assert.equal(levels[1].label, 'Biblioteca');
}
// Round 6 #2: a Página article has no section, so its crumbs end at the Athena link (as the phone back link does).
assert.deepEqual(JSON.parse(JSON.stringify(context.commandLevels('/content/example', '<Exact title>', 'page'))), [{ label: 'Athena', href: '#/' }]);
assert.equal(context.commandLevels('/content/private', 'Artículo no disponible', 'guide', true).length, 2, 'Unavailable content must disclose no section.');
// The phone back link goes to the nearest page; the home has none (round 4 #13).
{
  const [querySelector, createElement] = [context.document.querySelector, context.document.createElement];
  const node = (tag) => ({ tagName: tag.toUpperCase(), className: '', dataset: {}, attributes: {}, children: [],
    setAttribute(name, value) { this.attributes[name] = value; }, append(...nodes) { this.children.push(...nodes); } });
  let crumbs = [];
  const box = { replaceChildren(...nodes) { crumbs = nodes; }, classList: { remove() {}, toggle() {} }, querySelectorAll: () => [] };
  // athena.css shows only this level on phones.
  const back = () => crumbs.filter((item) => item.className.includes('breadcrumb-parent')).map((item) => [item.children[0].textContent, item.children[0].href]);
  const h1 = { textContent: ' Guía de colas ' };
  const kindMarker = { dataset: { articleKind: 'guide' } };
  const page = { '.reader-breadcrumb ol': box };
  context.athenaIcon = (name) => name;
  context.document.querySelector = (selector) => page[selector] || null;
  context.document.createElement = node;
  context.updateCommand('/');
  assert.deepEqual(back(), [], 'The home has no back link.');
  context.updateCommand('/guides');
  assert.deepEqual(back(), [['Athena', '#/']], 'A section goes back to the home.');
  // Round 5 #36: on an article the last crumb is its section, a link, and nothing is marked current; the phone back link
  // still names the section; the tab title is the article title.
  Object.assign(page, { '.markdown-section h1': h1, '[data-article-kind]': kindMarker });
  context.updateCommand('/content/guia-de-colas');
  const shown = () => crumbs.filter((item) => item.attributes['aria-hidden'] !== 'true' && item.className !== 'crumb-collapse').map((item) => item.children[0]);
  assert.deepEqual(shown().map((link) => [link.tagName, link.textContent, link.href]), [['A', 'Athena', '#/'], ['SPAN', 'Biblioteca', undefined], ['A', 'Guías', '#/guides']]);
  assert.ok(shown().every((link) => !link.attributes['aria-current']), 'The section is a link to a page the reader is not on.');
  assert.deepEqual(back(), [['Guías', '#/guides']]);
  assert.equal(context.document.title, 'Guía de colas · Athena');
  // Round 6 #2: a Página article shows one crumb, the Athena link; the phone back link goes to the home.
  kindMarker.dataset.articleKind = 'page';
  context.updateCommand('/content/contributing');
  assert.deepEqual(crumbs.map((item) => [item.children[0].tagName, item.children[0].textContent, item.children[0].href]), [['A', 'Athena', '#/']]);
  assert.deepEqual(back(), [['Athena', '#/']]);
  Object.assign(context.document, { querySelector, createElement });
}
// A Descargas section link: when Docsify focuses the section, the focus moves to its heading (round 4 #6).
{
  const heading = { focused: 0, focus(options) { this.focused += 1; this.preventScroll = options.preventScroll; } };
  const section = { matches: (selector) => selector === '.download-section', querySelector: (selector) => (selector === 'h2' ? heading : null) };
  handlers.focusin({ target: section });
  handlers.focusin({ target: { matches: () => false } });
  handlers.focusin({ target: context.document });
  assert.deepEqual([heading.focused, heading.tabIndex, heading.preventScroll], [1, -1, true], 'Only a focused Descargas section hands its focus to the heading.');
}

// Query typing, filtering and submitting all update the sign-in return target without a hashchange.
const signIn = { href: '/accounts/login/' };
const input = { value: 'first', matches: (selector) => selector === '#athena-search-input' };
const filter = { value: '', matches: (selector) => selector === '#athena-search-type' };
context.document.querySelector = (selector) => ({ '#athena-search-input': input, '#athena-search-type': filter })[selector] || null;
context.document.querySelectorAll = (selector) => selector.startsWith('a[href') ? [signIn] : [];
context.location.href = 'https://athena.moratechnology.com/#/search?q=first';
context.location.hash = '#/search?q=first';
context.updateSignInLinks();
input.value = 'new query & café';
handlers.input({ target: input });
const returnTarget = () => new URL(signIn.href, context.location.href).searchParams.get('next');
assert.equal(returnTarget(), '/#/search?q=new+query+%26+caf%C3%A9');
filter.value = 'guide';
handlers.change({ target: filter });
assert.equal(returnTarget(), '/#/search?q=new+query+%26+caf%C3%A9&type=guide');
input.value = 'submitted';
handlers.submit({ preventDefault() {}, target: { matches: () => true, querySelector: () => input } });
assert.equal(returnTarget(), '/#/search?q=submitted&type=guide');

// Round 5 #42: outside /search typing never changes the route; with text and no page-scope chip the field shows the plain
// hint "Enter para buscar", and Enter opens search. A scope chip filters the page live (the Guías test below).
const typingTimers = [];
context.setTimeout = (callback, delay) => typingTimers.push([callback, delay]);
const hint = { hidden: true };
// Round 6 #10: the field names the hint for screen readers only while the hint shows.
input.attributes = {};
input.setAttribute = (name, value) => { input.attributes[name] = value; };
input.removeAttribute = (name) => { delete input.attributes[name]; };
context.document.querySelector = (selector) => ({ '#athena-search-input': input, '#athena-search-type': filter, '#search-hint': hint })[selector] || null;
context.document.activeElement = input;
for (const route of ['#/', '#/content/example']) {
  vm.runInContext("searchScope = ''", context);
  context.location.hash = route;
  input.value = 'typed words';
  handlers.input({ target: input });
  typingTimers.forEach(([callback]) => callback());
  assert.equal(context.location.hash, route, 'Typing does not change the route.');
  assert.equal(hint.hidden, false, 'The hint says Enter searches.');
  assert.equal(input.attributes['aria-describedby'], 'search-hint', 'The shown hint describes the field.');
  input.value = '  ';
  handlers.input({ target: input });
  assert.equal(hint.hidden, true, 'No text, no hint.');
  assert.equal(input.attributes['aria-describedby'], undefined, 'A hidden hint describes nothing.');
}
input.value = 'typed words';
handlers.submit({ preventDefault() {}, target: { matches: () => true, querySelector: () => input } });
assert.equal(context.location.hash, '#/search?q=typed+words', 'Enter opens search.');
handlers.input({ target: input });
assert.equal(hint.hidden, true, 'On /search the results update while typing: no hint.');
context.location.hash = '#/guides';
vm.runInContext("searchScope = 'guide'", context);
handlers.input({ target: input });
assert.equal(hint.hidden, true, 'A page-scope chip filters in place: no hint.');
vm.runInContext("searchScope = ''", context);
context.setTimeout = () => {};
context.document.activeElement = undefined;

if (process.argv.includes('--reader-integration')) {
  const schema = JSON.parse(readFileSync(new URL('../server/openapi.json', import.meta.url), 'utf8'));
  const [apiMajor, apiMinor] = schema.info.version.split('.').map(Number);
  assert.ok(apiMajor > 1 || (apiMajor === 1 && apiMinor >= 6), 'The API must not regress below its existing 1.6.0 version.');
  assert.equal(schema.components.schemas.ArticleInput.properties.is_public.type, 'boolean');
  assert.ok(schema.components.schemas.ArticleImage.properties.content_type.enum.includes('image/gif'));
  assert.ok(schema.paths['/article-images/{id}/'].get.responses['200'].content['image/gif']);
}

// An unavailable article is not a document outline; its heading is nested inside a section.
vm.runInContext(`
  location.hash = '#/content/private';
  document.querySelector = (selector) => selector === '.markdown-section'
    ? { querySelector: () => ({}) }
    : null;
  buildPageTree();
`, context);
// A small DOM exercises the sorter without adding a browser or DOM dependency.
class Element {
  constructor(tag, text = '') {
    this.tagName = tag.toUpperCase();
    this.childNodes = text ? [{ textContent: text, parentElement: this }] : [];
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = {};
    this.colSpan = this.rowSpan = 1;
  }
  get textContent() { return this.childNodes.map((child) => child.textContent).join(''); }
  set textContent(text) { this.childNodes = [{ textContent: text, parentElement: this }]; }
  get children() { return this.childNodes; }
  get rows() { return this.childNodes.filter((child) => child.tagName === 'TR'); }
  get cells() { return this.childNodes.filter((child) => ['TD', 'TH'].includes(child.tagName)); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); if (name === 'tabindex') delete this.tabIndex; }
  get previousElementSibling() {
    const siblings = this.parentElement?.childNodes.filter((node) => node.tagName) || [];
    return siblings[siblings.indexOf(this) - 1] || null;
  }
  append(...children) {
    children.forEach((child) => {
      if (typeof child === 'string') child = { textContent: child };
      if (child.parentElement) child.parentElement.childNodes = child.parentElement.childNodes.filter((node) => node !== child);
      child.parentElement = this;
      this.childNodes.push(child);
    });
  }
  prepend(...children) {
    this.append(...children);
    this.childNodes = [...children, ...this.childNodes.filter((child) => !children.includes(child))];
  }
  cloneNode(deep) {
    const copy = new Element(this.tagName);
    copy.attributes = new Map(this.attributes);
    copy.dataset = { ...this.dataset };
    copy.className = this.className;
    if (deep) copy.append(...this.childNodes.map((child) => child.cloneNode ? child.cloneNode(true) : { textContent: child.textContent }));
    return copy;
  }
  closest(tag) { return this.tagName.toLowerCase() === tag ? this : this.parentElement?.closest(tag) || null; }
  querySelector(selector) {
    const tags = selector.split(',').map((part) => part.split('[')[0].toUpperCase());
    for (const child of this.childNodes) {
      if (tags.includes(child.tagName)) return child;
      const nested = child.querySelector?.(selector);
      if (nested) return nested;
    }
    return null;
  }
  // Descendants by the tag of the last simple selector ('.tag-list span' finds every SPAN).
  querySelectorAll(selector) {
    const tag = selector.trim().split(/\s+/).at(-1).split(/[.[]/)[0].toUpperCase();
    return this.childNodes.flatMap((child) => child.tagName ? [...(child.tagName === tag ? [child] : []), ...child.querySelectorAll(selector)] : []);
  }
  remove() { this.parentElement.childNodes = this.parentElement.childNodes.filter((node) => node !== this); }
  replaceWith(node) {
    const parent = this.parentElement;
    parent.childNodes[parent.childNodes.indexOf(this)] = node;
    node.parentElement = parent;
    this.parentElement = null;
  }
  insertAdjacentHTML() {}
  get classList() { return { add: (name) => { this.className = [this.className, name].filter(Boolean).join(' '); } }; }
  addEventListener(name, handler) { (this.listeners[name] ||= []).push(handler); }
  click() { (this.listeners.click || []).forEach((handler) => handler({ target: this })); }
}

// The outline uses the width beside the rail and retains its native details toggle.
let pageTree;
const outlineHeading = new Element('h1', 'Reader guide');
outlineHeading.id = 'reader-guide';
outlineHeading.getBoundingClientRect = () => ({ top: 0 });
const outlineSection = new Element('h2', 'Steps');
outlineSection.id = 'steps';
outlineSection.getBoundingClientRect = () => ({ top: 400 });
// Round 6 #25: the "Más en" aside is named by its h2 (an id), which is no section of the guide.
const moreHeading = new Element('h2', 'Más en RPA');
moreHeading.id = 'guide-more-title';
moreHeading.inMore = true;
moreHeading.getBoundingClientRect = () => ({ top: 900 });
let outlineHeadings = [outlineHeading];
const outlineArticle = {
  parentElement: { clientWidth: 1000 },
  querySelector: () => null,
  querySelectorAll: (selector) => outlineHeadings.filter((heading) => selector.split(',').some((part) => part.startsWith(heading.tagName.toLowerCase() + '[id]')
    && !(heading.inMore && part.includes(':not(.guide-more h2)')))),
  before(nav) { nav.parentElement = this.parentElement; nav.remove = () => { pageTree = null; }; pageTree = nav; }
};
context.document.createElement = (tag) => new Element(tag);
context.document.querySelector = (selector) => ({ '.markdown-section': outlineArticle, '.page-tree': pageTree })[selector] || null;
context.getComputedStyle = () => ({ position: outlineArticle.parentElement.clientWidth >= 900 ? 'sticky' : 'static' });
context.location.hash = '#/content/guide';
context.buildPageTree();
assert.equal(pageTree, undefined, 'A page with only its title gets no outline.');
outlineHeadings = [outlineHeading, outlineSection, moreHeading];
for (const width of [700, 899, 900, 1320]) {
  outlineArticle.parentElement.clientWidth = width;
  context.buildPageTree();
  const details = pageTree.children[0];
  assert.equal(details.open, width >= 900, 'The outline opens only when the content area supports a side column.');
  assert.equal(details.children[0].tagName, 'SUMMARY');
  const link = details.children[1].children[0].children[0];
  // Round 5 #36: the tree starts at h2; the article title (h1) is not repeated in it.
  assert.equal(details.children[1].children.length, 1);
  assert.equal(link.href, '#/content/guide?id=steps', 'Tree links use the reader route of the heading id.');
  assert.equal(link.getAttribute('aria-current'), 'location');
  details.open = !details.open;
  context.updatePageTreeCurrent();
  assert.equal(details.open, width < 900, 'Scroll tracking preserves the reader toggle.');
  details.open = true;
  link.closest = (selector) => selector === 'details' ? details : pageTree;
  await handlers.click({ target: { closest: (selector) => selector === '.page-tree a' ? link : null } });
  assert.equal(details.open, width >= 900, 'Following an outline link closes only the inline tree.');
}
const responsiveDetails = pageTree.children[0];
responsiveDetails.open = false;
outlineArticle.parentElement.clientWidth = 1294;
outlineResize();
assert.equal(responsiveDetails.open, false, 'A reader choice stays when a compact rail keeps the outline beside the article.');
outlineArticle.parentElement.clientWidth = 886;
outlineResize();
assert.equal(pageTree.dataset.layout, 'inline', 'Expanding the rail can move the outline above the article.');
assert.equal(responsiveDetails.open, false);
responsiveDetails.open = true;
outlineArticle.parentElement.clientWidth = 800;
outlineResize();
assert.equal(responsiveDetails.open, true, 'A reader choice stays through width changes within the inline layout.');
outlineArticle.parentElement.clientWidth = 1320;
outlineResize();
assert.equal(responsiveDetails.open, true, 'Returning to the side layout opens its default outline.');
outlineArticle.parentElement.clientWidth = 640;
outlineResize();
assert.equal(responsiveDetails.open, false, 'Resizing a wide article to mobile closes the inline outline.');
pageTree = null;
outlineResize();

// The actual legacy sidebar must produce populated groups through the reader parser.
const legacySidebar = legacySource.match(/\$sidebar = @'\r?\n([\s\S]*?)\r?\n'@/)[1];
const rail = new Element('div');
context.document.createElement = (tag) => new Element(tag);
context.document.querySelector = (selector) => selector === '#rail section' ? rail : null;
context.document.querySelectorAll = () => [];
context.fetch = async (url) => {
  assert.equal(url, '/_sidebar.md');
  return { ok: true, text: async () => legacySidebar };
};
await context.buildRail();
assert.equal(rail.children.length, 2);
assert.equal(rail.children.map((group) => group.children[0].textContent).join(','), 'Biblioteca,Participar');
const railLinks = rail.children.flatMap((group) => group.children[1].children.map((entry) => entry.children[0]));
assert.equal(railLinks.length, 7);
assert.ok(rail.children.every((group) => group.children[1].children.length));
assert.equal(railLinks.map((link) => link.href).join(','), '#/,#/guides,#/updates,#/tools,#/downloads,#/archive,#/content/contributing');

// Only the marked current article attachment becomes a viewer. Citations stay links.
context.location.hash = '#/content/guide';
let viewer;
let citationsReplaced = 0;
const pdfLink = (href, replaceWith) => ({
  getAttribute: () => href,
  closest: () => ({ replaceWith }),
  replaceWith
});
const externalPdf = pdfLink('https://example.test/reference.pdf', () => { citationsReplaced += 1; });
const crossArticlePdf = pdfLink('/pdf/other.pdf', () => { citationsReplaced += 1; });
const ownPdf = Object.assign(pdfLink('/pdf/guide.pdf', (value) => { viewer = value; }), { dataset: {} });
// Round 5 #41: with the original PDF embedded, Exportar PDF (the export of the same guide) leaves the actions.
let exportRemoved = 0;
const exportLink = { remove() { exportRemoved += 1; } };
// The PDF actions live in one place: the article actions row above the title.
const articleActions = { children: [], prepend(node) { this.children.unshift(node); } };
context.document.querySelector = (selector) => ({ '.markdown-section .pdf-viewer': viewer, '.markdown-section .article-actions': articleActions })[selector] || null;
context.document.querySelectorAll = (selector) => selector === '.markdown-section .article-pdf a[href]'
  ? [externalPdf, crossArticlePdf, ownPdf] : selector === '.markdown-section a[href="/content/guide.pdf"]' ? [exportLink] : [];
context.buildPdfViewer();
assert.equal(exportRemoved, 1, 'One PDF to keep: the original.');
assert.equal(citationsReplaced, 0);
assert.equal(viewer.className, 'pdf-viewer');
assert.equal(viewer.children.length, 1, 'The viewer holds only the frame: no action row of its own.');
assert.equal(viewer.children[0].src, '/pdf/guide.pdf#zoom=page-width&pagemode=none&view=FitH&navpanes=0', 'The viewer opens at page width.');
const pdfAction = articleActions.children[0];
assert.deepEqual([articleActions.children.length, pdfAction.tagName, pdfAction.className, pdfAction.href, pdfAction.target, pdfAction.attributes.has('download'), pdfAction.children.at(-1).textContent],
  [1, 'A', 'btn copy-page download-link', '/pdf/guide.pdf?download=1', undefined, true, 'Descargar PDF original'],
  'Round 5 #41: one gold Descargar PDF original, first in the article actions; the viewer already opens the file (no Abrir PDF original).');
const originalViewer = viewer;
context.buildPdfViewer();
assert.equal(viewer, originalViewer, 'Repeated sync keeps one viewer.');
viewer = null;
ownPdf.closest = () => null;
context.buildPdfViewer();
assert.equal(viewer.children[0].src.split('#')[0], '/pdf/guide.pdf', 'A link outside a paragraph cannot stop view sync.');
viewer = null;
exportRemoved = 0;
context.document.querySelectorAll = (selector) => selector === '.markdown-section .article-pdf a[href]' ? [externalPdf, crossArticlePdf] : [exportLink];
context.buildPdfViewer();
assert.equal(viewer, null, 'An article without its own attachment does not embed another PDF.');
assert.equal(exportRemoved, 0, 'A guide whose PDF is not embedded keeps Exportar PDF.');
// A PDF-only guide (no text besides its head) has no Copiar página; a guide with text keeps it.
for (const [text, expected] of [['', true], ['Texto de la guía', false]]) {
  let copyRemoved = false;
  const node = (head, content) => ({ matches: () => head, textContent: content });
  const article = { children: [node(true, 'Guía'), node(true, 'Copiar enlace'), node(false, text)],
    querySelector: (selector) => selector === '.article-actions button.copy-page:not(.copy-link)' ? { remove() { copyRemoved = true; } } : null };
  viewer = null;
  context.document.querySelectorAll = (selector) => (selector.includes('.article-pdf') ? [ownPdf] : []);
  context.document.querySelector = (selector) => ({ '.markdown-section .pdf-viewer': viewer, '.markdown-section': article, '.markdown-section .article-actions': { prepend() {} } })[selector] || null;
  context.buildPdfViewer();
  assert.equal(copyRemoved, expected, text ? 'A guide with text keeps Copiar página.' : 'A PDF-only guide has no Copiar página.');
  // Round 6 #22: after a guide's own text the attachment is a section: an h2 "PDF original" (a page tree entry) and its
  // "file name · size" line; the frame is titled with the file name. A PDF-only guide shows the frame alone.
  assert.deepEqual(viewer.children.map((node) => node.tagName), text ? ['H2', 'IFRAME'] : ['IFRAME']);
  if (text) {
    assert.deepEqual([viewer.children[0].id, viewer.children[0].textContent, viewer.children[1].title], ['pdf-original', 'PDF original', 'Documento PDF']);
    ownPdf.dataset = { name: 'guia-colas.pdf', size: '9011' };
    viewer = null;
    context.buildPdfViewer();
    assert.deepEqual(viewer.children.map((node) => [node.tagName, node.className || '', node.textContent || node.title]),
      [['H2', '', 'PDF original'], ['P', 'pdf-viewer__meta secondary-text', 'guia-colas.pdf · 8,8 KB'], ['IFRAME', '', 'guia-colas.pdf']]);
    ownPdf.dataset = {};
  }
}
context.document.querySelector = () => null;
context.document.querySelectorAll = () => [];
// Phone article actions (round 4 #1): each icon has a short visible word; round 5 #14: the word is hidden from the accessible
// name, which is the full label alone (it already contains the word, WCAG 2.5.3).
{
  const button = (tagName, classes, label, attributes = []) => {
    const nodes = [{ tagName: 'svg', textContent: '' }];
    const span = { tagName: 'SPAN', className: '', textContent: label, before: (node) => nodes.splice(nodes.indexOf(span), 0, node) };
    nodes.push(span);
    return { tagName, nodes, classList: { contains: (name) => classes.includes(name) }, hasAttribute: (name) => attributes.includes(name),
      querySelector: (selector) => ({ span, '.copy-page__short': nodes.find((node) => node.className === 'copy-page__short') || null })[selector] };
  };
  const actions = [['Copiar', button('BUTTON', ['copy-page'], 'Copiar página')], ['Enlace', button('BUTTON', ['copy-page', 'copy-link'], 'Copiar enlace')],
    ['PDF', button('A', ['copy-page'], 'Exportar PDF', ['download'])], ['Editar', button('A', ['copy-page'], 'Editar artículo')],
    ['Descargas', Object.assign(button('A', ['copy-page'], 'Ver en Descargas'), { href: 'https://athena.test/#/downloads?id=download-file-x' })]];
  context.document.querySelectorAll = (selector) => selector === '.markdown-section .article-actions .copy-page' ? actions.map(([, item]) => item) : [];
  context.document.createElement = (tag) => ({ tagName: tag.toUpperCase(), attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } });
  context.labelArticleActions?.();
  context.labelArticleActions?.();
  for (const [word, item] of actions) {
    const full = item.nodes.at(-1).textContent;
    const shorts = item.nodes.filter((node) => node.className === 'copy-page__short');
    assert.equal(shorts.length, 1, full + ': one short visible word, also after a repeated sync.');
    assert.equal(shorts[0].textContent, word);
    const name = item.nodes.filter((node) => node.attributes?.['aria-hidden'] !== 'true').map((node) => node.textContent).filter(Boolean).join(' ');
    assert.equal(name, full, full + ': the accessible name is the full label, with no repeated word.');
    assert.ok(full.toLowerCase().includes(word.toLowerCase()), full + ': the visible word is part of the name.');
  }
  const css = readFileSync(new URL('../src/athena.css', import.meta.url), 'utf8');
  assert.match(css, /^\.copy-page__short \{ display: none; \}/m, 'Wide readers show the full label only.');
  assert.match(css, /@container page \(width < 36rem\) \{[^@]*\.article-actions \.copy-page__short \{ display: inline; \}/, 'A phone reader shows the short word.');
  assert.match(css, /@container page \(width < 36rem\) \{[^@]*\.article-actions \.copy-page > span:not\(\.copy-page__short\) \{ position: absolute/, 'A phone reader hides only the full label, which stays in the name.');
  context.document.querySelectorAll = () => [];
}

function table(headers, data) {
  const result = new Element('table');
  result.tHead = new Element('thead');
  const heading = new Element('tr');
  heading.append(...headers.map((label) => new Element('th', label)));
  result.tHead.append(heading);
  const body = new Element('tbody');
  data.forEach((values) => {
    const row = new Element('tr');
    row.append(...values.map((value) => new Element('td', value)));
    body.append(row);
  });
  result.tBodies = [body];
  result.append(result.tHead, body);
  new Element('article').append(result);
  return result;
}
const records = table(['Nombre', 'Permiso', 'Vence'], [
  ['Clave 10', 'Lectura', '01/02/2027'],
  ['álvaro', 'Administración', '15/12/2026'],
  ['Alvaro', 'Lectura', '15/12/2026'],
  ['Clave 2', 'Administración', '02/01/2027']
]);
const originalRows = [...records.tBodies[0].rows];
originalRows.forEach((row, index) => {
  row.cells[0].dataset.sortValue = row.cells[0].textContent;
  row.cells[0].append(new Element('p', index === 1 ? 'ZZ summary RPA' : 'AA summary Café'));
});
['2027-02-01T00:00:00-05:00', '2026-12-15T00:00:00-05:00', '2026-12-15T00:00:00-05:00', '2027-01-02T00:00:00-05:00']
  .forEach((value, index) => { originalRows[index].cells[2].dataset.sortValue = value; });
// Sorting must move the row and keep its links/forms intact.
const recordLink = new Element('a', 'Ver clave');
recordLink.setAttribute('href', '/api/docs/');
originalRows[0].cells[1].append(recordLink);
const recordForm = new Element('form');
originalRows[3].cells[1].append(recordForm);
const emptyTable = table(['Nombre'], []);
const merged = table(['Nombre'], [['Fila']]);
merged.tBodies[0].rows[0].cells[0].rowSpan = 2;
const multiheader = table(['Nombre'], [['Fila']]);
multiheader.tHead.append(new Element('tr'));
const interactive = table(['Nombre'], [['Fila']]);
interactive.tHead.rows[0].cells[0].append(new Element('a', 'Ayuda'));
const layout = table(['Nombre'], [['Fila']]);
layout.setAttribute('role', 'presentation');
const ragged = table(['Nombre', 'Estado'], [['Fila']]);
const footer = table(['Nombre'], [['2'], ['1'], ['4'], ['3']]);
footer.tFoot = new Element('tfoot');
const footerSummary = new Element('tr');
footerSummary.append(new Element('td', 'Total: 2'));
footer.tFoot.append(footerSummary);
footer.append(footer.tFoot);
const optOut = table(['Nombre'], [['Fila']]);
optOut.dataset.sortable = 'false';
const nested = table(['Nombre'], [['Fila']]);
nested.tBodies[0].rows[0].cells[0].append(table(['Interna'], [['Fila']]));
const nestedChild = nested.querySelector('table');
const noHeader = table(['Nombre'], [['Fila']]);
noHeader.tHead = null;
const skipped = [merged, multiheader, interactive, layout, ragged, optOut, nested, nestedChild, noHeader];
const offsetDates = table(['Fecha'], [['01/01/2027'], ['01/01/2027'], ['01/01/2028'], ['01/01/2029']]);
offsetDates.tBodies[0].rows[2].cells[0].dataset.sortValue = '2028-01-01';
offsetDates.tBodies[0].rows[3].cells[0].dataset.sortValue = '2029-01-01';
offsetDates.tBodies[0].rows[0].cells[0].dataset.sortValue = '2027-01-01T01:00:00-05:00';
const earlierTime = new Element('time', '01/01/2027');
earlierTime.setAttribute('datetime', '2027-01-01T03:00:00+02:00');
offsetDates.tBodies[0].rows[1].cells[0].append(earlierTime);
const earlierRow = offsetDates.tBodies[0].rows[1];
const proseTable = table(['Method', 'Path', 'Result'], [['GET', '/me/', 'The current account, its key, expiry date, and the full set of allowed API operations.']]);
// Only a table wider than its box is a tab stop; it takes the name of the heading before it.
const recordsHeading = new Element('h2', 'Claves de API');
recordsHeading.id = 'claves-de-api';
records.parentElement.prepend(recordsHeading);
// The container of the kit scrolls, not the table. An own container (of a page template) stays.
const recordsContainer = new Element('div'), mergedContainer = new Element('div');
for (const [item, container, size] of [[records, recordsContainer, { scrollWidth: 900, clientWidth: 600 }], [merged, mergedContainer, { scrollWidth: 500, clientWidth: 300 }]]) {
  Object.assign(container, size, { className: 'table-container' });
  item.replaceWith(container);
  container.append(item);
  item.closest = (selector) => selector === '.table-container' ? container : Element.prototype.closest.call(item, selector);
}
// Round 5 #30: a table of three rows or fewer gets no sort buttons (its column floors and header scope stay).
const shortTable = table(['Nombre', 'Descripción'], [['Clave', 'Una clave de lectura para el equipo de soporte'], ['Otra', 'b'], ['Más', 'c']]);
let tables = [records, emptyTable, footer, offsetDates, proseTable, shortTable, ...skipped];
context.document.querySelector = () => null;
context.document.querySelectorAll = (selector) => selector === '.markdown-section table' ? tables : [];
context.document.createElement = (tag) => new Element(tag);
context.buildTableSorting();
context.syncView();
context.buildTableSorting();
assert.deepEqual(records.tBodies[0].rows, originalRows, 'Initialization keeps the author order.');
const columns = records.tHead.rows[0].cells;
const buttons = columns.map((header) => header.querySelector('button'));
buttons.forEach((button, index) => {
  assert.equal(button.tagName, 'BUTTON');
  assert.equal(button.type, 'button', 'Header controls cannot submit a nearby form.');
  assert.equal(button.listeners.click.length, 1, 'Repeated sync must not duplicate handlers.');
  assert.equal(columns[index].getAttribute('aria-sort'), 'none');
  assert.equal(columns[index].childNodes.length, 1, 'Repeated sync must not nest controls.');
});
assert.ok(skipped.every((item) => !item.dataset.sortReady), 'Structural and interactive tables stay intact.');
assert.ok([shortTable, emptyTable, proseTable].every((item) => item.tHead.rows[0].cells.every((cell) => !cell.querySelector('button') && cell.getAttribute('aria-sort') === null)),
  'Three rows or fewer: nothing to sort.');
assert.deepEqual(shortTable.tHead.rows[0].cells.map((cell) => cell.getAttribute('scope')), ['col', 'col']);
assert.equal(shortTable.tBodies[0].rows[0].cells[1].dataset.width, 'long', 'A short table keeps its column floors.');
assert.equal(proseTable.parentElement.className, 'table-container table-scroll-area', 'A table without a container gets one.');
assert.equal(proseTable.parentElement.children.length, 1);
assert.equal(recordsContainer.tabIndex, 0, 'A table that scrolls in its own box takes keyboard focus.');
assert.equal(recordsContainer.getAttribute('aria-labelledby'), 'claves-de-api', 'The scroll region is named by the heading before it.');
assert.equal(recordsContainer.getAttribute('role'), 'region');
assert.equal(recordsContainer.getAttribute('aria-label'), null);
// The right-edge cue is a scroll-shadow background, so no mask clips the focus ring or fades the last column.
const readerCss = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const articleCss = readFileSync(new URL('../src/athena.css', import.meta.url), 'utf8');
// Phone tag targets (round 4 #7; round 5: also the .tag-list chip links): at least 24 px tall (WCAG 2.5.8) and no overlap with the chip row above.
{
  const rule = readerCss.match(/@media\(pointer:coarse\)\{\.article-meta>\.article-meta__tags,\.tag-list:has\(>a\)\{row-gap:var\(--space-1\)\}:is\(\.article-meta__tags,\.tag-list\) a\{min-height:0;padding-block:(\d+)px;margin-block:-(\d+)px\}\}/);
  assert.ok(rule, 'Touch tag links pad their target with an equal negative margin, in rows 8 px (--space-1) apart.');
  const [padding, margin] = [Number(rule[1]), Number(rule[2])];
  const chip = 10 * 1.3 + 2 * 2 + 2; // --chip-size 10px at line-height 1.3, 2 px padding, 1 px border
  assert.equal(padding, margin, 'The negative margin keeps the chip rows where they are.');
  assert.ok(chip + 2 * padding >= 24, 'A tag target is at least 24 px tall: ' + (chip + 2 * padding) + ' px.');
  assert.ok(2 * padding <= 8, 'Tag targets of two rows do not overlap: ' + 2 * padding + ' px of padding in an 8 px gap.');
}
// The article action row starts at the h1 edge on every article type (round 4 #4): the kit's .page-actions, not moved to the end.
assert.match(context.window.$docsify.plugins[0].toString(), /class="article-actions page-actions"/);
assert.doesNotMatch(articleCss, /article-actions \{[^}]*(?:flex-end|justify-content)/);
// The sort button holds its absolute visually hidden name parts, so they stay in the table scroll box (round 5 check: page overflow).
assert.match(articleCss, /^\.table-sort \{ position: relative;/m);
// Round 4 #3: list rows use the article meta voice: mono 13 px, tabular figures, the same " · " separators.
assert.match(readerCss, /\.markdown-section \.item-meta\{display:flex;flex-wrap:wrap;align-items:baseline;[^}]*font:13px\/1\.5 var\(--font-mono\);font-variant-numeric:tabular-nums/);
assert.match(readerCss, /:is\(\.article-meta,\.search-result__meta,\.item-meta\)>\*::before\{content:'·'/);
assert.match(articleCss, /\.article-meta > :not\(\.article-meta__tags\)::before \{ content: "·"; content: "·" \/ "";/);
// Round 4 #31: Herramientas card titles in the Inter row voice; underline on hover and focus only.
assert.match(readerCss, /\.markdown-section \.library-card h2\{margin:0;font:650 18px\/24px var\(--font-ui\)\}/);
assert.match(readerCss, /\.markdown-section :is\(\.timeline-card,\.library-card\) :is\(h2,h3\) a\{color:var\(--text\);text-decoration:none\}/);
// Round 4 #37: no results offer the rail sections in rail order and, under a type, the same words in all of Athena.
{
  const createElement = context.document.createElement;
  const querySelector = context.document.querySelector;
  context.document.createElement = (tag) => new Element(tag);
  context.document.querySelector = (selector) => (selector === '#rail a[href="#/downloads"]' ? {} : null);
  const links = (state) => state.children.find((node) => node.className === 'state-actions').children.map((link) => [link.textContent, link.href]);
  assert.deepEqual(links(context.noResultsState('zzz', '')), [['Guías', '#/guides'], ['Actualizaciones', '#/updates'], ['Herramientas', '#/tools'], ['Descargas', '#/downloads']]);
  assert.deepEqual(links(context.noResultsState('zzz', 'pdf'))[0], ['Buscar en todo Athena', '#/search?q=zzz'], 'A type filter can be cleared in one step.');
  context.document.querySelector = () => null;
  assert.ok(!links(context.noResultsState('zzz', '')).some(([, href]) => href === '#/downloads'), 'Descargas only where the rail offers it.');
  // Round 6 #33: one line under the section buttons links the existing Contribuir page, where the rail offers it.
  assert.equal(context.noResultsState('zzz', '').children.at(-1).className, 'state-actions', 'No Contribuir page, no line.');
  context.document.querySelector = (selector) => (selector === '#rail a[href="#/content/contributing"]' ? {} : null);
  const contribute = context.noResultsState('zzz', '').children.at(-1);
  assert.deepEqual([contribute.tagName, contribute.className, contribute.textContent, contribute.children.at(-1).href],
    ['P', 'search-contribute', '¿Falta una guía? Cómo contribuir', '#/content/contributing']);
  Object.assign(context.document, { createElement, querySelector });
  // Round 6 #15: the type options and the count line count the results per kind; no new control.
  const found = [{ kind: 'guide' }, { kind: 'guide', pdf: '/pdf/a.pdf' }, { kind: 'download' }, { kind: 'tool' }];
  assert.equal(context.searchCountText(found, ''), '4 resultados · 2 guías · 1 descarga · 1 herramienta');
  assert.equal(context.searchCountText(found, 'guide'), '2 resultados', 'Under a type the line is its total.');
  assert.equal(context.searchCountText(found.slice(0, 2), ''), '2 resultados', 'One kind needs no breakdown.');
  const options = ['', 'guide', 'tool', 'update', 'download', 'pdf'].map((value) => ({ value, textContent: '' }));
  context.labelSearchTypes({ options }, found);
  assert.deepEqual(options.map((option) => option.textContent), ['Todo (4)', 'Guías (2)', 'Herramientas (1)', 'Actualizaciones (0)', 'Descargas (1)', 'PDF (1)']);
  context.labelSearchTypes({ options }, null);
  assert.deepEqual(options.map((option) => option.textContent), ['Todo', 'Guías', 'Herramientas', 'Actualizaciones', 'Descargas', 'PDF'], 'No words, no counts.');
  assert.match(readerCss, /\.markdown-section :is\(\.post-summary,\.library-card>p:not\(\[class\]\)\)\{max-width:75ch[;}]/);
}
// Round 4 #38: a code copy button names its language ("Copiar código python"); the visible word stays first.
{
  const createElement = context.document.createElement;
  const querySelectorAll = context.document.querySelectorAll;
  context.document.createElement = (tag) => new Element(tag);
  const pre = new Element('pre');
  pre.dataset.lang = 'python';
  pre.before = () => {};
  const plain = new Element('pre');
  plain.before = () => {};
  context.document.querySelectorAll = (selector) => (selector === '.markdown-section pre:not(.code-block > pre)' ? [pre, plain] : []);
  context.buildCodeCopy();
  const names = [pre, plain].map((block) => block.parentElement.children[0].children.at(-1).children[0].getAttribute('aria-label'));
  assert.deepEqual(names, ['Copiar código python', 'Copiar código']);
  Object.assign(context.document, { createElement, querySelectorAll });
}
// Round 4 #38: file sizes follow the interface number format (the server writes the bytes in <data value>).
{
  const sizes = [426, 9011, 1153434].map((value) => ({ value: String(value), textContent: '' }));
  const querySelectorAll = context.document.querySelectorAll;
  context.document.querySelectorAll = (selector) => (selector === '.markdown-section data.file-size' ? sizes : []);
  context.document.documentElement.lang = 'en';
  context.formatFileSizes();
  // Round 6 #14: one unit style, "426 B" beside "8.8 KB".
  assert.deepEqual(sizes.map((size) => size.textContent), ['426 B', '8.8 KB', '1.1 MB']);
  context.document.documentElement.lang = 'es';
  context.formatFileSizes();
  assert.deepEqual(sizes.map((size) => size.textContent), ['426 B', '8,8 KB', '1,1 MB']);
  delete context.document.documentElement.lang;
  context.document.querySelectorAll = querySelectorAll;
}
// Round 4 #40: Tab follows the drawn order. The actions stand after the title and the meta line at every width (UI kit: the
// title of a page comes first); on a narrow reader the page tree stands between them, on a wide one beside the article.
{
  const article = { children: [], querySelector: (selector) => article.children.find((node) => node.name === selector) || null,
    before(node) { node.remove(); node.parentElement = null; } };
  const node = (name) => ({ name, parentElement: article, dataset: {}, matches: (selector) => selector.split(',').includes(name),
    get nextElementSibling() { return article.children[article.children.indexOf(this) + 1] || null; },
    remove() { article.children = article.children.filter((other) => other !== this); },
    after(other) { other.remove(); other.parentElement = article; article.children.splice(article.children.indexOf(this) + 1, 0, other); } });
  const [heading, meta, actions, tree, text] = ['h1', '.article-meta', ':scope > .article-actions', '.page-tree', 'p'].map(node);
  article.children = [actions, heading, meta, text];
  const order = () => article.children.map((item) => item.name).join(' ');
  const querySelector = context.document.querySelector;
  let shownTree = null;
  context.document.querySelector = (selector) => ({ '.markdown-section': article, '.page-tree': shownTree })[selector] || null;
  context.placeArticleHead();
  assert.equal(order(), 'h1 .article-meta :scope > .article-actions p', 'The actions follow the title and meta line, where they are drawn.');
  tree.parentElement = null;
  tree.dataset.layout = 'inline';
  shownTree = tree;
  context.placeArticleHead();
  assert.equal(order(), 'h1 .article-meta .page-tree :scope > .article-actions p', 'Narrow reader: title, meta line, page tree, actions.');
  tree.dataset.layout = 'side';
  context.placeArticleHead();
  assert.equal(order(), 'h1 .article-meta :scope > .article-actions p');
  assert.equal(tree.parentElement, null, 'Wide reader: the tree goes back beside the article.');
  context.document.querySelector = querySelector;
}
// Advisor review: the Guías page lists only guides, so its rows drop the kind; the line starts with the author.
// Home rows and Herramientas cards keep it.
assert.match(readerCss, /\.guide-library \.item-meta__kind\{display:none\}/);
assert.doesNotMatch(readerCss, /(^|[},])\s*\.item-meta__kind\{display:none\}/);

// Round 4 #29, round 5 #10 (contract 1): short inline code stays on one line; a value over 24 characters may wrap anywhere,
// as in the PDF export, so it fits a 320 px reader. The inline box is tight, with no gap before punctuation.
{
  const codes = ['run-tests', 'x'.repeat(25), 'y'.repeat(24)].map((text) => ({ textContent: text, classes: new Set(),
    classList: { toggle(name, on) { on ? codes.find((code) => code.classList === this).classes.add(name) : codes.find((code) => code.classList === this).classes.delete(name); } } }));
  const querySelectorAll = context.document.querySelectorAll;
  context.document.querySelectorAll = (selector) => (selector === '.markdown-section :not(pre) > code' ? codes : []);
  context.markLongCode?.();
  assert.deepEqual(codes.map((code) => code.classes.has('long')), [false, true, false], 'Only inline code over 24 characters is long.');
  context.document.querySelectorAll = querySelectorAll;
  assert.match(articleCss, /\.reading-text :not\(pre\) > code \{[^}]*white-space: nowrap; \}\n\.reading-text :not\(pre\) > code\.long \{ white-space: normal; overflow-wrap: anywhere; \}/);
  assert.doesNotMatch(articleCss, /> code[^{,]* \{[^}]*margin/, 'A tight inline code box: the padding of the kit, no margin.');
}
// Round 4 #30: a Markdown figure is a button that opens the image viewer with its caption.
// Round 5 #15: its name comes from parts (the interface words in the interface language, then the Spanish alt of the image);
// #16: an image alone in its paragraph and the caption line under it become one figure with a figcaption.
{
  const src = context.location.origin + '/article-images/0b0e5f3a-1111-4222-8333-944455556666/';
  const em = { tagName: 'EM', textContent: 'Figura 1. Flujo de un proceso.' };
  const caption = { matches: (selector) => selector === 'p', children: [em], firstElementChild: em, textContent: ' Figura 1. Flujo de un proceso. ',
    remove() { this.removed = true; } };
  const img = { alt: 'Flujo de cinco pasos', getAttribute: (name) => (name === 'src' ? src : null), replaceWith(node) { this.replacedBy = node; } };
  const paragraph = { children: [img], textContent: '', nextElementSibling: caption, replaceWith(node) { this.replacedBy = node; } };
  img.parentElement = paragraph;
  const created = [];
  const createElement = context.document.createElement;
  context.document.createElement = (tag) => {
    const node = { tagName: tag.toUpperCase(), attributes: {}, listeners: {}, children: [], setAttribute(name, value) { this.attributes[name] = value; },
      append(...nodes) { this.children.push(...nodes); }, addEventListener(name, handler) { this.listeners[name] = handler; } };
    created.push(node);
    return node;
  };
  const querySelectorAll = context.document.querySelectorAll;
  context.document.querySelectorAll = (selector) => (selector === '.markdown-section p > img[src*="/article-images/"]' ? [img] : []);
  const opened = [];
  const openViewer = context.openViewer;
  context.openViewer = (...args) => opened.push(args);
  context.buildFigureZoom?.();
  const button = img.replacedBy;
  assert.ok(button && button.tagName === 'BUTTON' && button.type === 'button' && button.className === 'figure-zoom' && button.children[1] === img,
    'The image sits in a button in its place.');
  const [name] = button.children;
  assert.deepEqual([button.attributes['aria-label'], name.className, name.lang, name.textContent], [undefined, 'sr-only', 'es', 'Ampliar imagen: '],
    'No aria-label: the name is a hidden part in the interface language, then the image alt.');
  const figure = paragraph.replacedBy;
  assert.ok(figure?.tagName === 'FIGURE' && figure.children[0] === button && figure.children[1]?.tagName === 'FIGCAPTION', 'One figure holds the image and its caption.');
  assert.ok(figure.children[1].children[0] === em && caption.removed, 'The caption line moves into the figcaption.');
  button.listeners.click();
  assert.equal(opened.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(opened[0].slice(1))), [[{ src: '/article-images/0b0e5f3a-1111-4222-8333-944455556666/', caption: 'Figura 1. Flujo de un proceso.', alt: 'Flujo de cinco pasos' }], 0],
    'One item: the managed image path, the caption line and the alt text.');
  assert.equal(opened[0][0], button, 'Closing the viewer returns the focus to the figure button.');
  context.document.documentElement.lang = 'en';
  context.setZoomName(name, img.alt);
  assert.deepEqual([name.lang, name.textContent], ['en', vm.runInContext("t('Ampliar imagen')", context) + ': '], 'A language change relabels the interface part only.');
  delete context.document.documentElement.lang;
  // An image with text beside it, or with no caption line, stays where it is.
  const lone = { alt: '', getAttribute: (key) => (key === 'src' ? src : null), replaceWith(node) { this.replacedBy = node; } };
  const plain = { children: [lone], textContent: '', nextElementSibling: null, replaceWith(node) { this.replacedBy = node; } };
  lone.parentElement = plain;
  context.document.querySelectorAll = (selector) => (selector === '.markdown-section p > img[src*="/article-images/"]' ? [lone] : []);
  context.buildFigureZoom();
  assert.ok(lone.replacedBy && !plain.replacedBy, 'No caption: no figure.');
  assert.equal(lone.replacedBy.children[0].textContent, 'Ampliar imagen', 'No alt: no colon.');
  Object.assign(context, { openViewer });
  context.document.createElement = createElement;
  context.document.querySelectorAll = querySelectorAll;
  assert.match(articleCss, /\.figure-zoom \{[^}]*cursor: zoom-in/);
}
// Round 5 #36: with no h1 item the h2 items start at the tree edge and h3 items take one indent.
assert.match(articleCss, /\.page-tree__level-3 > a \{ padding-inline-start: 28px; \}/);
assert.doesNotMatch(articleCss, /\.page-tree__level-2[^{]*\{[^}]*padding/);
// DL-0031: the active Guías topic pill uses an accent border and tinted surface, with a native details menu for remaining topics.
assert.match(readerCss, /\.markdown-section \.guide-topic-pill\[aria-current\]\{border-color:var\(--accent\);background:color-mix\(in oklab,var\(--accent\) 14%,var\(--surface\)\)/);
assert.doesNotMatch(articleCss, /\.table-container[^{]*\{[^}]*mask/, 'No reader table is masked.');
// Round 5 #12: the signed-in chip states a fact ("Sesión iniciada"), in the quiet label colour, not gold like a link.
{
  const indexHtml = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.match(indexHtml, /<span class="access-label secondary-text">\{% if user\.is_authenticated %\}Sesión iniciada\{% else %\}Biblioteca pública\{% endif %\}<\/span>/);
}
// Round 5 #24: every list summary (Guías and home rows, Actualizaciones, Herramientas cards) uses one muted token;
// the olive row colour, which read as a second gold in dark, is gone.
assert.doesNotMatch(readerCss, /--guide-muted/);
assert.match(readerCss, /\.markdown-section \.guide-summary\{[^}]*color:var\(--text-muted\)/);
assert.match(readerCss, /\.markdown-section :is\(\.post-summary,\.library-card>p:not\(\[class\]\)\)\{max-width:75ch;color:var\(--text-muted\)\}/);
// Round 6 #8: the phone article head is tighter and its title fills the column; the action row keeps its place.
assert.match(articleCss, /@container page \(width < 36rem\) \{ \.reading-text > :is\(h1, \.page-title\) \{ font-size: 32px; line-height: 38px; text-wrap: pretty; \} \}/);
// Round 6 #26: page tree sections in text colour, weight 500; subsections stay muted under the indent.
assert.match(articleCss, /\.page-tree__level-2 > a:not\(\[aria-current\]\) \{ color: var\(--foreground\); \}/);
// Round 6 #9: search results are list rows (the Guías row surface, padding and divider).
assert.match(readerCss, /\.search-result\{padding:var\(--space-1\) var\(--space-2\);border-bottom:1px solid var\(--line\);background:var\(--surface\)\}/);
// Round 6 #12: the session label keeps its slot on every page, so the search field keeps one x position.
assert.match(readerCss, /\.access-label\{[^}]*display:block;visibility:hidden\}/);
assert.match(readerCss, /body\.home-view \.access-label\{visibility:visible\}/);
// Round 6 #13: the phone search head keeps the type label and select on one row, under a 28/34 title.
assert.match(readerCss, /\.search-toolbar select\{flex:1;min-width:0\}\.markdown-section:has\(>\.search-page\)>h1\{font-size:28px;line-height:34px\}/);
assert.doesNotMatch(readerCss, /\.search-toolbar\{align-items:stretch;flex-direction:column\}/);
// Round 6 #16: the phone scope chip keeps its desktop box; only its touch target grows.
assert.match(readerCss, /\.search-scope\{position:relative\}\.search-scope::after\{content:'';position:absolute;inset:-11px -4px\}/);
assert.doesNotMatch(readerCss, /\.search-scope\{min-width:44px;min-height:44px\}/);
// DL-0031: Guías pills scroll horizontally at <=600px without a visible scrollbar; Descargas keeps .guide-topic-picker.
assert.match(readerCss, /@container reader \(max-width:600px\)\{\.guide-topic-bar\{flex-direction:column;align-items:stretch\}\.guide-topic-pills\{display:flex;flex-wrap:nowrap;align-items:center;gap:8px;overflow-x:auto;scrollbar-width:none;/);
// Round 6 contract 1: card place links are one wrapping row of gold text links; no rule styles the removed .pdf-link.
assert.match(readerCss, /\.markdown-section \.card-links\{display:flex;flex-wrap:wrap;gap:0 var\(--space-3\);margin:var\(--space-1\) 0 0\}/);
assert.match(readerCss, /\.markdown-section \.card-links a\{[^}]*color:var\(--accent-text\)/);
assert.doesNotMatch(readerCss, /\.pdf-link|\.account-meta|\.account-admin/);
// Round 6 contract 2: the hidden destination words after a tag are never drawn as a chip.
assert.match(readerCss, /\.tag-list span:not\(\.visually-hidden\),\.markdown-section \.status,\.article-meta__tags a>span:not\(\.visually-hidden\)\{/);
// Mi cuenta keeps the old space under its meta line.
assert.match(readerCss, /\.markdown-section \.account-grid\{margin-top:var\(--space-4\)\}/);
// Round 6 #21: list row titles and summaries keep a 75ch measure (home, Guías, Herramientas).
assert.match(readerCss, /\.markdown-section \.guide-title\{display:block;max-inline-size:75ch;/);
assert.match(readerCss, /\.markdown-section \.guide-summary\{max-inline-size:75ch;/);
assert.match(readerCss, /\.markdown-section \.library-card h2\{max-inline-size:75ch\}/);
// Round 5 #9: Herramientas and Actualizaciones count their items; "resultados" only while the filter has text.
{
  const querySelector = context.document.querySelector;
  const card = (text) => ({ dataset: { search: text }, closest: () => null, hidden: false });
  const input = { value: '' };
  for (const [updates, single, plural] of [[false, 'herramienta', 'herramientas'], [true, 'actualización', 'actualizaciones']]) {
    const count = { textContent: '' };
    const empty = { hidden: true, querySelector: () => null };
    const cards = [card('Cola de facturas'), card('Monitor de bots')];
    const list = { matches: (selector) => updates && selector === '.timeline', nextElementSibling: empty,
      querySelectorAll: (selector) => (selector === '.library-card' ? cards : []) };
    context.document.querySelector = (selector) => ({ '.markdown-section .library-grid, .markdown-section .timeline': list, '#library-count': count, '#athena-search-input': input })[selector] || null;
    vm.runInContext(`searchScope = '${updates ? 'update' : 'tool'}'`, context);
    input.value = '';
    context.filterLibrary();
    assert.equal(count.textContent, '2 ' + plural);
    cards.pop();
    context.filterLibrary();
    assert.equal(count.textContent, '1 ' + single);
    input.value = 'facturas';
    context.filterLibrary();
    assert.equal(count.textContent, '1 resultado');
  }
  // A timeline card has no data-search: its text includes the shared meta line (author), as on other lists.
  {
    const count = { textContent: '' };
    const meta = { textContent: 'Anuncio Marta Ríos' };
    const card = { dataset: {}, closest: () => null, hidden: false, querySelectorAll: (selector) => (selector.split(', ').includes('.item-meta') ? [meta] : []) };
    const list = { matches: (selector) => selector === '.timeline', nextElementSibling: { hidden: true, querySelector: () => null, append() {} },
      querySelectorAll: (selector) => (selector === '.library-card' ? [card] : []) };
    context.document.querySelector = (selector) => ({ '.markdown-section .library-grid, .markdown-section .timeline': list, '#library-count': count, '#athena-search-input': input })[selector] || null;
    vm.runInContext("searchScope = 'update'", context);
    input.value = 'marta';
    context.filterLibrary();
    assert.equal(card.hidden, false, 'The author in the meta line matches.');
  }
  input.value = '';
  vm.runInContext("searchScope = ''", context);
  context.document.querySelector = querySelector;
}
// Round 5 A2: C1 removed .post-meta; tag chips are links (contract 4): no underline, a focus ring, and on a phone a target
// of 24 px or more with no overlap (round 4 #7).
assert.doesNotMatch(readerCss, /post-meta/);
assert.match(readerCss, /\n:is\(\.article-meta__tags,\.tag-list\) a\{display:inline-flex;align-items:center;text-decoration:none\}/);
assert.match(readerCss, /:is\(\.article-meta__tags,\.tag-list\) a:focus-visible\{outline:2px solid var\(--focus\);outline-offset:2px\}/);
// Round 5 #1: a search result is title, summary, chips, then the meta line, in the list meta voice (no kicker, no reordering).
assert.doesNotMatch(readerCss, /\.search-result>\.search-result__meta\{order:-1\}/);
// Round 5 #5: one Descargas row layout: title, size · date, file name, note, each on its own line at one left edge.
assert.match(readerCss, /\.catalog-item>div\{display:flex;flex-direction:column;align-items:flex-start;gap:2px\}/);
assert.doesNotMatch(readerCss, /\.catalog-item>div::before|\.catalog-item>div>code\{order/);
// Round 5 #6: the section focus ring stays inside the column, clear of the heading text.
// Round 5 A4: the section title starts at the page text edge (no inline padding); the inset ring stays in the column, and the
// block padding keeps it clear of the text.
// Round 6 #3: inline padding with an equal negative margin keeps the text at the page edge and gives the ring space.
assert.match(readerCss, /\.download-section>h2\{padding:var\(--s-1\) var\(--space-1\);margin-inline:calc\(-1 \* var\(--space-1\)\)\}\.download-section>h2:focus-visible\{outline-offset:-2px\}/);
// The release notes link and its separator wrap as one part (round 6 #14), never inside its words.
assert.match(readerCss, /\.catalog-item small \.release-notes\{white-space:nowrap\}/);
{
  const downloadsMd = readFileSync(new URL('../server/athena/templates/downloads.md', import.meta.url), 'utf8');
  // Round 5 #23: the Descargas sections use the Guías phone box (one native box, open as a row on wider readers).
  assert.match(downloadsMd, /<details class="guide-topic-picker"><summary><span>Secciones<\/span> <span>\(\{\{ sections\|length \}\}\)<\/span><\/summary><nav class="download-jumps"/);
  // Round 5 #35, contract 2: a file row links its release notes; Versiones anteriores is grouped by package family.
  assert.match(downloadsMd, /\{% if item\.notes_slug %\}<span class="release-notes"> · <a href="#\/content\/\{\{ item\.notes_slug \}\}">Notas de la versión<\/a><\/span>\{% endif %\}<\/small>/);
  // Round 6 contract 3: families in the section order of their newest file, then by name.
  assert.match(downloadsMd, /\{% regroup items\|dictsort:'family_sort' by family as groups %\}/);
  assert.match(downloadsMd, /\{% if key == 'previous' %\}<h3>\{\{ group\.grouper \}\}<\/h3>\{% endif %\}/);
}
// Round 5 #13: at 360 px and below the article h1 is 28/34; nothing else in the phone head changes.
assert.match(articleCss, /@container page \(width < 20rem\) \{ \.reading-text > :is\(h1, \.page-title\) \{ font-size: 28px; line-height: 34px; \} \}/);
// Round 5 #7 (regression of round 4 #22): the right-edge cue is the round 4 width (a 48 px cover, opaque over its right half,
// so a table that does not scroll shows no cue, #30) with a stronger 24 px shadow; table headers are 12 px.
{
  const container = articleCss.match(/\.reading-text \.table-container \{[^}]*\}/)[0];
  assert.match(container, /linear-gradient\(to left, var\(--background\) 50%, transparent\) right \/ 48px 100% no-repeat local/, 'The cover hides the whole shadow at the end and on a table that fits; it moves off with the scroll.');
  assert.match(container, /linear-gradient\(to left, color-mix\(in oklab, var\(--foreground\) 24%, transparent\), transparent\) right \/ 24px 100% no-repeat scroll/, 'A visible 24 px shadow.');
}
recordsContainer.clientWidth = 900;
context.syncTableScroll(recordsContainer);
assert.equal(recordsContainer.tabIndex, undefined, 'A table that fits again is no tab stop.');
assert.equal(recordsContainer.listeners.scroll, undefined, 'The cue needs no scroll listener.');
assert.equal(mergedContainer.tabIndex, 0, 'Tables that cannot sort still scroll by keyboard.');
assert.ok([emptyTable, footer, proseTable].every((item) => item.parentElement.tabIndex === undefined), 'Tables that fit take no focus.');
assert.ok([layout, nestedChild].every((item) => item.parentElement.className === undefined && item.tabIndex === undefined), 'Layout and nested tables take no focus.');
assert.deepEqual(proseTable.tBodies[0].rows[0].cells.map((cell) => cell.dataset.width), [undefined, undefined, 'long'],
  'A long-text column gets the wide floor; short columns keep their natural width.');
assert.deepEqual(records.tBodies[0].rows.map((row) => row.cells[2].dataset.width), [undefined, undefined, undefined, undefined]);
assert.ok(records.tBodies[0].rows.every((row) => row.cells[0].dataset.width === 'text'), 'A medium text column gets the text floor.');
const order = () => records.tBodies[0].rows.map((row) => originalRows.indexOf(row)).join(',');
context.document.activeElement = buttons[0];
buttons[0].click();
assert.equal(order(), '1,2,3,0', 'Explicit names ignore other cell metadata and use Spanish, accent-insensitive and numeric-aware comparison.');
assert.equal(columns[0].getAttribute('aria-sort'), 'ascending');
// Round 4 #38: the sort name is built from its parts: the interface words in the interface language, the column name in Spanish.
const sortName = (button) => button.children.filter((node) => node.getAttribute?.('aria-hidden') !== 'true').map((node) => node.textContent).join('');
assert.equal(buttons[0].getAttribute('aria-label'), null, 'No aria-label that mixes two languages.');
assert.equal(sortName(buttons[0]), 'Ordenar ' + buttons[0].children[1].textContent + ' en orden descendente');
context.document.documentElement.lang = 'en';
context.setSortName(buttons[0], false);
assert.deepEqual(buttons[0].children.slice(0, 3).map((node) => node.lang), ['en', 'es', 'en']);
delete context.document.documentElement.lang;
context.setSortName(buttons[0], true);
assert.equal(context.document.activeElement, buttons[0], 'Moving body rows preserves header focus.');
context.syncView();
buttons[0].click();
assert.equal(order(), '0,3,1,2', 'Descending preserves the original order of equal values.');
assert.equal(columns[0].getAttribute('aria-sort'), 'descending');
buttons[1].click();
assert.equal(order(), '1,3,2,0');
assert.equal(columns[0].getAttribute('aria-sort'), 'none');
assert.equal(columns[1].getAttribute('aria-sort'), 'ascending');
buttons[1].click();
assert.equal(order(), '0,2,1,3');
buttons[2].click();
assert.equal(order(), '1,2,3,0', 'Machine date values sort chronologically across months and years.');
buttons[2].click();
assert.equal(order(), '0,3,1,2');
assert.equal(originalRows[0].cells[1].querySelector('a'), recordLink);
assert.equal(originalRows[3].cells[1].querySelector('form'), recordForm);
assert.equal(recordLink.getAttribute('href'), '/api/docs/');
footer.tHead.rows[0].cells[0].querySelector('button').click();
assert.equal(footer.tBodies[0].rows[0].textContent, '1');
assert.equal(footer.tFoot.rows[0], footerSummary, 'Sorting only moves tbody rows and keeps the footer fixed.');
const dateButton = offsetDates.tHead.rows[0].cells[0].querySelector('button');
dateButton.click();
assert.equal(offsetDates.tBodies[0].rows[0], earlierRow, 'ISO machine dates compare their time values across offsets.');
dateButton.click();
assert.equal(offsetDates.tBodies[0].rows.at(-1), earlierRow);
tables = [table(['New render'], [['2'], ['1'], ['4'], ['3']])];
context.syncView();
tables[0].tHead.rows[0].cells[0].querySelector('button').click();
assert.equal(tables[0].tBodies[0].rows[0].textContent, '1', 'A new Docsify render initializes independently.');

// The article meta line comes from the reader's own index record of the current route.
{
  const title = new Element('h1', 'Guide');
  const section = new Element('div');
  section.append(title);
  section.querySelectorAll = (selector) => selector === ':scope > .article-meta' ? section.children.filter((node) => node.className === 'article-meta page-facts') : [];
  context.document.createElement = (tag) => Object.assign(new Element(tag), { remove() { section.childNodes = section.childNodes.filter((node) => node !== this); } });
  title.after = (node) => section.childNodes.splice(section.childNodes.indexOf(title) + 1, 0, node);
  title.isConnected = true;
  context.location.hash = '#/content/guide';
  context.document.querySelector = (selector) => selector === '.markdown-section h1' ? title : null;
  context.fetch = async (url) => ({ ok: url === '/search-index.json', json: async () => [
    { route: '#/content/other', kind: 'tool', title: 'Other', author: 'X', date: '2026-01-01', tags: [] },
    { route: '#/content/guide', kind: 'guide', title: 'Guide', author: 'Ana Pérez', date: '2026-11-15', tags: ['primeros-pasos', 'RPA', 'Colas'] },
    { route: '#/content/tool', kind: 'tool', title: 'Tool', author: 'X', date: '2026-01-01', tags: ['Colas', 'Macros'] },
    { route: '#/content/release', kind: 'release', title: 'Plantilla base 3.2.0', author: 'X', date: '2026-01-01', tags: [], download: 'download-file-plantilla-base-3-2-0' },
    { route: '#/content/rpa-1', kind: 'guide', title: 'RPA uno', summary: 'Resumen uno', author: 'Bea', date: '2026-02-01', tags: ['RPA'] },
    { route: '#/content/rpa-tool', kind: 'tool', title: 'Herramienta RPA', summary: 'No es guía', author: 'X', date: '2026-02-01', tags: ['RPA'] },
    { route: '#/content/rpa-2', kind: 'guide', title: 'RPA dos', summary: 'Resumen dos', author: 'Bea', date: '2026-02-02', tags: ['rpa'] },
    { route: '#/content/rpa-3', kind: 'guide', title: 'RPA tres', summary: 'Resumen tres', author: '', date: '2026-02-03', tags: ['Colas', 'RPA'] },
    { route: '#/content/rpa-4', kind: 'guide', title: 'RPA cuatro', summary: 'Resumen cuatro', author: 'Bea', date: '2026-02-04', tags: ['RPA'] },
    { route: '#/content/solo', kind: 'guide', title: 'Solo', summary: 'S', author: 'Bea', date: '2026-02-05', tags: ['Única'] }
  ] });
  vm.runInContext('searchIndexPromise = undefined', context);
  await context.buildArticleMeta();
  await context.buildArticleMeta();
  const metas = section.children.filter((node) => node.className === 'article-meta page-facts');
  assert.equal(metas.length, 1, 'Repeated syncs keep one meta line.');
  assert.equal(section.children[1], metas[0], 'The meta line follows the article title.');
  // Separators are drawn by CSS, so a wrapped line never starts or ends with one.
  assert.ok(metas[0].childNodes.every((node) => node.tagName), 'The meta line holds items only, no separator text.');
  const [kind, author, updated, tagLinks] = metas[0].children;
  assert.equal(kind.textContent, 'Guía');
  assert.equal(author.textContent, 'Ana Pérez');
  assert.equal(author.lang, 'es');
  const [label, , date] = updated.children;
  assert.equal(label.textContent, 'Actualizado');
  assert.equal(date.dateTime, '2026-11-15');
  // A guide's tag links always open Guías filtered to that tag, also when no guide lists it first (Colas).
  assert.deepEqual(tagLinks.children.map((link) => link.href), ['#/guides?id=guide-topic-rpa', '#/guides?id=guide-topic-colas']);
  assert.deepEqual(tagLinks.children.map((link) => link.children[0].textContent), ['RPA', 'Colas'], 'Each tag link holds its chip; the placement tag is none.');
  context.location.hash = '#/content/tool';
  section.childNodes = [title];
  await context.buildArticleMeta();
  // Round 5 A4, contract 7: a chip opens its Guías topic only when a guide in the index has the tag (compared by topic
  // key), whatever the entry kind; any other tag searches Athena.
  assert.deepEqual(section.children[1].children.at(-1).children.map((link) => link.href), ['#/guides?id=guide-topic-colas', '#/search?q=Macros'],
    'A tool tag that a guide has opens the topic; a tool tag with no guide searches.');
  // Search results use the same meta order as the article head.
  const loadedIndex = await vm.runInContext('loadSearchIndex()', context);
  context.document.createTextNode = (text) => ({ textContent: text });
  const result = context.createSearchResult(context.prepareSearchEntry({ route: '#/content/guide', kind: 'guide', title: 'Guide', summary: 'S',
    author: 'Ana Pérez', date: '2026-11-15', tags: ['RPA', 'primeros-pasos', 'Colas'], text: '', prose: '', headings: [] }), ['guide'], loadedIndex);
  const resultMeta = result.children.find((node) => node.className === 'search-result__meta');
  assert.deepEqual(resultMeta.children.map((node) => node.textContent), ['Guía', 'Ana Pérez', 'Actualizado ' + vm.runInContext("formatDate('2026-11-15')", context)]);
  // Round 5 #1: one order in every list row (title, summary, chips, meta line); the kind is a meta item, not a gold kicker.
  assert.deepEqual(result.children.map((node) => node.className), ['search-result__body', 'search-result__tail', 'search-result__meta'],
    'Title and summary, then chips, then the meta line.');
  assert.equal(resultMeta.children[0].className, 'item-meta__kind');
  // Round 5 #38, contract 4: a result's topic chips open their Guías topic, as on every other reader surface.
  const resultChips = result.children[1].children[0];
  // Round 6 contract 2: the tag span alone is Spanish; hidden words after it name the destination.
  assert.deepEqual(resultChips.children.map((chip) => [chip.tagName, chip.className, chip.href, chip.children[0].tagName, chip.children[0].lang, chip.children[0].textContent,
    chip.children[1].className, chip.children[1].textContent]),
    [['A', 'tag-chip', '#/guides?id=guide-topic-rpa', 'SPAN', 'es', 'RPA', 'visually-hidden', ', tema de Guías'],
      ['A', 'tag-chip', '#/guides?id=guide-topic-colas', 'SPAN', 'es', 'Colas', 'visually-hidden', ', tema de Guías']]);
  assert.equal(resultChips.lang, undefined, 'The chip row is not marked Spanish: its hidden words are interface text.');
  const toolResult = context.createSearchResult(context.prepareSearchEntry({ route: '#/content/tool', kind: 'tool', title: 'Tool', summary: 'S',
    author: 'X', date: '2026-01-01', tags: ['colas', 'Macros'], text: '', prose: '', headings: [] }), ['tool'], loadedIndex);
  assert.deepEqual(toolResult.children[1].children[0].children.map((chip) => chip.href), ['#/guides?id=guide-topic-colas', '#/search?q=Macros'],
    'Contract 7 in results: the topic only when a guide has the tag.');
  assert.deepEqual(toolResult.children[1].children[0].children.map((chip) => chip.children[1].textContent), [', tema de Guías', ', buscar en Athena']);
  // Round 5 #18, contract 6: a download result shows its size in the interface number format; its fixed summary is
  // interface text (suite-i18n translates it), and its section and type chips are no topic links.
  const download = { route: '/downloads/plantilla', kind: 'download', title: 'Plantilla base 3.2.0', summary: 'Archivo aprobado en Framework.', size: 9011,
    author: '', date: '', tags: ['Framework', 'ZIP'], text: '', prose: '', headings: [] };
  const downloadResult = (lang) => {
    context.document.documentElement.lang = lang;
    const built = context.createSearchResult(context.prepareSearchEntry(download), ['plantilla']);
    delete context.document.documentElement.lang;
    return built;
  };
  for (const [lang, size] of [['es', '8,8 KB'], ['en', '8.8 KB']]) {
    const built = downloadResult(lang);
    const meta = built.children.find((node) => node.className === 'search-result__meta');
    assert.deepEqual(meta.children.map((node) => node.textContent), ['Descarga', size]);
    const summary = built.children[0].children[1];
    assert.deepEqual([summary.lang, summary.textContent], [lang, 'Archivo aprobado en Framework.']);
    assert.deepEqual(built.children[1].children[0].children.map((chip) => chip.tagName), ['SPAN', 'SPAN']);
  }
  // Round 5 #35, contract 2: a Versión article whose file is in Descargas links its row in the article actions, once;
  // its phone word is "Descargas", and the full label stays the accessible name.
  {
    const actions = new Element('div');
    const copy = new Element('button');
    copy.className = 'copy-page';
    actions.append(copy);
    const querySelector = context.document.querySelector;
    const querySelectorAll = context.document.querySelectorAll;
    context.document.querySelector = (selector) => ({ '.markdown-section h1': title, '.markdown-section .article-actions': actions })[selector] || null;
    const actionLinks = () => actions.children.filter((node) => node.tagName === 'A');
    context.document.querySelectorAll = (selector) => selector === '.markdown-section .article-actions .copy-page' ? actions.children : [];
    const labelArticleActions = context.labelArticleActions;
    let labelled = 0;
    context.labelArticleActions = () => { labelled += 1; };
    context.location.hash = '#/content/release';
    for (const run of [1, 2]) {
      section.childNodes = [title];
      await context.buildArticleMeta();
    }
    assert.deepEqual(actionLinks().map((link) => [link.className, link.href, link.textContent]),
      [['btn copy-page', '#/downloads?id=download-file-plantilla-base-3-2-0', 'Ver en Descargas']]);
    assert.equal(labelled, 1, 'The new action gets its phone word.');
    // Round 6 #30: a place to go gets the arrow-right navigation icon, not the download icon.
    assert.equal(actionLinks()[0].innerHTML, context.athenaIcon('arrow-right'));
    context.location.hash = '#/content/tool';
    actions.childNodes = [copy];
    section.childNodes = [title];
    await context.buildArticleMeta();
    assert.equal(actionLinks().length, 0, 'Only a Versión entry with a download gets the link.');
    Object.assign(context.document, { querySelector, querySelectorAll });
    context.labelArticleActions = labelArticleActions;
  }
  // Round 5 #39, contract 5: after a guide body, "Más en <first topic tag>" lists up to 3 other guides with that tag (index
  // order, row style), then "Ver las n guías de <tema>"; nothing when no other guide has the tag, and nothing on other kinds.
  {
    const querySelector = context.document.querySelector;
    const querySelectorAll = section.querySelectorAll;
    context.document.querySelector = (selector) => ({ '.markdown-section h1': title, '.markdown-section': section })[selector] || null;
    section.querySelectorAll = (selector) => section.children.filter((node) => String(node.className).split(' ').includes(selector.replace(':scope > ', '').slice(1)));
    section.querySelector = () => null;
    const more = () => section.children.filter((node) => node.className === 'guide-more');
    context.location.hash = '#/content/guide';
    section.childNodes = [title];
    await context.buildArticleMeta();
    await context.buildArticleMeta();
    assert.equal(more().length, 1, 'One block, also after a repeated sync.');
    const [heading, list, all] = more()[0].children;
    // Round 6 #25: a complementary region after the body, named by its h2 (the page tree leaves that h2 out).
    assert.deepEqual([more()[0].tagName, more()[0].attributes.get('aria-labelledby')], ['ASIDE', 'guide-more-title']);
    assert.deepEqual([heading.tagName, heading.textContent, heading.children[1].lang, heading.id], ['H2', 'Más en RPA', 'es', 'guide-more-title']);
    assert.equal(list.className, 'item-group');
    assert.deepEqual(list.children.map((row) => [row.className, row.children[0].children[0].children[0].href, row.children[0].children[0].textContent, row.children[0].children[1].textContent]),
      [['item', '#/content/rpa-1', 'RPA uno', 'Resumen uno'], ['item', '#/content/rpa-2', 'RPA dos', 'Resumen dos'], ['item', '#/content/rpa-3', 'RPA tres', 'Resumen tres']]);
    assert.deepEqual(list.children[0].children[0].children[2].children.map((node) => node.textContent), ['Bea', 'Actualizado ' + vm.runInContext("formatDate('2026-02-01')", context)],
      'The meta line of a row has no kind.');
    assert.deepEqual([all.className, all.children[0].href, all.children[0].textContent], ['guide-topic-more', '#/guides?id=guide-topic-rpa', 'Ver las 5 guías de RPA']);
    for (const route of ['#/content/solo', '#/content/tool']) {
      context.location.hash = route;
      section.childNodes = [title];
      await context.buildArticleMeta();
      assert.equal(more().length, 0, route + ': nothing to add.');
    }
    context.document.querySelector = querySelector;
    section.querySelectorAll = querySelectorAll;
  }
  context.location.hash = '#/content/draft';
  section.childNodes = [title];
  await context.buildArticleMeta();
  assert.equal(section.children.length, 1, 'An article missing from the index (a draft) gets no meta line.');
  context.document.querySelector = () => null;
  vm.runInContext('searchIndexPromise = undefined', context);
}

if (process.argv.includes('--reader-integration')) {
  const directoryInput = { value: '', addEventListener(name, handler) { this[name] = handler; } };
  const directoryRows = [{ dataset: { search: 'álvaro María' } }, { dataset: { search: 'beta' } }];
  const directoryEmpty = {};
  const directoryLinks = ['username', 'role', 'status', 'session'].map((sort) => ({ href: '?user=7&sort=' + sort + '&direction=desc&q=old' }));
  vm.runInNewContext(readFileSync(new URL('../server/athena/static/athena/admin-directory.js', import.meta.url), 'utf8'), {
    URL,
    location: { href: 'https://athena.example/admin/auth/user/?user=7' },
    document: {
      getElementById: () => directoryInput,
      querySelector: () => directoryEmpty,
      querySelectorAll: (selector) => selector === '.directory-sort' ? directoryLinks : directoryRows
    }
  });
  directoryInput.value = ' ALVARO ';
  directoryInput.input();
  assert.deepEqual(directoryRows.map((row) => row.hidden), [false, true]);
  assert.equal(directoryEmpty.hidden, true);
  directoryLinks.forEach((link) => {
    const params = new URL(link.href, 'https://athena.example').searchParams;
    assert.equal(params.get('q'), 'ALVARO');
    assert.equal(params.get('user'), '7');
    assert.equal(params.get('direction'), 'desc');
  });
  directoryInput.value = 'no match';
  directoryInput.input();
  assert.equal(directoryEmpty.hidden, false);
  directoryInput.value = '';
  directoryInput.input();
  assert.deepEqual(directoryRows.map((row) => row.hidden), [false, false]);
  assert.ok(directoryLinks.every((link) => !new URL(link.href, 'https://athena.example').searchParams.has('q')));
}

// Topic copies are made once from hidden server rows and never increase the result count.
function guidePage(entries, legacy = false) {
  const grid = new Element('div');
  const source = new Element('div');
  source.hidden = true;
  const topics = new Element('div');
  topics.hidden = false;
  const count = new Element('p');
  const empty = new Element('p');
  const query = { value: '', matches: (selector) => selector === '#athena-search-input' };
  const tag = { value: '', matches: (selector) => selector === '#guide-tag' };
  const rows = entries.map((entry, i) => {
    const row = new Element('article');
    row.className = legacy ? 'library-card' : 'guide-row';
    row.dataset.search = [entry.title, entry.author, entry.summary, ...entry.tags].join(' ');
    const detail = new Element('div');
    detail.className = 'guide-detail';
    const link = new Element('a', entry.title);
    link.setAttribute('href', '#/content/guide-' + i);
    const summary = new Element('p', entry.summary);
    const tags = entry.tags.map((value) => new Element('span', value));
    const pdf = new Element('a', 'Abrir PDF original');
    pdf.setAttribute('href', '/pdf/guide-' + i + '.pdf');
    const site = new Element('a', 'Sitio oficial');
    site.setAttribute('href', 'https://example.test/guide-' + i);
    const download = new Element('a', 'Descarga aprobada');
    download.setAttribute('href', '#/downloads');
    const status = new Element('p', 'Estable');
    detail.append(link, summary, status, pdf, site, download);
    // The server meta line (contract 1 + DL-0031): kind, author, Actualizado <date>, plain-text tags.
    const meta = new Element('p');
    meta.className = 'item-meta';
    const kind = new Element('span', 'Guía');
    kind.className = 'item-meta__kind';
    const author = new Element('span', entry.author);
    author.className = 'item-meta__author guide-author';
    const date = new Element('span');
    date.className = 'item-meta__date';
    const time = new Element('time', entry.date);
    time.setAttribute('datetime', entry.date);
    date.append('Actualizado ', time);
    meta.append(kind, author, date);
    if (tags.length) {
      const metaTags = new Element('span');
      metaTags.className = 'item-meta__tags';
      tags.forEach((tag, n) => { if (n) metaTags.append(', '); metaTags.append(tag); });
      meta.append(metaTags);
    }
    row.append(detail, meta);
    const queryRow = row.querySelector.bind(row);
    row.querySelector = (selector) => ({ '.guide-detail': detail, '.item-meta': meta })[selector] || queryRow(selector);
    row.querySelectorAll = (selector) => selector === '.item-meta__tags span' ? tags : [];
    return row;
  });
  if (legacy) grid.append(...rows);
  else {
    source.append(...rows);
    grid.append(source, topics);
  }
  grid.querySelectorAll = () => rows;
  grid.querySelector = (selector) => legacy ? null : ({ '#guide-source': source, '#guide-topics': topics })[selector] || null;
  return { grid, source, topics, rows, count, empty, query, tag };
}
let guides;
delete context.localStorage;
context.location.hash = '#/guides';
context.document.querySelector = (selector) => ({
  '.guide-library': guides?.grid, '#athena-search-input': guides?.query,
  '#guide-count': guides?.count, '.library-empty': guides?.empty
})[selector] || null;
context.document.querySelectorAll = () => [];
const entries = [
  { title: 'Álvaro', author: 'Jeiser Vargas', summary: 'ZZ solución de problemas', date: '2026-01-02', tags: ['Primeros-Pasos', 'RPA', 'Café', 'CAFE', 'A|B <tema> "x"', 'Helios', 'Seguridad'] },
  { title: 'Alvaro', author: 'Other author', summary: 'AA resumen', date: '2026-10-13', tags: ['café', 'RPA avanzado'] },
  { title: 'Sin tema', author: 'Another author', summary: 'Sin etiquetas', date: '2025-01-01', tags: [] },
  { title: 'Tema vacío', author: 'Another author', summary: 'Sin etiquetas útiles', date: '2026-01-03', tags: ['  '] }
];
guides = guidePage(entries);
vm.runInContext("searchScope = 'guide'", context);
context.syncView();
// Round 5 #9: with no filter the count names the page's items; "resultados" only while a filter (text or topic) is on.
assert.equal(guides.count.textContent, '4 guías', 'Multi-tag guides count once.');
assert.equal(guides.source.hidden, true, 'Source records stay hidden while filters update them.');
assert.equal(guides.topics.hidden, false, 'Topics are the only view, with no storage available.');
assert.equal('view' in context.prepareGuideLibrary(guides.grid), false, 'The library no longer holds a view choice.');
assert.equal(guides.topics.children.length, 2, 'Guías has one topic bar nav and one Recientes section.');
const bar = guides.topics.children[0];
const listSection = guides.topics.children[1];
const listHeading = listSection.children[0];
const rowsOf = (section) => section.children.filter((node) => node.className === 'guide-topic-row');
assert.equal(bar.tagName, 'NAV');
assert.equal(bar.className, 'guide-topic-bar');
assert.equal(bar.getAttribute('aria-label'), 'Temas de las guías');
assert.equal(listHeading.textContent, 'Recientes');
assert.equal(listHeading.id, 'guide-list-heading');
const pillLinks = bar.children[0].children;
assert.deepEqual(pillLinks.map((pill) => [pill.children[0].textContent, pill.children[1].textContent]),
  [['Todas', '4'], ['café', '2'], ['A|B <tema> "x"', '1'], ['Helios', '1'], ['RPA', '1'], ['RPA avanzado', '1'], ['Seguridad', '1']],
  'Todas leads, followed by up to 7 real topics sorted by count desc then Spanish alphabetical order.');
assert.equal(pillLinks[0].getAttribute('aria-current'), 'true', 'Todas is current by default.');
assert.equal(bar.children[1].tagName, 'DETAILS', 'Remaining topics (including Sin etiqueta) sit in a native details disclosure.');
assert.equal(bar.children[1].children[0].textContent, '1 tema más');
assert.deepEqual(bar.children[1].children[1].children.map((link) => [link.textContent, link.href]),
  [['Sin etiqueta', '#/guides?id=guide-untagged']]);
assert.equal(vm.runInContext("guideTopicId(normalize('Plantilla  Básica'))", context), 'guide-topic-plantilla-basica');
assert.deepEqual(rowsOf(listSection).map((row) => row.children[0].children[0].textContent),
  entries.map((entry) => entry.title), 'Recientes keeps all guides in server updated_at order.');
const firstDetail = rowsOf(listSection)[0].children[0];
assert.deepEqual(firstDetail.children.filter((child) => child.tagName === 'A').map((link) => link.getAttribute('href')),
  ['#/content/guide-0', '/pdf/guide-0.pdf', 'https://example.test/guide-0', '#/downloads'], 'Guide copies keep every rendered conditional action.');
assert.match(firstDetail.textContent, /Estable/);
assert.notEqual(firstDetail, guides.rows[0].children[0], 'Guide details are copies of the source record.');
const firstMeta = rowsOf(listSection)[0].children[1];
assert.equal(firstMeta.className, 'item-meta', 'A guide row carries the item-meta line.');
assert.notEqual(firstMeta, guides.rows[0].children[1], 'The meta line is a copy of the source record.');
assert.deepEqual(firstMeta.children.slice(0, 3).map((node) => node.textContent), ['Guía', entries[0].author, 'Actualizado ' + entries[0].date]);
assert.equal(firstMeta.children[2].children.find((node) => node.tagName === 'TIME').getAttribute('datetime'), entries[0].date);
assert.equal(firstMeta.children[3].className, 'item-meta__tags', 'Tags render as plain text inside item-meta on Guías.');
const firstRows = [...listSection.children];
context.syncView();
context.syncView();
assert.deepEqual(listSection.children, firstRows, 'Repeated Docsify sync keeps the same bar and rows.');
guides.query.value = ' SOLUCION ';
const scopedTimers = [];
context.setTimeout = (callback) => scopedTimers.push(callback);
context.document.activeElement = guides.query;
handlers.input({ target: guides.query });
scopedTimers.forEach((callback) => callback());
context.setTimeout = () => {};
context.document.activeElement = undefined;
assert.equal(context.location.hash, '#/guides', 'With the page-scope chip, typing filters the page and stays on it.');
assert.equal(guides.count.textContent, '1 resultado');
assert.deepEqual(rowsOf(listSection).filter((row) => !row.hidden).map((row) => row.children[0].children[0].textContent), ['Álvaro']);
const rpaPill = pillLinks.find((pill) => pill.children[0].textContent === 'RPA');
assert.equal(rpaPill.href, '#/guides?id=guide-topic-rpa', 'A topic pill is a route: it filters the page to its tag.');
const moreBox = { open: true };
let jumpPrevented = false;
await handlers.click({
  target: { closest: (selector) => selector === '.guide-topic-more-menu a' ? { closest: () => moreBox } : null },
  preventDefault() { jumpPrevented = true; }
});
assert.ok(!moreBox.open && !jumpPrevented, 'Clicking a link inside temas más closes the disclosure and follows the route.');
let jumpFocused = false;
let jumpScrolled = false;
listHeading.focus = ({ preventScroll }) => { jumpFocused = preventScroll; };
listHeading.scrollIntoView = ({ block }) => { jumpScrolled = block === 'start'; };
context.location.hash = rpaPill.href;
context.syncView();
assert.ok(jumpFocused && jumpScrolled, 'The filtered topic heading takes focus and scrolls to the top.');
assert.equal(listHeading.textContent, 'RPA');
assert.equal(listHeading.id, 'guide-topic-rpa');
assert.equal(rpaPill.getAttribute('aria-current'), 'true', 'The active pill is marked current.');
assert.equal(pillLinks[0].getAttribute('aria-current'), null, 'Todas is not current while a topic is selected.');
// Search + topic work together (AND).
assert.equal(guides.count.textContent, '1 resultado', 'Search + topic shows matching guides with both.');
guides.query.value = 'alvaro';
handlers.input({ target: guides.query });
assert.equal(guides.count.textContent, '1 resultado', 'Search "alvaro" + topic RPA matches only the RPA guide, not the other Alvaro guide.');
context.location.hash = '#/guides';
context.syncView();
assert.equal(guides.count.textContent, '2 resultados', 'Clearing the topic back to Todas keeps the active search filter.');
assert.equal(listHeading.textContent, 'Recientes');
assert.equal(pillLinks[0].getAttribute('aria-current'), 'true');
assert.equal(rpaPill.getAttribute('aria-current'), null);
assert.equal(guides.source.hidden, true, 'Filtering never exposes the source records.');
for (const query of ['jeiser', 'seguridad', 'alvaro']) {
  guides.query.value = query;
  handlers.input({ target: guides.query });
  assert.equal(guides.count.textContent, query === 'alvaro' ? '2 resultados' : '1 resultado', 'Author, tag, and title are searchable.');
}
guides.query.value = 'no existe';
handlers.input({ target: guides.query });
assert.equal(guides.count.textContent, '0 resultados');
assert.equal(guides.empty.hidden, false);
const emptyActions = guides.empty.children.at(-1);
assert.equal(emptyActions.children[0].href, '#/search?q=no+existe', 'An empty filter offers the same words in all of Athena.');
assert.equal(emptyActions.children[0].textContent, 'Buscar «no existe» en todo Athena');
assert.ok('clearFilter' in emptyActions.children[1].dataset, 'An empty filter can be removed in one step.');
assert.equal(listSection.hidden, true);
// Top 7 by count with alphabetical ties + "N temas más" ordering (A-Z, Sin etiqueta last).
{
  const tenTopics = [
    { title: 'G1', author: 'A', summary: 'S', date: '2026-12-03', tags: ['Zeta', 'Alfa', 'Beta', 'Delta', 'Épsilon', 'Gamma', 'Iota', 'Kappa', 'Lambda', 'Omega'] },
    { title: 'G2', author: 'A', summary: 'S', date: '2026-12-02', tags: ['Zeta', 'Beta', 'Delta', 'Épsilon', 'Gamma', 'Iota'] },
    { title: 'G3', author: 'A', summary: 'S', date: '2026-12-01', tags: ['Zeta', 'Beta'] },
    { title: 'G4', author: 'A', summary: 'S', date: '2026-11-30', tags: [] }
  ];
  guides = guidePage(tenTopics);
  context.location.hash = '#/guides';
  context.syncView();
  const topBar = guides.topics.children[0];
  const topPills = topBar.children[0].children;
  // Counts: Beta(3), Zeta(3), Delta(2), Épsilon(2), Gamma(2), Iota(2), Alfa(1) -> top 7; Kappa(1), Lambda(1), Omega(1), Sin etiqueta(1) -> 4 temas más.
  assert.equal(topPills.length, 8, 'Todas + top 7 topic pills.');
  assert.deepEqual(topPills.map((pill) => [pill.children[0].textContent, pill.children[1].textContent]),
    [['Todas', '4'], ['Beta', '3'], ['Zeta', '3'], ['Delta', '2'], ['Épsilon', '2'], ['Gamma', '2'], ['Iota', '2'], ['Alfa', '1']],
    'Top 7 pills sort by count descending, then Spanish alphabetical ties.');
  const restMenu = topBar.children[1];
  assert.equal(restMenu.tagName, 'DETAILS');
  assert.equal(restMenu.children[0].textContent, '4 temas más');
  assert.deepEqual(restMenu.children[1].children.map((link) => link.textContent),
    ['Kappa', 'Lambda', 'Omega', 'Sin etiqueta'],
    'Remaining topics are A-Z as plain text links with Sin etiqueta at the end.');
  // Filter by a topic inside "N temas más" via ?id=.
  context.location.hash = '#/guides?id=guide-topic-omega';
  context.document.createElement = context.document.createElement;
  guides.topics.children[1].children[0].focus = () => {};
  guides.topics.children[1].children[0].scrollIntoView = () => {};
  context.syncView();
  assert.equal(guides.topics.children[1].children[0].textContent, 'Omega');
  assert.equal(restMenu.children[1].children[2].getAttribute('aria-current'), 'true');
  assert.equal(guides.count.textContent, '1 resultado');
}
const oldTopics = guides.topics;
const storageCalls = [];
context.localStorage = {
  getItem(key) { storageCalls.push(['get', key]); return 'index'; },
  setItem(key, value) { storageCalls.push(['set', key, value]); }
};
// An article tag link arrives at #/guides?id=<topic>: the heading is focused and scrolled to, once.
context.location.hash = '#/guides?id=guide-topic-rpa';
guides = guidePage(entries);
const arrivals = [];
const createElement = context.document.createElement;
context.document.createElement = (tag) => Object.assign(createElement(tag), {
  focus(options) { arrivals.push([this.id, 'focus', options.preventScroll]); },
  scrollIntoView(options) { arrivals.push([this.id, 'scroll', options.block]); }
});
context.syncView();
context.syncView();
context.document.createElement = createElement;
assert.deepEqual(arrivals, [['guide-topic-rpa', 'focus', true], ['guide-topic-rpa', 'scroll', 'start']]);
// A topic link filters Guías to every guide with that tag: Seguridad is only the first guide's fifth tag.
context.location.hash = '#/guides?id=guide-topic-seguridad';
guides = guidePage(entries);
context.document.createElement = (tag) => Object.assign(createElement(tag), { focus() {}, scrollIntoView() {} });
context.syncView();
context.document.createElement = createElement;
const filteredList = guides.topics.children[1];
assert.equal(filteredList.children[0].id, 'guide-topic-seguridad');
assert.equal(filteredList.children[0].textContent, 'Seguridad');
assert.deepEqual(rowsOf(filteredList).filter((row) => !row.hidden).map((row) => row.children[0].children[0].textContent), ['Álvaro'],
  'A guide whose tag is not its first tag is visible after following that tag link.');
assert.equal(guides.count.textContent, '1 resultado');
const filterPills = guides.topics.children[0].children[0].children;
assert.equal(filterPills[0].href, '#/guides', 'A topic filter has Todas to return to all guides.');
assert.equal(filterPills[0].children[0].textContent, 'Todas');
assert.equal(filterPills.find((pill) => pill.children[0].textContent === 'café').children[1].textContent, '2', 'A topic counts the guides with its tag.');
context.location.hash = '#/guides';
context.syncView();
assert.equal(filteredList.children[0].textContent, 'Recientes');
assert.equal(filterPills[0].getAttribute('aria-current'), 'true');
assert.equal(guides.count.textContent, '4 guías');
context.location.hash = '#/guides';
guides = guidePage([entries[2]]);
context.syncView();
assert.equal(guides.count.textContent, '1 guía');
assert.notEqual(guides.topics, oldTopics);
assert.ok(!guides.topics.textContent.includes('Jeiser'), 'A new access-filtered page contains no previous private rows.');
assert.equal(guides.topics.hidden, false, 'A saved index choice cannot restore the removed view.');
assert.equal(guides.topics.children.length, 2, 'Route re-entry builds the current topic records.');
assert.equal(guides.query.value, '');
assert.equal(guides.tag.value, '');
assert.deepEqual(storageCalls, [], 'Guides do not read or write browser preferences.');
context.localStorage = { getItem() { throw new Error('disabled'); }, setItem() { throw new Error('disabled'); } };
guides = guidePage([entries[2]]);
context.syncView();
assert.equal(guides.topics.hidden, false, 'Disabled storage cannot prevent the topic view.');
assert.equal(guides.count.textContent, '1 guía');
guides = guidePage([], false);
context.syncView();
assert.equal(guides.count.textContent, '0 guías');
assert.equal(guides.empty.hidden, false);
assert.equal(guides.topics.children[1].hidden, true, 'An empty library hides the Recientes section.');
context.syncView();
assert.equal(guides.topics.children.length, 2, 'An empty library initializes once.');
guides = guidePage([entries[0], entries[2]], true);
context.syncView();
guides.query.value = 'Helios';
handlers.input({ target: guides.query });
assert.equal(guides.count.textContent, '1 resultado', 'The documented legacy card library keeps its filter behavior.');
assert.equal(context.prepareGuideLibrary(guides.grid).topics, null, 'Legacy cards do not build topic copies.');
context.document.querySelector = () => null;
context.document.querySelectorAll = () => [];

function railViewport(width, preference, storedWidth = null) {
  const events = {};
  const windowEvents = {};
  const style = new Map();
  const root = { dataset: {}, style: { setProperty: (name, value) => style.set(name, value) }, classList: new Set() };
  root.classList.remove = root.classList.delete;
  const media = { addEventListener(_name, handler) { this.change = handler; } };
  const writes = [];
  const fake = () => {
    const attributes = new Map();
    const listeners = {};
    return {
      attributes, listeners, classList: { remove() {} },
      setAttribute: (name, value) => attributes.set(name, String(value)), getAttribute: (name) => attributes.get(name) ?? null,
      addEventListener: (name, handler) => { listeners[name] = handler; },
      setPointerCapture() { this.captured = true; }, hasPointerCapture() { return this.captured; }
    };
  };
  const created = [];
  const railElement = { attributes: {}, append(node) { this.handle = node; }, setAttribute(name, value) { this.attributes[name] = value; }, contains: () => false };
  const context = {
    innerWidth: width,
    matchMedia(query) { media.matches = context.innerWidth <= Number(query.match(/max-width: (\d+)px/)[1]); return media; },
    localStorage: { getItem: (key) => key === 'athena.rail' ? preference : storedWidth, setItem(key, value) { writes.push([key, value]); } },
    document: {
      documentElement: root, body: { append() {} }, createElement: () => { const element = fake(); created.push(element); return element; },
      querySelector: (selector) => selector === '#rail' ? railElement : null, querySelectorAll: () => [], addEventListener(name, handler) { events[name] = handler; }
    },
    addEventListener(name, handler) { windowEvents[name] = handler; },
    window: {}
  };
  vm.runInNewContext(readFileSync(new URL('../src/assets/rail.js', import.meta.url), 'utf8'), context);
  const handle = created.find((element) => element.className === 'rail-resize');
  const click = (selector) => events.click({ target: { closest: () => ({ matches: (candidate) => candidate === selector }) } });
  const key = (name, shiftKey = false) => handle.listeners.keydown({ key: name, shiftKey, preventDefault() {} });
  const resize = (next) => { context.innerWidth = next; windowEvents.resize(); };
  return { root, media, writes, click, handle, key, resize, events, railElement, document: context.document, body: context.document.body, width: () => style.get('--rail-drag') };
}
for (const width of [320, 768, 1024]) {
  const drawer = railViewport(width, 'compact');
  assert.equal(drawer.root.dataset.rail, 'hidden', 'Narrow screens start with the content width available.');
  drawer.click('.rail-reveal');
  assert.equal(drawer.root.dataset.rail, 'expanded');
  drawer.click('.rail-toggle');
  assert.equal(drawer.root.dataset.rail, 'hidden');
  assert.deepEqual(drawer.writes, [], 'Opening and closing a drawer never changes desktop preferences.');
  drawer.media.matches = false;
  drawer.media.change();
  assert.equal(drawer.root.dataset.rail, 'compact', 'Returning to desktop restores the stored preference.');
}
// Round 5 #19: the drawer opens with the focus on the current page item (the first item when none is current).
{
  const drawer = railViewport(390, 'compact');
  const focused = [];
  const item = (name) => ({ focus: () => focused.push(name) });
  let current = item('Guías');
  drawer.document.querySelector = (selector) => ({ '#rail li > a[aria-current="page"]': current, '#rail li > a': item('Inicio') })[selector] || null;
  drawer.click('.rail-reveal');
  drawer.click('.rail-toggle');
  current = null;
  drawer.click('.rail-reveal');
  assert.deepEqual(focused, ['Guías', 'Inicio']);
}
// The open drawer makes the rest of the page inert (reader and admin), and only while it is open.
const inertDrawer = railViewport(390, 'expanded');
const page = { inert: false };
inertDrawer.body.children = [inertDrawer.railElement, page];
inertDrawer.railElement.parentElement = inertDrawer.body;
inertDrawer.click('.rail-reveal');
assert.deepEqual([page.inert, inertDrawer.railElement.inert], [true, undefined], 'The page behind the drawer is inert.');
inertDrawer.click('.rail-toggle');
assert.equal(page.inert, false, 'Closing the drawer restores the page.');
inertDrawer.click('.rail-reveal');
inertDrawer.media.matches = false;
inertDrawer.media.change();
assert.equal(page.inert, false, 'A desktop width never leaves the page inert.');
const desktopRail = railViewport(1025, 'compact');
assert.equal(desktopRail.root.dataset.rail, 'compact');
desktopRail.click('.rail-toggle');
assert.equal(desktopRail.root.dataset.rail, 'expanded');
assert.deepEqual(desktopRail.writes, [['athena.rail', 'expanded']]);
assert.equal(railViewport(1366, 'hidden').root.dataset.rail, 'hidden');
assert.equal(railViewport(1366, 'invalid').root.dataset.rail, 'expanded');
// Draggable width: restored before the first paint, clamped to 200-420px and 40% of the window, saved on its own key.
assert.equal(railViewport(1440, 'expanded').width(), '256px', 'No stored width keeps the default.');
assert.equal(railViewport(1440, 'expanded', '340').width(), '340px', 'The stored width applies when rail.js runs in the head.');
assert.equal(railViewport(1440, 'expanded', '999').width(), '420px');
assert.equal(railViewport(1440, 'expanded', '20').width(), '200px');
assert.equal(railViewport(1440, 'expanded', 'junk').width(), '256px');
const sized = railViewport(1025, 'expanded', '420');
assert.equal(sized.width(), '410px', 'Never wider than 40% of the window.');
assert.deepEqual(sized.writes, [], 'Restoring a width never rewrites it.');
sized.resize(1440);
assert.equal(sized.width(), '420px', 'A wider window gets the stored preference back.');
const resizer = railViewport(1440, 'expanded');
assert.deepEqual(['role', 'aria-orientation', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-label'].map((name) => resizer.handle.getAttribute(name)),
  ['separator', 'vertical', '200', '420', '256', 'Ajustar el ancho de la navegación']);
assert.equal(resizer.handle.tabIndex, 0);
resizer.events.DOMContentLoaded();
assert.equal(resizer.railElement.handle, resizer.handle, 'The handle is beside the nav, outside its clipped box.');
assert.deepEqual(resizer.railElement.attributes, { 'data-sidebar-initialized': 'true', 'aria-hidden': 'false' }, 'The kit shows an open navigation.');
resizer.key('ArrowRight');
assert.equal(resizer.width(), '272px');
resizer.key('ArrowLeft', true);
assert.equal(resizer.width(), '208px');
resizer.key('ArrowLeft');
assert.equal(resizer.width(), '200px', 'Keys stop at the minimum and never switch to compact.');
assert.equal(resizer.root.dataset.rail, 'expanded');
resizer.key('End');
assert.equal(resizer.handle.getAttribute('aria-valuenow'), '420');
resizer.key('Home');
assert.equal(resizer.width(), '200px');
resizer.key('Enter');
assert.equal(resizer.width(), '256px', 'Enter resets the width.');
assert.deepEqual(resizer.writes.at(-1), ['athena.rail.width', '256']);
resizer.handle.listeners.pointerdown({ button: 0, pointerId: 1, clientX: 255, preventDefault() {} });
assert(resizer.root.classList.has('rail-resizing'), 'Dragging turns off transitions and selection.');
const writesBeforeDrag = resizer.writes.length;
resizer.handle.listeners.pointermove({ pointerId: 1, clientX: 339 });
assert.equal(resizer.width(), '340px', 'The width follows the pointer live.');
assert.equal(resizer.writes.length, writesBeforeDrag, 'Moves are not stored one by one.');
resizer.handle.listeners.pointermove({ pointerId: 1, clientX: 900 });
assert.equal(resizer.width(), '420px');
resizer.handle.listeners.pointermove({ pointerId: 1, clientX: 50 });
assert.equal(resizer.width(), '200px');
assert.equal(resizer.root.dataset.rail, 'expanded', 'Dragging below the minimum does not switch to compact.');
resizer.handle.listeners.lostpointercapture();
assert(!resizer.root.classList.has('rail-resizing'));
assert.deepEqual(resizer.writes.at(-1), ['athena.rail.width', '200'], 'The drag end stores the width.');
resizer.handle.listeners.dblclick();
assert.deepEqual(resizer.writes.at(-1), ['athena.rail.width', '256'], 'Double-click resets the width.');
// The handle shows only for the expanded rail on wide screens; the narrow drawer keeps the default width.
const shellCss = readFileSync(new URL('../src/athena.css', import.meta.url), 'utf8');
assert.match(shellCss, /\.rail-resize \{[^}]*display: none/);
assert.match(shellCss, /@media \(min-width: 1025px\) \{ html\[data-rail="expanded"\] \.rail-resize \{ display: block; \} \}/);
assert.match(shellCss, /@media \(max-width: 1024px\) \{\n  :root, \.app-navigation \{ --sidebar-width: 256px; \}/);
assert.match(shellCss, /--sidebar-width: var\(--rail-drag, 256px\)/);
// Kit marks on rendered pages: icons come after DOMPurify, and an attribute that an article author wrote cannot add HTML.
{
  const querySelector = context.document.querySelector, athenaIcon = context.athenaIcon;
  const mark = (icon) => ({ dataset: { icon }, html: '', removed: [], insertAdjacentHTML(_place, html) { this.html += html; }, removeAttribute(name) { this.removed.push(name); } });
  const marks = [mark('file-text'), mark('x"/></svg><img src=x>'), mark('')], names = [], states = [];
  const section = { classList: { toggle(name, on) { states.push([name, on]); } }, parentElement: { classList: { toggle(name, on) { states.push([name, on]); } } }, querySelector: () => ({ classList: { add(name) { names.push(name); } } }), querySelectorAll: () => marks };
  context.athenaIcon = (name) => `<svg ${name}>`;
  context.document.querySelector = (selector) => (selector === '.markdown-section' ? section : null);
  context.markKitElements(true);
  assert.deepEqual([states, names], [[['reading-text', true], ['reading-columns', true]], ['page-title']]);
  assert.deepEqual(marks.map((element) => [element.html, element.removed]), [['<svg file-text>', ['data-icon']], ['', ['data-icon']], ['', ['data-icon']]]);
  Object.assign(context, { athenaIcon });
  context.document.querySelector = querySelector;
}
console.log('Search, guide topics/filters, sign-in, reader compiler/router, navigation, responsive rail/outline, PDF viewer and sorting checks passed.');
