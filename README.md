# Browser Recipes

Many web apps have no Model Context Protocol (MCP) server an agent can call. An agent can still use the app through a browser or computer-use tool. For a recurring task, that often means inspecting the same pages, finding the same controls, and deciding where to click on every run. Most computer-use tools also take over the active window and mouse pointer while the agent works.

Browser Recipes lets an agent inspect the app once and save the navigation, actions, and checks as a JSON recipe. The Chromium extension runs those steps in a signed-in tab. A recipe can run in the background without taking over your cursor or calling a model.

This repo contains the extension, recipe interpreter, and CLI. The companion catalog contains the adapters, recipes, and workflows you install in the extension. [Browser Recipes Catalog](https://github.com/open-horizon-labs/browser-recipes-catalog)

## Get started

> **Not available to install yet.** Browser Recipes will be installed from the Chrome Web Store in Chrome or another Chromium browser. It isn't published there yet, so there is no install link. [Release status](docs/chrome-web-store.md) Contributors can load a development build. [Contributor setup](CONTRIBUTING.md#load-a-development-build)

Once the listing is published:

1. Install **Browser Recipes** from the Chrome Web Store. [Extension setup](docs/getting-started.md)
2. Open **Settings → Browse community catalog**, install a recipe or workflow, and grant access to the sites it uses.
3. Open the app, then open **Browser Recipes** and choose a recipe. For a workflow, open **Workflows**.

For workflows that use ChatGPT, set up the local helper on your platform. The optional terminal bridge lets scripts and agents call recipes on Linux, macOS, and Windows. [ChatGPT setup](docs/chatgpt-agent.md) · [CLI setup](bridge/README.md)

## Features

- **Run in a background tab.** Keep working in another tab while a recipe uses your signed-in session.
- **Run recipes from the side panel.** Pick a recipe for your current tab. If the app needs sign-in, the run pauses and gives you a link to open it. Scripts and agents can also call recipes through the optional CLI and receive JSON. [CLI examples](bridge/README.md#run-by-account-label)
- **Combine recipes across apps.** Pass results between recipes, use ChatGPT to filter or transform data, and pause for approval before a write.
- **Read attachments through the signed-in session.** A recipe can fetch a document from an allowed app path. The extension extracts text from supported PDFs and Office files locally, or returns the file bytes as base64. [Attachment formats and limits](docs/recipes.md#attachments)
- **Record a task to draft a recipe.** In developer mode, record your actions or let an agent inspect the page controls. The recording produces editable steps with placeholders for field values. Test the draft against the app before sharing it. [Authoring guide](docs/getting-started.md)
- **See where a run failed.** Run history shows when each step ran and which earlier outputs it used. The failure report identifies the failed operation and target so an author can reproduce the problem and test a fix. [Run history](docs/runs.md)

## Architecture

A browser-use agent can inspect a page and choose its next action as it goes. Browser Recipes captures those decisions in a recipe so the same task can run again from a button or a script. If the app changes, update the adapter or recipe for the next run.

```mermaid
flowchart LR
    Author["Person or agent"] -->|"Inspect the app or record a task"| Catalog["Adapters, recipes, and workflows"]
    Catalog -->|"Install definitions"| Extension["Browser Recipes extension"]
    Caller["Side panel or CLI"] -->|"Start a run with inputs"| Extension
    Extension -->|"Execute recipe steps"| Tab["Signed-in app tab"]
    Tab -->|"Return page data"| Extension
    Extension -->|"Return results or ask for input"| Caller
    Extension <-->|"Data and reply for an optional workflow step"| ChatGPT
```

- **The adapter** names the site and maps controls to browser selectors. **The recipe** declares ordered steps, inputs, and outputs. [Recipe format](docs/recipes.md)
- **The extension** checks access to the site and executes those steps through Chromium APIs in your existing session. A background run leaves the selected tab and cursor free. Chrome remote debugging can stay disabled. [Runtime design](docs/design.md)
- **The workflow** connects recipes across apps, passes results between steps, and pauses for sign-in, review, or approval. An optional ChatGPT step processes the data the workflow sends it. Browser actions still run through recipes. [Workflows and run history](docs/runs.md)

### Rerun a recipe without a model

A model can help write a recipe once. After you install it, the extension runs the saved steps directly. For example, the Outlook week recipe checks the calendar view and reads the event rows. On the next run, it reads the events Outlook shows then and returns them as JSON. There is no model call to find the controls, decide what to do next, or read the result.

A workflow built from recipes and local transforms runs the same way. **A workflow calls ChatGPT only when it reaches a model step**, such as filtering canceled events in the calendar preview. The calendar reads and the comparison still run in the extension. [Outlook read recipe](https://github.com/open-horizon-labs/browser-recipes-catalog/blob/main/adapters/outlook/recipes/read-calendar-week.json) · [Calendar workflow](docs/calendar-sync.md)

## Examples

### Read Outlook events from the shell

Read the visible calendar week in a background tab. Here, `217castle.com` is the label configured for the signed-in Outlook account. [Set up the CLI and account labels](bridge/README.md#run-by-account-label)

```sh
browser-recipes run --adapter outlook --account 217castle.com --recipe read-calendar-week
```

For a specific date range, pass both dates as JSON. The recipe returns the matching rows in `outputs.events`.

```sh
browser-recipes run --adapter outlook --account 217castle.com --recipe read-calendar-week \
  --inputs '{"first-day":"2026-11-08","last-day":"2026-11-14"}'
```

For a daily agenda, pass the same date twice. This example uses the shell’s local date and prints each event from the JSON result.

```sh
today=$(date +%F)
agenda=$(browser-recipes run --adapter outlook --account 217castle.com --recipe read-calendar-week \
  --input first-day="$today" --input last-day="$today") || exit 1
printf '%s\n' "$agenda" | jq -r '.outputs.events[] | .attributes["aria-label"] // .text'
```

### Preview an Outlook to Google Calendar sync

Compare Outlook and Google Calendar before copying events. In the extension, review the event data and give ChatGPT a filter such as “skip canceled meetings.” The CLI can run the same preview. Here, `personal` is the Google Calendar account label. [Workflow definition](https://github.com/open-horizon-labs/browser-recipes-catalog/blob/main/workflows/outlook-to-google-calendar.json)

```sh
browser-recipes workflow preview outlook-to-google-calendar \
  --account source=217castle.com --account destination=personal \
  --input firstDay=2026-11-08 --input lastDay=2026-11-14 \
  --input sourceTimeZone=America/New_York --input destinationTimeZone=America/New_York \
  --prompt 'Ignore Google Calendar holidays and skip canceled Outlook events.'
```

The command stops at preview. A script can read the proposed imports from `choices` and inspect overlaps and unresolved events in `details`. [Calendar workflow guide](docs/calendar-sync.md)

### Check expense report status in Concur

Install **Check expense report and reimbursement status** to see the reports under **Active Reports** in Manage Expenses, with the amounts and statuses Concur displays. Run it from the panel for a quick check or read `outputs.reports` from a script. [Concur recipe](https://github.com/open-horizon-labs/browser-recipes-catalog/blob/main/adapters/concur/recipes/list-active-reports.json)

## Running on a managed desktop

**Chrome remote debugging can stay disabled.** The extension uses Chrome’s scripting API to run steps in your signed-in tab. Grant access to each site in Browser Recipes settings. To run recipes from the CLI, install the native messaging host. [Extension permissions](extension/manifest.source.json) · [Local bridge](bridge/README.md)

Review an adapter before granting its origin. A recipe can submit data using your signed-in account, and programs running under your desktop account can call the bridge while it is enabled. Discovery output and successful reads may contain private page content.

The browser and target tab must stay open. An adapter can target the main document or one declared, independently permitted frame. Check support for an app’s widgets, embedded frames, and flows that require a user gesture before relying on a recipe.

## Contribute

- **Add or fix an app recipe.** Find the app’s adapter in the catalog and test your changes against the site. [Catalog contributor guide](https://github.com/open-horizon-labs/browser-recipes-catalog#contributing)
- **Change the extension or CLI.** Build the runtime and run the unit and browser tests. [Runtime contributor guide](CONTRIBUTING.md)
