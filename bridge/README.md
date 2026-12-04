# Run recipes from the terminal

Use the same `browser-recipes` commands on Linux, macOS, and Windows. The CLI talks to the extension through a local native messaging host. Linux and macOS use a private Unix socket. Windows uses a named pipe authenticated with a key in your desktop profile. Programs running under your desktop account can send commands while the bridge is enabled.

## Connect a browser

Install Python 3.9 or later and pipx. From the repository root, run:

```sh
pipx install ./bridge
```

1. Install the extension. Until the [store listing](../docs/chrome-web-store.md) is published, that means a [development build](../CONTRIBUTING.md#load-a-development-build). Copy its ID from the browser’s Extensions page.
2. Register the host using the same command on all three platforms.

   ```sh
   browser-recipes install YOUR_EXTENSION_ID
   ```

   For unbranded Chromium, add `--browser chromium`. On Linux, use `--browser browseros-neo` for BrowserOS neo with the `browser-claw` profile directory.
3. In Browser Recipes Settings, enable **Allow programs on this computer to run recipes**. Enable it in each profile that should accept CLI requests.

Check the connection with `browser-recipes tabs`. The Linux checkout command `./bridge/browser-recipes` also works for existing installations.

### Select a connected browser profile

Each updated extension profile registers a persistent ID with the updated native host. List the connected IDs, inspect their account labels, and give an ID a local name for scripts.

```sh
browser-recipes profiles
browser-recipes --profile PROFILE_ID accounts.list
browser-recipes --profile PROFILE_ID profiles.label work
browser-recipes --profile work tabs
browser-recipes --profile work run --adapter outlook --account alixpartners --recipe read-calendar-week
```

A single connection is selected automatically. With several connected profiles, a flag-based recipe run selects the one that has the requested adapter and account label. If multiple profiles match, supply `--profile`. Other commands, including workflow previews and follow-up run commands, take an explicit profile when several are connected. A workflow executes in one profile.

An older native host or extension appears as `default`. The CLI can discover existing tabs for a read-only recipe in that profile when the requested account matches the adapter’s pinned identity. Update both components to use persistent IDs and multiple simultaneous connections. Profile names are local to this desktop account.

### Windows: agents inside a packaged app

Claude for Windows and other apps installed as packages (MSIX) run everything they start inside a container. Writes to AppData and to the registry go to a private copy that the browser never reads. So an agent running in such an app can install and run the CLI, yet the browser never finds the host, and Settings shows "Command-line helper unavailable". To check: the agent's files appear under `%LOCALAPPDATA%\Packages\<package>\LocalCache`.

The bridge handles this:

- The host the browser starts and the CLI find each other through a key in `%USERPROFILE%\.browser-recipes`, outside AppData. (Earlier versions used `%LOCALAPPDATA%\Browser Recipes`.)
- `install` can't add the browser's registry entry from inside a package. Instead it saves `Register org.openhorizonlabs.tab_recipes for <browser>.reg` next to the manifest and says so on stderr. Double-click that file in File Explorer and confirm, then enable the bridge.
- Install pipx and the CLI from a regular terminal, not from inside the packaged app, so the executable the browser starts is in the real user folder.

## Run recipes and workflows

Use `definitions.list` to discover operations, `runs.start` to call a recipe or workflow, and `runs.get` to inspect the result or pending user action. [Parameters and examples](../docs/runs.md)

## Commands

```sh
browser-recipes catalog
browser-recipes tabs
browser-recipes run '{"tabId":123,"adapterId":"example","recipeId":"read","inputs":{}}'
browser-recipes dev.inspect '{"tabId":123,"adapterId":"example"}'
browser-recipes dev.test - < test-request.json
browser-recipes dev.failures
```

Pass an argument object as a JSON string or use `-` to read UTF-8 JSON from stdin. To avoid native argument quoting in PowerShell, pipe the JSON to the command. For example, `Get-Content -Raw request.json | browser-recipes runs.start -`.
`dev.test` accepts an object with `tabId`, `adapterId`, `recipe`, and
`inputs`. Use `catalog` and `tabs` to obtain identifiers from the browser.

On success the CLI prints JSON to stdout. On failure it exits with status 1. Browser errors appear under `error` on stdout. Local bridge errors go to stderr.

`BUSY` means another command is running. A timeout means the browser did not reply before the deadline. Check the page before retrying a command that writes data.

Disable the bridge in Settings to disconnect. Delete the manifest at the path printed by `install` to unregister the host. On Windows, you can also remove the host’s `org.openhorizonlabs.tab_recipes` entry under the browser’s per-user `NativeMessagingHosts` registry key.

## Tests

```sh
python3 -m unittest discover -s bridge
```

Existing installations can keep their registered host and socket. The original CLI path is an alias for `bridge/browser-recipes`. Keep an unpacked installation in its current directory to preserve its extension ID.

With terminal access enabled, a local caller can review and install a published community workflow. Call `community.review` with `workflowId` and inspect its adapter origins and recipe IDs. Pass the returned `digest` and the same `workflowId` to `community.install`. This uses the extension's fixed community catalog and existing library validation. Site grants are separate.

At a workflow's pending agent step, `runs.agentReview` returns the model inputs and attachment list for the current `runId` and `actionId`. A local caller can then use `runs.agent` with the same IDs, a reviewed prompt, model and selected attachment indices. Both operations enforce the extension's site-sharing settings. This uses the signed-in ChatGPT plan. Inspect the returned text before using `runs.resume` to accept it.

## Update an installed recipe

Enable **Allow programs on this computer to run recipes** in Browser Recipes Settings. Pass the installed adapter ID and a JSON file containing the complete recipe with its existing ID.

```sh
browser-recipes --profile Artium recipes.update --adapter google-calendar --file read-calendar-week.json
```

Use `--file -` to pipe the recipe JSON through stdin. Clients can also call `recipes.update` with an object containing `adapterId` and `recipe`. Omit `--profile` if only one browser profile is connected.

The library validates the replacement against the installed adapter and checks dependent workflows before saving. The command replaces one editable recipe and leaves the adapter, site permissions, and sibling recipes as they were. The next run uses the saved definition. Pending runs detect definition changes before resuming.

## Run by account label

In **Settings → Site access**, enter the exact identity shown by the app, enter an integration account label, and choose **Label this account**. You can name multiple identities for one adapter. To label an account already pinned in Settings from the CLI:

```sh
browser-recipes accounts.list
browser-recipes accounts.label '{"adapterId":"outlook","label":"217castle.com"}'
browser-recipes accounts.label '{"adapterId":"google-calendar","label":"personal"}'
browser-recipes run --adapter outlook --account 217castle.com --recipe read-calendar-week
browser-recipes runs.start '{"kind":"workflow","workflowId":"outlook-to-google-calendar","accounts":{"source":"217castle.com","destination":"personal"},"inputs":{"firstDay":"2026-11-08","lastDay":"2026-11-14","sourceTimeZone":"America/New_York","destinationTimeZone":"America/New_York"}}'
```

Add `--inputs '{"first-day":"2026-11-08","last-day":"2026-11-14"}'` for a date range. For string values, you can also repeat `--input NAME=VALUE` as in `workflow preview`.

The extension looks for matching tabs across the selected profile’s windows and verifies the signed-in identity before using one. A background-only adapter retains its foreground restrictions. If it needs a new tab, it opens the recipe’s entry path (or the adapter’s app entry) in the background. A connection that needs sign-in returns a waiting run with a `pending.reviewUrl`. Open the review, choose **Open app in browser**, sign in, then return to the review to resume. The extension checks the identity again. Existing callers can still supply tab IDs.

## Preview a workflow from a script

Pass account labels by workflow role and named workflow inputs. This command uses the extension’s signed-in ChatGPT connection for agent steps. The custom prompt applies to this run.

```sh
browser-recipes workflow preview outlook-to-google-calendar \
  --account source=217castle.com --account destination=personal \
  --input firstDay=2026-11-08 --input lastDay=2026-11-14 \
  --input sourceTimeZone=America/New_York --input destinationTimeZone=America/New_York \
  --prompt 'Ignore Google Calendar holidays and skip canceled Outlook events.'
```

Read `status` in the JSON response. At a selection, `preview` includes `choices` and `details`. At a write approval, sign-in, missing input, or attachment review, `waiting` identifies the pending action. A read-only workflow that finishes without a selection returns `completed` and its result. Errors exit nonzero. The CLI handles run and action IDs internally. Use `--model` to select a different available model.

## Run a saved workflow

Install a workflow in the controlling profile with its required adapters already installed.

```sh
jq '{workflow:.}' path/to/workflow.json | browser-recipes --profile work workflows.install -
browser-recipes workflow run example --preset example
browser-recipes workflow status example --preset example
browser-recipes workflow open example --preset example
```

Save the invocation as a private JSON file in `~/.config/browser-recipes/example.json` or pass its path. A minimal preset has `workflow`, `profile`, `accounts` keyed by role, and `inputs`. Use `timezone` with `{"daysFromToday": 0}` for a rolling date. The runner fixes those dates at the start of each run.

* Bind a read in another profile with `"remoteRoles":{"source":{"profile":"personal","account":"me"}}`. Cross-profile workflows support deterministic steps. Browser Recipes checks the remote recipe’s read contract and account before returning data.
* Bind a handoff step with `"handoffs":{"compare":["node","compare.mjs"]}`. Only configure trusted, repeatable local commands. The CLI sends the step inputs as JSON on stdin and reads one JSON value from stdout. It runs in the preset’s directory.
* Enable a text-only ChatGPT step with `"agentSteps":{"summarize":"gpt-6.2-sol"}`. The browser checks the step’s model-sharing settings. Attachments require interactive review.
* To preauthorize a write, map its step ID in `approvedWrites` to the exact workflow revision from the run record. An uncertain write always waits for verification. With no write approvals the CLI pauses at each write.
* Set `"focusOnAttention":true` to foreground the bound app tab and window for a sign-in or account check. A background-only action activates the run's review page in the target window. This runs once per pending action, independently of notifications. Use `workflow open` to focus the current action again. Existing presets with `reviewOpeners` enable this behavior for their configured profiles and can use those launchers with older extensions. Set `profileLaunchers` by profile selector to start a disconnected browser profile.
* The runner stores its checkpoint and latest completed result under `$XDG_STATE_HOME/browser-recipes/workflows`. `workflow status` works offline. After reviewing a failed or interrupted run, `--new-run` starts a fresh invocation. A preset may list transient error codes in `retryReadErrorCodes` to retry them in a read-only workflow whose local handoffs are repeatable.

For Linux user scheduling, install the two templates from `bridge/systemd` in `~/.config/systemd/user`, run `systemctl --user daemon-reload`, and enable `browser-recipes-workflow@example.timer`. The template uses `~/.local/bin/browser-recipes` and a preset named after the workflow. It checks pending work every minute and starts a fresh run every `intervalMinutes` (default 30). Completed output goes to the private result file. Use `systemctl --user disable --now browser-recipes-workflow@example.timer` to stop scheduling.
