# Chrome Web Store release

**Status: not published.** Browser Recipes has no Chrome Web Store listing, so there is no store install link yet. Until there is one, people who aren't developers can't install the extension the normal way. The development build in [CONTRIBUTING.md](../CONTRIBUTING.md#load-a-development-build) is for contributors only.

This page lists what the publisher has to do, the listing text and privacy answers drafted for their review, and the parts of setup the store release doesn't cover. Update the status line and add the listing URL when the item is approved.

## Why the store

A store install is the normal path in Chrome and Chromium browsers. The browser shows the permission prompt, installs the extension, and updates it. The store also gives the extension one fixed ID. The terminal bridge's native messaging registration names that ID, so every install can use the same registration.

## What only the publisher can do

An agent or contributor can't do these steps. They need the publisher's own Google account, their acceptance of agreements, and a payment.

1. **Decide who publishes.** Choose the Google account or group publisher that will own the listing for Open Horizon Labs. The publisher name appears on the listing.
2. **Register as a Chrome Web Store developer.** Accept the developer agreement and policies, pay the one-time registration fee, and verify the contact email. 2-Step Verification is required before publishing or updating an item. [Register](https://developer.chrome.com/docs/webstore/register) · [Account setup](https://developer.chrome.com/docs/webstore/set-up-account)
3. **Complete any trader declaration the dashboard asks for**, for distribution in the EU.
4. **Provide the listing assets.** You need a 128x128 PNG icon (artwork 96x96 with 16 px of transparent padding) and at least one screenshot at 1280x800 or 640x400. The 440x280 promo tile is optional. Add the icon to `extension/icons/` and to `icons` in `extension/manifest.source.json`. [Image requirements](https://developer.chrome.com/docs/webstore/images)
5. **Publish a privacy policy** at a stable URL, and make sure it matches the data answers below.
6. **Review and submit.** Check the drafted text below, upload the ZIP, answer the Privacy tab, set **Visibility** to **Unlisted** (installable from its link, not shown in store search), and submit for review. Most reviews finish within a few days. Reviews can take longer for extensions that request broad host permissions, which this one does as optional permissions. [Review process](https://developer.chrome.com/docs/webstore/review-process)
7. **After approval,** record the item ID and store URL here and in the README, and change the status line.

## Build the upload file

Release from `main` after the runtime changes the release needs have merged. Raise `version` in `extension/manifest.source.json` for every upload. The store rejects a version it has already accepted.

```sh
npm ci
npm test
npm run build
npm run package:store
```

`package:store` checks `dist/` against the store's upload rules, checks that `included.json` is packaged so Settings can offer the reviewed included recipes, and writes `release/browser-recipes-<version>-chrome-web-store.zip` with `manifest.json` at the root. It refuses to write the ZIP while a problem remains. **Right now it stops because the manifest has no 128x128 icon.** The ZIP is only for uploading to the dashboard. Don't give it to users as an install.

## Draft listing text (for the publisher to review)

- **Name:** Browser Recipes
- **Summary:** Run reviewed browser recipes on an explicitly selected tab.
- **Category:** Workflow & Planning (or Developer Tools)
- **Description:** Browser Recipes runs saved recipes in a tab where you're already signed in. A recipe is a reviewed list of steps for one site, such as reading a calendar week or listing an album's photos. Install recipes from the community catalog or a file, grant access to each site they use, and run them from the side panel. Recipes can run in a background tab, so you can keep using your current tab. Programs on your computer can also run recipes, but only if you turn that on in Settings and install the local bridge.

### Single purpose

Run user-installed, reviewed recipes that read from or act on websites the user has granted, in the user's own signed-in tabs.

### Permission justifications

| Permission | Justification |
| --- | --- |
| `activeTab` | Lets the user start a recipe on the tab they are viewing when they click the toolbar button. |
| `alarms` | While the user has enabled the local bridge, checks every 30 seconds that it is still connected and reconnects it if not. |
| `nativeMessaging` | Connects to the optional local bridge, which the user installs separately and enables in Settings, so scripts on the same computer can run recipes and get results. Also connects to the optional local ChatGPT helper. Nothing connects unless the user installs and enables these. |
| `scripting` | Runs a recipe's declared steps (read text, click, fill) in the tab the user chose, on sites the user has granted. |
| `sidePanel` | Shows the recipe runner in the browser side panel. |
| `storage` | Keeps installed recipes, site settings, and run history on this computer. |
| Optional host permissions `http://*/*`, `https://*/*` | Nothing is granted at install. When the user installs a recipe for a site, the extension asks Chrome for access to that site's origin only. Access can be revoked in Settings. |

### Remote code

No remote code. All JavaScript ships in the package. The community catalog and recipe files are JSON data. The extension validates them against its schema and interprets them. It never runs them as code.

### Data use (check against the privacy policy before certifying)

- The extension reads page content only on sites the user has granted, while running a recipe the user started.
- Recipes, settings, and run history stay in the browser's local extension storage.
- Results go to the side panel. They go to local programs only when the user has enabled the local bridge, and to ChatGPT only when the user sends a reviewed request.
- The extension has no server of its own and doesn't sell or transfer data, or use it for advertising or creditworthiness.

On the Privacy tab, declare **Website content**, and any other category that applies to the recipes you promote. Then certify the limited-use statements only if this description is accurate for the build you upload.

## Setup the store release doesn't cover

### The local bridge on a fresh Mac

The store installs only the extension. Running recipes from a terminal, an agent, or Claude Desktop also needs the native messaging host, and today installing it takes Python, `pipx`, and the command `browser-recipes install <extension ID>` in Terminal. That's a developer setup, not a normal install. After the store assigns the ID, the host registration can name that one fixed ID. A normal install would then be either of these:

- An app the user already installs writes the host registration itself. A Claude Desktop extension that bundles the bridge could do this.
- A signed and notarized macOS installer. That requires an Apple Developer Program membership.

Neither exists yet.

### BrowserOS

BrowserOS is built on Chromium. A store install there is expected to work the way it does in Chrome, but nobody has checked it against a published listing. `browser-recipes install --browser browseros-neo` registers the bridge only on Linux. On macOS and Windows the command offers only `chrome` and `chromium`.

### Firefox

There is no Firefox build, and the current extension can't be signed as an XPI unchanged. Firefox doesn't support `background.service_worker` and uses `background.scripts` instead. The side panel would have to be ported to Firefox's `sidebar_action`. Firefox registers native hosts with `allowed_extensions` rather than `allowed_origins`, and it needs a `browser_specific_settings.gecko.id`. A signed XPI from addons.mozilla.org would also need a Mozilla publisher account. That port isn't planned. Chrome and Chromium browsers are the supported targets.
