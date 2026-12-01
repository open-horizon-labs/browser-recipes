# Writing a browser recipe

An adapter describes a single exact HTTP(S) origin. Use a separate adapter for a different host, scheme or port. To start discovery for a new site, import its adapter file under **Installed library**, grant site access, and enable developer tools. When you have a recipe, import its file and choose this adapter as its owner.

```json
{
  "id": "my-app",
  "title": "My app",
  "origin": "https://app.example.com",
  "targets": { "heading": "main h1" }
}
```

Run `tabs` to get the tab ID, then `dev.inspect` to list controls and same-origin links. Choose a selector that matches one element. Prefer an app-defined ID or data attribute when available. Put the selector in `targets` to reuse it across recipes.

## Recipe format

A recipe contains an `id`, `title`, ordered `steps` and optionally `inputs`. Identifiers for adapters, recipes, targets, inputs and output keys use lower-case letters, digits and hyphens, beginning with a letter. Names in `as` must be unique within a recipe. A recipe has up to 30 steps. Inputs use `{"type":"string"}` or `{"type":"attachment"}`, and may set `"required":true`. Referenced inputs must be supplied.

| Operation | Fields in addition to `op` | Effect |
| --- | --- | --- |
| `navigate` | `path` | Navigate the selected tab to a same-origin absolute path. |
| `followLink` | `target`, `match` | Navigate the selected tab to a uniquely matched rendered link. The destination must stay within the adapter’s declared paths. |
| `readValue` | `target`, `as` | Read a visible read-only text control. Credential controls are excluded. |
| `assertValue` | `target`, either `input` or `value` | Verify that a supported control has the exact expected string value. |
| `assertValues` | `target`, `input` | Verify the exact values of visible controls in document order. The string input contains a JSON array of strings. |
| `read` | `target`, `as` | Return the element's rendered text. |
| `readList` | `target`, `as`, optional `attributes`, `text`, `waitMs`, `minRows`, and `scroll` with `key` | Return visible matches as rows with `text` and `attributes`. |
| `assert` | `target`, optional `text` or `attribute` and `input` | Check visibility, a rendered text substring, or an exact `aria-label` value from a string input. |
| `fill` | `target`, `input` | Set a supported form control's value and dispatch input and change events. |
| `click` | `target` | Click an enabled element. This can submit a transaction. |
| `document` | `target`, `as` | Extract the selected page region as Markdown. The current path must be within the adapter's `documentPaths`. |
| `readAttachment` | `target`, `allowedPathPrefix`, `as` | Fetch the target link in the tab's session. The prefix must appear in `documentPaths`. |
| `readImage` | `target`, `match` with `input` and `"attribute":"href"`, `as`, optional `size` | Download the image rendered for one exact link. The adapter must declare `media`. See [Images](#images). |
| `readFile` | `as` | Download the file open in the tab, unconverted, from the adapter's declared file host. The adapter must declare `files`. See [Files](#files). |
| `attach` | `target`, `input` | Set a file input from a JSON object with `name`, `mimeType` and `base64` (up to 384 KiB of input bytes). |

A step that takes `target` can instead supply a CSS `selector` directly. Every step resolves its selector inside the adapter’s scoped document. A missing or ambiguous single-element target stops the run. Most operations require a visible element. After a write, read back the saved value to check that the app accepted it.

`readList` returns up to 500 visible rows, each with rendered text and the requested public attributes when present. Supported attributes are `aria-label`, `aria-checked`, `aria-selected`, `aria-expanded`, `data-eventid`, `data-calitemid`, `data-datekey`, `label`, `checked`, and `href`. For links, `href` returns the absolute HTTP or HTTPS URL and omits URLs with credentials. The `label` attribute returns the associated form label or explicit ARIA label. For a checkbox, `checked` reports its current state as `"true"` or `"false"`. Use `text` for a case-insensitive substring match and `waitMs` (up to 8000) to wait for a result. An empty list can be legitimate. Add an `assert` on a control unique to the starting view when a recipe needs to distinguish an empty result from the wrong page.

Some pages render a long list only near the viewport and drop rows that scroll far away, such as a photo grid. Add `"scroll": true` and a `key` naming one of the requested `attributes` (for example `"key": "href"`) to read the whole list: the step scrolls the list's container from the top in screen-sized steps, keeps each row once by its key, stops when scrolling no longer moves or finds anything new (or after 40 seconds), and puts the scroll position back. Rows come back in page order, up to 500. On a `readImage` step with a `match`, `"scroll": true` does the same search for one element: if the matched link isn't rendered, the step scrolls the list from the top until it appears (or the list stops moving) and reads it there.

For a selector that matches repeated controls, add `"match": {"text": "Save"}`
or supply the expected text with `"match": {"input": "choice"}`. The runtime
compares whitespace-normalized text exactly, then requires one visible match
(except for `readList`). Set `attribute` to `aria-label` for that attribute or
to `label` for an associated form label. Set `within` to a CSS selector to
match the nearest ancestor’s rendered text instead. Caller text stays separate
from the selector.

Set `"backgroundOnly": true` on an adapter to stop a run before any step
while its tab is active.

## Attachments

Declare a directory with a trailing slash, as in `"documentPaths":["/files/"]`. An entry such as `/download.do` grants that exact endpoint and accepts query parameters. The extension rejects redirects and limits downloads to 8 MiB. It converts text PDFs, DOCX, XLSX and PPTX locally and returns `{kind:"markdown",name,markdown}` when text is available. For an image, scan, or file it cannot convert, it returns `{kind:"file",name,mimeType,base64}`. The caller decides whether to send the file to a model.

## Images

`readImage` returns the image a page renders for one link the caller names, without opening the link. The adapter declares where images may come from:

```json
"media": { "origins": ["https://images.example.com"], "sizing": "google-fife" }
```

The step needs `"match": {"input": "item-url", "attribute": "href"}`. The input must equal the link's absolute URL exactly, as `readList` returns it in `attributes.href`. The link must point to a path below the current page, so a link to another album or folder never matches. Inside the link, the page must render exactly one image, as an `img` or a single CSS background image, from an HTTPS origin in `media.origins`.

Set `size` (256–4096) to request an image bounded by that many pixels on each side. Sizing rewrites the image URL, so the adapter must declare a supported `sizing` scheme. `google-fife` replaces the options after `=` in the last path segment with `=wSIZE-hSIZE-no`. Without `size`, the runtime fetches the rendered URL unchanged.

The page only names the exact image. The extension's background downloads it, with the browser's cookies for the image host first and then without, and rejects redirects and non-image responses, limiting the image to 8 MiB. (A page script's download follows the page's cross-site rules even with host permissions, so a browser that blocks third-party cookies could refuse it.) The image hosts in `media.origins` are part of the adapter's site access: Settings lists them under **Site access**, and the user grants each one. The output is `{kind:"file",name,mimeType,base64,width,height}`. The image URL is not returned. A missing link fails with `TARGET_UNAVAILABLE`, a duplicate with `AMBIGUOUS_TARGET`, and a link outside the current page with `PATH_NOT_ALLOWED`. An image from an undeclared origin fails with `MEDIA_NOT_ALLOWED`. No single rendered image, or a failed or non-image download, fails with `IMAGE_UNAVAILABLE`, and the error message says which (for example, "the picture download answered HTTP 403"). A tile with no picture yet is scrolled into view and given up to ten seconds. `readImage` counts as reading documents and attachments in site settings.

A page that isn't drawn, such as one in a minimized or covered window, never fills in lazily loaded pictures. An adapter can add `"linkedPage"` to `media` to read the picture from the linked page instead. The value names a fixed extractor in the extension; a catalog can't supply its own pattern. `google-photos` takes the one picture a Google Photos photo page pairs with that photo's ID. With a linked-page rule, a matched link whose tile has no picture after two seconds, or a link the page doesn't render, isn't scrolled to. The page returns the link itself, after the same check that it points one level inside the open page's path. The background then checks that it is exactly the caller's input, downloads that page with the browser's cookies (no redirects, 8 MiB at most), and downloads the picture as above. A page that names no picture, or more than one, for that ID fails with `IMAGE_UNAVAILABLE` ("the photo page does not name exactly one picture").

```json
"media": { "origins": ["https://photos.fife.usercontent.google.com"], "sizing": "google-fife", "linkedPage": "google-photos" }
```

## Files

`readFile` downloads the file the tab has open, for example a spreadsheet open in an online editor, and returns its original bytes. It takes no target and no inputs. The adapter declares where the file comes from:

```json
"files": {
  "origin": "https://download.example.com",
  "path": "/download",
  "pages": ["/sheets/d/{id}/", "/sheets/u/{user}/d/{id}/"],
  "query": { "id": "{id}", "account": "{user}" },
  "defaults": { "user": "0" }
}
```

The runtime matches the tab's path against `pages`, in order. A `{name}` segment matches one path segment of letters, digits, `_` and `-`; a template ending in `/` matches longer paths too. It then builds `origin` + `path` with `query`, filling each `{name}` from the matched page path or from `defaults`. The caller can't supply any part of the address, so a recipe can only download the file that's open. Templates must lie inside the adapter's `paths`.

The extension's background fetches the file with the browser's cookies for `files.origin`. That origin is part of the adapter's site access, so granting the adapter grants it too. The fetch rejects redirects, responses from another origin, HTML pages such as a sign-in or error page, empty files and files over 8 MiB. Nothing is converted. The output is `{kind:"file",name,mimeType,base64}`, with `name` taken from the response's `Content-Disposition`. If the tab moves to another page during the download, the run fails with `ORIGIN_CHANGED` and the bytes are discarded. A page outside the templates fails with `PATH_NOT_ALLOWED`, a refused or non-file response with `FILE_UNAVAILABLE`, and a file over the limit with `OUTPUT_TOO_LARGE`. `readFile` counts as reading documents and attachments in site settings, for the adapter's origin and for `files.origin`.

### Files listed on the page

A folder view lists many files, so the open page isn't the file. Declare `item` in `files` to name the query value that comes from the page instead of the path. A `readFile` step for such an adapter must name a target and match one caller input exactly against `data-id`:

```json
"files": {
  "origin": "https://download.example.com",
  "path": "/download",
  "item": "id",
  "pages": ["/drive/folders/{folder}", "/drive/u/{user}/folders/{folder}", "/drive/my-drive"],
  "query": { "id": "{id}", "account": "{user}" },
  "defaults": { "user": "0" }
}
```

```json
{ "op": "readFile", "target": "files", "match": { "input": "file-id", "attribute": "data-id" }, "as": "file" }
```

The page step finds visible elements under the target whose `data-id` equals the input, and returns only that ID. Several matches with the same ID, such as a row and a cell inside it, count as one file. If the page doesn't list that ID, the run fails with `TARGET_UNAVAILABLE` and nothing is fetched. The background then builds the address from the declared host as above, with `item` filled from the page and the other values from the path or `defaults`. `item` can't also appear in a page template or `defaults`, and with `item` set, a template may be a plain path with no values. To show the caller which IDs exist, use `readList` with `attributes: ["data-id"]`.

## Included recipes

`extension/included.json` lists reviewed catalog definitions that ship with the extension. Settings shows them under **Community catalog** before any network request, marked **Included**. Nothing is installed or granted until the user chooses **Install**, then grants the site under **Site access**. When the community catalog loads, an included adapter replaces the community copy with the same ID, because the included copy is known to run on this extension version. `catalog.json`, the set of always-installed definitions, stays empty.

Copy definitions into `included.json` only from a reviewed catalog commit, for example with `node scripts/pack.mjs --adapters-only` in the catalog checkout, and keep them free of account, album or document identifiers. `tests/included.test.js` checks the file. An extension update can change `included.json`; installed copies change only when the user chooses **Update**.

## Repair a failed recipe

Keep the CLI error and the catalog commit you ran. With developer tools enabled, `dev.failures` lists recent failures. Find the reported step in the recipe, inspect its target with `dev.inspect`, and test the change with `dev.test`. Save the corrected recipe in the adapter’s `recipes/` directory. If you changed a shared selector, rerun every recipe that uses it.

## Account checks, paths and embedded apps

An adapter can declare `paths`, an array of exact paths or directory prefixes ending in a slash. A framed app also declares `frame` with its own `origin` and `paths`. The user grants both origins in Settings. Each operation resolves exactly one matching direct child frame in the selected tab. A duplicate frame or a changed document stops the run. Use same-origin page controls for navigation within a frame.

Set `identity` to a unique account control outside page content, for example `{"selector":"header [data-account]","attribute":"aria-label"}`. Set the expected identifier in Settings before the first run, or let the first run remember its displayed value. Later steps check the visible control again before using the page. The user can forget that binding under Site access. A display name shared by several users is insufficient evidence for an account-specific adapter.

For an app whose route includes an account index, a navigation step may specify `under`. For example, `{"op":"navigate","under":"/calendar/u/","path":"/r/settings/export"}` preserves the selected tab’s existing account segment. A missing or invalid segment stops navigation.

## Widget input

By default, `fill` sets the native control value and dispatches input and change. A widget that commits on Enter or focus-leave can declare `"commit":"enter"` or `"commit":"focusout"`. Controls that listen for a tap can declare `"gesture":"tap"` on a click. These events run inside the selected document. They do not move the desktop cursor or give the tab focus. Use `assertValue` or a saved-record read to verify the application accepted the change.

For accounts whose identifier is visible only in a flyout, `identity.reveal` declares a unique trigger and panel selector. The site must allow control clicks to reveal the account. For an email identity, a collapsed panel can also identify the account when the visible trigger explicitly controls that panel through aria-controls and the unique identity field contains the email as plain text. This supports Outlook in a background tab. Otherwise the runtime reads the visible panel and dismisses a panel it opened. `format: "email"` requires an email-shaped identifier.

Use `minRows: 1` with a bounded `waitMs` on a `readList` receipt step to report a missing receipt as a failure. Inspect the receipt for partial success or an application error.


### Query prefills and exact editor paths

A `navigate` step can declare a `query` object mapping fixed parameter names
to string inputs. The runtime URL-encodes the values and preserves its regular
origin and path checks. The same-account navigation form keeps the current
account segment before appending the declared path.

A step that addresses a DOM target can set `at: {"path":"/exact/page"}`.
Add `"under":"/account/"` to match the exact route below the current
account segment. The runtime checks that path in the target document. Use this
on a save control shared by new-item and existing-item editors.

### Action discovery and sign-in

Recipes may declare a stable `kind` such as `get`, `list`, `create`, `update` or `submit`, and an `effect` of `read` or `write`. The discovery contract returns these fields alongside named inputs and output names derived from `as` in step order. Earlier catalogs use the kind `action` and infer the effect. Clicking, filling and attaching always require write approval, including clicks that open a read-only detail panel. A catalog author can explicitly mark a higher-impact action as a write.

An adapter can declare its app entry point and evidence of a sign-in challenge:

```json
{
  "auth": {
    "entryPath": "/app/",
    "origins": ["https://login.example.com"],
    "paths": ["/sign-in", "/sign-in/"],
    "signedOutSelector": "form[data-view='sign-in']"
  }
}
```

`entryPath` is a path on the approved adapter origin. A trailing slash in `paths` matches a directory. `origins` lists exact HTTPS identity providers for the selected tab. Use a selector unique to the signed-out state. Only the visible marker's presence is checked on the approved app origin. Sign-in provider origins receive no scripting permission from this declaration.

Opening the app or sign-in tab requires a person to choose the pending action in the extension. If Chrome hides the selected tab's URL, this action opens the configured app entry in a new tab. Resume checks the current app origin, allowed path and any configured account identity. An account mismatch stops the run. For a background-only adapter, return to the runner before resuming.
