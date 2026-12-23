# Athena design system

## Scope

The reader, the account pages and the Django admin use the suite theme A, One gold, in a light and a dark theme, with the interface in Spanish (default) and English. In the admin, Athena's own strings switch language; Django's built-in strings stay Spanish.
Mi cuenta is a reader page (`/#/account`, served as `/account.md`); the password pages use the same rail and widths. Only sign-in is a standalone centred page. Administration keeps Django's native forms and lists, restyled by one control system in `server/athena/static/athena/admin.css`; the user directory (`admin/auth/user/`) uses a semantic roster table and inspector on the same tokens.
Every signed-in page has the shell of the UI kit: the side navigation and a top bar with the breadcrumb and the two toggles at the far right. Sign-in and admin sign-in show the toggles at the top right of the window.
The directory starts with its own Usuarios task heading and omits breadcrumbs and the duplicate global title.

## UI kit

The interface uses the UI kit in `src/ui-kit` (an unchanged copy of its `dist/`; `SHA256SUMS` is checked by a test). `server/athena/ui_files.py` serves it at `/ui/<hash>/`, where the hash covers every served file, so browsers keep the files for a year and a new byte gives a new address.
Every page loads its stylesheets in this order: `django.css` (admin pages only: Django's own admin CSS, built by the server in the cascade layer `django`), `ui-kit/ui-kit.css`, `athena.css`. Athena's own rules are in `src/athena.css`, without a layer and only with the kit's variables. Do not copy or correct a rule of the kit there.
In a template, `{% load ui %}` gives `{% ui 'athena.css' %}` (address), `{% icon 'search' %}` and `{% crumb label url %}`. In a script, `athenaIcon('search')` gives the same icon HTML.

## Tokens

These older tokens stay for HTML articles and the PDF export. Reader, account and admin pages do not load them.

`src/assets/suite-tokens.css` holds the suite A tokens, the same names and values as the theme kit, on `:root[data-theme="dark"]` and `:root[data-theme="light"]`, with a `prefers-color-scheme` fallback when no `data-theme` is set. Colour literals exist only in these token blocks.

| Role | Tokens |
| --- | --- |
| Grounds | `--rail`, `--bg`, `--surface`, `--surface-raised`, `--surface-strong`, `--field-bg` |
| Lines | `--border`, `--border-strong` |
| Text | `--text`, `--text-muted`, `--text-subtle` |
| Gold | `--accent` (fills), `--accent-hover`, `--accent-edge`, `--accent-text` (gold text and links), `--on-accent` (text on gold), `--focus` |
| States | `--ok`, `--warn`, `--crit`, `--crit-text`, `--info` |
| Statue | `--seal-athena-gain`, `--seal-filter`, `--seal-blend` (light: `brightness(1.25) invert(1)`, multiply) |

Reader aliases (`--surface-2`, `--muted`, `--quiet`, `--line`, `--line-strong`, `--accent-soft`) map onto these tokens for older rules and the shared rail. Gold text always uses `--accent-text`; `--accent` is for fills and rules. Flat surfaces with 1px borders and 4px corners; no shadows at rest.

## Spacing

One scale, defined in `src/assets/suite-tokens.css` and used by the reader and the admin. Use a step, not a new number.

| Token | Value | Use |
| --- | --- | --- |
| `--space-1` | `8px` | Label to control, meta line to title, heading 3 bottom margin |
| `--space-2` | `16px` | Gaps in card lists and grids, H1 and H2 bottom margins, mobile side padding, admin form-row vertical padding |
| `--space-3` | `24px` | Card and panel padding, fieldset inset, submit rows, account column side padding, reader page padding |
| `--space-4` | `32px` | Section gaps, H2 and H3 top margins, admin page padding, Actualizaciones card padding and post gap |
| `--space-5` | `48px` | Reader page bottom padding, hero bottom margin |

A card's padding is the only space at its edges: its first child has no top margin and its last child no bottom margin.
A list of cards gets its gap from the grid, never from card margins. The last block of a page has no bottom margin.

## Type

Fonts are local woff2 files with their OFL 1.1 notices in `src/fonts/LICENSE.md`.

| Role | Font | Use |
| --- | --- | --- |
| Interface | Inter 4.001 | Body, controls, rail items, cards, h3 (18px/24px 650) |
| Display | Cormorant 4.000 | The wordmark (22px, uppercase by style), the home heading, page and article h1 (40px/46px) and h2 (30px/36px), the command-bar title (26px). Never below 22px. |
| Mono | `Consolas, "Cascadia Mono", ui-monospace, "SF Mono", Menlo, "DejaVu Sans Mono", monospace` | Code, labels (11px uppercase 0.06em 600), chips and tags (10px uppercase 0.04em) |

Article prose is 17px/1.65 with a 70ch measure. An HTML article's frame fills the content width up to `--content-max`, without a border, under the article h1; the article sets its own measure. Buttons are Inter 13px 600 in sentence case.

Admin body text is Inter 14px/1.5, inputs and table cells 13px; help text is 12px in subtle text. Admin page titles (the Django `h1`, Usuarios, the directory inspector heading, the editor's details dialog) use Cormorant 26px/32px; the editor's title field and preview headings use the reader sizes. The admin sign-in header shows ATHENA in the wordmark voice and "Administración" in the label voice.
Admin labels, fieldset and table headers, breadcrumbs and panel heads use the label voice (mono 11px uppercase 0.06em 600); pills are the kit chip (mono 10px uppercase 0.04em); dates and counts use mono 13px with tabular figures.

## Layout

One width rule for the reader, the account pages and the admin: `--content-max` is 1320px (reader and admin `:root`).
Content starts at the left content edge beside the portal rail and fills the space up to `--content-max`. Above a 1600px viewport it is centred in the space beside the rail, which stays fixed on the left.
The reader reserves the rail width once on `div#main`. Docsify's `.content` stays in normal flow without its theme's sidebar offset or transform. `div#main` is the named `reader` container, so component layouts use the width that remains beside the rail.
Prose, cards, timelines, grids, tables and the downloads catalog all fill the content width; only `--content-max` (1320px, centred above 1600px) bounds them.
`.library-grid` uses `repeat(auto-fill, minmax(min(100%, 320px), 1fr))`, so cards fill available columns and fit containers narrower than 320px.
No page scrolls horizontally from 320px to 2560px; a table that is too wide scrolls inside its own container. Long titles, tags, and filenames wrap. Grid children can shrink within their column.
Reader tables use `--surface` rows, `--surface-raised` headers in Inter 14px/1.3 weight 600 (the PDF export uses the same), and 1px `--border` rules below cells. Cells align at the top with 8px vertical and 12px side padding.
Inline code up to 24 characters stays on one line. Longer inline code breaks after "/" first, and anywhere only inside a segment longer than the line. The PDF export uses the same rule and the same 24. Callouts and blockquotes are surface panels with a 1px border.
In sortable reader tables, a column with body text longer than 60 characters has a 32ch minimum width. Long descriptions wrap inside the table's local scroll area; short tables keep their natural widths.
`.markdown-section` pads `--space-3 --space-3 --space-5`; at 768px and below `--space-3 --space-2 --space-4`.
When the available reader container is at least 900px wide, article headings appear in a 216px sticky right-hand page tree. The article and tree share one grid and the page gutters. Below that width, the same native details tree appears above the article and starts closed. Its toggle stays available in both layouts. A width change restores the default only when the tree changes between the side and inline layouts; reader choices stay within the same layout.
HTML articles get the same tree, drawn by the reader (not inside the frame), so it stays sticky at 76px without lag: the article title, then the document's `h2[id]` and `h3[id]` headings that the bridge reports (`athena:outline`), as levels 2 and 3. The current link uses the frame position plus each heading's top, with the Markdown rule. A click scrolls the reader and focuses the heading in the frame. No headings, no tree and no empty column.
At reader widths of 900px and below, the home hero and account panels stack. At 600px and below, portal cards, search results, filter controls, and catalog entries use one column. The feed keeps each date above its post at this width, so the date column does not reduce the reading space.
Guías shows one live count and no in-page search field: "n guías" ("n herramientas") without a filter, "n resultados" only with a filter. Descargas keeps its section select and one live file count; its text filter comes from the command-bar field.
Every list row and card (home, Guías, Herramientas, Actualizaciones, search results) has one order: title, summary, the chip row, the place links, then the meta line. Titles and summaries are at most 75ch wide.
The chip row starts with the status chip, then the tag chips. The place links ("Sitio oficial", "Ver en Descargas", "Abrir PDF original") are one wrapping row (`.card-links`, gap `--space-3`) of gold text links, never bordered buttons.
The meta line is the list meta voice: mono 13px/1.5 in `--text-muted` with tabular figures, its parts separated by "·" (kind, author, "Actualizado <fecha>"). Search results show the kind there and use the Guías row surface, padding and divider. On Guías at reader widths above 600px, the chips and the meta line share one wrapping row.
Actualizaciones cards pad `--space-2` `--space-3`, with an 18px/24px title (Inter 650) and a 16px/1.5 summary. In the date-column layout, the badge is centred on the first line of the title.

Mi cuenta shows the username, a role and last-session line in the list meta voice, then Sesión and Mis claves de API side by side (1:2) above a 900px reader width and stacked below. It has no Administración row (the rail has every admin item). The key card keeps its create action, "Nueva clave de API"; "API para agentes" is one text link.
The password pages pad like `.markdown-section`; their form is at most 40rem wide.
Sign-in uses a centred 650px column padded `--space-4 --space-3`; headings leave `--space-2` below.
Inputs and buttons are 32px high with a 4px radius.

Admin pages use the named `admin-page` container, which measures the width beside the rail. They pad `--space-4` (`--space-3` at 1024px and below; `--space-2` sides at 767px and below); fieldsets and form rows inset `--space-3`; table cells use the kit's 8px vertical and 12px side padding, also in the row-control column.
`#content` follows the width rule. Change forms use the full width: aligned textareas fill the row beside the 180px label column.
When the changelist area is narrower than 1200px (a container query, so the rail's width counts), the filter moves under the table with its groups side by side.
Admin forms retain Django's responsive layout. Flex rows wrap and child containers use zero minimum width. At an available admin width of 1000px and below, recent actions stack below the dashboard. For superusers and `view_downloadevent` holders, Última actividad mixes download lines in the article event shape (line 1: the file title, a link to its admin row; line 2: "<usuario> descargó · <tiempo>" in the meta voice; no file name) with the admin log in time order, 15 items in total, and ends with the link **Ver todas las descargas**. Descargas registradas is a read-only changelist with no row links, no controls column and no bulk bar; its rail icon is a download arrow above two lines. Object tools move below the title at 900px and below; aligned labels stack above their fields at 720px and below.
At 767px and below, `body .aligned .form-row > div` uses `width: 100%; max-width: 100%`.
Preserve this override; Django's default viewport-based width can extend beyond the available space when scrollbars are present.
Admin form controls are 32px high (44px at 760px and below and for a coarse pointer).
The article editor shows Markdown and its preview side by side above an available 900px width. At 900px and below, its existing Markdown and preview tabs select the pane. A **Markdown | HTML** segmented switch (native radios, accent fill on the selected format) sits in the source pane header; for HTML the pane title and tab read HTML, and the preview is the reader's sandboxed frame, loaded by a POST to `/article-html-preview/`, inside the existing preview padding. Toolbar, pane, and dialog headers wrap; read-only values, errors, and filenames wrap within the form.
API key creation fills the content width and its actions wrap. Standalone sign-in aligns the wordmark and form within the same 650px column.
The directory keeps the 1320px cap and full 256px rail. Its wide grid divides the roster and inspector 1.55:1, with a 360px minimum inspector width. At a content-container width of 1140px and below, the two sections stack.
The roster table has a 620px minimum width and scrolls inside its own container. A scroll cue appears only when the roster interior is below 620px wide.
Roster cells have no vertical padding. Username and header links have a 40px minimum height (44px for a coarse pointer), so one-line rows measure 41px on desktop. Keep the thin row rules, existing text size, pills, status marks, selection, and focus outlines.

## Navigation

The reader, the account pages and the admin share one side navigation: markup in `server/athena/templates/shell/navigation.html`, styles in the Shell section of `src/athena.css` above the kit's `.sidebar.app-navigation`, behavior in `src/assets/rail.js`. In the reader the element is a `div`, because Docsify deletes `aside.sidebar`.
Its links come from `sidebar_markdown()`: groups Biblioteca, Participar, Cuenta (Mi cuenta, `/#/account`), and Administración (staff only). Staff see the same Administración items on reader pages and in the admin, in one order of use: Artículos, Archivos de descarga, Descargas registradas, Claves de API, then Usuarios and the other apps. On `/accounts/` pages Mi cuenta is current.
The navigation starts with the Athena mark and name above KNOWLEDGE PORTAL. Admin sign-in keeps the ATHENA link and the "Administración" label.
The rail provides site navigation and API para agentes. Mi cuenta keeps Cambiar contraseña and Cerrar sesión; logout uses a CSRF-protected POST form.
Items, groups and the current item have the look of the kit.

| State | Rail | Behavior |
| --- | --- | --- |
| Expanded | 256px (200-420px) | Group labels, icons and labels. Labels ellipsize when the rail is narrow. |
| Compact | 49px | Icons only. Thin rules separate the groups. A tooltip names the item on hover or focus. The name shrinks to its mark. |
| Hidden | 0 | The navigation slides away. The button in the top bar hides it and brings it back, on every page. |

The control at the bottom of the rail switches Contraer and Expandir; its chevron turns. Keys: `]` toggles compact, `[` toggles hidden; both are ignored inside form fields.
The navigation moves with the transition of the kit; reduced motion removes it.
The state is kept in `localStorage` (`athena.rail`), so the choice carries between the reader and the admin.
On wide screens the expanded rail has a resize handle on its right edge: an 8px `col-resize` hit area that shows a 2px gold line on hover and while dragging (the focus colour on keyboard focus). Dragging changes `--rail-drag` live, so the page beside it follows; transitions and text selection are off while dragging. The width is 200px to 420px and at most 40% of the window; it is kept in `localStorage` (`athena.rail.width`) and applied in the head with the state. The handle is a focusable `separator` ("Ajustar el ancho de la navegación"): Left and Right change the width by 16px (Shift: 64px), Home and End go to the limits, Enter or a double-click resets 256px. Dragging to the minimum does not switch to compact. Compact, hidden and the narrow drawer have no handle; the drawer keeps 256px.
At 1024px and below the rail is an overlay drawer that starts closed and is never stored: the button in the top bar opens it, the page beside it is inert, and Escape, a followed link, or a tap outside closes it.
If `rail.js` does not run, the navigation stays visible: beside the page on wide screens, above it at 1024px and below.

## Command bar and preferences

The reader has the sticky top bar of the kit: the navigation button, the breadcrumb, the only search field (420px, shrinking to 200px before middle breadcrumb levels collapse into a menu), the access label on the home, then two icon toggles at the far right. The page or article h1 is the only title. Below 768px, row 1 has the button, the parent link and the toggles; row 2 has the full-width field. Controls are 44px there. Ctrl/Cmd+K focuses and selects the field; Escape clears it, then leaves it. Guías and Descargas show a removable page-scope chip; with it, typing filters the page live and Enter opens search with that type. Without it, outside the search page, the search of all Athena runs only on Enter: while the field has text, the chip place shows "Enter para buscar" (`#search-hint`, linked by `aria-describedby` only while it shows). The search page updates while typing. The chip slot keeps one width on every page, so the field keeps one x position. The field has `enterkeyhint="search"`. Account pages and sign-in show the same toggles at the top right.
The language toggle uses the Lucide languages icon; the theme toggle shows a sun in dark and a moon in light. Labels follow the current language.
`src/assets/boot.js` runs blocking in `<head>` before the stylesheets and sets `data-theme` and `lang` from `suite.athena.theme` and `suite.athena.lang`, else from the browser (default language Spanish). A toggle back to the browser value removes the key; with no key, system changes apply live. While English loads, the body stays hidden until the first translation pass (1.5 s fallback).
`src/assets/suite-i18n.js` translates interface text by its exact Spanish source after each Docsify render; article prose under `/content/` stays Spanish. Dates in `time[datetime]` use `Intl` in the current language. Theme changes animate colours for 160ms, none under reduced motion.

## Controls and states

Use native inputs, selects, date and calendar controls, file uploads, and Django validation messages.
The article Markdown textarea supports pasted PNG/JPEG/WebP images and a secondary **Insertar imagen** button below the field. In an HTML article it inserts an `<img>` tag. The button also takes an MP4 and inserts `<video controls preload="metadata">` in both formats; the reader shows it as a block at the full content width with `--radius` corners and the browser's native controls.
Keep its native text behavior. Image insertion preserves selected text; progress and upload errors appear beside the button with a live status.
Save controls stay disabled during upload. The helper wraps below the textarea on narrow screens and uses the existing control and spacing tokens.
**Detalles → Publicación → Imagen para compartir** shows the saved or chosen image at the 1.91:1 crop that chat apps use (at most 360px wide, `object-fit: cover`, 1px `--border`, `--radius`), then **Elegir imagen** (or **Cambiar imagen**) and **Quitar imagen** as secondary buttons and a live status in 12px subtle text (`--crit-text` for errors). With a saved share image, a top-bordered **Enlace para compartir** block follows: a read-only URL field in the mono 13px voice and a secondary **Copiar enlace** button (shown only with the clipboard API), which wrap on narrow screens. Its help line says when a draft or restricted article shows no preview.
The Detalles dialog has a header × ("Cerrar") and a footer "Cancelar" beside "Aplicar". Aplicar keeps the changes; ×, Cancelar and Esc put back the values the dialog had when it opened. Guardar in the editor bar is the only save. The bar state chips are one button ("Estado y acceso: …") that opens Detalles on the Publicación tab with focus on Publicado. In Detalles, a "Tema (sección en Guías)" select above Etiquetas lists the existing topics and "Otro tema…" (a text field); Etiquetas shows the other tags only. A Versión article shows one read-only line naming its Descargas file, or that no file has its title.
Keep visible labels, skip links, focus outlines, and reduced-motion support.
Focus outlines are 2px `--focus` with a 2px offset everywhere, the admin included. Where a focused element sits at a column edge (the Descargas section h2, the Detalles tabs), it gets `--space-1` inline padding with an equal negative inline margin, so the text keeps its edge and the ring has space; the Descargas h2 ring sits inside it (-2px offset).
Most reader surfaces are square. Reader and account controls are 32px high (44px for a coarse pointer), 4px radius, 1px `--border-strong` border. Admin controls follow the same rule.
Primary buttons (default submit, Añadir, Guardar) are `--accent` with `--on-accent` text and an `--accent-edge` border; hover is `--accent-hover`. Secondary buttons (other submits, Historial and the other object tools, Buscar, Cancelar) are `--surface` with `--text` and a `--border-strong` border; hover raises the fill. Danger buttons (Eliminar) have a `--crit` border, `--crit-text` and a 10% `--crit` fill. Disabled controls are 50% opacity.
Changelists end with an unlabeled controls column of 28px square icon links (44px for a coarse pointer; Ver or Descargar, Editar, Eliminar) in the secondary style, Eliminar in the danger colors; `title` and `aria-label` name each one. The column stays pinned to the right edge when the table scrolls. Eliminar opens Django's confirmation page. Django header sorting stays native; its cues are drawn chevrons (one gold chevron for the direction of a sorted column, after the label with Django's priority number), and the priority 1 sorted column has `aria-sort` ("none" on the other sortable columns). Each list has one create button in its title row: plus icon and label, gold where it is the view's one primary, outline where the view has another gold primary.
Django's action select is hidden. Checking rows shows a sticky bar above the table (count, Eliminar seleccionados, Cancelar; 28px buttons) that runs `delete_selected` through the hidden action form, so the confirmation page still protects it (`static/athena/admin-list.js`).
Selects use the kit's drawn chevron in muted text; checkboxes and radios are 16px with the gold accent. Changelist booleans render as chips (gold for true, dashed subtle for false), never icons.
Admin colours come only from the suite tokens: `admin.css` maps Django's own variables (`--body-bg`, `--primary`, `--link-fg` and the rest) onto them in one block, so Django's widgets follow both themes, and adds only tints built with `color-mix()`. `admin/base_site.html` loads `boot.js` and the tokens in Django's `dark-mode-vars` block (the first head block; only Django's `base.css` link precedes it), which also drops Django's `theme.js` and `dark_mode.css`. The directory and editor stylesheets consume the tokens and define none. The shared rail stylesheet defines only its own sizes and timing (`--rail-*`) and reads the suite tokens, so the rail looks the same in the reader and the admin.

The image viewer (HTML articles, through the bridge's `window.athena.openImages`) is a native `<dialog>` opened with `showModal`, so the rail, the command bar and the article are inert under it. It fills the window: a top bar (counter `n / N` in mono 13px with tabular figures, **Tamaño real** as an `aria-pressed` toggle with the accent fill when on, **Abrir imagen original**, and a square close button), the image on an opaque, always-dark scrim (`--rail` of the dark tokens, in both themes), and the caption as text under it. The bar and the caption follow the reader theme. Fit mode shows the whole image with 12px margins and never crops; real size shows it at 100% in a scrolling stage with drag panning, and keeps the double-clicked point in place. Previous and next are 48px square buttons beside the image; at 760px and below they move to the caption row, every target is 44px, and the bar buttons show icons only (their labels stay for assistive technology). Arrow keys, a touch swipe, Escape, a click on the scrim, and double-click or double-tap work as in the README. Focus starts on the close button and returns to the article frame. Markdown images do not use the viewer.

Ordinary reader tables, including account API keys, API reference tables, and simple article tables, receive native header buttons after rendering. Buttons have a 40px minimum height (44px for a coarse pointer), drawn direction indicators, and `aria-sort`. The initial author or server order stays until a header is selected; each header alternates ascending and descending order. Text sorting uses numeric-aware Spanish comparison. Explicit ISO values or `time[datetime]` provide date order; account expiry cells carry ISO values. Sorting moves the existing rows and keeps links, forms, and the footer. Setup runs once per table. Merged cells, multiple header rows, nested tables, presentation tables, interactive headers, and `data-sortable="false"` tables retain their existing behavior.

The directory roster has Usuario, Acceso, Estado, and Sesión columns. Actual accounts start in ascending username order. All four headers are native GET links that alternate ascending and descending order, with drawn direction indicators and `aria-sort`. Equal roles, statuses, and session dates keep stable username order; accounts with no session date stay last in both date orders. Username links select the inspector; the selected row has an `--accent-edge` outline and a gold tint. Role and active status stay separate. Sesión shows the actual `last_login` date and time, or `nunca`.
Search uses a native GET form and a live filter; both ignore case and accents. Usernames, full names, and email values are searchable. Full names also appear in username tooltips.
Native search, selection, new user navigation, and saving retain the submitted search and sort parameters. Header links retain the current selection; the live filter also updates their search query.
The inspector uses native role radios and an active checkbox. The administrator role shows Permisos de edición; hiding that area does not reset checked values. Native field and form errors stay visible, including edit-area errors.
When editing is permitted, one full-width gold Guardar button is the primary action. Manual password reset, API keys, and individual deletion use quieter links with 20px line icons and thin separators; the separators are horizontal on mobile. Native deletion confirmation and self/last-admin protections remain.
Email is disabled; an empty field shows `No disponible`. The short visible help is "Servicio de correo no configurado." The full existing reason remains in the tooltip and accessible help. Existing email values stay; new email values are not saved.

## Boundaries

Spanish is the source and default interface language; English comes from `suite-i18n.js`. Keep the Athena wordmark, the suite fonts above, and the current article routes.
Use only the two suite A themes; do not add preview variants or a custom form framework. Keep editor content inside its mobile container.

## Public access states

The reader and rail use the same design for visitors and signed-in users. Visitors see Biblioteca and Ingresar; protected downloads, account controls, and admin controls appear only with the existing permissions.
A muted inline notice identifies the public library and provides an Ingresar link. Empty sections use plain text; unavailable articles use the generic “Artículo no disponible” view without disclosing private metadata.
The article editor separates Estado (Borrador/Publicado) from Acceso (Público/Con cuenta/Usuarios seleccionados). The native access select explains that access includes images and PDF files; for Usuarios seleccionados the Django user picker (filter_horizontal) shows below it. The article list uses the existing text pills; a restricted article shows a neutral "Restringido (n)" pill. In the reader, a restricted article has one muted 14px line under the title: "Acceso restringido: N usuarios."
