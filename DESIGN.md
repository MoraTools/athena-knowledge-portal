# Athena design system

## Scope

The reader, the account pages and the Django admin have one look: the UI kit of the suite, in a light and a dark theme, with the interface in Spanish (default) and English. In the admin, Athena's own strings switch language; Django's built-in strings stay Spanish.
Mi cuenta is a reader page (`/#/account`, served as `/account.md`); the password pages use the same navigation and widths. Only sign-in is a standalone centred page.
Every signed-in page has the shell of the kit: the side navigation and a top bar with the breadcrumb and the two toggles at the far right. Sign-in and admin sign-in show the toggles at the top right of the window.
This file names what is special to Athena. Sizes, colors, spacing and states of a button, field, badge, table, card, dialog or menu are the kit's: read its own guide, and do not write them here.

## UI kit

The interface uses the UI kit in `src/ui-kit` (an unchanged copy of its `dist/`; `SHA256SUMS` is checked by a test). `server/athena/ui_files.py` serves it at `/ui/<hash>/`, where the hash covers every served file, so browsers keep the files for a year and a new byte gives a new address.
Every page loads its stylesheets in this order: `django.css` (admin pages only: Django's own admin CSS, built by the server in the cascade layer `django`), `ui-kit/ui-kit.css`, `athena.css`. Athena's own rules are in `src/athena.css`, without a layer and only with the kit's variables. Do not copy or correct a rule of the kit there.
In a template, `{% load ui %}` gives `{% ui 'athena.css' %}` (address), `{% icon 'search' %}` and `{% crumb label url %}`. In a script, `athenaIcon('copy')` gives the same icon HTML. Markdown templates write `data-icon="copy"` on the element, and `app.js` draws the icon. Both take the names in `SCRIPT_ICONS` (`server/athena/templatetags/ui.py`), and a test compares that list with the code.
Icons are drawn in the page. Do not use `<use>` with `icons.svg`: the browser reads the whole file before the first paint and keeps a copy per icon.
Docsify renders without classes for the kit, so `app.js` adds them after each render (`markKitElements`, `buildTableSorting`, `buildCodeCopy`); the editor preview adds the same ones. The text of an article needs only the class `reading-text` in a container named `page`.

## Older tokens

`src/assets/suite-tokens.css` stays for HTML articles and the PDF export, which use its colors, spacing steps and fonts. It has the colors of the kit under older names; a test compares the values. Reader, account and admin pages do not load it.

## Type

Fonts are local woff2 files with their OFL 1.1 notices in `src/ui-kit/fonts/LICENSE.md` (`src/fonts` holds the same files for HTML articles and the PDF export).
Inter is the interface and the text. Cormorant is for the page title, the h2 of an article, the title field of the editor and the home heading, never below 22px. `Consolas, "Cascadia Mono", monospace` is for code only: a page without code loads no code font.
Article text is 17px with a measure of 70ch (`--measure`). Its h1 is 40px (32px on a phone, 28px at 320px), h2 30px, h3 18px, h4 20px.
Dates and counts have tabular figures.

## Layout

The page fills the width beside the navigation; an article and its page tree are at most 1320px wide and centred. Text lines of lists and cards are at most 75ch.
No page scrolls sideways from 320px to 2560px; a table that is too wide scrolls inside its own container. Long titles, tags and file names wrap.
Late parts have their place reserved (the facts line under an article title, the page tree of an HTML article, the count of the search results, the save state of the editor), so nothing moves when they arrive.
Page parts react to the width of their container `page` (or `work-area` in the editor), not of the window, so the navigation counts.

## Navigation

The reader, the account pages and the admin share one side navigation: markup in `server/athena/templates/shell/navigation.html`, styles in the Shell section of `src/athena.css` above the kit's `.sidebar.app-navigation`, behavior in `src/assets/rail.js`. The element is a `div`: the `nav` inside it is the landmark, and Docsify deletes `aside.sidebar`.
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
On wide screens the expanded rail has a resize handle on its right edge: an 8px `col-resize` hit area that shows a quiet 2px line on hover and while dragging (the focus color on keyboard focus). Dragging changes `--rail-drag` live, so the page beside it follows; transitions and text selection are off while dragging. The width is 200px to 420px and at most 40% of the window; it is kept in `localStorage` (`athena.rail.width`) and applied in the head with the state. The handle is a focusable `separator` ("Ajustar el ancho de la navegación"): Left and Right change the width by 16px (Shift: 64px), Home and End go to the limits, Enter or a double-click resets 256px. Dragging to the minimum does not switch to compact. Compact, hidden and the narrow drawer have no handle; the drawer keeps 256px.
At 1024px and below the rail is an overlay drawer that starts closed and is never stored: the button in the top bar opens it, the page beside it is inert, and Escape, a followed link, or a tap outside closes it.
If `rail.js` does not run, the navigation stays visible: beside the page on wide screens, above it at 1024px and below.

## Command bar and preferences

The reader has the sticky top bar of the kit: the navigation button, the breadcrumb, on the home the access label, the only search field (420px, shrinking to 200px before middle breadcrumb levels collapse into a menu), then two icon toggles at the far right. The label stands before the field, so the field has one place on every page. The page or article h1 is the only title. Below 768px, row 1 has the button, the link to the page above with its arrow, and the toggles; row 2 has the full-width field. Controls are 44px there. Ctrl/Cmd+K focuses and selects the field; Escape clears it, then leaves it. Guías and Descargas show a removable page-scope chip; with it, typing filters the page live and Enter opens search with that type. Without it, outside the search page, the search of all Athena runs only on Enter: while the field has text, the chip place shows "Enter para buscar" (`#search-hint`, linked by `aria-describedby` only while it shows). The search page updates while typing. The field has `enterkeyhint="search"`. Account pages and sign-in show the same toggles at the top right.
The language toggle uses the Lucide languages icon; the theme toggle shows a sun in dark and a moon in light. Labels follow the current language.
`src/assets/boot.js` runs blocking in `<head>` before the stylesheets and sets `data-theme` and `lang` from `suite.athena.theme` and `suite.athena.lang`, else from the browser (default language Spanish). A toggle back to the browser value removes the key; with no key, system changes apply live. While English loads, the body stays hidden until the first translation pass (1.5 s fallback).
`src/assets/suite-i18n.js` translates interface text by its exact Spanish source after each Docsify render; article prose under `/content/` stays Spanish. Dates in `time[datetime]` use `Intl` in the current language. A theme change applies at once, without a fade.

## Lists

Every list row and card (home, Guías, Herramientas, Actualizaciones, search results, Descargas) has one order: title, summary, tags, place links, then one 12px line of facts (kind, author, "Actualizado <fecha>"). In Actualizaciones the date stands only on the time line. The facts are separated by drawn dots; a row that wraps never starts with one. Guías shows only guides, so its rows leave out the kind.
Rows are the kit's `.item` in a `.card.table-panel.item-list.sliding-rows`, with one line between them. The hover color slides from row to row, as in a table.
The count of a list stands in the page header: "n guías" without a filter, "n resultados" only with one. Text filters come from the search field of the top bar.
Tags are badges that link to Guías or to the search. On touch screens two rows of tags are 24px apart, so their 44px touch areas do not overlap.
The place links ("Sitio oficial", "Ver en Descargas", "Abrir PDF original") are text links, never buttons.
The topics of Guías are small outline buttons; the current one has an edge and a 10% tint of the text color. On a phone they are one row that scrolls.
Actualizaciones is a time line of cards, by month. Mi cuenta has the account at the left (320px) and the API keys beside it; for a person without keys the wide column is the account.
Empty states use the kit's `.empty`, with the ways out as buttons.

## Article

The order is title, facts, topics, page tree (narrow pages only), actions, text. "Descargar PDF original" is the one gold action of an article with a PDF.
From 832px of page width (`52rem`) the page tree stands at the right (224px, sticky); below, it is a closed list above the actions. It is the rail of the kit: a plane marks the current heading and flies to the next one. A pressed heading keeps the plane while it is at the top, also when the next one is close below it. At the end of the page the plane stands at the pressed heading, else at the last one. A change of width restores the default only when the tree changes its place.
HTML articles get the same tree, drawn by the reader (not inside the frame): the `h2[id]` and `h3[id]` headings that the bridge reports (`athena:outline`). The current link uses the frame position plus the top of each heading. A click scrolls the reader and focuses the heading in the frame. No headings, no tree and no empty column. The frame has no border and fills the page width.
Quotes have a line at the left. Notices (`!>`, `?>`, `> [!NOTE]`) look like the kit's alert.
Inline code up to 24 characters stays on one line; longer code may break anywhere. The PDF export uses the same rule.
A Markdown image is a button that opens the viewer.
"Más en <tema>" shows up to three other guides of the first topic, then the link to all of them.
Printing hides the navigation, the top bar and the controls; tables and code wrap to the paper. Paper has the light colors, also from a dark screen, and a printed list shows all its columns.

Tables get the kit's container, a name for screen readers from the nearest heading, and sort buttons from four rows on. The first order stays until a header is chosen; each header alternates ascending and descending, with `aria-sort`. Text is compared in Spanish with numbers in order; ISO values or `time[datetime]` give the date order. Merged cells, several header rows, nested and presentation tables, and `data-sortable="false"` keep their behavior. A table wider than its container is a keyboard stop and shows a shadow at its right edge until the reader reaches the end. A column with long text has a minimum width (14ch or 30ch).

## Viewers

The image viewer is a native `<dialog>` opened with `showModal`. It fills the window: a bar (counter, **Tamaño real** as an `aria-pressed` toggle, **Abrir imagen original**, close), the image on a ground that is dark in both themes, and the caption. The bar and the caption follow the theme. Fit mode shows the whole image and never crops; real size shows it at 100% with drag panning and keeps the double-clicked point in place. Below 768px previous and next move to the caption row and the bar shows icons only. Arrow keys, a touch swipe, Escape, a click beside the image, and double-click or double-tap work as in the README. Focus starts on the close button and returns to the image or the article frame.
The PDF viewer uses the full width of the page.

## Admin

Lists and forms are Django's, written in the kit's elements by own templates in `server/athena/templates/admin/`. `athena` stands first in `INSTALLED_APPS`, because form widgets look for templates only in the apps. A test holds the checksum of each Django file that we rewrote (`app_list.html`, `change_list_results.html`): when a Django update changes one, compare the two.
Django's own CSS stays in the layer `django` for its widgets (the two-list picker, calendar, clock); the base layer of `athena.css` takes back what it does to plain elements.
Each list has one create button in the page header: gold where it is the one primary button of the view, outline where the view has another (Usuarios). The article list has native selects as filters and one **Filtrar** button; the other lists have menus of links (`<details name>`, one open at a time; `admin-menus.js` closes them with Escape or a click outside).
Rows end with icon links (Ver or Descargar, Editar, Eliminar), each with `title` and `aria-label`. They stay in view while the table scrolls sideways. Eliminar opens Django's confirmation page.
Django's action select is hidden. Checked rows show the bulk bar at the bottom of the window (count, Eliminar seleccionados, Cancelar), which runs `delete_selected` through the hidden form, so the confirmation page still protects it (`admin-list.js`). The panel uses `overflow: clip`, so the bar can stick.
States are badges; an exception that an editor looks for (Borrador, Restringido, Vencida, Vence pronto) has the warning color. A draft shows "Solo editores" and the access it gets when it is published.
The home of the admin shows Última actividad: the last 15 entries of the admin log and, for superusers and `view_downloadevent` holders, of the downloads, in time order. Descargas registradas is read-only.

The directory (`admin/auth/user/`) shows the users and beside them the form of the chosen one (360px; below it on narrow pages). The chosen row has a line in the text color at its left. Search is a GET form and a live filter; both ignore case and accents and look in user name, full name and email. Headers are GET links; users without a session date stay last in both orders. Search and order stay after a choice or a save.
The administrator role shows Permisos de edición; hiding that area does not reset its values. Its errors always show. Email is disabled: "Servicio de correo no configurado."; the reason is in the tooltip and the accessible help.

## Editor

The page has the height of the window: a toolbar (title, save state, state badges, Detalles, more actions, Guardar), Markdown and its live preview side by side, and the image tools below. Below 896px of page width two tabs choose the pane; on a phone the page scrolls. The editor starts with the compact navigation.
**Markdown | HTML** (native radios) chooses the format; for HTML the preview is the reader's sandboxed frame, loaded by a POST to `/article-html-preview/`.
The Markdown field keeps its native behavior. It takes pasted images; **Insertar imagen** also takes an MP4 and writes `<video controls preload="metadata">`. The selected text stays; progress and errors show beside the button. Guardar waits while an upload runs.
The state badges are one button that opens Detalles on Publicación. Detalles has Cancelar and Aplicar: Aplicar keeps the changes, while Cancelar, × and Escape put back the values of the open. Guardar in the toolbar is the only save. Without script, Detalles stands below the text.
In Detalles, "Tema (sección en Guías)" lists the existing topics and "Otro tema…"; Etiquetas shows the other tags only. A Versión article names its Descargas file, or says that no file has its title.
**Imagen para compartir** shows the crop of chat apps (1.91:1), then **Elegir imagen** and **Quitar imagen**. A saved image adds the link to share with **Copiar enlace**, and a line that says when a draft or restricted article has no preview.

## Accessibility

Keep visible labels, the skip link, focus outlines and reduced motion. Controls are at least 44px high on touch screens.
In high contrast mode (forced colors) a state that differs only by its fill gets system colors: the current topic, the search marks, a pressed viewer button, the chosen entry of a filter menu.

## Boundaries

Spanish is the source and default interface language; English comes from `suite-i18n.js`. Keep the Athena name and picture, the fonts above, and the current article routes.
Use only the two themes of the kit; do not add preview variants or a custom form framework.

## Public access states

The reader and rail use the same design for visitors and signed-in users. Visitors see Biblioteca and Ingresar; protected downloads, account controls, and admin controls appear only with the existing permissions.
A muted inline notice identifies the public library and provides an Ingresar link. Empty sections use plain text; unavailable articles use the generic “Artículo no disponible” view without disclosing private metadata.
The article editor separates Estado (Borrador/Publicado) from Acceso (Público/Con cuenta/Usuarios seleccionados). The native access select explains that access includes images and PDF files; for Usuarios seleccionados the Django user picker (filter_horizontal) shows below it. The article list uses badges; Borrador and "Restringido (n)" have the warning color. In the reader, a restricted article has one muted 14px line under the title: "Acceso restringido: N usuarios."
