# Browser Recipes privacy policy

Effective November 29, 2026.

Browser Recipes is an open-source browser extension from Open Horizon Labs. This policy covers the extension and the optional local programs in this repository: the terminal bridge and the ChatGPT helper. The [source code](https://github.com/open-horizon-labs/browser-recipes) is public, so you can check every statement here against it.

## Summary

- Open Horizon Labs runs no server for Browser Recipes. We don't receive, collect, or store your data, and the extension contains no analytics or tracking.
- The extension reads and acts on a website only after you grant access to that site, and only while a recipe or workflow you started, or a local program you allowed, is running.
- What the extension stores stays in your browser profile on your computer.
- Data leaves your browser only in the cases listed under [When data leaves your browser](#when-data-leaves-your-browser).

## What the extension accesses

**Websites you grant.** The extension asks for no site access at install. When you install a recipe, it asks your browser for access to that recipe's site, for example `https://calendar.google.com`. While a recipe runs, it works in your signed-in tab on that site. Depending on the recipe, it reads text, lists, links, images, or documents from the page or from the image servers that site uses, fills in fields, clicks buttons, uploads a file you chose, or downloads a file the page links to. Page content can include personal information, such as email addresses, calendar events, messages, or photos, because the recipe works with whatever the site shows you.

**Signed-in account names.** When a recipe needs a specific account, the extension reads the account name or email address the site displays to check that the right account is signed in. If you give the account a label in Settings, the extension saves the label with that account name.

**Tabs.** The extension lists your open tabs so you can choose where a recipe runs. It can open a site's page in a background tab when a recipe needs it.

**Your own inputs.** Values you type into a recipe, files you attach, and prompts you write for ChatGPT steps.

## What the extension stores

Everything below is stored in your browser profile on your computer, in the extension's own storage.

| Data | How long it stays |
| --- | --- |
| Installed recipes and workflows, site access choices, account labels, and settings | Until you change or remove them, or uninstall the extension |
| The pairing code for the optional ChatGPT helper | Until you remove it in Settings or uninstall the extension |
| Run records: what ran, when, its status, which steps finished, and the names of its outputs | Until you delete the run on the Runs page or uninstall the extension |
| Run results and inputs | In browser session storage, which the browser clears when it closes. Most runs remove their data sooner, when the run ends. Large results are written to the extension's IndexedDB, encrypted with a key held only in session storage, so they can't be read after the browser closes. |
| Error details for the last 30 failed steps: the recipe and step, an error code, and timings. No page text or form values. | Replaced as new failures occur, or until you uninstall the extension |

Uninstalling the extension deletes all of its storage.

## When data leaves your browser

**Websites you grant.** Recipes act on sites as you, in your signed-in session. A recipe that writes, such as a workflow that copies calendar events from one site to another, sends data to the site it writes to. That site's own privacy policy then applies.

**The community catalog.** When you choose to browse or refresh the community catalog, or a local program you allowed asks to review a community workflow, the extension downloads `catalog.json` from GitHub (`raw.githubusercontent.com`). The request sends no cookies and none of your data, but GitHub receives the usual request information, such as your IP address and browser version. [GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement) applies.

**Programs on your computer (optional, off by default).** If you install the terminal bridge and turn on **Allow programs on this computer to run recipes** in Settings, programs running under your account on the same computer can ask the extension to run recipes and receive their results. These programs can include scripts and AI agents you run. What they do with the results is up to them. Turn the setting off to stop this.

**ChatGPT (optional).** Some workflow steps and the Guide can use your ChatGPT plan. This only works after you install the local ChatGPT helper and sign in with ChatGPT through it. Data from a site can go to ChatGPT only while **Use data from this site in AI prompts** is checked for that site. It's checked by default. You can uncheck it under **Allowed operations** for the site in Settings. In the extension, you review the data and attachments before they're sent and can remove what you don't want to share. If the terminal bridge is on, a program on your computer can also send a workflow step's data to ChatGPT, within the same per-site setting. The helper on your computer sends the request to OpenAI and returns the reply. Its sign-in tokens are stored in a file in your user configuration folder on your computer. OpenAI handles that data under its own terms and privacy policy. The extension itself doesn't connect to OpenAI.

**Data sources (optional, off by default).** If you set up a read-only data source host, such as the ServiceNow source, that program on your computer signs in to the service with the credential you configured and returns records to the extension. The credential stays in the host's configuration file and isn't given to the extension. Records from a source can go into a ChatGPT prompt only if you check **Use data from** that source **in AI prompts** in Settings. It's unchecked until you check it.

**Developer tools (optional, off by default).** If you turn on developer tools in Settings, a local program you allowed can inspect a granted page, test draft recipes, capture an image of the visible page in the active granted tab, read the log of failed steps, and record a task. A recording notes which controls you click or fill on a granted page, by selector. It never includes the values you type, the page's text, or its URLs. The results go to that local program.

The extension doesn't sell your data, use it for advertising, or use it to decide creditworthiness or lending. Because Open Horizon Labs receives none of your data, we have nothing to share with anyone else.

## Recipes from others

Recipes and workflows are JSON definitions that the extension checks against its schema and interprets. They can't run their own code. Community recipes are written by contributors and published in the [public catalog](https://github.com/open-horizon-labs/browser-recipes-catalog), where you can read each one. Check which sites a recipe uses before you install it and grant access.

## Your choices

- Revoke a site's access in Browser Recipes Settings or on your browser's extension details page.
- Delete runs on the Runs page.
- Leave the terminal bridge, the ChatGPT helper, data sources, and developer tools off, which is the default.
- Turn off **Use data from this site in AI prompts** for any site.
- Uninstall the extension to remove everything it stored.

## Children

Browser Recipes isn't directed at children under 13, and we don't knowingly collect anyone's data.

## Changes

We'll update this page when the extension's data handling changes and change the effective date at the top. The [history of this file](https://github.com/open-horizon-labs/browser-recipes/commits/main/PRIVACY.md) shows every change.

## Contact

Ask questions or report a privacy concern by [opening an issue](https://github.com/open-horizon-labs/browser-recipes/issues).
