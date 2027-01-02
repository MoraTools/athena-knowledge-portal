# API para agentes

Base URL: `https://athena.moratechnology.com/api/v1`
OpenAPI: [schema](https://athena.moratechnology.com/api/openapi.json) · This guide: `GET /api/docs/` (no key needed)

## Quick start

1. An administrator creates a key in the admin at `/admin/athena/apikey/add/`. For full access, select scope `admin` and an owner who is an administrator. The raw key is shown once.
2. Store the key: `export ATHENA_API_KEY=athena_...`
3. Check the key:

   ```sh
   curl --fail-with-body https://athena.moratechnology.com/api/v1/me/ \
     -H "Authorization: Bearer $ATHENA_API_KEY"
   ```

   A good answer is `200` with the owner, the key, and what the key can do:
   `{"user": {"username": "...", "is_superuser": true, ...}, "key": {"scope": "admin", "expires_at": "...", ...}, "can": {"read_articles": true, "write_articles": true, "manage_downloads": true, "manage_users": true}}`.
   A `false` value in `can` means the endpoint answers `403` for this key.
4. Then use the article, download, and user endpoints below. `GET /api/v1/` lists every route and its methods without a key.

### Common failures

- **Missing `v1` or a wrong path**, for example `/api/users/`: every route starts with `/api/v1/` and ends with `/`.
  An unknown path under `/api/` answers `404` with `{"error": "Not found. See /api/docs/."}`.
- **`401` with a key that worked before**: a password change or reset of the key's owner invalidates all of that owner's keys,
  as do an expired key and a disabled or deleted owner. Create a new key.

## Authentication and scopes

Send `Authorization: Bearer YOUR_KEY` on every API request. Browser cookies are not accepted.
An administrator creates keys at `/admin/athena/apikey/`; the raw key is shown once.
Keys expire after 90 days by default. Deletion revokes a key immediately.
A disabled/deleted owner or a password reset also invalidates their keys.

| Scope | Access |
| --- | --- |
| `read` | Read published articles, their PDFs, and the published download list |
| `articles` | Article and download operations allowed by the owner's Django permissions |
| `admin` | Article and download operations plus user management, if the owner is a superuser |

A scope never grants more authority than its owner has. A key owned by an ordinary reader cannot publish articles.

## Endpoints

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/` or `/api/v1/` (full path) | Index: every route with its methods; no key needed |
| GET | `/api/docs/` (full path) | This guide as Markdown; no key needed |
| GET | `/me/` | The key's owner, scope, expiry, and `can` map of allowed operations |
| GET | `/articles/?q=recorder&kind=guide&offset=0&limit=50` | Search/list articles; maximum page size 100 |
| POST | `/articles/` | Create an article, draft by default |
| GET | `/articles/{slug}/` | Read article, `format`, `access`, body, metadata, and version `ETag` |
| PATCH | `/articles/{slug}/` | Edit fields or change `published`; requires `If-Match` |
| DELETE | `/articles/{slug}/` | Remove article and PDF; requires `If-Match` |
| POST | `/articles/{slug}/markdown/` | Replace body from multipart field `file`; requires `If-Match` |
| POST | `/articles/{slug}/pdf/` | Attach or replace PDF from multipart field `file`; requires `If-Match` |
| GET | `/articles/{slug}/pdf/` | Download PDF |
| POST | `/article-images/` | Stage an image or an MP4 video from multipart field `file`; returns `id`, `url`, `markdown`, `content_type`, `size`, `width`, `height`, `sha256` |
| GET | `/article-images/{id}/` | Read image or video bytes with the current key's article access; videos accept `Range` |
| GET | `/downloads/` | List downloads; `read` sees published files only |
| POST | `/downloads/` | Upload a file from multipart fields `title`, `section`, `file`, optional `note` |
| PATCH | `/downloads/{slug}/` | Change `title`, `section`, or `note` from a JSON body; the stored file stays |
| DELETE | `/downloads/{slug}/` | Remove a download and its stored file |
| GET, POST | `/users/` | List or create users; admin scope only |
| GET, PATCH, DELETE | `/users/{id}/` | Read, rename, reset password, deactivate, promote, or remove user |

Dates use `YYYY-MM-DD`. Types: `guide`, `page`, `tool`, `announcement`, `release`.
Tags are an array of strings. Tools require `status`: `stable`, `alpha`, or `coming-soon`.
Article slugs remain fixed after creation. Optional fields: `url` (HTTPS), `download_file`, `pdf_only`.
`pdf_only` (boolean, default `false`) means the attached PDF is the whole article: the reader then shows
the PDF viewer only and no "Exportar PDF" button. Articles send and return it like `published`.
Uploads accept UTF-8 `.md` up to 1 MiB and `.pdf` up to 25 MiB.
Create a draft with a short body before uploading attachments through the API.
Article images can be uploaded before the first article save. Use an `articles` or `admin` key whose owner has
`add_article` or `change_article`. Send only the `file` field. The image endpoint does not change an article or its ETag.
Use the returned `markdown` in a new article body, an article PATCH, or a Markdown upload. These saves check that each image still exists.
The upload validates actual PNG, JPEG, WebP, or GIF bytes, with a maximum of 10 MiB and 20 million pixels. GIF can be static or animated, with at most 2000 frames and 2000 million processed pixels (canvas width × height × frame count). Reduce the frame count or resolution if a GIF exceeds these limits. Animated PNG and WebP are rejected.
The server runs one image conversion at a time. If another conversion is active, the upload returns `503` with `Retry-After: 2` and a JSON `error` message. Retry the same upload after at least two seconds. The file, pixel, and GIF limits stay the same.
Files use generated names. PNG, JPEG, and WebP are re-encoded without their original metadata. GIF rendering blocks, frame timing, transparency, disposal, and loop settings are preserved. Every GIF frame is decoded in sequence by a separate worker limited to 10 CPU seconds, 12 elapsed seconds, and 512 MiB of memory. Comments, other application metadata, and data after the GIF trailer are removed. Unsupported rendering extensions are rejected. PDF exports use the first GIF frame.
The returned browser `url` inherits the access of articles that use the image. Use the API GET route to read bytes with a bearer key.
Read-only keys see published references. Editors with an edit-capable key also see draft references.
An image with no saved reference is visible only to its uploader while that account can still edit articles.
Other authors can reuse an image only after an article they can read uses it. A public article makes its referenced images public.
Unused images have a 24-hour grace period before cleanup. If an image is no longer available, upload it again before saving.
Tags are trimmed on save, and a tag already in use takes its existing spelling (`excel` is saved as `Excel`).
Download sections: `framework`, `packages`, `ouroboros`, `exercises`, `previous`. Uploads are published at once and keep the original file name.
The proxy accepts up to 512 MB on `/api/`. Each result has `size`, `sha256`, and `url`; the `url` works only in a signed-in browser session.
API version 1.11.0: PATCH a download with a JSON object of one or more of `title`, `section`, `note`. It needs `change_download`.
Any other key (`file`, `published`, `slug`, `filename`, `sha256`, ...), an empty object, or a section that is not in the
list answers `400` and saves nothing. PATCH never changes or deletes the stored file; to publish a new file, upload a new download.

## HTML articles

API version 1.7.0 adds `format` to article create, read, and update. Values: `markdown` (default; existing articles
are unchanged) or `html`. Omit `format` on PATCH to keep the current value.
An `html` body is a full HTML document, at most 1 MiB, with its own inline CSS and inline JavaScript.
Only a key whose owner can change articles (`articles` or `admin` scope and `change_article`) can create or edit an
`html` article; other writes answer `400` on the `format` field.
The reader shows the document in an iframe with `sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"`,
served from `/article-html/{slug}/` with the article's access rules. The document has no same-origin access, no
network requests (no `fetch`, forms, or external scripts), and no cookies. It may load Athena's fonts, the token
stylesheet `/assets/suite-tokens.css`, and the article's own images: each `/article-images/{id}/` URL in the body is
served as a signed URL that is valid for one hour.
Athena adds its bridge script before `</body>`. The bridge sets `data-theme` (`dark` or `light`) on the root element,
sends `athena:lang` (`es` or `en`) and `athena:viewport` (`{top, height}` of the visible part, for dialogs) as
document events, reports the content height, and forwards Ctrl K or ⌘ K to the Athena search.
On a wide window the page is a sheet with the ground `--surface`. Where the document paints `html` or `body` with Athena's
`--bg`, the bridge gives them `--surface`, so the article has no edge. A ground of its own stays, and so do the parts inside that use `--bg`.
The bridge also defines `window.athena.openImages(items, index)`. `items` is `[{src, caption, alt}]`; it posts
`{type: 'athena:images', items, index}` to the reader, which opens its full-window image viewer. The reader accepts
the message only from the article frame and only same-origin `/article-images/{id}/` URLs (an optional `?sig=`); it
rejects the call if any `src` is different or there are more than 50 items, cuts caption and alt text to 500 characters
and shows them as text, and clamps `index`. On close, the article receives the document event `athena:images-closed`
with `detail.index`, the last image shown.
Page tree: the reader draws its own "En esta página" tree beside the frame, like the tree of a Markdown article, from
the document's `h2` and `h3` elements that have an `id`. The bridge posts `{type: 'athena:outline', items: [{id, text,
level, top}]}` (level 1 = `h2`, 2 = `h3`; `top` relative to the document) when the article is ready and after each
change to the headings or their positions, at most once per animation frame. The reader accepts at most 100 items, ids
that match `^[A-Za-z][\w:.-]{0,127}$`, text only (cut to 200 characters), level 1 or 2, and a finite `top` of 0 or
more; it drops other items. An empty list shows no tree. To turn the tree off, add
`<meta name="athena-outline" content="off">`. A click in the tree scrolls the reader to the heading and sends
`{type: 'athena:focus', value: id}`; the bridge focuses that heading (with `tabindex="-1"` if it has none). Change the
heading text (for example for the language switch) and the tree follows. Do not draw an own page tree in the document.
Live link status: add the attribute `data-athena-status` to a link (for example `<a class="open-demo"
data-athena-status href="https://demo.example.com/">`) and Athena checks that address for the article. Only marked
`http` and `https` links are checked, at most 20 per article. The reader gets
`GET /article-status/{slug}/` (a browser route with the article's access rules, not a part of the REST API; `404` if
the caller cannot read the article), which answers `{"<href>": {"state": "online" | "offline", "checked_at": "<ISO
8601 UTC>"}}`. `online` is any HTTP status below 500 (a redirect to a login page included; redirects are not
followed). `offline` is a timeout (5 seconds), a DNS, connection or TLS error, or a status of 500 or more. Athena
keeps each result for 5 minutes and does not check a host with a loopback, private, link-local or reserved address;
such a link is not in the answer. When the article is ready, and then every 5 minutes while it stays open, the reader
posts `{type: 'athena:status', items}` to the article frame only, and the bridge sends the document event
`athena:status` with `detail` = `items`, keyed by the `href` as written in the article. `items` has only the links
that have a result, and no event comes when there is none. Show a neutral state first, and hide the status if no
event comes in about 15 seconds: a missing status must not show a link as offline. The article posts nothing for
this.
`html` articles have no PDF export (`/content/{slug}.pdf` answers `404`); an attached PDF still works.
Search indexes the visible text and headings of the document, without scripts, styles, and templates.

## Examples

Store a key in the calling agent's secret store or in `ATHENA_API_KEY`. Do not put keys in articles or Git.

```sh
curl --fail-with-body https://athena.moratechnology.com/api/v1/article-images/ \
  -H "Authorization: Bearer $ATHENA_API_KEY" -F 'file=@illustration.png'
```

Insert the returned `markdown` in the article's `body`. For an existing article, send its current `ETag` in `If-Match` when saving.

```sh
curl --fail-with-body https://athena.moratechnology.com/api/v1/articles/ \
  -H "Authorization: Bearer $ATHENA_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"slug":"recorder-guide","title":"Recorder guide","summary":"Capture steps","author":"Jeiser Vargas","body":"# Recorder guide\n\nSteps to review.","tags":["Recorder"],"published":false}'
```

To update, first GET the article and copy its exact `ETag` response header, including quotation marks, to `ATHENA_ETAG`:

```sh
curl --fail-with-body -i https://athena.moratechnology.com/api/v1/articles/recorder-guide/ \
  -H "Authorization: Bearer $ATHENA_API_KEY"

curl --fail-with-body -X PATCH https://athena.moratechnology.com/api/v1/articles/recorder-guide/ \
  -H "Authorization: Bearer $ATHENA_API_KEY" \
  -H "If-Match: $ATHENA_ETAG" \
  -H 'Content-Type: application/json' --data '{"published":true}'
```

The response returns a new ETag. Use that value for the next edit or upload.

```sh
curl --fail-with-body https://athena.moratechnology.com/api/v1/articles/recorder-guide/pdf/ \
  -H "Authorization: Bearer $ATHENA_API_KEY" \
  -H "If-Match: $ATHENA_ETAG" -F 'file=@guide.pdf'
```

```sh
curl --fail-with-body https://athena.moratechnology.com/api/v1/downloads/ \
  -H "Authorization: Bearer $ATHENA_API_KEY" \
  -F 'title=Framework 2026-07' -F 'section=framework' -F 'file=@Export.CORE_FRAMEWORK.zip'
```

A template release is one upload and one PATCH. Upload the new ZIP to `framework` as above, then move the old row to
`previous` (read its `slug` from `GET /downloads/`). `/downloads/framework/latest` and the Descargas page follow the newest published `framework` file.

A release of Ouroboros is one upload to `ouroboros` with the file name `ouroboros-<major>.<minor>.<patch>.zip` and an `INSTALL.md` at
the top level of the ZIP. The installer link (the sentence in Descargas) then gives the highest published version, without an account;
older versions stay in the section. The link is not part of this API, and no API answer contains its key.

```sh
curl --fail-with-body -X PATCH https://athena.moratechnology.com/api/v1/downloads/$OLD_SLUG/ \
  -H "Authorization: Bearer $ATHENA_API_KEY" \
  -H 'Content-Type: application/json' --data '{"section":"previous"}'
```

Create a user with `username` and a password of at least 12 characters.
PATCH user fields `username`, `password`, `email`, `first_name`, `last_name`, `active`, or `admin`.
Setting `admin: true` also enables staff access. The acting administrator cannot delete or demote their own account.
Email entry is temporarily disabled because Athena email is not configured. On creation, omit `email` or send `""`.
On PATCH, omit `email` to preserve the stored address; an identical existing value is also accepted. A new or changed value returns `400`.
Read responses still include existing email addresses. An administrator handles password recovery.

## Errors

Errors are JSON under `error`: 400 invalid input, 401 invalid key, 403 insufficient permission,
404 missing resource or unknown path, 409 duplicate record, 412 missing/stale ETag, 405 unsupported method,
503 image conversion busy (retry after the number of seconds in `Retry-After`, currently 2).
A stale ETag means another edit was saved. Read the latest article before retrying; do not overwrite blindly.

## Restricted articles

API version 1.8.0 adds `access` to article create, read, and update: `public` (anyone, when published),
`account` (any signed-in user; the default), or `restricted` (only the listed users and active superusers).
Keys that can edit articles also read and write `allowed_users`, a list of usernames; it replaces the stored list.

```json
{"access": "restricted", "allowed_users": ["ana", "luis", "marta"]}
```

- An unknown username answers `400` on `allowed_users`. A non-empty list needs `access: "restricted"`.
- A restricted article is never public: `is_public: true` on it, or `is_public` that contradicts `access`, answers `400`.
- Changing `access` to `public` or `account` clears `allowed_users`.
- A key acts as its owner. If the owner is not listed and is not a superuser, the article does not exist for the
  key: list, read, PATCH, DELETE, `markdown/`, `pdf/`, and its images answer `404`, also for editors.
- Images used only by restricted articles follow the same rule. An image that a public article also uses stays public.
- Drafts stay drafts: a listed user without edit rights sees the article only when it is published.

## Public article access

Article responses include `is_public` and `access`. New articles default to `false` (`account`); PATCH accepts only a JSON boolean for `is_public`.
Set `published: true` and `is_public: true` to permit anonymous reading through the existing reader URL, image URLs, and PDF routes.
Setting only `is_public` does not publish a draft. `is_public: false` requires a user account again.
All `/api/v1/articles/` operations still require a bearer key. Existing scopes, user edit permissions, and ETags still apply.
A read-only key cannot change public access or read drafts, even when its owner is an editor.
Package downloads remain restricted to signed-in users. Search-engine indexing remains disabled.

## Share links with link previews

API version 1.9.0 adds `share_image` to article create, read, and update, and `share_url` to article responses.
`share_image` is the `id` of an image from `POST /article-images/`, or `null` to remove it. The image must be PNG or
JPEG, at least 600 × 315 pixels (1200 × 630 is best), and at most 5 MB; otherwise the answer is `400` on
`share_image`. As in article bodies, a key may use only its owner's uploads or images of articles the owner can read.

```sh
curl -X PATCH https://athena.moratechnology.com/api/v1/articles/my-guide/ \
  -H "Authorization: Bearer $ATHENA_API_KEY" -H "If-Match: $ETAG" \
  -H "Content-Type: application/json" -d '{"share_image": "8b0c5d6e-..."}'
```

- `share_url` is `https://athena.moratechnology.com/s/{slug}` when the article has a share image, else `null`.
  Chat apps (WhatsApp, Teams, Slack) read the title, summary and image from that page; people who open it go to
  `/#/content/{slug}`.
- **The preview is public.** For a published article that is not restricted, anyone who has the link sees the title,
  the summary and the image, also when the article is account-only. The article body stays behind its access rule.
- Drafts, restricted articles, articles without a share image and unknown slugs answer the same `302` to
  `/#/content/{slug}`, with no article data. `/s/{slug}/image` serves the image only in the preview case, else `404`.
- The share image counts as a use of the image, so the image cleanup keeps it while it is set.

## Article videos

API version 1.10.0 accepts an MP4 video on `POST /article-images/`, with the same multipart field `file`, the same
scopes and permissions, and the same access rules as images. Athena stores the video itself, as uploaded: no
external video host, no transcoding, no adaptive bitrate.

- Format: MP4 (ISO base media file with an MP4 brand in its `ftyp` box), for example H.264 video with AAC audio. The
  server checks the bytes, not the file name. QuickTime `.mov` and other files answer `400`
  (`El video no es válido. Use un archivo MP4 (H.264 y AAC).`). It does not check the codecs: use H.264 and AAC so
  that every browser plays the video. Put the `moov` box first (`ffmpeg -movflags +faststart`) for a faster start.
- Size: at most 200 MiB (images keep 10 MiB). The proxy accepts up to 512 MB on `/api/` and on the editor upload.
- Response: `content_type` is `video/mp4`; `width` and `height` come from the first video track header, or are `0`
  when the file has no sized track; `markdown` is a ready `<video>` element that works in Markdown and HTML articles.
  A video upload does not wait for the image conversion slot, so it never answers `503`.

```sh
curl --fail-with-body https://athena.moratechnology.com/api/v1/article-images/ \
  -H "Authorization: Bearer $ATHENA_API_KEY" -F 'file=@demo.mp4'
```

```json
{"id": "8b0c5d6e-...", "url": "/article-images/8b0c5d6e-.../",
 "markdown": "<video src=\"/article-images/8b0c5d6e-.../\" controls preload=\"metadata\"></video>",
 "content_type": "video/mp4", "size": 7340032, "width": 1920, "height": 1080, "sha256": "..."}
```

Put the `markdown` value in the article body. In a Markdown article the reader keeps `src`, `poster`, `controls`,
`preload`, `width`, `height`, `playsinline`, `muted`, and `loop`, and removes `autoplay`; the video fills the content
width. In an HTML article use any `<video>` markup; each `/article-images/{id}/` URL in `src`, `poster`, or
`<source src>` counts as a use and is served as a signed URL, like an image:

```html
<video controls preload="metadata" poster="/article-images/{image-id}/">
  <source src="/article-images/{video-id}/" type="video/mp4">
</video>
```

- `/article-images/{id}/` and `GET /api/v1/article-images/{id}/` answer `Range: bytes=start-end`, `bytes=start-`, and
  `bytes=-suffix` with `206 Partial Content`, `Accept-Ranges: bytes`, and `Content-Range`; a range past the end answers
  `416`. An open range (`bytes=start-`) returns at most 8 MiB, so a player asks again for the next part. `HEAD` works.
  Other `Range` forms get the whole file with `200`.
- A signed URL in an HTML article is valid for one hour after the page loads; reload the page to seek after that.
- The PDF export shows a video as a "Ver video" link to the video URL, which keeps the article's access rule.
  A video cannot be a `share_image` (`400`).
- Cleanup keeps a video while an article uses it and removes it after the same 24-hour grace period as images.
