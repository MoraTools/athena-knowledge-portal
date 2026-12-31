# Athena Knowledge Portal

## Product

Athena is a curated knowledge portal for Automation Anywhere team members. It publishes practical guides, tools, updates, downloads, and source PDFs in one searchable place.

The portal is Spanish-first. Project collaboration and implementation notes can remain in English.

## Audience and goals

- Help team members find reliable operational knowledge quickly.
- Keep useful documentation easy to read, share, and contribute.
- Support a library of 100 to 500 guides without turning navigation into a long directory.
- Keep Jeiser Vargas as the editorial reviewer for contributed documents.

## Content model

Markdown remains the authored content format. The VPS database is the source of truth for articles and attached PDFs. Athena supports pages, guides, tools, announcements, releases, downloads, and PDF-only guide records. Package downloads are stored on the VPS and require sign-in; imported documents are managed in Athena.

Existing article routes must remain stable.

## Technical constraints

- Docsify reader served by Django on a DigitalOcean VPS in NYC3; $12/month base Droplet budget.
- Cloudflare cost ceiling: USD 0.
- No Workers, Functions, R2, or metered Cloudflare feature. Django and SQLite provide accounts, article management, and REST access on the VPS.
- Prefer native browser features and existing project code over new dependencies.
- Article lists and indexes are generated from published database records at request time. Existing approved package catalogs are preserved.
- Search and filtering run in the browser using an access-filtered search index. Anonymous visitors receive only published public articles; signed-in readers also receive private published articles and approved download records.
- Admins can add/remove users, rename accounts, reset passwords, edit/upload Markdown and PDFs, and publish drafts.
- The installer of Ouroboros is the one download without an account: whoever has its link can read it. Its log entries have the name `instalador de Ouroboros`.
- Each file download by a signed-in user is logged (user, file as served, path, time; no IP address or user agent). Only superusers and `view_downloadevent` holders see the log, in Descargas registradas and in Última actividad.
- Phone notifications (ntfy) go to the owner for each download of a Framework file (username, file title and name, path) and for each sign-in (username and full name). Failed sign-ins, other sections and missing files send nothing. No IP address, user agent, or password data is sent. The topic is a secret in a file on the VPS; without it, notifications are off.
- Live link status in HTML articles: Athena checks only the links that an article marks with `data-athena-status` (http or https, at most 20 per article), with one request per link and no redirect followed, and only while a reader has the article open. A result is used for 5 minutes. Athena stores the state (online or offline) and the time of the check per link, and nothing about the reader. Hosts with a loopback, private, link-local or reserved address are never requested.
- Agents use scoped, expiring bearer keys and the documented REST API.

## Experience principles

- Search is the primary way to enter the library.
- Use the colors of the suite's UI kit (Palatine) in light and dark, with a Spanish interface by default and an English interface on request; article content stays Spanish.
- Prefer readable text and generous spacing over decorative borders or dense controls.
- Desktop and mobile experiences must remain keyboard accessible.

## Search decisions

- Replace the Docsify dropdown results with a dedicated, shareable route such as `#/search?q=recorder`.
- Search all Athena content: guides, tools, updates, downloads, and PDF-only entries.
- Each result shows its title, content type, summary, author, last update date, tags, best matching excerpt, and a direct link to the matching section when available.
- Results update while the user types and the query stays synchronized with the URL.
- Include one simple content-type filter.
- Matching is case-insensitive and accent-insensitive.
- Do not add typo correction or fuzzy matching until real usage shows it is necessary.

## Public articles

Publication and access are separate: `published` controls release, and access has three levels:
public (anonymous reading, `is_public`), account (any signed-in user, the default), and restricted
(only the selected users and active superusers, `is_restricted` with `allowed_users`). A restricted article is never public.
Editors who are not on the list cannot see a restricted article anywhere, including the admin.
Existing and new articles default to access with an account. Drafts stay restricted.
Public articles include metadata, referenced images, attached PDFs, and generated PDF exports.
The existing reader, library, search, URLs, and article-edit permissions are reused.
Package downloads and account functions require sign-in; the management API requires bearer keys.
Public access does not enable search-engine indexing.

## Share links

An article can have a share image (opt-in). Then `/s/<slug>` gives chat apps a link preview: the title, the summary and the image.
This exposure rule is intended: the title, the summary and the share image become visible to anyone who has the link,
also for account-only articles. The body, the other images and the PDFs keep the article's access rule.
Drafts, restricted articles and articles without a share image show no preview; their link is the same bare redirect as an
unknown address, so the share route does not tell which articles exist. Share pages carry `noindex`.
