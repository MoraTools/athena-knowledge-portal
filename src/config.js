window.$docsify = {
  name: 'ATHENA',
  homepage: 'README.md',
  // The portal rail (src/assets/rail.js, src/app.js) replaces Docsify's sidebar.
  loadSidebar: false,
  hideSidebar: true,
  skipLink: false,
  auto2top: true,
  relativePath: true,
  maxLevel: 3,
  subMaxLevel: 0,
  executeScript: false,
  noEmoji: true,
  notFoundPage: '/not-found.md',
  noCompileLinks: ['/(?:pdf|downloads|article-images)/.*', '/content/[^?#]+\\.pdf(?:[?#].*)?'],
  markdown: {
    renderer: {
      link(token) {
        let href = token.href.replace(/^\/?#(?=\/)/, '');
        // Docsify otherwise adds a second '?' when a reader link has both query and fragment.
        if (href.includes('?') && href.indexOf('#') > 0
          && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/(?:pdf|downloads|article-images)\/|\/content\/[^?#]+\.pdf(?:[?#]|$))/i.test(href)) {
          href = href.replace('#', '&id=');
        }
        return this.origin.link.call(this, { ...token, href });
      },
      heading(token) {
        // Docsify wraps each heading in a link to itself, one tab stop per heading; keep the heading and its id only.
        return this.origin.heading.call(this, token)
          .replace(/^(<h\d[^>]*>)<a [^>]*class="anchor"[^>]*><span>([\s\S]*)<\/span><\/a>(<\/h\d>)/, '$1$2$3');
      },
      image(token) {
        // Docsify treats a leading slash as relative to the article directory.
        const href = token.href.startsWith('/article-images/') ? new URL(token.href, location.origin).href : token.href;
        return this.origin.image({ ...token, href });
      }
    }
  },
  plugins: [
    function copyArticle(hook, vm) {
      hook.afterEach((html) => {
        if (!vm.route.path.startsWith('/content/') || html.includes('class="unavailable-page"')) return html;
        // data-icon: app.js puts the icon in after DOMPurify, which removes <use>.
        return `<div class="article-actions page-actions"><button class="btn copy-page" data-variant="outline" data-icon="copy" type="button"><span>Copiar página</span></button><button class="btn copy-page copy-link" data-variant="outline" data-icon="link" type="button"><span>Copiar enlace</span></button></div>${html}`;
      });
      hook.doneEach(() => { window.athenaSyncView?.(); window.AthenaI18n?.translate(); });
    },
    function sanitizeArticle(hook) {
      hook.afterEach((html) => DOMPurify.sanitize(html, {
        ADD_TAGS: ['input', 'select', 'option', 'label'],
        FORBID_TAGS: ['style', 'iframe', 'script', 'object', 'embed'],
        // Article videos never start on their own (DOMPurify allows video, source and their other attributes).
        FORBID_ATTR: ['style', 'autoplay']
      }));
    }
  ]
};
