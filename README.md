# Athena Knowledge Portal

Athena runs on a DigitalOcean VPS with Django, SQLite, Gunicorn, and Caddy.
The Spanish reader keeps its existing Docsify routes. Published articles can be public or require an account. Existing articles remain private by default.
The current portal version is `1.29.0`; the REST API is `1.12.0`.

## Production

- Site: https://athena.moratechnology.com
- Admin: https://athena.moratechnology.com/admin/
- Droplet: `600852697`, NYC3, 1 vCPU, 2 GiB RAM, 50 GiB disk, $12/month base price.
- IPv4: `159.203.121.42`
- DNS: create an `A` record named `athena` with that address at the existing DNS provider.
- Caddy obtains and renews HTTPS certificates after DNS resolves to the VPS.
- Do not change the parent domain's nameservers or other records.

## Users

In **Administración → Usuarios**, add, rename, deactivate, or delete users. Open a user to reset their password.
Ordinary active users can read published articles. Administrators can manage users and content.
The user directory shows every account on the left and the selected account on the right. Choose **Administrador** or **Lector** under *Acceso*; **Activa** controls whether the account can sign in.
The current administrator cannot remove their own administrative access.
Password changes invalidate other sessions and the user's API keys. Disabling or deleting a user blocks both browser and API access.
There is no public registration or email password-reset service. Users contact an administrator for recovery.
Email entry is temporarily disabled in user forms and the API because Athena email is not configured. New users have a blank email; existing addresses are preserved.

Initial production credentials are saved outside Git in `.secrets/production-admin.txt` and on the VPS in `/etc/athena/initial-admin.txt`.
Sign in and change the initial password. Credentials are not written to deployment output.

## Articles

1. Open **Administración → Artículos → Añadir**.
2. Enter the title. The title creates the address automatically. Open **Detalles** to enter the summary, author, and optional comma-separated tags.
3. Write Markdown in the editor or open **Detalles**, tab **Archivos**, and choose a file in **Subir Markdown**. Use a UTF-8 `.md` file (up to 1 MiB). No metadata header is required.
4. In **Detalles**, optionally attach a PDF (up to 25 MiB). PDF-only articles are also supported.
5. Save as a draft for review. Set **Acceso** to **Público** only when the article, its images, and its attached PDFs are suitable for anyone to read. **Con cuenta** is the default. **Usuarios seleccionados** limits the article to the users chosen in the list below it (and superusers).
6. Enable **Publicado** when ready. Drafts stay restricted for both access settings.

On desktop, the editor shows Markdown and a live reader preview side by side. On mobile, use the **Markdown** and **Vista previa** tabs.
The **Detalles** dialog has **Información**, **Publicación**, and **Archivos** tabs. **Cerrar** or Escape keeps pending edits in the editor. Select **Guardar cambios** in the dialog, or **Guardar** in the editor, to save the whole article, including Markdown and attachments.
A Markdown import replaces the editor text. After the import, you can edit the text before saving; saving keeps those edits. Wait until the import or image upload finishes before saving.

### HTML articles

An article has a format: **Markdown** (the default; existing articles keep it) or **HTML**. Select it with the **Markdown | HTML** switch above the editor text.
An HTML article is a full HTML document with its own inline CSS and JavaScript, up to 1 MiB. Only accounts that can change articles (the existing editor and administrator permission, or an `articles` or `admin` API key of such an account) can create or edit HTML articles.
The reader shows the document under the article title, in an iframe with `sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"` (never `allow-same-origin`). The document comes from `/article-html/<slug>/` with the article's access rules and its own Content Security Policy: inline CSS and scripts only, no `fetch`, forms, or external scripts, and the same sandbox if the route is opened directly.
Athena adds a bridge script before `</body>`. It sets `data-theme` on the root element, sends the language (`athena:lang`) and the visible part of the frame (`athena:viewport`, for dialogs) as document events, reports the height, scrolls the reader for in-page `#` links, and forwards Ctrl K to the Athena search. It also exposes `window.athena.openImages(items, index)` with `items` as `[{src, caption, alt}]`: Athena opens its image viewer over the whole window (rail and command bar included), with previous and next, the arrow keys and swipe, **Tamaño real** (100% with drag panning, also by double-click or double-tap), and **Abrir imagen original**. Athena accepts only `/article-images/<id>/` URLs of this site (an optional `?sig=`), at most 50 items, and captions and alt text up to 500 characters (shown as text). On close, the article receives the document event `athena:images-closed` with `detail.index`. Link `/assets/suite-tokens.css` to use the Athena fonts and theme tokens; Django sends the font files with `Access-Control-Allow-Origin: *`, so they load inside the frame.
Reference images and videos by their `/article-images/<id>/` URL, in `<img>`, `<video src>` or `poster`, `<source src>`, CSS `url()`, or script strings. **Insertar imagen** inserts an `<img>` tag, or a `<video>` tag for an MP4. The frame cannot send the session cookie, so the server replaces each reference with a signed URL that is valid for one hour.
Search indexes the visible text and headings of the document (not scripts, styles, or templates) and links to the article. HTML articles have no **Exportar PDF**; an attached PDF still opens. The reader shows the same **En esta página** tree as for Markdown, from the document's `h2[id]` and `h3[id]` headings (the bridge reports them; `<meta name="athena-outline" content="off">` turns the tree off). A click scrolls to the heading and focuses it; the tree text follows heading changes such as the language switch. **Copiar página** copies the saved HTML. The editor preview shows the unsaved HTML in the same sandboxed frame.
Live link status: a link with the attribute `data-athena-status` (http or https, at most 20 per article) is checked by the server, because the frame cannot make requests. `/article-status/<slug>/` (same access as the article) answers `{href: {state: "online" | "offline", checked_at}}`: online is any HTTP status below 500 with no redirect followed, offline is a timeout (5 s), a connection or TLS error, or 500 and above. Results stay 5 minutes in `DATA_DIR/link-status/`; hosts with a loopback, private, link-local or reserved address are never requested. The reader posts `athena:status` to the frame when the article is ready and every 5 minutes; the article gets it as the document event `athena:status` and must hide the status if none comes (see `API.md`). The editor preview sends no status.

Changes appear in the library and search on the next page load; no build or redeploy is required.
Open an article to edit, replace or remove its PDF, unpublish it, or delete it.
**Ver en el sitio** previews saved drafts for editors. Existing article addresses cannot be changed.
Jeiser Vargas remains the editorial reviewer.
The database is now the source of truth for articles, accounts, keys, PDFs, and the download list.

### Sharing an article with a link preview

Reader addresses are `/#/content/<slug>`. Chat apps (WhatsApp, Teams, Slack) never see the part after `#`, so they show no title or image for it. To share a feed post or any other article with a preview:

1. Open the article in the admin, then **Detalles → Publicación → Imagen para compartir**. Select **Elegir imagen** and pick a PNG or JPEG of at least 600 × 315 pixels (1200 × 630 is best) and at most 5 MB.
2. Save the article. The same tab now shows **Enlace para compartir**, `https://athena.moratechnology.com/s/<slug>`, with **Copiar enlace**. The API returns it as `share_url`.
3. Paste that link in the chat. The app shows the article title, the summary and the image. A person who opens the link goes to the article in the reader, where the article's access rule applies.

The preview is an opt-in per article: without a share image, `/s/<slug>` only redirects. With one, anyone who has the link sees the title, the summary and the image, also for an account-only article. Drafts and restricted articles never show a preview: their link, like an unknown address, is the same bare redirect to `/#/content/<slug>`. To stop the preview, select **Quitar imagen** and save. Chat apps keep their own copy of a preview for some time.
`/s/<slug>/image` serves the image only while the preview shows; it is cached for a long time with an ETag from the image SHA-256. `robots.txt` lets crawlers read `/s/` so that link previews work; the pages still carry `noindex`.

## Public library

Visitors can use the home page, Guías, Herramientas, Actualizaciones, and search without signing in.
These pages include only published public articles. Titles, tags, excerpts, and counts for private articles and download records are excluded.
Signed-in readers see all published articles; existing article editors can preview drafts and set article access.
Guías, Herramientas, Actualizaciones, and search show the date of the last article change (`updated_at`, site time zone) and list the newest change first. The editable **Fecha** (`date`) stays in the admin and the API only.
Guías uses **Por temas** to group guides by their existing tags. Each guide shows its title, summary, tags, author, last update date, status, and permitted links. A guide with several tags can appear in several groups. Guides without tags appear under **Sin etiqueta**. Search matches title, author, summary, and tags, ignoring case and accents. The tag selector matches a whole tag. The result count includes each matching guide once. Search and tag values reset on route entry.
The REST API still requires a bearer key. Use `access` (`public`, `account`, `restricted`) with `allowed_users`, or the boolean `is_public`, to change article access with the existing edit permission and ETag checks.

Images, attached PDFs, and generated PDF exports follow the article access setting. Returning an article to **Con cuenta**, unpublishing it, or deleting it blocks subsequent anonymous requests, including cached PDF exports. A shared image stays public while another public published article uses it.
Previously downloaded copies cannot be recalled.

A restricted article (**Usuarios seleccionados**) is visible only to active superusers and the listed users: not to visitors, other readers, or editors who are not listed. This covers the reader, lists, search, images, the attached PDF, PDF exports, the HTML frame, the admin (list, change, history, delete, recent activity), and the REST API. Listed readers see the notice "Acceso restringido: N usuarios." under the title; names are not shown. Drafts stay drafts for listed readers. An image that a public article also uses stays public. Approved downloads (`/downloads/...`) are separate records: a restricted article's **Descarga aprobada** link still opens Descargas for any signed-in user.
Search-engine indexing stays disabled through `robots.txt` and `X-Robots-Tag`; this is separate from public access.
The existing reader URLs remain valid. Sign-in returns to the selected article; account changes refresh open portal tabs.

PDF exports are cached under `/var/lib/athena/pdf-cache/`, outside public file serving and backups.
PDF links and cache keys use `ATHENA_PUBLIC_ORIGIN` (default: `https://athena.moratechnology.com`), never the request's Host header. Set it to your local preview URL when testing PDF links locally.
The single VPS permits one PDF render at a time, with a 30-second wall-clock timeout, 25 seconds of CPU, 768 MiB address-space limit, and 25 MiB output limit.
Busy or failed exports return 503 with `Retry-After: 10`. An unchanged article reuses its PDF; changed content replaces the prior cached version.
This cache can be deleted while the service is stopped; the next request regenerates it.

## Downloads

Approved files are stored on the VPS and only signed-in users can download them. OneDrive is no longer used for downloads.
The reader's **Descargas** page lists them in sections: Framework, Paquetes, Ejercicios, and Versiones anteriores (collapsed). The former Archivo page redirects there.

1. Open **Administración → Descargas → Añadir**.
2. Enter a title, choose the section, and select the file. The original file name is kept. Optionally add a short note.
3. Save. Athena records the size and SHA-256 checksum. Clear **Publicado** to hide a file without deleting it.

Every file that a signed-in user downloads (`/downloads/<slug>` or `/downloads/framework/latest`) is logged: the username, the download record, the title, file name, size and SHA-256 of the file that was served, the path, and the time. A missing file (404) and a visitor who is sent to sign in are not logged. Athena does not store IP addresses or user agents, and there is no retention limit yet. Only superusers and holders of the `athena.view_downloadevent` permission see the log: **Administración → Descargas registradas** (read-only; filters by user, download and date; search by username, title or file name) and the download lines in **Última actividad** on the admin index. Other administrators see Última actividad as before. The user directory does not grant this permission, so in practice only superusers see the log. The log entry keeps the username and the file data after the account is renamed or deleted, or the download is replaced or deleted.

A download of a file in the **Framework** section (the Core Framework template, from either path) also sends a phone notification through ntfy; see [Phone notifications](#phone-notifications).

Deleting a download also deletes its file. Uploads of up to 512 MB pass the proxy on `/admin/` and `/api/`; agents can use the API (see [API.md](API.md)).
Files are in `/var/lib/athena/media/downloads/`. To load a folder tree once, copy it to the VPS and run:

```sh
sudo sh -c 'set -a; . /etc/athena/athena.env; cd /opt/athena && .venv/bin/python server/manage.py import_downloads /path/to/folder && chown -R athena:athena /var/lib/athena'
```

Files at the top level go to Framework; the `packages`, `ejercicios`, and `versiones anteriores` folders go to their sections. Other folders are reported and ignored.
The command skips files whose address already exists, so it is safe to run again. Two files with the same name import only once.

## Sign-in protection

Five failed sign-ins within 15 minutes, for the same username or from the same address, lock sign-in for 15 minutes.
Each further lockout within a day doubles the wait (30, 60 minutes, and so on, up to 24 hours).
The sign-in page shows the remaining wait. A successful sign-in clears the failure count; lockout history expires after 24 quiet hours.
This applies to `/accounts/login/` and `/admin/login/` (and `/accounts/local-login/` with Kleis on). An administrator cannot unlock an account early from the admin.

## Sign-in with Kleis

Athena can sign people in with [Kleis](https://auth.moratechnology.com), the MoraTools identity manager (OIDC code flow, PKCE S256, ES256 ID tokens; `server/athena/kleis.py` with `mozilla-django-oidc`). It is off until `ATHENA_KLEIS_URL` is set; then Athena behaves as described here, else exactly as without Kleis.

| Variable | Default | Use |
|---|---|---|
| `ATHENA_KLEIS_URL` | empty (Kleis off) | Kleis issuer, for example `https://auth.moratechnology.com`; `http` only for `localhost` or `127.0.0.1` |
| `ATHENA_KLEIS_CLIENT_ID` | none, required with Kleis on | Athena's client id in Kleis (`athena`) |
| `ATHENA_KLEIS_CLIENT_SECRET` | none, required with Kleis on | the client secret that `kleis app add` printed; only in `athena.env` |
| `ATHENA_BREAKGLASS_USERNAME` | empty (no password sign-in) | the one local account that may still sign in with a password, at `/accounts/local-login/` |
| `ATHENA_KLEIS_API_TOKENS` | empty (off) | `true` or `1`: the REST API also takes Kleis CLI access tokens, read-only; it needs Kleis on |

With Kleis on:

- `/accounts/login/` shows one **Iniciar sesión** button to Kleis (and the public articles). `/admin/login/` redirects there. `LOGIN_URL` stays `/accounts/login/`.
- A person is matched only by the Kleis user id (the ID token `sub`) in the `KleisLink` table, never by email. A person without a link, or without a role for Athena in Kleis, gets the **Sin acceso a Athena** page (`/accounts/no-access/`, HTTP 403). Athena never creates users.
- At each sign-in the Kleis role sets the access: `admin` is superuser and staff, `editor` is staff only (the edit areas stay as set in Athena), `reader` is neither. Passwords are never changed, so API keys keep working.
- **Cerrar sesión** ends the Athena session and then the Kleis session (`end_session`), and comes back to `/accounts/login/`. A break-glass session signs out only in Athena.
- `/accounts/local-login/` is the password form for `ATHENA_BREAKGLASS_USERNAME` only; any other username gets the normal error. The lockout above covers it.
- `manage.py kleis_check` asks Kleis for each linked person. Disabled in Kleis, or no role: the user is deactivated, its API keys and sessions are deleted. Active again: the role is applied, and a user that only Kleis deactivated is activated again (never one that an administrator deactivated). Without an answer the last one stays; after 24 hours without one, the user's sessions end. It exits with an error when Kleis did not answer. `deploy/athena-kleis-check.timer` runs it every 15 minutes.
- Public articles stay readable without a session. The sign-in phone notice is the same.

Grant sync (optional, `ATHENA_KLEIS_GRANT_SYNC=true`, default off; it needs Kleis on): `manage.py kleis_sync_grants` publishes every restricted article (*Usuarios seleccionados*) to Kleis as an `article` object (id = the article id, name = the title), then reads the Kleis grants. For each restricted article it **replaces** the list of users with access: the people with a user grant on it, plus the members of the organizations with an organization grant on it, through `KleisLink` (Kleis ids without a link are skipped and counted). `deploy/athena-kleis-grants.timer` runs it every 5 minutes, so a change to that list in the admin or the API is overwritten within 5 minutes; the article form says so while the sync is on. Grants are edited in Kleis (`kleis grant set`, or the Kleis admin). The sync never saves the articles themselves (their date and PDF cache stay). On any error (Kleis unreachable, an error answer, a wrong answer) nothing changes in Athena and it exits with an error. The last good answer and its ETag are kept in `KleisSyncState` (migration 0015); when Kleis answers 304 the stored answer is applied again. In Kleis, mark the type once: `kleis app object-type --app athena --type article`. To switch it on, add `ATHENA_KLEIS_GRANT_SYNC=true` to `athena.env`, install and enable the timer like the check timer above; to switch it off, `systemctl disable --now athena-kleis-grants.timer` and remove the variable (the lists then stay as the last sync left them).

CLI access tokens (optional, `ATHENA_KLEIS_API_TOKENS=true`, default off; it needs Kleis on): the REST API also accepts the 5-minute access token that a CLI gets from Kleis for Athena, as `Authorization: Bearer <token>`. Athena checks it locally (ES256, `typ` `at+jwt`, issuer, audience, expiry) with the Kleis signing keys, which each process reads at most once per 30 seconds and never uses after 15 minutes without an answer. The person is found by the `KleisLink` row and nothing is created or saved. The token can do what a `read` key of that person can do, with the lower of the role in the token and the role in Athena. API keys work as before. To switch it on, register the CLI in Kleis with Athena as a target (`kleis app add-cli`), add the variable to `athena.env`, and restart; to switch it off, remove the variable and restart (tokens then answer `401`).

Switch on (on the VPS, as root; Kleis must have the `athena` app with the redirect URI `https://athena.moratechnology.com/oidc/callback/` and the post-logout URI `https://athena.moratechnology.com/accounts/login/`):

```sh
# 1. Back up, deploy this release, install requirements, migrate (0014 adds KleisLink).
# 2. Link the accounts: a CSV of username,subject rows (subject: the Kleis user id). Check first, then save.
sudo -u athena /opt/athena/.venv/bin/python manage.py link_kleis links.csv --dry-run
sudo -u athena /opt/athena/.venv/bin/python manage.py link_kleis links.csv
# 3. Add ATHENA_KLEIS_URL, ATHENA_KLEIS_CLIENT_ID, ATHENA_KLEIS_CLIENT_SECRET and ATHENA_BREAKGLASS_USERNAME
#    to /etc/athena/athena.env, then restart.
systemctl restart athena
# 4. The 15-minute check.
install -m 644 deploy/athena-kleis-check.service deploy/athena-kleis-check.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now athena-kleis-check.timer
```

Switch off: remove `ATHENA_KLEIS_URL` from `athena.env`, restart, and `systemctl disable --now athena-kleis-check.timer`. Passwords were never changed, so the password sign-in works as before. The `KleisLink` rows stay for the next switch.

## Article images

In an article's Markdown or HTML field, paste a clipboard image or select **Insertar imagen**. This works before the first save.
The image is inserted before any selected text. You can continue to write during upload. Save controls wait until the upload finishes.
If an upload fails, the editor retains your text and shows an error. Normal text paste keeps its native behavior.
Use PNG, JPEG, WebP, or GIF, up to 10 MiB and 20 million pixels. GIF can be static or animated.
GIF limits are 2000 frames and 2000 million processed pixels (canvas width × height × frame count). Reduce the frame count or resolution if a GIF exceeds these limits. Animated PNG and WebP are rejected.
The server checks the actual image bytes and uses a generated name. PNG, JPEG, and WebP are re-encoded without their original metadata.
GIF image blocks, frame timing, transparency, disposal, and loop settings are preserved. A separate worker decodes each frame in sequence, without storing all frames in memory. Validation is limited to 10 CPU seconds, 12 elapsed seconds, and 512 MiB of worker memory. Comments, other application metadata, and data after the GIF trailer are removed. Unsupported rendering extensions are rejected.

Images are private files in `MEDIA_ROOT/article-images/`. Django serves them through `/article-images/{uuid}/`.
A public published article makes its images public; a private published article requires an active account.
Editors can see images in drafts. Only the uploader can preview an image with no saved reference, while that account can still edit articles.
Shared images follow any readable article that uses them. Removing the uploader does not remove saved article images.
The reader plays animated GIFs. PDF exports use the first GIF frame. The bounded PDF worker receives only this article's image IDs and content hashes.

### Article videos

**Insertar imagen** also takes an MP4 video (H.264 and AAC; use `ffmpeg -movflags +faststart` for a fast start) of up to 200 MiB, and inserts `<video src="/article-images/<id>/" controls preload="metadata"></video>` in Markdown and HTML articles. Athena keeps the file as uploaded in `MEDIA_ROOT/article-images/<hex>.mp4`, with the same access rules, signed URLs in HTML articles, and cleanup as images. The server checks the `ftyp` and box structure, streams the upload to a temporary file in `DATA_DIR` while it computes the SHA-256, and reads the size from the track header (`0 × 0` if there is none). `/article-images/<id>/` answers byte ranges (`206`, `416`, `HEAD`) so that browsers can seek. The Markdown reader removes `autoplay`. PDF exports show a **Ver video** link. A video cannot be a share image. There is no transcoding and no adaptive bitrate: one 1-CPU VPS serves the file.

The daily `athena-image-gc.timer` removes unused managed images after a 24-hour grace period.
Cleanup checks all saved bodies, including drafts, shared images, inline/reference Markdown, HTML image sources, HTML article bodies, and local absolute URLs.
After the last reference is removed, a new 24-hour grace period starts. Backups, downloads, and PDF attachments are outside cleanup's scope.
An interrupted upload can leave an orphan file; cleanup removes only generated orphan names in the managed-image directory, and `video-upload-*.part` files in `DATA_DIR`, after 24 hours.

```sh
.venv/bin/python server/manage.py collect_article_images --dry-run
systemctl list-timers athena-image-gc.timer
journalctl -u athena-image-gc.service -n 50 --no-pager
```

`--dry-run` lists removal candidates without changing files or metadata. Article saves and cleanup use the same SQLite write transaction.
File deletion starts only after its metadata deletion commits. A stale article save rejects a missing image instead of saving a broken reference.

## Agent REST API

See [API.md](API.md). The importable OpenAPI schema is available at `/api/openapi.json`.
Create a key in **Administración → Claves de API**. Select an owner, scope, and expiry.
Copy the key when shown; it is stored only as a hash. Delete it to revoke access.
Use a dedicated account for an agent so password resets and access changes do not affect unrelated integrations.

## Local development

Requires Python 3.12+ and Node.js for preparing the reader assets.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm ci --ignore-scripts
npm run build
export ATHENA_SECRET_KEY='replace-with-a-random-local-secret'
export ATHENA_DEBUG=1
.venv/bin/python server/manage.py migrate
.venv/bin/python server/manage.py import_portal
.venv/bin/python server/manage.py createsuperuser
.venv/bin/python server/manage.py runserver 127.0.0.1:8765
npm test
```

`dist/` contains the approved migration input and the reader's static pages. It is intentionally private and excluded from Git.
Restore it from `.secrets/athena-vps-release.tar.gz` or the VPS before the first build on a fresh checkout.
`import_portal` is transactional and skips existing slugs. It does not overwrite edits or republish deleted content during normal operation.
Do not rerun it after deleting imported articles: migration input still contains those old records.
The original Windows build and checks remain available as `npm run build:legacy` and `npm run test:legacy`, with PowerShell 7 (`pwsh`).
The build keeps its `-Source` and `-IgnoreLinks` flags, optional private `.secrets/onedrive-links.json` input, and route, content, PDF, catalog, and validation behavior.
Run these commands in a separate disposable project: both replace that project's `dist/`, which must not contain the approved migration input.
Docsify stays at `5.0.0`, DOMPurify at `3.4.15`, and marked at the locked version `18.0.9`.

The retired Cloudflare tools (`deploy.ps1`, `wrangler.jsonc`, and the Wrangler dependency) and OneDrive sharing tools (`scripts/set-link.ps1` and `scripts/sync-onedrive-links.ps1`) have been removed.
Use the VPS deployment workflow below. Upload downloads through Athena's admin or API, or load them with `import_downloads` as described above.
`ALLOWLIST.md` remains as documentation of the former hosting setup.

## Phone notifications

Athena sends a phone notification through [ntfy](https://ntfy.sh) for three events:

- **Athena: descarga de plantilla**: a signed-in user downloads a file in the Framework section, from `/downloads/<slug>` or `/downloads/framework/latest`. The text has the username, the title, the file name, and the path. Other sections and a missing file (404) send nothing.
- **Athena: inicio de sesión**: a user signs in (the portal sign-in form or the admin sign-in). The text has the username and, if set, the full name. A failed sign-in sends nothing.
- **Athena: lectura de artículo**: someone opens an article in the reader (`GET /content/<slug>.md`, for Markdown, HTML, and PDF articles). The text has the username and, if set, the full name (or `Visitante sin sesión` when signed out), the article title, and the reader link. One notice per reader and article per hour; superuser reads send nothing. The same reads add to the article's read count, which superusers see in the **Lecturas** column of the admin article list. The hour is kept in the `ArticleRead` table (a hash of the reader and the article); rows older than an hour are deleted, so no read history is kept.

No IP address, user agent, or password data is sent. Athena sends after the database transaction commits, in a background thread with a 5 s timeout, so a slow or failed ntfy server does not change the download, the sign-in, or the article. An error is logged only by its exception type.

The topic is a secret, so it is only in a file, never in the code, settings, or `athena.env`:

| Variable | Default | Use |
|---|---|---|
| `ATHENA_NTFY_SERVER` | `https://ntfy.sh` | ntfy server URL |
| `ATHENA_NTFY_TOPIC_FILE` | `/etc/athena/ntfy-topic` | File with the topic name on one line |

A missing, unreadable, or empty file turns notifications off (one short log line per process, no error). To turn them on, as root on the VPS (the service user `athena` must pass through `/etc/athena`, mode 710, but cannot list it or read `athena.env`):

```sh
chgrp athena /etc/athena && chmod 710 /etc/athena
install -m 640 -o root -g athena /dev/null /etc/athena/ntfy-topic
nano /etc/athena/ntfy-topic   # one line: the topic name
systemctl restart athena
```

The file is read for each notification, so a topic change needs no restart. To turn notifications off, empty or remove the file.

## Deployment and backup

The application is installed at `/opt/athena`. Its database and PDFs are in `/var/lib/athena/athena.sqlite3`; download files are in `/var/lib/athena/media/`.
Production secrets are in `/etc/athena/athena.env` (root only) and the optional ntfy topic in `/etc/athena/ntfy-topic` (mode 640 root:athena). The service runs as the unprivileged `athena` user.
Only SSH, HTTP, and HTTPS are open. Gunicorn listens on loopback.

The initial deployment uses `deploy/cloud-init.yaml`, then runs `deploy/install.sh` after copying the release to `/opt/athena`.
For updates, back up first, copy the changed code, install pinned requirements, migrate, collect static files, and restart `athena`.
**Do not run `import_portal` on routine updates.** Preserve `/var/lib/athena` and `/etc/athena`.

```sh
systemctl status athena caddy
journalctl -u athena -n 50 --no-pager
systemctl start athena-backup
systemctl list-timers athena-backup.timer
```

A daily timer creates verified SQLite backups in `/var/backups/athena` and retains 14 days.
PDFs are inside the database, so a backup includes both article data and attachments.
The same run stages the database and hardlinks to all private media under a short SQLite write lock, then copies media with `rsync -a --delete` after releasing the lock. Uploads, replacements, and cleanup can continue during the copy. Media and its staging directory under `/var/lib/athena` must share a filesystem; the backup fails without publication if hardlinks are unavailable.
An atomic `/var/backups/athena/current` link selects the complete database and media pair. `/var/backups/athena/media/` links to `current/media/` for compatibility. Concurrent backup runs are serialized. Failed copies keep the previous current pair, and the next run removes interrupted staging directories.
The media mirror has no history: a removed file leaves the mirror on the next successful run. The dated database snapshots retain 14 days, but only the current database has a matching media mirror.
Backups on the same VPS do not cover VPS loss. An initial backup is also copied to this workstation's private `.secrets/` directory.
No paid DigitalOcean backup or other paid add-on is enabled.
For disaster recovery, retain a separate copy of the database, the download files, the release bundle, `/etc/athena/athena.env`, and `/etc/athena/ntfy-topic` if it is used.
To restore the complete current backup, stop `athena` and the backup timer. Resolve `/var/backups/athena/current` once, then copy `database.sqlite3` and `media/` from that same directory to `/var/lib/athena/athena.sqlite3` and `/var/lib/athena/media/`. Set their owner to `athena:athena`, then restart the service and timer. Test sign-in, article/PDF access, and downloads.
Use a dated database snapshot only when a matching separate media copy is available, or when the older database data alone is needed. The current media mirror can lack files from an older snapshot.
