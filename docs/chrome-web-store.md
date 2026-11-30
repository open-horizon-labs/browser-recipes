# Chrome Web Store release

**Status: published, unlisted.** [Browser Recipes in the Chrome Web Store](https://chromewebstore.google.com/detail/browser-recipes/lgddpblpdcbipdfbpnchigiiphakkohd), item ID `lgddpblpdcbipdfbpnchigiiphakkohd`. Version 0.1.0 is published. 0.2.0 (readFile, and the Google Docs and Google Drive recipes) was submitted on 2026-11-30 and publishes automatically when approved. The development build in [CONTRIBUTING.md](../CONTRIBUTING.md#load-a-development-build) is for contributors only.

The listing is for the general Browser Recipes extension, not for one site or workflow. It installs the runtime with no site access, and users then add recipes from Settings: the reviewed included recipes, the community catalog, or a file. Every user-facing install instruction points to this one listing.

This page lists what the publisher has to do, the listing text and privacy answers drafted for their review, and the parts of setup the store release doesn't cover. Update the status line and add the listing URL when the item is approved.

## Why the store

A store install is the normal path in Chrome and Chromium browsers. The browser shows the permission prompt, installs the extension, and updates it. The store also gives the extension one fixed ID. The terminal bridge's native messaging registration names that ID, so every install can use the same registration.

## What only the publisher can do

An agent or contributor can't do these steps. They need the publisher's own Google account, their acceptance of agreements, and a payment.

1. **Decide who publishes.** Choose the Google account or group publisher that will own the listing for Open Horizon Labs. The publisher name appears on the listing.
2. **Register as a Chrome Web Store developer.** Accept the developer agreement and policies, pay the one-time registration fee, and verify the contact email. 2-Step Verification is required before publishing or updating an item. [Register](https://developer.chrome.com/docs/webstore/register) · [Account setup](https://developer.chrome.com/docs/webstore/set-up-account)
3. **Complete any trader declaration the dashboard asks for**, for distribution in the EU.
4. **Check the listing assets.** They are in the repository. The 128x128 icon ships in the package from `extension/icons/` and is declared in `extension/manifest.source.json`. Upload the 1280x800 screenshot and the 440x280 small promo tile from `store/` on the **Store listing** tab. [Listing assets](../store/README.md) · [Image requirements](https://developer.chrome.com/docs/webstore/images)
5. **Check the privacy policy.** It is [PRIVACY.md](../PRIVACY.md). Once it is on `main`, its stable URL is `https://github.com/open-horizon-labs/browser-recipes/blob/main/PRIVACY.md`. Confirm it still matches the build you upload and the Privacy tab answers below.
6. **Review and submit.** Check the drafted text below, upload the ZIP, answer the Privacy tab, enter the privacy policy URL, set **Visibility** to **Unlisted** (installable from its link, not shown in store search), and submit for review. Most reviews finish within a few days. Reviews can take longer for extensions that request broad host permissions, which this one does as optional permissions. [Review process](https://developer.chrome.com/docs/webstore/review-process)
7. **After approval,** record the item ID and store URL here, change the status line, and replace the "not available yet" notes in the [README](../README.md#get-started), [getting started](getting-started.md#install-the-extension-once), and [CONTRIBUTING](../CONTRIBUTING.md#load-a-development-build) with the store link. Those are the general install path for every recipe and workflow.

## Build the upload file

Release from `main` after the runtime changes the release needs have merged. Raise `version` in `extension/manifest.source.json` for every upload. The store rejects a version it has already accepted.

```sh
npm ci
npm test
npm run build
npm run package:store
```

`package:store` checks `dist/` against the store's upload rules, checks that `included.json` is packaged so Settings can offer the reviewed included recipes, and writes `release/browser-recipes-<version>-chrome-web-store.zip` with `manifest.json` at the root. It refuses to write the ZIP while a problem remains, such as a missing or wrongly sized 128x128 icon. The ZIP is only for uploading to the dashboard. Don't give it to users as an install.

## Draft listing text (for the publisher to review)

- **Name:** Browser Recipes
- **Summary:** Run reviewed browser recipes on an explicitly selected tab.
- **Category:** Workflow & Planning
- **Description:** Browser Recipes runs saved recipes in a tab where you're already signed in. A recipe is a reviewed list of steps for one site, such as reading a calendar week or listing an album's photos. Install recipes from the included set, the community catalog, or a file, grant access to each site they use, and run them from the side panel. Recipes can run in a background tab, so you can keep using your current tab. Workflows chain recipes and can include a ChatGPT step, which needs a separate local helper and your own ChatGPT sign-in. Programs on your computer can also run recipes, but only if you install the local bridge and turn it on in Settings. Open Horizon Labs runs no server for Browser Recipes and receives none of your data.

### Single purpose

Run user-installed, reviewed recipes and workflows that read from or act on websites the user has granted, in the user's own signed-in tabs, and pass their results to the user or to local tools the user has set up, including a ChatGPT step that filters or transforms those results.

### Permission justifications

| Permission | Justification |
| --- | --- |
| `activeTab` | Lets the user start a recipe on the tab they are viewing when they click the toolbar button. |
| `alarms` | While the user has enabled the local bridge, checks every 30 seconds that it is still connected and reconnects it if not. |
| `nativeMessaging` | Connects to optional programs the user installs separately: the local bridge, which the user enables in Settings so scripts on the same computer can run recipes and get results; the local ChatGPT helper; and read-only data source hosts. Nothing connects unless the user installs and sets these up. |
| `scripting` | Runs a recipe's declared steps (read text, click, fill) in the tab the user chose, on sites the user has granted. |
| `sidePanel` | Shows the recipe runner in the browser side panel. |
| `storage` | Keeps installed recipes, site settings, and run history on this computer. |
| Optional host permissions `http://*/*`, `https://*/*` | Nothing is granted at install. When the user installs a recipe for a site, the extension asks Chrome for access to that site's origin only. If the user pairs the ChatGPT helper, it asks for `http://127.0.0.1/*` to reach that helper on the same computer. Access can be revoked in Settings. |

### Remote code

No remote code. All JavaScript ships in the package. The community catalog and recipe files are JSON data. The extension validates them against its schema and interprets them. It never runs them as code.

### Data use

This section summarizes [PRIVACY.md](../PRIVACY.md). If the two disagree, fix them before certifying anything.

**What the extension handles.** It reads page content (text, links, images, documents) on sites the user has granted, while a recipe or workflow the user started, or a local program the user allowed, is running. To check that the right account is signed in, it reads the account name or email address a site displays, and stores it with the label the user gives that account. With developer tools on, the recorder notes which controls the user clicks or fills on a granted page, by selector, to draft a recipe. It never records typed values, visible text, or URLs.

**What it stores, all in the browser profile.** Installed recipes, site choices, account labels, and settings stay until the user removes them. Run records (what ran, when, its status, completed steps, output names) stay until the user deletes the run. Run results and inputs live in session storage, which the browser clears when it closes. Large results go to IndexedDB, encrypted with a key held only in session storage. The failed-step log keeps the last 30 failures: recipe, step, error code, and timings, with no page text or form values. Uninstalling removes all of it.

**Where data goes.** Open Horizon Labs runs no server and receives nothing. Data leaves the browser only:

- to a site the user granted, when a recipe writes to it in the user's own session;
- to GitHub, as an ordinary request with no cookies or user data, when the user browses or refreshes the community catalog;
- to programs on the same computer, only after the user installs the bridge and turns on **Allow programs on this computer to run recipes**. With developer tools on, those programs can also inspect a granted page, capture the visible granted tab, and read the failed-step log;
- to OpenAI, through the local ChatGPT helper, only after the user installs it and signs in with their own ChatGPT account. Data from a site is eligible only while **Use data from this site in AI prompts** is checked for that site. It's checked by default. Requests started in the extension show the data for review before sending. A program the user allowed through the bridge can send a workflow step's data without that review, within the same per-site setting. The extension never connects to OpenAI itself.

Each of these transfers happens at the user's direction to carry out the single purpose. The extension doesn't sell data, use it for advertising, or use it to determine creditworthiness or for lending.

**Privacy tab answers.** The extension runs whatever recipes the user installs, so answer for the extension as a whole, not for one recipe. Declare:

- **Website content**: page text, images, links, and documents recipes read.
- **Personally identifiable information**: the signed-in account names and email addresses read for the account check and stored with labels, and the names and addresses on pages recipes read.
- **Personal communications**: recipes read email, calendar events, and messages, for example the Outlook and Google Calendar workflow.
- **Financial and payment information**: catalog recipes read expense reports, for example the Concur draft review workflow.
- **User activity**: the developer-mode recorder notes which controls the user clicks or fills.

Don't declare **Authentication information**, **Health information**, **Location**, or **Web history**. The extension doesn't read or store site passwords. The ChatGPT sign-in tokens stay in the helper's file, not in the extension. The tab list it builds holds tab IDs matched to installed recipes, not browsing history. Add a category if a new recipe or feature changes this.

Then certify the three limited-use statements: no selling or transferring outside the approved use cases, no use or transfer unrelated to the single purpose, and no use for creditworthiness or lending. Certify them only if this section is still accurate for the build you upload.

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
