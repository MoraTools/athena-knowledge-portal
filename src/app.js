const t = (text) => window.AthenaI18n?.t(text) || text;
const currentLang = () => document.documentElement.lang || 'es';
const countLabel = (count, single, plural) => new Intl.NumberFormat(currentLang()).format(count) + ' ' + t(count === 1 ? single : plural);
const formatDate = (value) => new Intl.DateTimeFormat(currentLang(), { dateStyle: 'medium' }).format(new Date(value + 'T12:00:00'));

let pageTreeItems = [];
let searchIndexPromise;
let searchRenderVersion = 0;
let searchScope = '';
let searchPageNode;
let searchPath;

const normalize = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/\s+/g, ' ')
  .trim();

// 'primeros-pasos' places an article on the home (Primeros pasos); it is not a subject, so it is no topic and no chip.
const PLACEMENT_TAGS = new Set(['primeros-pasos']);
const isTopicTag = (tag) => Boolean(normalize(tag)) && !PLACEMENT_TAGS.has(normalize(tag));
// The Guías section id of a topic (normalized tag), also used by article tag links.
// shortcut: tags that differ only in punctuation share an id; the editor keeps one spelling per tag (600b189).
const guideTopicId = (key) => (key ? 'guide-topic-' + key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : 'guide-untagged');

function getRouteState() {
  const raw = location.hash.slice(1) || '/';
  const queryAt = raw.indexOf('?');
  const encodedPath = queryAt === -1 ? raw : raw.slice(0, queryAt);
  let path = encodedPath;
  try {
    path = decodeURIComponent(encodedPath);
  } catch {
    path = encodedPath;
  }
  return {
    path,
    params: new URLSearchParams(queryAt === -1 ? '' : raw.slice(queryAt + 1))
  };
}

function buildSearchHash(query, type) {
  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  if (type) params.set('type', type);
  const suffix = params.toString();
  return '#/search' + (suffix ? '?' + suffix : '');
}

function replaceSearchUrl(query, type) {
  const url = new URL(location.href);
  url.hash = buildSearchHash(query, type);
  history.replaceState(history.state, '', url);
  updateSignInLinks();
}

function updatePageTreeCurrent() {
  if (!pageTreeItems.length) return;
  const current = pageTreeItems.findLast(({ top }) => top() <= 120) || pageTreeItems[0];
  pageTreeItems.forEach(({ link }) => link.removeAttribute('aria-current'));
  current.link.setAttribute('aria-current', 'location');
}

function updatePageTreeLayout() {
  const tree = document.querySelector('.page-tree');
  if (!tree) return;
  const layout = getComputedStyle(tree).position === 'sticky' ? 'side' : 'inline';
  if (tree.dataset.layout === layout) return;
  tree.dataset.layout = layout;
  tree.querySelector('details').open = layout === 'side';
}

function buildPageTree() {
  document.querySelector('.page-tree')?.remove();
  document.body.classList.remove('has-page-tree');
  pageTreeItems = [];

  const route = getRouteState().path;
  const article = document.querySelector('.markdown-section');
  if (!(route.startsWith('/content/') || route === '/api') || !article || article.querySelector('.unavailable-page')) return;

  // The tree starts at h2: the article title is the h1 above it. Markdown headings are in the page. An HTML article's
  // headings are inside its sandboxed frame: its bridge reports them (athena:outline). No section, no tree.
  let entries;
  if (article.querySelector('.html-article, .html-article-frame')) {
    if (!htmlFrame?.isConnected || !htmlOutline.length) return;
    entries = htmlOutline.map((item, index) => ({
      level: item.level + 1, text: item.text, href: '#' + route + '?id=' + encodeURIComponent(item.id), outline: item.id,
      top: () => htmlFrame.getBoundingClientRect().top + htmlOutline[index].top
    }));
  } else {
    entries = [...article.querySelectorAll('h2[id]:not(.guide-more h2),h3[id]')].map((heading) => ({
      level: Number(heading.tagName.slice(1)), text: heading.textContent.trim(),
      href: '#' + route + '?id=' + encodeURIComponent(heading.id), top: () => heading.getBoundingClientRect().top
    }));
  }
  if (!entries.length) return;

  const nav = document.createElement('nav');
  nav.className = 'page-tree on-this-page';
  nav.setAttribute('aria-label', t('En esta página'));

  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.className = 'btn disclosure-button';
  summary.dataset.variant = 'ghost';
  summary.textContent = t('En esta página');
  summary.insertAdjacentHTML('beforeend', athenaIcon('chevron-down'));
  const list = document.createElement('ol');
  list.lang = route === '/api' ? 'en' : 'es';

  entries.forEach((entry) => {
    const item = document.createElement('li');
    item.className = 'page-tree__level-' + entry.level;
    const link = document.createElement('a');
    link.href = entry.href;
    link.textContent = entry.text;
    item.append(link);
    list.append(item);
    pageTreeItems.push({ ...entry, link });
  });

  details.append(summary, list);
  nav.append(details);
  article.before(nav);
  document.body.classList.add('has-page-tree');
  updatePageTreeLayout();
  // An HTML article rebuilds its tree outside syncView when its outline changes.
  placeArticleHead();
  queueMeasure();
}

// The article head in the order it is drawn: title, meta line, on a narrow reader the page tree, then the actions. A wide
// reader has the tree beside the text (updatePageTreeLayout reads which). Nothing moves twice, so focus stays.
function placeArticleHead() {
  const article = document.querySelector('.markdown-section');
  const heading = article?.querySelector('h1');
  const tree = document.querySelector('.page-tree');
  const actions = article?.querySelector(':scope > .article-actions');
  if (!heading || heading.parentElement !== article) return;
  let anchor = heading;
  while (anchor.nextElementSibling?.matches('.article-meta,.article-access')) anchor = anchor.nextElementSibling;
  if (tree?.dataset.layout === 'side') {
    if (tree.parentElement === article) article.before(tree);
  } else if (tree) {
    if (anchor.nextElementSibling !== tree) anchor.after(tree);
    anchor = tree;
  }
  if (actions && anchor.nextElementSibling !== actions) anchor.after(actions);
}

const guideLibraries = new WeakMap();

function prepareGuideLibrary(library) {
  if (guideLibraries.has(library)) return guideLibraries.get(library);
  const state = {
    rows: [...library.querySelectorAll('.guide-row,.library-card')].map((row) => {
      const metaTags = [...row.querySelectorAll('.item-meta__tags span')];
      const tagNodes = metaTags.length ? metaTags : [...row.querySelectorAll('.tag-list span')];
      return {
        row,
        search: normalize(row.dataset.search),
        // A chip's hidden destination words (", tema de Guías") and the status chip are no tags.
        tags: new Map(tagNodes.filter((tag) => !/\b(status|sr-only)\b/.test(tag.className) && isTopicTag(tag.textContent))
          .map((tag) => [normalize(tag.textContent), tag.textContent.trim()]))
      };
    }),
    topics: null
  };
  guideLibraries.set(library, state);
  return state;
}

const GUIDE_TOP_PILLS = 7;

// Guías shows "Todas", the top 7 topics by guide count (alphabetical ties), and remaining topics behind a native disclosure.
// The list stays one flat Recientes feed (newest updated_at first from the server), filtered when a topic or search is active.
function buildGuideTopics(library, state) {
  if (state.topics) return;
  const container = library.querySelector('#guide-topics');
  const bar = document.createElement('nav');
  bar.className = 'guide-topic-bar';
  bar.setAttribute('aria-label', t('Temas de las guías'));
  const pills = document.createElement('div');
  pills.className = 'guide-topic-pills';
  const formatCount = (n) => new Intl.NumberFormat(currentLang()).format(n);

  const topicLink = (item, className, variant, name) => {
    const link = document.createElement('a');
    link.className = 'btn ' + className;
    Object.assign(link.dataset, { variant, size: 'sm' });
    link.href = item ? '#/guides?id=' + item.id : '#/guides';
    link.append(...name);
    return link;
  };
  const pillParts = (label, value) => {
    const name = document.createElement('span');
    name.textContent = label;
    const count = document.createElement('span');
    count.className = 'topic-count';
    count.textContent = formatCount(value);
    return [name, count];
  };
  const all = topicLink(null, 'guide-topic-pill', 'outline', pillParts(t('Todas'), state.rows.length));
  all.dataset.all = 'true';
  pills.append(all);

  const byTopic = new Map();
  state.rows.forEach((entry) => {
    const tags = entry.tags.size ? [...entry.tags] : [['', t('Sin etiqueta')]];
    tags.forEach(([key, label], index) => {
      if (!byTopic.has(key)) byTopic.set(key, { key, id: guideTopicId(key), label, count: 0, hasPrimary: false });
      const item = byTopic.get(key);
      if (!index && !item.hasPrimary) {
        item.label = label;
        item.hasPrimary = true;
      }
      item.count += 1;
    });
  });

  const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
  const realTopics = [...byTopic.values()].filter((item) => item.key !== '')
    .sort((left, right) => (right.count - left.count) || collator.compare(left.label, right.label));
  const topTopics = realTopics.slice(0, GUIDE_TOP_PILLS);
  const restTopics = realTopics.slice(GUIDE_TOP_PILLS).sort((left, right) => collator.compare(left.label, right.label));
  if (byTopic.has('')) restTopics.push(byTopic.get(''));

  state.topics = new Map();
  topTopics.forEach((item) => {
    const pill = topicLink(item, 'guide-topic-pill', 'outline', pillParts(item.label, item.count));
    pill.dataset.topic = 'true';
    pills.append(pill);
    item.link = pill;
    state.topics.set(item.key, item);
  });
  bar.append(pills);

  if (restTopics.length) {
    const more = document.createElement('details');
    more.className = 'guide-topic-more-menu';
    const summary = document.createElement('summary');
    summary.className = 'btn disclosure-button';
    Object.assign(summary.dataset, { variant: 'ghost', size: 'sm' });
    const label = document.createElement('span');
    label.textContent = t(formatCount(restTopics.length) + (restTopics.length === 1 ? ' tema más' : ' temas más'));
    const chevron = document.createElement('span');
    chevron.className = 'icon';
    chevron.innerHTML = athenaIcon('chevron-down');
    summary.append(label, chevron);
    const rest = document.createElement('div');
    rest.className = 'guide-topic-rest';
    restTopics.forEach((item) => {
      const link = topicLink(item, 'guide-topic-link', 'ghost', [item.label]);
      if (item.key) link.dataset.topic = 'true';
      rest.append(link);
      item.link = link;
      state.topics.set(item.key, item);
    });
    more.append(summary, rest);
    bar.append(more);
    state.more = more;
  }

  const section = document.createElement('section');
  section.className = 'guide-topic card table-panel item-list';
  section.dataset.size = 'sm';
  const heading = document.createElement('h2');
  heading.id = 'guide-list-heading';
  heading.tabIndex = -1;
  heading.textContent = t('Recientes');
  section.setAttribute('aria-labelledby', heading.id);
  section.append(heading);

  const listRows = state.rows.map((entry) => {
    const article = document.createElement('article');
    article.className = 'item guide-topic-row';
    article.append(entry.row.querySelector('.guide-detail').cloneNode(true), entry.row.querySelector('.item-meta').cloneNode(true));
    section.append(article);
    return { entry, article };
  });

  state.all = all;
  state.bar = bar;
  state.section = section;
  state.heading = heading;
  state.listRows = listRows;
  container.append(bar, section);
}

function showGuideTopic(heading) {
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: 'start' });
}

function updateGuideTopicsLayout() {
  const picker = document.querySelector('.guide-topic-picker');
  if (!picker) return;
  const layout = getComputedStyle(picker.querySelector('summary')).display === 'none' ? 'row' : 'box';
  if (picker.dataset.layout === layout) return;
  picker.dataset.layout = layout;
  picker.open = layout === 'row';
}

function filterGuides() {
  const library = document.querySelector('.guide-library');
  if (!library) return;
  const state = prepareGuideLibrary(library);
  const query = normalize(searchScope === 'guide' ? document.querySelector('#athena-search-input')?.value || '' : '');
  let visible = 0;
  state.rows.forEach((entry) => {
    entry.row.hidden = Boolean(query && !entry.search.includes(query));
    if (!entry.row.hidden) visible += 1;
  });
  if (library.querySelector('#guide-topics')) buildGuideTopics(library, state);
  // A topic link (#/guides?id=<topic>, from the topic bar or an article tag) filters to every guide with that tag.
  const id = getRouteState().params.get('id');
  const topic = [...(state.topics?.values() || [])].find((item) => item.id === id) || null;
  if (state.topics) {
    visible = 0;
    state.listRows.forEach(({ entry, article }) => {
      const matchesTopic = !topic || (topic.key === '' ? entry.tags.size === 0 : entry.tags.has(topic.key));
      article.hidden = entry.row.hidden || !matchesTopic;
      if (!article.hidden) visible += 1;
    });
    state.section.hidden = visible === 0;
    state.heading.id = topic ? topic.id : 'guide-list-heading';
    state.section.setAttribute('aria-labelledby', state.heading.id);
    state.heading.textContent = topic ? topic.label : t('Recientes');
    if (topic && topic.key) {
      state.heading.dataset.topic = 'true';
      state.heading.lang = 'es';
    } else {
      delete state.heading.dataset.topic;
      state.heading.lang = currentLang();
    }
    if (!topic) state.all.setAttribute('aria-current', 'true');
    else state.all.removeAttribute('aria-current');
    state.topics.forEach((item) => {
      if (item === topic) item.link.setAttribute('aria-current', 'true');
      else item.link.removeAttribute('aria-current');
    });
    if (state.topic !== id) {
      state.topic = id;
      if (topic) showGuideTopic(state.heading);
    }
  }
  const count = document.querySelector('#guide-count');
  const empty = document.querySelector('.library-empty');
  // "resultados" only while a filter is on; the whole list counts its guides.
  if (count) count.textContent = query || topic ? countLabel(visible, 'resultado', 'resultados') : countLabel(visible, 'guía', 'guías');
  if (empty) {
    empty.hidden = visible !== 0;
    showFilterActions(empty);
  }
}

// An empty page filter offers the same words to all of Athena, or the unfiltered page.
function showFilterActions(empty) {
  empty.querySelector('.state-actions')?.remove();
  const query = document.querySelector('#athena-search-input')?.value.trim() || '';
  if (empty.hidden || !query) return;
  const actions = document.createElement('footer');
  actions.className = 'state-actions';
  const search = document.createElement('a');
  search.className = 'btn';
  search.dataset.variant = 'outline';
  search.href = buildSearchHash(query, '');
  search.textContent = t('Buscar «' + query + '» en todo Athena');
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'btn';
  clear.dataset.variant = 'ghost';
  clear.dataset.clearFilter = '';
  clear.textContent = t('Quitar filtro');
  actions.append(search, clear);
  empty.append(actions);
}

function filterDownloads() {
  if (!document.querySelector('#download-count')) return;
  queueMeasure(); // updateGuideTopicsLayout: the section row is the Guías phone box (downloads.md).
  const query = normalize(searchScope === 'download' ? document.querySelector('#athena-search-input')?.value || '' : '');
  let visible = 0;
  document.querySelectorAll('.download-section').forEach((block) => {
    let shown = 0;
    block.querySelectorAll('.catalog-item').forEach((item) => {
      item.hidden = Boolean(query && !normalize(item.dataset.search || '').includes(query));
      if (!item.hidden) shown += 1;
    });
    block.hidden = shown === 0;
    // Versiones anteriores opens when a match is inside it.
    const archive = block.querySelector('.download-archive');
    if (archive && query) archive.open = shown > 0;
    // The section row counts the files the filter shows, like the Guías topics.
    const jump = document.querySelector(`[data-download-jump="${block.dataset.section}"]`);
    if (jump) {
      jump.hidden = !shown;
      jump.querySelector('.topic-count').textContent = new Intl.NumberFormat(currentLang()).format(shown);
    }
    visible += shown;
  });
  const count = document.querySelector('#download-count');
  const empty = document.querySelector('.download-empty');
  if (count) count.textContent = countLabel(visible, 'archivo', 'archivos');
  if (empty) {
    empty.hidden = visible !== 0;
    showFilterActions(empty);
  }
}

// Herramientas and Actualizaciones: the same page-scope filter and live count as Guías (title, summary, author and tags).
function filterLibrary() {
  const list = document.querySelector('.markdown-section .library-grid, .markdown-section .timeline');
  const cards = list ? [...list.querySelectorAll('.library-card')] : [];
  const count = document.querySelector('#library-count');
  if (!cards.length || !count) return;
  const updates = list.matches('.timeline');
  const query = normalize(searchScope === 'tool' || searchScope === 'update' ? document.querySelector('#athena-search-input')?.value || '' : '');
  let visible = 0;
  cards.forEach((card) => {
    const item = card.closest('.timeline-post') || card;
    const text = card.dataset.search || [...card.querySelectorAll('h2, h3, .post-summary, .item-meta, .tag-list span:not(.sr-only)')].map((node) => node.textContent).join(' ');
    item.hidden = Boolean(query && !normalize(text).includes(query));
    if (!item.hidden) visible += 1;
  });
  list.querySelectorAll('.timeline-month').forEach((month) => { month.hidden = !month.querySelector('.timeline-post:not([hidden])'); });
  count.textContent = query ? countLabel(visible, 'resultado', 'resultados')
    : updates ? countLabel(visible, 'actualización', 'actualizaciones') : countLabel(visible, 'herramienta', 'herramientas');
  const empty = list.nextElementSibling;
  empty.hidden = visible !== 0;
  showFilterActions(empty);
}

// A table wider than its container is a keyboard stop (athena.css draws the right-edge cue).
function syncTableScroll(container) {
  if (container.scrollWidth > container.clientWidth + 1) container.tabIndex = 0;
  else container.removeAttribute('tabindex');
}

// A Docsify render replaces the containers; a removed one reports its last resize and is dropped.
const tableResize = new ResizeObserver((entries) => entries.forEach(({ target }) => {
  if (target.isConnected) syncTableScroll(target);
  else tableResize.unobserve(target);
}));

function buildTableSorting() {
  const collator = new Intl.Collator(currentLang(), { numeric: true, sensitivity: 'base' });
  document.querySelectorAll('.markdown-section table').forEach((table) => {
    // An author tabindex stays as written; layout and nested tables never scroll on their own.
    if (!table.dataset.scrollReady && table.getAttribute('tabindex') === null && table.getAttribute('role') !== 'presentation'
      && !table.parentElement.closest('table')) {
      table.dataset.scrollReady = 'true';
      // The scroll region takes the name of the table's caption, or of the nearest heading before it.
      let heading;
      for (let node = table; node && !heading && !node.matches?.('.markdown-section'); node = node.parentElement) {
        for (let sibling = node.previousElementSibling; sibling && !heading; sibling = sibling.previousElementSibling) {
          if (/^H[1-4]$/.test(sibling.tagName) && sibling.id) heading = sibling;
        }
      }
      table.classList.add('table');
      let container = table.closest('.table-container');
      if (!container) {
        container = document.createElement('div');
        container.className = 'table-container table-scroll-area';
        table.replaceWith(container);
        container.append(table);
      }
      if (table.caption) container.setAttribute('aria-label', table.caption.textContent.trim());
      else if (heading) container.setAttribute('aria-labelledby', heading.id);
      if (table.caption || heading) container.setAttribute('role', 'region');
      // The first report comes with the next layout, so the width is not read here.
      tableResize.observe(container);
    }
    if (table.dataset.sortReady || table.dataset.sortable === 'false' || table.getAttribute('role') === 'presentation'
      || table.parentElement.closest('table') || table.querySelector('table')
      || table.tHead?.rows.length !== 1 || table.tBodies.length !== 1) return;
    const headers = [...table.tHead.rows[0].cells];
    const body = table.tBodies[0];
    const rows = [...body.rows];
    const cells = [...headers, ...rows.flatMap((row) => [...row.cells])];
    if (!headers.length || cells.some((cell) => cell.colSpan !== 1 || cell.rowSpan !== 1)
      || rows.some((row) => row.cells.length !== headers.length)
      || headers.some((header) => header.tagName !== 'TH' || !header.textContent.trim()
        || header.querySelector('a,button,input,select,textarea,summary,[tabindex],[contenteditable]'))) return;
    table.dataset.sortReady = 'true';
    headers.forEach((header, column) => {
      const label = header.textContent.trim();
      // shortcut: column floors come from the longest cell; add authored widths if a column needs another size.
      const longest = Math.max(0, ...rows.map((row) => row.cells[column].textContent.trim().length));
      const width = longest > 30 ? 'long' : longest > 12 ? 'text' : '';
      if (width) rows.forEach((row) => { row.cells[column].dataset.width = width; });
      header.setAttribute('scope', 'col');
      if (rows.length <= 3) return; // Three rows or fewer can be read at a glance: no sort control.
      header.setAttribute('aria-sort', 'none');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn table-sort';
      button.dataset.variant = 'ghost';
      const before = document.createElement('span');
      const text = document.createElement('span');
      text.lang = 'es';
      text.append(...header.childNodes);
      const after = document.createElement('span');
      before.className = after.className = 'sr-only';
      const indicator = document.createElement('span');
      indicator.className = 'table-sort-direction';
      indicator.setAttribute('aria-hidden', 'true');
      indicator.innerHTML = athenaIcon('arrow-up-down');
      button.append(before, text, after, indicator);
      setSortName(button);
      header.append(button);
      button.addEventListener('click', () => {
        const descending = header.getAttribute('aria-sort') === 'ascending';
        const value = (row) => row.cells[column].dataset.sortValue
          ?? row.cells[column].querySelector('time[datetime]')?.getAttribute('datetime')
          ?? row.cells[column].textContent.trim();
        rows.map((row, index) => {
          const key = value(row);
          const date = /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(key) ? Date.parse(key) : NaN;
          return { row, index, value: key, date };
        })
          .sort((left, right) => {
            const dateOrder = Number.isFinite(right.date) - Number.isFinite(left.date);
            const compared = dateOrder || (Number.isFinite(left.date) ? left.date - right.date : collator.compare(left.value, right.value));
            return (descending ? -1 : 1) * compared || left.index - right.index;
          })
          .forEach(({ row }) => body.append(row));
        headers.forEach((other) => {
          other.setAttribute('aria-sort', 'none');
          setSortName(other.querySelector('button'));
          other.querySelector('button').children[3].innerHTML = athenaIcon('arrow-up-down');
        });
        header.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
        setSortName(button, !descending);
        indicator.innerHTML = athenaIcon(descending ? 'arrow-down' : 'arrow-up');
      });
    });
  });
}

// A sort button is named "Ordenar <column> en orden ascendente" from its own parts: the interface words in the interface
// language, the column name (article text) in Spanish, so a screen reader speaks each part in its language.
function setSortName(button, descending = false) {
  const [before, , after] = button.children;
  before.lang = after.lang = currentLang();
  before.textContent = t('Ordenar') + ' ';
  after.textContent = ' ' + t('en orden') + ' ' + t(descending ? 'descendente' : 'ascendente');
}

let railPromise;

// The side navigation comes from /_sidebar.md: "- Group" lines, then indented "- [Label](href)" links. The HTML is that
// of templates/shell/navigation.html.
function buildRail() {
  const nav = document.querySelector('#rail section');
  if (!nav || railPromise) return railPromise;
  railPromise = fetch('/_sidebar.md', { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.text() : Promise.reject(new Error('Sidebar request failed: ' + response.status))))
    .then((markdown) => {
      let list;
      markdown.split('\n').forEach((line) => {
        const link = line.match(/^\s+[-*]\s*\[([^\]]+)\]\(([^\s)]+)/);
        if (link && list) {
          const [, label, href] = link;
          const item = document.createElement('a');
          item.href = href === '/' ? '#/' : href.endsWith('.md') ? '#' + href.slice(0, -3) : href;
          const text = document.createElement('span');
          text.className = 'navigation-label';
          text.textContent = label;
          item.append(text);
          const entry = document.createElement('li');
          entry.append(item);
          list.append(entry);
        } else if (line.startsWith('- ')) {
          const group = document.createElement('div');
          group.setAttribute('role', 'group');
          const heading = document.createElement('h3');
          heading.id = 'rail-group-' + (nav.children.length + 1);
          heading.textContent = line.slice(2).trim();
          list = document.createElement('ul');
          group.setAttribute('aria-labelledby', heading.id);
          group.append(heading, list);
          nav.append(group);
        }
      });
      window.athenaRail?.decorate(nav);
      markRail();
      updateSignInLinks();
      window.AthenaI18n?.translate();
    })
    .catch(() => {
      railPromise = null;
    });
  return railPromise;
}

function markRail() {
  const { path } = getRouteState();
  document.querySelectorAll('#rail li > a').forEach((item) => {
    const href = item.getAttribute('href');
    const route = href.startsWith('#') ? href.slice(1) : '';
    const current = route && (route === '/' ? path === '/' : path === route || path.startsWith(route + '/'));
    if (current) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
}

function docsifyHeadingIds(pageTitle, headings) {
  // Older migration indexes omit H1; current indexes contain the actual reader sequence.
  const sequence = headings.some((heading) => Number(heading.level) === 1)
    ? headings : [{ title: pageTitle, level: 1 }, ...headings];
  const slugify = window.Docsify.slugify;
  slugify.clear();
  const result = sequence.map((heading) => {
    const raw = heading.raw ?? heading.title ?? '';
    const custom = raw.match(/(?:^|\s):id=([\w-%]+)/);
    return { ...heading, level: Number(heading.level) || 2, id: slugify(custom?.[1] || raw) };
  }).filter((heading) => heading.level === 2 || heading.level === 3);
  slugify.clear();
  return result;
}

function prepareSearchEntry(entry) {
  const raw = Array.isArray(entry.headings) ? entry.headings : [];
  // An HTML article's sections carry their element ids (h2[id], h3[id] in its frame); Markdown ids are Docsify's slugs.
  const headings = raw.length && raw.every((heading) => heading.id) ? raw : docsifyHeadingIds(entry.title, raw);
  const tags = Array.isArray(entry.tags) ? entry.tags.filter(Boolean).map(String) : [];
  const prepared = { ...entry, headings, tags };
  prepared._title = normalize(entry.title);
  prepared._summary = normalize(entry.summary);
  prepared._author = normalize(entry.author);
  prepared._tags = tags.map(normalize);
  prepared._headingTitles = headings.map((heading) => normalize(heading.title));
  prepared._text = normalize(entry.text);
  prepared._all = [
    prepared._title,
    prepared._summary,
    prepared._author,
    prepared._tags.join(' '),
    headings.map((heading) => normalize(heading.title + ' ' + heading.text)).join(' '),
    prepared._text
  ].join(' ');
  return prepared;
}

function loadSearchIndex() {
  if (!searchIndexPromise) {
    searchIndexPromise = fetch('/search-index.json')
      .then((response) => {
        if (!response.ok) throw new Error('Search index request failed: ' + response.status);
        return response.json();
      })
      .then((entries) => {
        if (!Array.isArray(entries)) throw new Error('Search index is not an array.');
        return entries.map(prepareSearchEntry);
      })
      .catch((error) => {
        searchIndexPromise = null;
        throw error;
      });
  }
  return searchIndexPromise;
}

function searchTerms(query) {
  return [...new Set(normalize(query).split(' ').filter(Boolean))];
}

function matchesSearchType(entry, type) {
  if (!type) return true;
  if (type === 'update') return entry.kind === 'announcement' || entry.kind === 'release';
  if (type === 'pdf') return entry.kind === 'pdf' || Boolean(entry.pdf);
  return entry.kind === type;
}

function scoreSearchEntry(entry, terms, query) {
  if (!terms.every((term) => entry._all.includes(term))) return -1;
  let score = entry._title === normalize(query) ? 1000 : entry._title.includes(normalize(query)) ? 500 : 0;
  terms.forEach((term) => {
    if (entry._title.includes(term)) score += 120;
    if (entry._tags.some((tag) => tag.includes(term))) score += 60;
    if (entry._headingTitles.some((heading) => heading.includes(term))) score += 50;
    if (entry._author.includes(term)) score += 40;
    if (entry._summary.includes(term)) score += 20;
    if (entry._text.includes(term)) score += 2;
  });
  return score;
}

function excerptAround(text, terms) {
  // Each "\n" line of the index prose is one text block (a paragraph, list item or card): the excerpt never joins two.
  const blocks = String(text || '').split('\n').map((block) => block.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const clean = blocks.reduce((best, block) => (matchStrength(block, terms) > matchStrength(best, terms) ? block : best), blocks[0] || '');
  if (!clean) return '';
  const folded = normalize(clean);
  const pivotTerm = terms
    .filter((term) => folded.includes(term))
    .sort((left, right) => right.length - left.length)[0];
  const pivot = pivotTerm ? folded.indexOf(pivotTerm) : 0;
  let start = Math.max(0, pivot - 75);
  let end = Math.min(clean.length, start + 240);
  if (start) {
    const nextSpace = clean.indexOf(' ', start);
    if (nextSpace > -1 && nextSpace < pivot) start = nextSpace + 1;
  }
  if (end < clean.length) {
    const previousSpace = clean.lastIndexOf(' ', end);
    if (previousSpace > start) end = previousSpace;
  }
  return (start ? '…' : '') + clean.slice(start, end) + (end < clean.length ? '…' : '');
}

function matchStrength(text, terms) {
  const folded = normalize(text);
  return terms.reduce((score, term) => score + (folded.includes(term) ? term.length : 0), 0);
}

function metadataMatchLabel(entry, terms) {
  const sources = [];
  if (terms.some((term) => entry._title.includes(term))) sources.push(t('título'));
  if (terms.some((term) => entry._summary.includes(term))) sources.push(t('resumen'));
  if (terms.some((term) => entry._author.includes(term))) sources.push(t('autor'));
  if (terms.some((term) => entry._tags.some((tag) => tag.includes(term)))) sources.push(t('etiqueta'));
  return sources.length ? t('Coincidencia en:') + ' ' + sources.join(', ') : '';
}

// Matching uses the full text; the excerpt comes from the prose (no code, no paths in code) and shows only terms
// that the title and summary do not already show. "Ir a" links a section other than the first.
function findSnippet(entry, terms) {
  const shown = normalize(entry.title + ' ' + entry.summary);
  const rest = terms.filter((term) => !shown.includes(term));
  if (!rest.length) return { text: '', heading: null, source: '' };
  const prose = (heading) => [heading.title, heading.prose].filter(Boolean).join('. ');
  const sections = entry.headings.map((heading) => ({
    heading, prose: matchStrength(prose(heading), rest), text: matchStrength(heading.title + ' ' + heading.text, rest)
  }));
  const link = (heading) => (heading === entry.headings[0] ? null : heading);
  const byProse = sections.toSorted((left, right) => right.prose - left.prose)[0];
  if (matchStrength(entry.prose, rest) > (byProse?.prose || 0)) return { text: excerptAround(entry.prose, rest), heading: null, source: '' };
  if (byProse?.prose) return { text: excerptAround(prose(byProse.heading), rest), heading: link(byProse.heading), source: '' };
  // Only code matched: no excerpt, but the link still leads to that section.
  const byText = sections.toSorted((left, right) => right.text - left.text)[0];
  if (byText?.text) return { text: '', heading: link(byText.heading), source: '' };
  return { text: '', heading: null, source: metadataMatchLabel(entry, rest) };
}

const accentPatterns = {
  a: '[aáàäâãå]',
  e: '[eéèëê]',
  i: '[iíìïî]',
  o: '[oóòöôõ]',
  u: '[uúùüû]',
  n: '[nñ]'
};

function escapePattern(value) {
  return value.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
}

function appendHighlighted(target, text, terms) {
  const patterns = terms
    .toSorted((left, right) => right.length - left.length)
    .map((term) => Array.from(term, (character) => accentPatterns[character] || escapePattern(character)).join(''));
  if (!patterns.length) {
    target.textContent = text;
    return;
  }
  const pattern = new RegExp('(' + patterns.join('|') + ')', 'giu');
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(text))) {
    target.append(document.createTextNode(text.slice(lastIndex, match.index)));
    const mark = document.createElement('mark');
    mark.textContent = match[0];
    target.append(mark);
    lastIndex = match.index + match[0].length;
  }
  target.append(document.createTextNode(text.slice(lastIndex)));
}

function searchKindLabel(kind) {
  return t({
    guide: 'Guía',
    tool: 'Herramienta',
    announcement: 'Anuncio',
    release: 'Versión',
    page: 'Página',
    download: 'Descarga',
    pdf: 'PDF'
  }[kind] || kind);
}

function createSearchState(title, text, ...actions) {
  const state = document.createElement('section');
  state.className = 'empty framed';
  const header = document.createElement('header');
  const heading = document.createElement('h2');
  heading.textContent = t(title);
  const copy = document.createElement('p');
  copy.textContent = t(text);
  header.append(heading, copy);
  state.append(header);
  if (actions.length) {
    const row = document.createElement('footer');
    row.className = 'state-actions';
    actions.forEach((action) => {
      action.className = 'btn';
      action.dataset.variant = 'outline';
    });
    row.append(...actions);
    state.append(row);
  }
  return state;
}

function stateLink(label, href) {
  const link = document.createElement('a');
  link.href = href;
  link.textContent = t(label);
  return link;
}

// Contract 7: a topic chip opens its Guías topic only when a guide in the index has the tag (compared by topic key);
// any other tag searches Athena. The guide topic keys are built once per loaded index.
const guideTopicKeys = new WeakMap();
function chipHref(tag, index) {
  if (!guideTopicKeys.has(index)) {
    guideTopicKeys.set(index, new Set(index.filter((item) => item.kind === 'guide').flatMap((item) => (item.tags || []).filter(isTopicTag).map(normalize))));
  }
  const key = normalize(tag);
  return guideTopicKeys.get(index).has(key) ? '#/guides?id=' + guideTopicId(key) : buildSearchHash(tag, '');
}

// Contract 2 (round 6): after the tag, hidden words say where the chip goes, for screen readers.
function chipDestination(href) {
  const words = document.createElement('span');
  words.className = 'sr-only';
  words.textContent = t(href.startsWith('#/guides') ? ', tema de Guías' : ', buscar en Athena');
  return words;
}

function createSearchResult(entry, terms, index) {
  const article = document.createElement('article');
  article.className = 'item search-result';

  const meta = document.createElement('p');
  meta.className = 'search-result__meta';
  const items = metaItems(entry);
  items[0].className = 'item-meta__kind';
  meta.append(...items);
  const tail = document.createElement('p');
  tail.className = 'search-result__tail';
  const chips = entry.tags.filter(isTopicTag);
  if (chips.length) {
    const tags = document.createElement('span');
    tags.className = 'tag-list';
    chips.forEach((value) => {
      const tag = document.createElement('span');
      tag.lang = 'es';
      tag.textContent = value;
      const badge = entry.kind === 'download' ? tag : document.createElement('a');
      badge.className = entry.kind === 'download' ? 'badge' : 'badge tag-chip';
      badge.dataset.variant = 'outline';
      // Contracts 4 and 7: a chip is a link to its topic or a search; a download's section and file type are no topics.
      if (entry.kind === 'download') return tags.append(tag);
      badge.href = chipHref(value, index);
      badge.append(tag, chipDestination(badge.href));
      tags.append(badge);
    });
    tail.append(tags);
  }

  const body = document.createElement('section');
  body.className = 'search-result__body';
  const title = document.createElement('h2');
  const titleLink = document.createElement('a');
  titleLink.href = entry.route;
  appendHighlighted(titleLink, entry.title, terms);
  if (entry.kind === 'pdf') {
    titleLink.target = '_blank';
    titleLink.rel = 'noreferrer';
  }
  title.append(titleLink);
  title.lang = 'es';
  const summary = document.createElement('p');
  summary.className = 'search-result__summary';
  // A download summary is one fixed interface sentence (contract 6), so it follows the interface language.
  summary.lang = entry.kind === 'download' ? currentLang() : 'es';
  appendHighlighted(summary, entry.kind === 'download' ? t(entry.summary) : entry.summary, terms);
  body.append(title, summary);

  const snippet = findSnippet(entry, terms);
  if (snippet.text) {
    const excerpt = document.createElement('p');
    excerpt.className = 'search-result__excerpt';
    excerpt.lang = 'es';
    appendHighlighted(excerpt, snippet.text, terms);
    body.append(excerpt);
  }
  if (snippet.source) {
    const source = document.createElement('p');
    source.textContent = snippet.source;
    body.append(source);
  }

  const actions = document.createElement('span');
  actions.className = 'search-result__actions';
  if (snippet.heading && entry.route.startsWith('#/')) {
    const section = document.createElement('a');
    section.className = 'text-link';
    section.href = entry.route + '?id=' + encodeURIComponent(snippet.heading.id);
    section.textContent = t('Ir a:') + ' ' + snippet.heading.title;
    actions.append(section);
  }
  if (entry.pdf && entry.kind !== 'pdf') {
    const pdf = document.createElement('a');
    pdf.className = 'text-link';
    pdf.href = entry.pdf;
    pdf.target = '_blank';
    pdf.rel = 'noreferrer';
    pdf.textContent = t('Abrir PDF original');
    actions.append(pdf);
  }
  if (actions.children.length) tail.append(actions);

  // One order in every list row: title and summary, chips, then the meta line.
  article.append(body);
  if (tail.children.length) article.append(tail);
  article.append(meta);
  return article;
}

// No results: under a type, the same words in all of Athena first; then the rail sections in rail order.
function noResultsState(query, type) {
  // Descargas only where the rail offers it (signed-in readers).
  const sections = [['Guías', '#/guides'], ['Actualizaciones', '#/updates'], ['Herramientas', '#/tools'], ['Descargas', '#/downloads']]
    .filter(([, href]) => href !== '#/downloads' || document.querySelector('#rail a[href="#/downloads"]'));
  if (type) sections.unshift(['Buscar en todo Athena', buildSearchHash(query, '')]);
  const state = createSearchState('Sin resultados', 'Pruebe menos palabras, cambie el tipo de contenido o revise la escritura.',
    ...sections.map(([label, href]) => stateLink(label, href)));
  // A missing guide is a reason to contribute: one line to the existing Contribuir page, where the rail offers it.
  if (document.querySelector('#rail a[href="#/content/contributing"]')) {
    const contribute = document.createElement('p');
    contribute.className = 'search-contribute';
    const link = stateLink('Cómo contribuir', '#/content/contributing');
    link.className = 'text-link';
    contribute.append(t('¿Falta una guía?') + ' ', link);
    state.append(contribute);
  }
  return state;
}

// The type select's own labels (search.md); each option counts the results of the words, none without words.
const SEARCH_TYPE_LABELS = { '': 'Todo', guide: 'Guías', tool: 'Herramientas', update: 'Actualizaciones', download: 'Descargas', pdf: 'PDF' };
function labelSearchTypes(select, found) {
  [...select.options].forEach((option) => {
    const label = t(SEARCH_TYPE_LABELS[option.value] ?? option.textContent);
    option.textContent = found ? label + ' (' + new Intl.NumberFormat(currentLang()).format(found.filter((entry) => matchesSearchType(entry, option.value)).length) + ')' : label;
  });
}

// The count line: the total, then each kind when the results hold more than one kind (no type chosen).
function searchCountText(found, type) {
  const kinds = type ? [] : [['guide', 'guía', 'guías'], ['download', 'descarga', 'descargas'], ['tool', 'herramienta', 'herramientas'], ['update', 'actualización', 'actualizaciones']]
    .map(([kind, one, many]) => [found.filter((entry) => matchesSearchType(entry, kind)).length, one, many]).filter(([count]) => count);
  return [countLabel(found.filter((entry) => matchesSearchType(entry, type)).length, 'resultado', 'resultados'),
    ...(kinds.length > 1 ? kinds.map((kind) => countLabel(...kind)) : [])].join(' · ');
}

async function renderSearchPage() {
  const results = document.querySelector('#search-results');
  const count = document.querySelector('#search-result-count');
  const typeSelect = document.querySelector('#athena-search-type');
  if (!results || !count || !typeSelect) return;
  count.setAttribute('role', 'status');

  const version = ++searchRenderVersion;
  const { params } = getRouteState();
  const query = params.get('q') || '';
  const requestedType = params.get('type') || '';
  const type = [...typeSelect.options].some((option) => option.value === requestedType) ? requestedType : '';
  const terms = searchTerms(query);
  typeSelect.value = type;

  count.classList.remove('sr-only');
  if (!terms.length) {
    labelSearchTypes(typeSelect, null);
    count.textContent = '';
    results.replaceChildren(createSearchState('¿Qué necesita encontrar?', 'Busque una guía, herramienta, actualización, descarga o PDF.'));
    return;
  }

  count.textContent = t('Buscando…');
  results.replaceChildren();
  try {
    const index = await loadSearchIndex();
    if (version !== searchRenderVersion || !results.isConnected) return;
    const scored = index
      .map((entry) => ({ entry, score: scoreSearchEntry(entry, terms, query) }))
      .filter((match) => match.score >= 0);
    const found = scored.map((match) => match.entry);
    const matches = scored
      .filter((match) => matchesSearchType(match.entry, type))
      .sort((left, right) => right.score - left.score
        || String(right.entry.date).localeCompare(String(left.entry.date))
        || left.entry.title.localeCompare(right.entry.title, 'es'));

    labelSearchTypes(typeSelect, found);
    count.textContent = searchCountText(found, type);
    // "Sin resultados" says it on screen; the status still announces the zero.
    count.classList.toggle('sr-only', !matches.length);
    if (!matches.length) {
      results.replaceChildren(noResultsState(query, type));
      return;
    }
    const list = document.createElement('div');
    list.className = 'card table-panel item-list';
    list.append(...matches.map(({ entry }) => createSearchResult(entry, terms, index)));
    results.replaceChildren(list);
  } catch {
    if (version !== searchRenderVersion || !results.isConnected) return;
    labelSearchTypes(typeSelect, null);
    count.textContent = '';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = t('Reintentar');
    // loadSearchIndex forgets a failed request, so this asks the server again. The button goes away, so keyboard
    // focus moves to the result count, a status that announces the outcome.
    retry.addEventListener('click', () => {
      count.tabIndex = -1;
      count.focus();
      renderSearchPage();
    });
    results.replaceChildren(createSearchState('No se pudo cargar la búsqueda', 'Revise la conexión e intente de nuevo.', retry));
  }
}

// The page-scope chip and the field placeholder per filtered page; the scope is also the search type on submit.
const SCOPE_LABELS = {
  guide: ['En Guías', 'Filtrar guías'],
  download: ['En Descargas', 'Filtrar descargas'],
  tool: ['En Herramientas', 'Filtrar herramientas'],
  update: ['En Actualizaciones', 'Filtrar actualizaciones']
};

function syncSearch() {
  const input = document.querySelector('#athena-search-input');
  const scope = document.querySelector('#search-scope');
  if (!input || !scope) return;
  const { path, params } = getRouteState();
  const page = document.querySelector('.guide-library, #download-count, .markdown-section .library-grid, .markdown-section .timeline');
  // Docsify syncs before and after rendering, and again when the language changes.
  if (path !== searchPath || page !== searchPageNode) {
    searchScope = path === '/guides' && document.querySelector('.guide-library') ? 'guide'
      : path === '/downloads' && document.querySelector('#download-count') ? 'download'
        : path === '/tools' && document.querySelector('.library-grid .library-card') ? 'tool'
          : path === '/updates' && document.querySelector('.timeline .library-card') ? 'update' : '';
    if (path !== '/search') input.value = '';
    searchPath = path;
    searchPageNode = page;
  }
  // Same value: no write, so the caret stays where the reader is typing.
  if (path === '/search' && input.value !== (params.get('q') || '')) input.value = params.get('q') || '';
  scope.hidden = !searchScope;
  updateSearchHint();
  const [chip, placeholder] = SCOPE_LABELS[searchScope] || ['', 'Buscar en Athena'];
  scope.querySelector('span').textContent = t(chip);
  input.placeholder = t(placeholder);
  document.querySelector('#athena-search kbd').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
}

// The server and legacy build mark the article's attachment, apart from PDF citations.
function buildPdfViewer() {
  const route = getRouteState().path;
  if (!route.startsWith('/content/') || document.querySelector('.markdown-section .pdf-viewer')) return;
  const src = '/pdf/' + route.slice('/content/'.length).replace(/\.md$/, '') + '.pdf';
  const link = [...document.querySelectorAll('.markdown-section .article-pdf a[href]')]
    .reverse().find((item) => item.getAttribute('href').replace(/^#/, '') === src);
  if (!link) return;
  const viewer = document.createElement('section');
  viewer.className = 'pdf-viewer';
  // One PDF action, the view's gold primary button, first in the article actions (one place for the actions): the viewer below
  // already opens the file (no "Abrir PDF original"), and the original is the PDF to keep, so the export of this guide
  // (Exportar PDF) leaves the actions. The download attribute gives it the phone word "PDF" (labelArticleActions).
  const download = document.createElement('a');
  download.className = 'btn copy-page download-link';
  download.href = src + '?download=1';
  download.setAttribute('download', '');
  download.innerHTML = athenaIcon('download');
  const label = document.createElement('span');
  label.textContent = t('Descargar PDF original');
  download.append(label);
  document.querySelectorAll(`.markdown-section a[href="${route}.pdf"]`).forEach((item) => item.remove());
  (document.querySelector('.markdown-section .article-actions') || viewer).prepend(download);
  const frame = document.createElement('iframe');
  // Page width without the thumbnail pane: Chromium and Edge read view/navpanes, Firefox reads zoom/pagemode.
  frame.src = src + '#zoom=page-width&pagemode=none&view=FitH&navpanes=0';
  // The server marker may name the file and its size (data-name, data-size).
  const { name, size } = link.dataset;
  frame.title = name || t('Documento PDF');
  frame.loading = 'lazy';
  const marker = link.closest('.article-pdf') || link;
  const article = document.querySelector('.markdown-section');
  const head = ':is(h1,.article-meta,.article-access,.article-actions,.page-tree,.pdf-viewer,.article-tools,.article-context)';
  const text = article && [...article.children].some((node) => node !== marker && !node.matches(head) && node.textContent.trim());
  // After the guide's own text the attachment is a section of the page: a heading (a page tree entry) and its file line.
  if (text) {
    const heading = document.createElement('h2');
    heading.id = 'pdf-original';
    heading.textContent = t('PDF original');
    viewer.append(heading);
    if (name) {
      const meta = document.createElement('p');
      meta.className = 'pdf-viewer__meta secondary-text';
      meta.textContent = name + (size ? ' · ' + fileSize(Number(size)) : '');
      viewer.append(meta);
    }
  }
  viewer.append(frame);
  marker.replaceWith(viewer);
  // A PDF-only guide has no text of its own, so it has no page to copy.
  if (article && !text) article.querySelector('.article-actions button.copy-page:not(.copy-link)')?.remove();
}

// One meta line under the article title, from the reader's search index (drafts are not in it, so they get none).
// One meta order in the reader (article head and search results): type · author · Actualizado <date>.
function metaItems(entry) {
  const kind = document.createElement('span');
  kind.textContent = searchKindLabel(entry.kind);
  const items = [kind];
  if (entry.author) {
    const author = document.createElement('span');
    author.lang = 'es';
    author.textContent = entry.author;
    items.push(author);
  }
  if (Number.isFinite(entry.size)) {
    const size = document.createElement('span');
    size.textContent = fileSize(entry.size);
    items.push(size);
  }
  if (entry.date) {
    const updated = document.createElement('span');
    const label = document.createElement('span');
    label.textContent = t('Actualizado');
    const date = document.createElement('time');
    date.dateTime = entry.date;
    date.textContent = formatDate(entry.date);
    updated.append(label, ' ', date);
    items.push(updated);
  }
  return items;
}

async function buildArticleMeta() {
  const route = getRouteState().path;
  const heading = document.querySelector('.markdown-section h1');
  if (!route.startsWith('/content/') || !heading || document.querySelector('.unavailable-page')) return;
  let entry;
  let index;
  // athena.css keeps the place of the line until the index is here, so that the text under it does not move.
  heading.dataset.meta = 'pending';
  try {
    index = await loadSearchIndex();
    entry = index.find((item) => item.route === '#' + route);
  } catch {
    return;
  } finally {
    delete heading.dataset.meta;
  }
  if (!entry || !heading.isConnected) return;
  const meta = document.createElement('p');
  meta.className = 'article-meta page-facts';
  meta.append(...metaItems(entry));
  const topicTags = entry.tags.filter(isTopicTag);
  if (topicTags.length) {
    // Contract 7: the tag's Guías topic when a guide has the tag, else a search of Athena.
    const tags = document.createElement('span');
    tags.className = 'article-meta__tags';
    topicTags.forEach((tag) => {
      const link = document.createElement('a');
      link.className = 'badge';
      link.dataset.variant = 'outline';
      link.href = chipHref(tag, index);
      const chip = document.createElement('span');
      chip.lang = 'es';
      chip.textContent = tag;
      link.append(chip, chipDestination(link.href));
      tags.append(link);
    });
    meta.append(tags);
  }
  // Every sync (route, language) rebuilds the line; only the newest one stays.
  heading.parentElement.querySelectorAll(':scope > .article-meta').forEach((old) => old.remove());
  heading.after(meta);
  // Contract 2: a Versión article whose file is in Descargas (signed-in readers) links its file row, beside the other actions.
  const actions = document.querySelector('.markdown-section .article-actions');
  if (entry.download && actions && !actions.querySelector('a[href^="#/downloads"]')) {
    const link = document.createElement('a');
    link.className = 'btn copy-page';
    link.dataset.variant = 'outline';
    link.href = '#/downloads?id=' + entry.download;
    // A place to go, not a file: the arrow-right navigation icon (the download icon stays on real downloads).
    link.innerHTML = athenaIcon('arrow-right');
    const label = document.createElement('span');
    label.textContent = t('Ver en Descargas');
    link.append(label);
    actions.prepend(link);
    labelArticleActions();
  }
  buildGuideMore(entry, index);
}

// Contract 5: after a guide body, up to 3 other guides of its first topic tag (index order, rows of the kit), then the
// link to all of them. Nothing when no other guide has the tag. The search index is already loaded (no new request).
function buildGuideMore(entry, index) {
  const article = document.querySelector('.markdown-section');
  if (!article) return;
  article.querySelectorAll('.guide-more').forEach((old) => old.remove());
  const tag = entry.kind === 'guide' && !article.querySelector('.html-article, .html-article-frame') && entry.tags.find(isTopicTag);
  if (!tag) return;
  const key = normalize(tag);
  const guides = index.filter((item) => item.kind === 'guide' && (item.tags || []).some((value) => isTopicTag(value) && normalize(value) === key));
  const others = guides.filter((item) => item.route !== entry.route).slice(0, 3);
  if (!others.length) return;
  // A complementary region after the body, named by its h2; the server builds Copiar página and the PDF, so it is in neither.
  const section = document.createElement('aside');
  section.className = 'guide-more';
  section.setAttribute('aria-labelledby', 'guide-more-title');
  const heading = document.createElement('h2');
  heading.id = 'guide-more-title';
  const words = document.createElement('span');
  words.lang = currentLang();
  words.textContent = t('Más en') + ' ';
  const topic = document.createElement('span');
  topic.lang = 'es';
  topic.textContent = tag;
  heading.append(words, topic);
  const list = document.createElement('div');
  list.className = 'item-group';
  others.forEach((other) => {
    const row = document.createElement('article');
    row.className = 'item';
    row.dataset.variant = 'outline';
    const detail = document.createElement('section');
    const title = document.createElement('a');
    title.href = other.route;
    title.lang = 'es';
    title.textContent = other.title;
    const name = document.createElement('h3');
    name.append(title);
    const summary = document.createElement('p');
    summary.lang = 'es';
    summary.textContent = other.summary || '';
    const meta = document.createElement('p');
    meta.className = 'article-meta page-facts';
    meta.append(...metaItems(other).slice(1)); // The kind (Guía) repeats the block, as on Guías.
    detail.append(name, summary, meta);
    row.append(detail);
    list.append(row);
  });
  const all = document.createElement('p');
  all.className = 'guide-topic-more';
  const link = document.createElement('a');
  link.className = 'text-link';
  link.href = '#/guides?id=' + guideTopicId(key);
  link.textContent = t('Ver las ' + new Intl.NumberFormat(currentLang()).format(guides.length) + ' guías de ' + tag);
  all.append(link);
  section.append(heading, list, all);
  article.append(section);
}

// The interface may be English; articles, their titles, excerpts and tags are Spanish. A file row's size · date line, with
// its "Notas de la versión" link, is interface text.
const SPANISH_CONTENT = '.guide-title,.guide-summary,.item-meta__author,.item-meta__tags,.guide-topic h2[data-topic],'
  + '.guide-topic-pill[data-topic]>span:first-child,.guide-topic-rest a[data-topic],.tag-list span:not(.status,.sr-only),.library-card h2,.library-card h3,.post-summary,.catalog-item>section>:is(strong,code,p),.download-archive h3';

function markSpanishContent() {
  document.querySelectorAll(SPANISH_CONTENT).forEach((node) => { node.lang = 'es'; });
  const article = document.querySelector('.markdown-section');
  // API para agentes is the repository's English API.md in both interface languages.
  if (getRouteState().path === '/api' && article) article.lang = 'en';
  if (!getRouteState().path.startsWith('/content/') || !article || article.querySelector('.unavailable-page')) return;
  // The title and what follows it, apart from Athena's own lines (on a narrow reader the tree and actions follow the title).
  let content = false;
  [...article.children].forEach((node) => {
    content ||= node.tagName === 'H1';
    if (content && !node.matches('.article-meta,.article-access,.pdf-viewer,.page-tree,.article-actions,.code-block,.guide-more')) node.lang = 'es';
  });
}

// HTML articles: the server leaves a .html-article marker; the document runs in a sandboxed, opaque-origin frame.
// Only that frame's window may send athena:* messages; the frame never gets same-origin access.
let htmlFrame = null;
let htmlViewportPending = false;
let htmlOutline = [];
let htmlOutlineTarget;

// The frame's headings for the page tree, from athena:outline. Text only; invalid items are dropped.
const OUTLINE_ID = /^[A-Za-z][\w:.-]{0,127}$/;
const OUTLINE_MAX_ITEMS = 100;
const OUTLINE_MAX_TEXT = 200;

function outlineItems(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, OUTLINE_MAX_ITEMS).filter((item) => typeof item?.id === 'string' && OUTLINE_ID.test(item.id)
    && typeof item.text === 'string' && item.text.trim() && (item.level === 1 || item.level === 2)
    && Number.isFinite(item.top) && item.top >= 0)
    .map(({ id, text, level, top }) => ({ id, text: text.trim().slice(0, OUTLINE_MAX_TEXT), level, top }));
}

function updateHtmlOutline(items) {
  const next = outlineItems(items);
  const sameTree = next.length === htmlOutline.length && next.every((item, index) => item.id === htmlOutline[index].id
    && item.text === htmlOutline[index].text && item.level === htmlOutline[index].level);
  htmlOutline = next;
  // New tops alone move only the current link; new headings or text rebuild the tree.
  if (sameTree && (!next.length || document.querySelector('.page-tree'))) updatePageTreeCurrent();
  else buildPageTree();
  showHtmlSection();
}

// A section route (#/content/<slug>?id=<id>, the search "Ir a" link) shows that frame heading once, when both its
// outline and the frame height have arrived (the bridge can send the outline first; a short page cannot scroll).
function showHtmlSection() {
  const target = htmlOutline.find((item) => item.id === getRouteState().params.get('id'));
  if (target && htmlFrame?.classList.contains('is-ready') && htmlOutlineTarget !== location.hash) {
    htmlOutlineTarget = location.hash;
    scrollReaderTo(htmlFrame.getBoundingClientRect().top + target.top);
    sendHtmlFrame('athena:focus', target.id);
  }
}

// Puts a point given relative to the viewport just below the top bar, as in-page links do.
function scrollReaderTo(top) {
  const offset = (document.querySelector('.top-bar')?.offsetHeight || 0) + 16;
  window.scrollTo({ top: Math.max(0, window.scrollY + top - offset) });
}

function sendHtmlFrame(type, value) {
  htmlFrame?.contentWindow?.postMessage({ type, value }, '*');
}

function htmlFrameViewport() {
  if (!htmlFrame?.isConnected) return;
  const rect = htmlFrame.getBoundingClientRect();
  const top = Math.max(0, -rect.top);
  const bottom = Math.min(rect.height, window.innerHeight - rect.top);
  sendHtmlFrame('athena:viewport', { top, height: Math.max(0, bottom - top) || window.innerHeight });
}

function queueHtmlViewport() {
  if (htmlViewportPending || !htmlFrame?.isConnected) return;
  htmlViewportPending = true;
  requestAnimationFrame(() => {
    htmlViewportPending = false;
    htmlFrameViewport();
  });
}

function syncHtmlFrame() {
  sendHtmlFrame('athena:theme', document.documentElement.dataset.theme);
  sendHtmlFrame('athena:lang', currentLang());
  htmlFrameViewport();
}

// Live status of the links an article marks with data-athena-status (API.md). The server checks them; the frame
// cannot fetch. Asked when the frame is ready and every 5 minutes while that frame stays open.
const STATUS_REFRESH_MS = 5 * 60 * 1000;
const STATUS_MAX_ITEMS = 20;
let htmlStatusTimer = 0;

function statusItems(data) {
  const items = {};
  if (!data || typeof data !== 'object' || Array.isArray(data)) return items;
  for (const [url, item] of Object.entries(data).slice(0, STATUS_MAX_ITEMS)) {
    if (/^https?:\/\//.test(url) && (item?.state === 'online' || item?.state === 'offline')
      && typeof item.checked_at === 'string' && Number.isFinite(Date.parse(item.checked_at))) {
      items[url] = { state: item.state, checked_at: item.checked_at };
    }
  }
  return items;
}

async function sendHtmlStatus(frame) {
  let items = {};
  try {
    const response = await fetch(frame.dataset.status, { headers: { Accept: 'application/json' } });
    if (response.ok) items = statusItems(await response.json());
  } catch { /* No answer: the article keeps what it shows and hides a status it never got. */ }
  if (frame !== htmlFrame || !frame.isConnected) return;
  if (Object.keys(items).length) frame.contentWindow?.postMessage({ type: 'athena:status', items }, '*');
}

function watchHtmlStatus(frame) {
  clearInterval(htmlStatusTimer);
  if (!frame.dataset.status) return;
  sendHtmlStatus(frame);
  htmlStatusTimer = setInterval(() => {
    if (frame === htmlFrame && frame.isConnected) sendHtmlStatus(frame);
    else clearInterval(htmlStatusTimer);
  }, STATUS_REFRESH_MS);
}

function buildHtmlArticle() {
  const marker = document.querySelector('.markdown-section .html-article[data-src]');
  if (!marker || !marker.dataset.src.startsWith('/article-html/')) return;
  const frame = document.createElement('iframe');
  frame.className = 'html-article-frame';
  frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
  // Article videos can open full screen. "*" because the sandboxed frame has an opaque origin, which 'src' may not match.
  frame.allow = 'fullscreen *';
  frame.setAttribute('allowfullscreen', ''); // Older Firefox reads only this attribute.
  frame.title = marker.dataset.title || document.querySelector('.markdown-section h1')?.textContent.trim() || 'Athena';
  frame.dataset.source = marker.dataset.source || '';
  frame.dataset.outline = 'pending';
  frame.dataset.status = marker.dataset.src.replace('/article-html/', '/article-status/');
  const params = new URLSearchParams({ theme: document.documentElement.dataset.theme || 'light', lang: currentLang() });
  frame.src = marker.dataset.src + '?' + params;
  // Shown on the first height report, or on load if the document never reports.
  frame.addEventListener('load', () => frame.classList.add('is-ready'));
  marker.replaceWith(frame);
  htmlFrame = frame;
  htmlOutline = [];
}

function focusSearch() {
  const input = document.querySelector('#athena-search-input');
  if (!input) return;
  window.athenaRail?.closeDrawer();
  input.focus();
  input.select();
}

// Image viewer for HTML articles: the article calls window.athena.openImages (article-bridge.js) and Athena shows
// the images in a modal dialog over the whole window. The items come from an untrusted frame: every src must be one
// of Athena's managed images on this origin, and captions are text only.
const VIEWER_SRC = /^\/article-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/$/i;
const VIEWER_QUERY = /^(?:\?sig=[\w:-]+)?$/;
const VIEWER_MAX_ITEMS = 50;
const VIEWER_MAX_TEXT = 500;
let viewer = null;

function viewerItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > VIEWER_MAX_ITEMS) return null;
  const text = (value) => typeof value === 'string' ? value.slice(0, VIEWER_MAX_TEXT) : '';
  const clean = [];
  for (const item of items) {
    if (typeof item?.src !== 'string') return null;
    let url;
    try { url = new URL(item.src, location.origin); } catch { return null; }
    if (url.origin !== location.origin || !VIEWER_SRC.test(url.pathname) || !VIEWER_QUERY.test(url.search) || url.hash) return null;
    clean.push({ src: url.pathname + url.search, caption: text(item.caption), alt: text(item.alt) });
  }
  return clean;
}

function buildViewer() {
  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    element.className = className;
    if (text) element.textContent = text;
    return element;
  };
  const button = (className, label, icon, text) => {
    const element = node('button', 'btn ' + className);
    element.type = 'button';
    element.dataset.variant = 'outline';
    if (!text) element.dataset.size = 'icon';
    if (label) element.setAttribute('aria-label', label);
    element.innerHTML = athenaIcon(icon) + (text ? '<span class="image-viewer__label">' + text + '</span>' : '');
    return element;
  };
  // Spanish source strings; AthenaI18n translates them with the rest of the interface.
  const v = {
    dialog: node('dialog', 'image-viewer'),
    counter: node('span', 'image-viewer__counter'),
    size: button('image-viewer__size', '', 'maximize', 'Tamaño real'),
    original: node('a', 'btn image-viewer__original'),
    close: Object.assign(button('image-viewer__close', 'Cerrar', 'x'), { type: 'submit' }),
    stage: node('div', 'image-viewer__stage'),
    image: node('img', 'image-viewer__image'),
    error: node('p', 'image-viewer__error', 'No se pudo cargar la imagen. Use Abrir imagen original.'),
    prev: button('image-viewer__step image-viewer__prev', 'Imagen anterior', 'chevron-left'),
    next: button('image-viewer__step image-viewer__next', 'Imagen siguiente', 'chevron-right'),
    caption: node('p', 'image-viewer__caption'),
    items: [], index: 0, frame: null, real: false, drag: null, swipe: null, tap: 0, touchToggle: 0
  };
  v.dialog.setAttribute('aria-label', 'Visor de imágenes');
  v.size.setAttribute('aria-pressed', 'false');
  v.original.target = '_blank';
  v.original.rel = 'noopener noreferrer';
  v.original.dataset.variant = 'outline';
  v.original.innerHTML = athenaIcon('external-link') + '<span class="image-viewer__label">Abrir imagen original</span>';
  v.image.draggable = false;
  v.image.decoding = 'async';
  v.error.hidden = true;
  v.caption.setAttribute('aria-live', 'polite');
  v.bar = Object.assign(node('form', 'image-viewer__bar'), { method: 'dialog' });
  v.bar.append(v.counter, v.size, v.original, v.close);
  v.stage.append(v.image, v.error);
  v.foot = node('div', 'image-viewer__foot');
  v.foot.append(v.prev, v.caption, v.next);
  v.dialog.append(v.bar, v.stage, v.foot);
  // The scrim and the image area are always dark; the bar and the foot follow the Athena theme.
  v.dialog.dataset.theme = 'dark';
  document.body.append(v.dialog);

  v.prev.addEventListener('click', () => stepViewer(-1));
  v.next.addEventListener('click', () => stepViewer(1));
  v.size.addEventListener('click', () => setViewerReal(!v.real));
  v.image.addEventListener('load', () => { v.stage.classList.remove('is-loading'); });
  v.image.addEventListener('error', () => { v.stage.classList.remove('is-loading'); v.error.hidden = false; });
  v.dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    stepViewer(event.key === 'ArrowLeft' ? -1 : 1);
  });
  // The dialog fills the window, so a click outside the image lands on the dialog or the stage: the scrim.
  v.dialog.addEventListener('click', (event) => {
    if (v.drag?.moved) return;
    if (event.target === v.dialog || event.target === v.stage) v.dialog.close();
  });
  v.dialog.addEventListener('dblclick', (event) => {
    if (event.target !== v.image || Date.now() - v.touchToggle < 600) return;
    setViewerReal(!v.real, event);
  });
  // Mouse and pen drag pan the real-size image; touch scrolls natively there, and swipes and double-taps in fit mode.
  v.stage.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') {
      v.swipe = { x: event.clientX, y: event.clientY };
    } else if (v.real && event.button === 0) {
      v.drag = { x: event.clientX, y: event.clientY, left: v.stage.scrollLeft, top: v.stage.scrollTop, moved: false };
      v.stage.setPointerCapture?.(event.pointerId);
      v.stage.classList.add('is-dragging');
    }
  });
  v.stage.addEventListener('pointermove', (event) => {
    if (!v.drag) return;
    const dx = event.clientX - v.drag.x;
    const dy = event.clientY - v.drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) v.drag.moved = true;
    v.stage.scrollLeft = v.drag.left - dx;
    v.stage.scrollTop = v.drag.top - dy;
  });
  const endDrag = () => {
    v.stage.classList.remove('is-dragging');
    // The click that ends a drag must not close the viewer; it runs right after pointerup.
    const drag = v.drag;
    setTimeout(() => { if (v.drag === drag) v.drag = null; }, 0);
  };
  v.stage.addEventListener('pointerup', (event) => {
    if (v.drag) return endDrag();
    if (event.pointerType !== 'touch' || !v.swipe) return;
    const dx = event.clientX - v.swipe.x;
    const dy = event.clientY - v.swipe.y;
    v.swipe = null;
    if (!v.real && Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      stepViewer(dx < 0 ? 1 : -1);
    } else if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && event.target === v.image) {
      const now = Date.now();
      if (now - v.tap < 320) {
        v.tap = 0;
        v.touchToggle = now;
        setViewerReal(!v.real, event);
      } else v.tap = now;
    }
  });
  v.stage.addEventListener('pointercancel', () => { v.swipe = null; if (v.drag) endDrag(); });
  v.dialog.addEventListener('close', () => {
    const { frame, index } = v;
    setViewerReal(false);
    v.image.removeAttribute('src');
    v.frame = null;
    if (!frame?.isConnected) return;
    frame.focus();
    frame.contentWindow?.postMessage({ type: 'athena:images-closed', index }, '*');
  });
  window.AthenaI18n?.translate();
  return v;
}

function syncViewerTheme() {
  if (!viewer) return;
  const theme = document.documentElement.dataset.theme;
  for (const part of [viewer.bar, viewer.foot]) {
    if (theme) part.dataset.theme = theme;
    else delete part.dataset.theme;
  }
}

function renderViewer() {
  const v = viewer;
  const item = v.items[v.index];
  const many = v.items.length > 1;
  v.stage.classList.add('is-loading');
  v.error.hidden = true;
  v.image.src = item.src;
  v.image.alt = item.alt || item.caption;
  v.original.href = item.src;
  v.caption.textContent = item.caption;
  v.caption.hidden = !item.caption;
  v.counter.textContent = (v.index + 1) + ' / ' + v.items.length;
  v.counter.hidden = v.prev.hidden = v.next.hidden = !many;
  v.foot.hidden = !many && !item.caption;
  v.prev.disabled = v.index === 0;
  v.next.disabled = v.index === v.items.length - 1;
  // A step button that just became disabled would drop focus to the page under the dialog.
  if (document.activeElement?.disabled) (v.prev.disabled ? v.next : v.prev).focus();
  v.stage.scrollLeft = v.stage.scrollTop = 0;
  for (const near of [v.items[v.index - 1], v.items[v.index + 1]]) {
    if (near) document.createElement('img').src = near.src;
  }
}

function stepViewer(delta) {
  const index = Math.min(Math.max(viewer.index + delta, 0), viewer.items.length - 1);
  if (index === viewer.index) return;
  viewer.index = index;
  setViewerReal(false);
  renderViewer();
}

// Real size shows the image at 100% in a scrolling stage; the point under the pointer stays in place.
function setViewerReal(real, point) {
  const v = viewer;
  const rect = point && v.image.getBoundingClientRect?.();
  const ratio = rect?.width ? { x: (point.clientX - rect.left) / rect.width, y: (point.clientY - rect.top) / rect.height } : { x: 0.5, y: 0.5 };
  v.real = real;
  v.dialog.classList.toggle('is-real', real);
  v.size.setAttribute('aria-pressed', String(real));
  if (!real) return;
  const stage = v.stage.getBoundingClientRect?.();
  if (!stage) return;
  const at = point || { clientX: stage.left + stage.width / 2, clientY: stage.top + stage.height / 2 };
  v.stage.scrollLeft = ratio.x * v.image.naturalWidth - (at.clientX - stage.left);
  v.stage.scrollTop = ratio.y * v.image.naturalHeight - (at.clientY - stage.top);
}

function openViewer(frame, items, index) {
  viewer ||= buildViewer();
  viewer.frame = frame;
  viewer.items = items;
  viewer.index = Math.min(Math.max(Math.trunc(Number(index)) || 0, 0), items.length - 1);
  setViewerReal(false);
  syncViewerTheme();
  renderViewer();
  if (!viewer.dialog.open) viewer.dialog.showModal();
  viewer.close.focus();
}

function handleHtmlFrameMessage(event) {
  const frame = htmlFrame;
  if (!frame?.isConnected || event.source !== frame.contentWindow || !event.data || typeof event.data !== 'object') return;
  const { type, value } = event.data;
  if (type === 'athena:height' && Number.isFinite(value) && value >= 0) {
    frame.style.height = Math.min(Math.ceil(value), 100000) + 'px';
    frame.classList.add('is-ready');
    queueHtmlViewport();
    showHtmlSection();
  } else if (type === 'athena:ready' || type === 'athena:viewport-request') {
    syncHtmlFrame();
    if (type === 'athena:ready') watchHtmlStatus(frame);
  } else if (type === 'athena:search') {
    focusSearch();
  } else if (type === 'athena:images') {
    const items = viewerItems(event.data.items);
    if (items) openViewer(frame, items, event.data.index);
  } else if (type === 'athena:scroll' && Number.isFinite(value)) {
    scrollReaderTo(frame.getBoundingClientRect().top + value);
  } else if (type === 'athena:outline') {
    delete frame.dataset.outline;
    updateHtmlOutline(event.data.items);
  }
}

// The server ends an article with one .article-tools marker (Editar artículo, Exportar PDF);
// its links belong beside "Copiar página". The marker is removed, so a later sync does nothing.
function placeArticleTools() {
  const holder = document.querySelector('.markdown-section .article-tools');
  const copy = document.querySelector('.markdown-section .article-actions button.copy-page');
  if (!holder || !copy) return;
  copy.before(...holder.children);
  holder.remove();
}

// A phone reader shows a short word beside each action icon (athena.css). The full label, which contains the word, is the
// accessible name alone, so the word is hidden from it.
function labelArticleActions() {
  document.querySelectorAll('.markdown-section .article-actions .copy-page').forEach((button) => {
    if (button.querySelector('.copy-page__short')) return;
    const word = document.createElement('span');
    word.className = 'copy-page__short';
    word.setAttribute('aria-hidden', 'true');
    word.textContent = t(button.classList.contains('copy-link') ? 'Enlace' : button.hasAttribute('download') ? 'PDF'
      : String(button.href).includes('#/downloads') ? 'Descargas' : button.tagName === 'A' ? 'Editar' : 'Copiar');
    button.querySelector('span').before(word);
  });
}

// Short inline code stays on one line (athena.css); a value over 24 characters may wrap anywhere. The PDF export
// (views.py article_html) uses the same 24, so a short value stays whole and a long one fits a 320 px reader.
function markLongCode() {
  document.querySelectorAll('.markdown-section :not(pre) > code').forEach((code) => code.classList.toggle('long', code.textContent.length > 24));
}

// A Markdown figure opens the image viewer, as HTML article images do. Its caption is the italic line under it; an image
// alone in its paragraph and that line become one figure with a figcaption.
function buildFigureZoom() {
  document.querySelectorAll('.markdown-section p > img[src*="/article-images/"]').forEach((img) => {
    const paragraph = img.parentElement;
    const next = paragraph.nextElementSibling;
    const em = next?.matches('p') && next.children.length === 1 && next.firstElementChild;
    const caption = em?.tagName === 'EM' && next.textContent.trim() === em.textContent.trim() ? em.textContent.trim() : '';
    const alone = paragraph.children.length === 1 && !paragraph.textContent.trim();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'figure-zoom';
    const name = document.createElement('span');
    name.className = 'sr-only';
    setZoomName(name, img.alt);
    img.replaceWith(button);
    button.append(name, img);
    if (caption && alone) {
      const figure = document.createElement('figure');
      const figcaption = document.createElement('figcaption');
      figcaption.append(em);
      paragraph.replaceWith(figure);
      figure.append(button, figcaption);
      next.remove();
    }
    button.addEventListener('click', () => {
      const items = viewerItems([{ src: img.getAttribute('src'), caption, alt: img.alt }]);
      if (items) openViewer(button, items, 0);
    });
  });
}

// The zoom name is "Ampliar imagen: <alt>" from its parts: the interface words in the interface language, then the image
// alt (article text, in Spanish), as the sort buttons.
function setZoomName(span, alt) {
  span.lang = currentLang();
  span.textContent = t('Ampliar imagen') + (alt ? ': ' : '');
}

// The permanent framework link in Descargas gets the same copy button as an article link.
function buildPermalinkCopy() {
  const link = document.querySelector('.markdown-section .download-permalink a');
  if (!link || link.parentElement.querySelector('.permalink-copy')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn permalink-copy';
  Object.assign(button.dataset, { variant: 'outline', size: 'sm' });
  button.innerHTML = athenaIcon('copy');
  const label = document.createElement('span');
  label.textContent = t('Copiar enlace');
  button.append(label);
  link.after(' ', button);
}

// "Copiar código python": the language tells the blocks apart in a list of buttons; the visible word comes first.
const codeCopyName = (button) => t('Copiar código') + (button.dataset.lang ? ' ' + button.dataset.lang : '');

// The server writes file sizes as <data class="file-size" value="<bytes>"> (downloads.md); they follow the interface
// number format, like the dates. Units as Django's filesizeformat: 1024 per step.
function formatFileSizes() {
  document.querySelectorAll('.markdown-section data.file-size').forEach((node) => { node.textContent = fileSize(Number(node.value)); });
}

// A file size in the interface number format, one unit style: "426 B", "8,8 KB" (es) or "8.8 KB" (en).
function fileSize(bytes) {
  const power = bytes < 1024 ? 0 : Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 4);
  const value = new Intl.NumberFormat(currentLang(), { maximumFractionDigits: 1 }).format(power ? Math.round(bytes / 1024 ** power * 10) / 10 : bytes);
  return value + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][power];
}

// Each code block becomes the kit's element: a head row with its language and a 'Copiar' button above the scrolling code.
function buildCodeCopy() {
  document.querySelectorAll('.markdown-section pre:not(.code-block > pre)').forEach((pre) => {
    const block = document.createElement('div');
    block.className = 'code-block';
    const head = document.createElement('header');
    pre.classList.add('scrollbar');
    // The scrolling box is the keyboard stop, as in the kit; Docsify puts it on the code inside.
    pre.tabIndex = 0;
    pre.querySelector('code')?.removeAttribute('tabindex');
    if (pre.dataset.lang) {
      const lang = document.createElement('span');
      lang.className = 'code-lang';
      lang.textContent = pre.dataset.lang;
      head.append(lang);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn copy-page code-copy';
    button.dataset.variant = 'ghost';
    button.dataset.size = 'sm';
    button.dataset.lang = pre.dataset.lang || '';
    button.setAttribute('aria-label', codeCopyName(button));
    button.innerHTML = athenaIcon('copy');
    const label = document.createElement('span');
    label.textContent = t('Copiar');
    button.append(label);
    const actions = document.createElement('div');
    actions.append(button);
    head.append(actions);
    pre.before(block);
    block.append(head, pre);
  });
}

// What the kit needs on the HTML that Docsify renders. A template writes data-icon="name" on an element. An article can
// hold that attribute too, so only a plain name becomes an icon.
function markKitElements(article) {
  const section = document.querySelector('.markdown-section');
  if (!section) return;
  section.classList.toggle('reading-text', article);
  section.parentElement.classList.toggle('reading-columns', article);
  section.querySelector('h1')?.classList.add('page-title');
  section.querySelectorAll('kbd').forEach((key) => key.classList.add('kbd'));
  section.querySelectorAll('[data-icon]').forEach((element) => {
    if (/^[a-z\d-]+$/.test(element.dataset.icon)) element.insertAdjacentHTML('afterbegin', athenaIcon(element.dataset.icon));
    element.removeAttribute('data-icon');
  });
}

function syncView() {
  const { path } = getRouteState();
  // API para agentes reads like a guide: the article measure and page tree.
  const article = path.startsWith('/content/') || path === '/api';
  document.body.classList.toggle('home-view', path === '/');
  markKitElements(article && !document.querySelector('.unavailable-page')); // Not a text to read: a page of the kit.
  // Before the first function that reads a size, so no layout of a long table is thrown away.
  buildTableSorting();
  buildRail();
  markRail();
  syncSearch();
  filterGuides();
  filterDownloads();
  filterLibrary();
  // The viewer's "PDF original" heading is a page tree entry.
  buildPdfViewer();
  buildPageTree();
  buildHtmlArticle();
  // The viewer belongs to the article frame that opened it.
  if (viewer?.dialog.open && !viewer.frame?.isConnected) viewer.dialog.close();
  placeArticleTools();
  labelArticleActions();
  markLongCode();
  document.querySelectorAll('.markdown-section .task-list-item input').forEach((box) => box.classList.add('input'));
  buildFigureZoom();
  formatFileSizes();
  buildCodeCopy();
  buildPermalinkCopy();
  placeArticleHead();
  updateCommand(path);
  markSpanishContent();
  buildArticleMeta();
  updateSignInLinks();
  if (path === '/search') renderSearchPage();
  window.AthenaI18n?.translate();
}

function commandLevels(path, name, kind, unavailable = false) {
  const home = { label: 'Athena', href: '#/' };
  // No Biblioteca page exists: the level names the group as text, not a link.
  const library = { label: 'Biblioteca' };
  if (path === '/') return [home, { label: 'Inicio' }];
  if (path.startsWith('/content/') && !unavailable) {
    const sections = { guide: ['Guías', '#/guides'], tool: ['Herramientas', '#/tools'], announcement: ['Actualizaciones', '#/updates'], release: ['Actualizaciones', '#/updates'] };
    const section = sections[kind];
    // The crumbs end at the parent section, or at the Athena link for a page with none; the h1 and the tab title carry
    // the article title.
    return section ? [home, library, { label: section[0], href: section[1] }] : [home];
  }
  return [home, ...( ['/guides', '/tools', '/updates', '/downloads'].includes(path) ? [library] : []), { label: name }];
}

// The breadcrumb of the kit: one <li> per level, a chevron between them. On phones only .breadcrumb-parent shows.
function updateCommand(path) {
  const box = document.querySelector('.reader-breadcrumb ol');
  if (!box) return;
  const pages = { '/': 'Inicio', '/guides': 'Guías', '/tools': 'Herramientas', '/updates': 'Actualizaciones', '/downloads': 'Descargas', '/search': 'Buscar en Athena', '/account': 'Mi cuenta', '/api': 'API para agentes' };
  const heading = document.querySelector('.markdown-section h1');
  const unavailable = Boolean(document.querySelector('.unavailable-page'));
  const article = path.startsWith('/content/') && !unavailable;
  const name = unavailable ? 'Artículo no disponible' : article ? heading?.textContent.trim() || 'Biblioteca' : pages[path] || heading?.textContent.trim() || 'Biblioteca';
  const levels = commandLevels(path, name, document.querySelector('[data-article-kind]')?.dataset.articleKind, unavailable);
  const last = levels.at(-1);
  // The phone back link goes to the nearest level that is a page. The home has no parent page: no back link.
  const parent = path === '/' ? null : (article ? levels : levels.slice(0, -1)).findLast((level) => level.href);
  const text = (level) => {
    const node = document.createElement(level.href ? 'a' : 'span');
    if (level.href) node.href = level.href;
    node.textContent = t(level.label);
    return node;
  };
  const entry = (node, className = '') => {
    const item = document.createElement('li');
    item.className = className;
    item.append(node);
    return item;
  };
  const chevron = (className) => {
    const item = document.createElement('li');
    item.className = className || '';
    item.setAttribute('aria-hidden', 'true');
    item.innerHTML = athenaIcon('chevron-right');
    return item;
  };
  const items = levels.flatMap((level, index) => {
    const node = text(level), middle = index > 0 && level !== last ? 'crumb-middle' : '';
    // An article ends at its section, a page the reader is not on: a link, and no current crumb.
    if (level === last && !article) node.setAttribute('aria-current', 'page');
    const item = entry(node, level === parent ? (middle + ' breadcrumb-parent').trim() : middle);
    return index ? [chevron(middle), item] : [item];
  });
  const middle = levels.slice(1, -1);
  if (middle.length) {
    // Shown instead of the middle levels when the bar is too narrow (fitCommand).
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.className = 'btn';
    summary.dataset.variant = 'ghost';
    summary.dataset.size = 'icon';
    summary.setAttribute('aria-label', t('Mostrar niveles ocultos'));
    summary.innerHTML = athenaIcon('ellipsis');
    const menu = document.createElement('div');
    menu.className = 'crumb-menu';
    menu.append(...middle.map(text));
    details.append(summary, menu);
    items.splice(1, 0, chevron('crumb-collapse'), entry(details, 'crumb-collapse'));
  }
  box.replaceChildren(...items);
  document.title = (article ? name : t(name)) + ' · Athena';
  queueMeasure();
}

// What reads a size waits for the next frame: the page is complete then, and the browser lays it out once, not once per read.
let measurePending = false;
function queueMeasure() {
  if (measurePending) return;
  measurePending = true;
  requestAnimationFrame(() => {
    measurePending = false;
    fitCommand();
    updatePageTreeCurrent();
    updateGuideTopicsLayout();
  });
}

function fitCommand() {
  const bar = document.querySelector('.top-bar');
  const box = document.querySelector('.reader-breadcrumb ol');
  if (!bar || !box) return;
  box.classList.remove('is-collapsed');
  box.classList.toggle('is-collapsed', bar.scrollWidth > bar.clientWidth + 1
    || [...box.querySelectorAll('li > a, li > span')].some((node) => node.scrollWidth > node.clientWidth + 1));
}

function updateSignInLinks() {
  document.querySelectorAll('a[href^="/accounts/login/"]').forEach((link) => {
    link.href = '/accounts/login/?next=' + encodeURIComponent('/' + location.hash);
  });
}

// Docsify focuses the target of a section link (#/downloads?id=download-<key>); the focus cue goes on its heading, not the whole list.
document.addEventListener('focusin', (event) => {
  const heading = event.target.matches?.('.download-section') && event.target.querySelector('h2');
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
});

document.addEventListener('click', async (event) => {
  if (event.target.closest('.skip-link')) {
    event.preventDefault();
    const main = document.querySelector('#page-content');
    // Docsify replaces the shell node, so focusability is set at use time.
    main.tabIndex = -1;
    main.focus({ preventScroll: true });
    main.scrollIntoView({ block: 'start' });
    return;
  }
  if (event.target.closest('[data-clear-filter]')) {
    const input = document.querySelector('#athena-search-input');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  }
  if (event.target.closest('#search-scope')) {
    searchScope = '';
    syncSearch();
    filterGuides();
    filterDownloads();
    filterLibrary();
    document.querySelector('#athena-search-input').focus();
  }
  document.querySelectorAll('.crumb-collapse > details[open]').forEach((menu) => { if (!menu.contains(event.target)) menu.open = false; });
  // A topic link changes the route (filterGuides filters to its tag); the phone box closes, like the inline page tree.
  const picker = event.target.closest('.guide-topic-picker a')?.closest('.guide-topic-picker');
  if (picker?.dataset.layout === 'box') picker.open = false;
  const moreMenu = event.target.closest('.guide-topic-more-menu a')?.closest('.guide-topic-more-menu');
  if (moreMenu) moreMenu.open = false;
  const pageTreeLink = event.target.closest('.page-tree a');
  if (pageTreeLink) {
    updatePageTreeLayout();
    if (pageTreeLink.closest('.page-tree').dataset.layout === 'inline') pageTreeLink.closest('details').open = false;
    // HTML article tree: scroll the reader and focus the heading; the Docsify route (location.hash) stays as it is.
    const entry = pageTreeItems.find(({ link }) => link === pageTreeLink);
    if (entry?.outline && !event.button && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      scrollReaderTo(entry.top());
      sendHtmlFrame('athena:focus', entry.outline);
    }
  }

  const codeButton = event.target.closest('button.code-copy');
  if (codeButton) {
    const pre = codeButton.closest('.code-block').querySelector('pre');
    copyWith(codeButton, async () => (pre.querySelector('code') || pre).textContent, 'Copiar', 'Código copiado');
    return;
  }
  const permalinkButton = event.target.closest('button.permalink-copy');
  if (permalinkButton) {
    copyWith(permalinkButton, async () => permalinkButton.parentElement.querySelector('a').href, 'Copiar enlace', 'Enlace copiado');
    return;
  }
  const linkButton = event.target.closest('button.copy-link');
  if (linkButton) {
    // /s/<slug> exists for every article: it shows a link preview or redirects to the reader, and reveals nothing else.
    copyWith(linkButton, async () => location.origin + '/s/' + getRouteState().path.replace(/^\/content\//, ''), 'Copiar enlace', 'Enlace copiado');
    return;
  }
  const copyButton = event.target.closest('button.copy-page');
  if (!copyButton) return;
  copyWith(copyButton, async () => {
    const route = getRouteState().path;
    // An HTML article copies its saved HTML source, not the reader's marker.
    const source = document.querySelector('.markdown-section .html-article-frame')?.dataset.source;
    const response = await fetch(source || (route.endsWith('.md') ? route : route + '.md'));
    if (!response.ok) throw new Error('Article request failed: ' + response.status);
    return source ? await response.text() : (await response.text()).replace(/\n*<div class="article-tools">.*<\/div>\n?$/, '\n').replace(/\n*<span class="article-context"[^>]*><\/span>\n?/, '\n').replace(/\n*<p class="article-access">[^<]*<\/p>\n?/, '\n');
  }, 'Copiar página', 'Página copiada');
});

// One copy flow for page, link and code: the button shows "Copiado" and a check icon for 2 s; #copy-status announces it.
async function copyWith(button, getText, idle, done) {
  const label = button.querySelector('span:not(.copy-page__short)');
  const status = document.querySelector('#copy-status');
  if (button.classList.contains('copied')) return;
  const name = button.getAttribute('aria-label');
  const drawIcon = (html) => { const icon = button.querySelector('.icon'); if (icon) icon.outerHTML = html; };
  const idleIcon = button.querySelector('.icon')?.outerHTML;
  try {
    await navigator.clipboard.writeText(await getText());
    button.classList.add('copied');
    drawIcon(athenaIcon('check'));
    label.textContent = t('Copiado');
    // The accessible name keeps the visible word in it while the label says "Copiado".
    if (name) button.setAttribute('aria-label', t(done));
    if (status) status.textContent = t(done);
    setTimeout(() => {
      if (!button.isConnected) return;
      button.classList.remove('copied');
      drawIcon(idleIcon);
      label.textContent = t(idle);
      if (name) button.setAttribute('aria-label', name);
      if (status?.textContent === t(done)) status.textContent = '';
    }, 2000);
  } catch {
    label.textContent = t('No se pudo copiar');
    if (status) status.textContent = t('No se pudo copiar');
  }
}

document.addEventListener('submit', (event) => {
  if (!event.target.matches('#athena-search')) return;
  event.preventDefault();
  const query = event.target.querySelector('#athena-search-input').value;
  if (!query.trim()) return;
  const { path } = getRouteState();
  const type = path === '/search' ? document.querySelector('#athena-search-type')?.value || '' : searchScope;
  if (path === '/search') {
    replaceSearchUrl(query, type);
    renderSearchPage();
  } else {
    location.hash = buildSearchHash(query, type);
  }
});

document.addEventListener('input', (event) => {
  if (!event.target.matches('#athena-search-input')) return;
  filterGuides();
  filterDownloads();
  filterLibrary();
  updateSearchHint();
  if (getRouteState().path === '/search') {
    const type = document.querySelector('#athena-search-type')?.value || '';
    replaceSearchUrl(event.target.value, type);
    renderSearchPage();
  }
});

// Outside /search typing never leaves the page: Enter opens search, and the field says so while it has text. A page-scope
// chip filters the page as the reader types, so it needs no hint.
function updateSearchHint() {
  const hint = document.querySelector('#search-hint');
  const input = document.querySelector('#athena-search-input');
  if (!hint || !input) return;
  hint.hidden = Boolean(searchScope) || getRouteState().path === '/search' || !input.value.trim();
  // Screen readers hear the hint with the field only while it shows.
  if (hint.hidden) input.removeAttribute('aria-describedby');
  else input.setAttribute('aria-describedby', 'search-hint');
}

document.addEventListener('change', (event) => {
  if (event.target.matches('#athena-search-type')) {
    const query = document.querySelector('#athena-search-input')?.value || '';
    replaceSearchUrl(query, event.target.value);
    renderSearchPage();
  }
});

document.addEventListener('keydown', (event) => {
  const input = document.querySelector('#athena-search-input');
  if (!input) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    focusSearch();
  } else if (event.key === 'Escape') {
    document.querySelectorAll('.crumb-collapse > details[open]').forEach((menu) => { menu.open = false; });
    if (event.target !== input) return;
    event.preventDefault();
    if (input.value) {
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else input.blur();
  }
});

window.athenaSyncView = syncView;
syncView();
document.addEventListener('suite:theme', () => {
  sendHtmlFrame('athena:theme', document.documentElement.dataset.theme);
  syncViewerTheme();
});
document.addEventListener('suite:lang', () => {
  sendHtmlFrame('athena:lang', currentLang());
  syncView();
  document.querySelectorAll('.table-sort').forEach((button) => setSortName(button, button.closest('th').getAttribute('aria-sort') === 'ascending'));
  document.querySelectorAll('.figure-zoom').forEach((button) => setZoomName(button.firstElementChild, button.querySelector('img').alt));
  // The translator leaves article bodies alone, so the code buttons relabel themselves.
  document.querySelectorAll('.code-copy:not(.copied)').forEach((button) => {
    button.setAttribute('aria-label', codeCopyName(button));
    button.querySelector('span').textContent = t('Copiar');
  });
});
window.addEventListener('load', syncView);
window.addEventListener('hashchange', syncView);
window.addEventListener('scroll', updatePageTreeCurrent, { passive: true });
window.addEventListener('scroll', queueHtmlViewport, { passive: true });
window.addEventListener('resize', queueHtmlViewport);
window.addEventListener('message', handleHtmlFrameMessage);
const reader = document.querySelector('#page-content');
if (reader) new ResizeObserver(() => { updatePageTreeLayout(); placeArticleHead(); updateGuideTopicsLayout(); }).observe(reader);

const commandBar = document.querySelector('.top-bar');
if (commandBar) {
  new ResizeObserver(fitCommand).observe(commandBar);
  document.fonts.ready.then(fitCommand);
}
