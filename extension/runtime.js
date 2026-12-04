import {addGoogleCalendarSources} from './google-calendar-source.js';
import { requestedRange, readCalendarRange } from './calendar-range.js';
import { adapterGranted, assertSiteOperation, boundAccount, canReadActiveTab, frameTarget, withinPaths } from './scope.js';
import { hasOrigin } from './access.js';
import { readAttachment } from './attachments.js';
import { FileError, downloadFile } from './files.js';
import { ImageError, downloadImage, linkedPhotoPage, pictureFromLinkedPage } from './media.js';
import { executeDom } from './dom.js';
import { RecipeError, originOf, record, validateInputs, validateRecipe } from './schema.js';

const MAX_BINARY_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_METADATA_OUTPUT_BYTES = 760000;

const errors = {
  ACTIVE_TAB: 'This adapter requires an inactive tab.',
  LIST_INCOMPLETE: 'The page did not show the expected result. Check the destination before retrying a write.',
  ACCOUNT_UNAVAILABLE: 'The app did not show an unambiguous account identity.',
  ACCOUNT_CHANGED: 'The signed-in account changed or could not be identified. Check Site access in Settings.',
  AMBIGUOUS_TARGET: 'The selector matched more than one element.',
  IMAGE_UNAVAILABLE: 'The page did not render exactly one readable image for that link.',
  MEDIA_NOT_ALLOWED: 'The image is outside the adapter’s declared media origins.',
  ASSERTION_FAILED: 'The page did not satisfy the assertion.',
  ATTACHMENT_FAILED: 'Could not read or convert the attachment.',
  CONTROL_DISABLED: 'The target control is disabled.',
  FILE_UNAVAILABLE: 'The file host did not return the open file. Check that the signed-in account can download it.',
  INVALID_SELECTOR: 'The recipe target is not a valid CSS selector.',
  NAVIGATION_TIMEOUT: 'The tab did not finish navigating within 10 seconds.',
  ORIGIN_CHANGED: 'The tab is outside the adapter origin or is unavailable.',
  OUTPUT_TOO_LARGE: 'The result exceeds the response limit.',
  PATH_NOT_ALLOWED: 'The document is outside the adapter’s declared document paths.',
  PERMISSION_REQUIRED: 'Grant the adapter origin in extension settings.',
  SCRIPT_FAILED: 'The browser could not complete the page operation.',
  TARGET_UNAVAILABLE: 'The target was missing or hidden.',
  UNSUPPORTED_CONTROL: 'This element does not support the requested operation.',
  UNSUPPORTED_NAVIGATION: 'The control points outside the granted origin or the selected tab.',
  VALUE_REJECTED: 'The control rejected the supplied value.',
};

function pageError(code, reason) {
  if (!Object.hasOwn(errors, code)) return new RecipeError('SCRIPT_FAILED', errors.SCRIPT_FAILED);
  // A reason is a short fixed phrase from dom.js saying which check failed; it never carries page content.
  const detail = typeof reason === 'string' && /^[a-z0-9 ,()'-]{1,120}$/i.test(reason) ? ` (${reason})` : '';
  return new RecipeError(code, errors[code] + detail);
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function assertPermission(browser, origin) {
  if (!await hasOrigin(browser, origin)) {
    throw pageError('PERMISSION_REQUIRED');
  }
}

async function getTab(browser, tabId) {
  try {
    return await browser.tabs.get(tabId);
  } catch {
    throw pageError('ORIGIN_CHANGED');
  }
}

async function readyTab(browser, tabId, origin, isReady = () => true) {
  await assertPermission(browser, origin);
  const deadline = Date.now() + 10000;
  for (;;) {
    const tab = await getTab(browser, tabId);
    const url = tab.pendingUrl || tab.url;
    if (originOf(url) !== origin) throw pageError('ORIGIN_CHANGED');
    if (tab.status !== 'loading' && !tab.pendingUrl && originOf(tab.url) === origin && isReady(tab)) return tab;
    if (Date.now() >= deadline) throw pageError('NAVIGATION_TIMEOUT');
    await wait(100);
  }
}

async function inject(browser, tabId, operation, target = { tabId }) {
  let result;
  try {
    const responses = await browser.scripting.executeScript({
      target,
      func: executeDom,
      args: [operation],
    });
    result = responses[0]?.result;
  } catch {
    const tab = await getTab(browser, tabId);
    if (originOf(tab.pendingUrl || tab.url) !== operation.origin) throw pageError('ORIGIN_CHANGED');
    throw pageError('SCRIPT_FAILED');
  }
  if (!result?.ok) throw pageError(result?.code, result?.reason);
  return result.value;
}

function binaryOutput(result) {
  const { kind, name, mimeType, bytes } = result;
  if (bytes.length > MAX_BINARY_OUTPUT_BYTES) throw pageError('OUTPUT_TOO_LARGE');
  const chunks = [];
  for (let index = 0; index < bytes.length; index += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + 8192)));
  }
  return { kind, name, mimeType, base64: btoa(chunks.join('')) };
}

const imageTypes = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };

function imageOutput(result) {
  const { mimeType, base64, width, height } = result ?? {};
  if (!Object.hasOwn(imageTypes, mimeType) || typeof base64 !== 'string' || !base64 ||
      base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64) ||
      ![width, height].every(value => Number.isSafeInteger(value) && value > 0)) throw pageError('IMAGE_UNAVAILABLE');
  if (base64.length / 4 * 3 > MAX_BINARY_OUTPUT_BYTES + 2) throw pageError('OUTPUT_TOO_LARGE');
  return { kind: 'file', name: `image.${imageTypes[mimeType]}`, mimeType, base64, width, height };
}

async function navigateTo(browser, tab, adapter, destination) {
  const { id: tabId, url: previousUrl } = tab;
  if (adapter.frame || originOf(destination) !== adapter.origin ||
      !withinPaths(new URL(destination).pathname, adapter.paths)) throw pageError('PATH_NOT_ALLOWED');
  if (previousUrl === destination) return;
  try {
    await browser.tabs.update(tabId, { url: destination });
  } catch {
    throw pageError('SCRIPT_FAILED');
  }
  await readyTab(browser, tabId, adapter.origin, current => current.url !== previousUrl);
}

async function runStep(browser, tabId, adapter, step, inputs, identity, recipe) {
  const { origin } = adapter;
  const tab = await readyTab(browser, tabId, origin);
  await assertSiteOperation(browser,adapter,step.op);
  if (adapter.backgroundOnly && tab.active && !canReadActiveTab(adapter,recipe,tab)) throw pageError('ACTIVE_TAB');
  if (!withinPaths(new URL(tab.url).pathname,adapter.paths)) throw pageError('PATH_NOT_ALLOWED');
  if (adapter.frame && !await hasOrigin(browser,adapter.frame.origin)) throw pageError('PERMISSION_REQUIRED');
  const target = await frameTarget(browser,tabId,adapter);
  const expected = await boundAccount(browser,target,adapter,{identity});
  const context = {origin:adapter.frame?.origin ?? origin, paths:adapter.frame?.paths ?? adapter.paths, identity:adapter.identity, expected};
  if (step.op === 'navigate') {
    let path = step.path;
    if (step.under) {
      const current = new URL(tab.url).pathname;
      const account = current.slice(step.under.length).split('/')[0];
      if (!current.startsWith(step.under) || !/^[a-zA-Z0-9_-]+$/.test(account)) throw pageError('PATH_NOT_ALLOWED');
      path = step.under + account + step.path;
    }
    if (adapter.frame || !withinPaths(new URL(path,origin).pathname,adapter.paths)) throw pageError('PATH_NOT_ALLOWED');
    if (expected) await inject(browser,tabId,{...context,op:'identity'},target);
    const destination = new URL(path, origin);
    for (const [key, input] of Object.entries(step.query ?? {})) {
      if (Object.hasOwn(inputs, input)) destination.searchParams.set(key, inputs[input]);
    }
    if (destination.href.length > 16_384) throw pageError('INVALID_INPUTS');
    await navigateTo(browser, { ...tab, id: tabId }, adapter, destination.href);
    return undefined;
  }
  if (step.op === 'readFile') {
    // The background fetches the open file from the adapter's declared file host; the page never sees it.
    if (adapter.frame || !adapter.files) throw pageError('UNSUPPORTED_CONTROL');
    await assertPermission(browser, adapter.files.origin);
    if (expected) await inject(browser,tabId,{...context,op:'identity'},target);
    // A listed file: the page confirms the caller's exact ID is on an element the recipe names.
    const listed = step.match ? await inject(browser, tabId, {
      ...context, op: 'readFile', selector: step.selector ?? adapter.targets?.[step.target],
      match: { ...step.match, text: inputs[step.match.input] },
    }, target) : undefined;
    if (step.match && listed !== inputs[step.match.input]) throw pageError('TARGET_UNAVAILABLE');
    let file;
    try {
      file = await downloadFile(adapter.files, tab.url, globalThis.fetch, listed);
    } catch (error) {
      throw pageError(error instanceof FileError ? error.code : 'FILE_UNAVAILABLE');
    }
    if ((await getTab(browser, tabId)).url !== tab.url) throw pageError('ORIGIN_CHANGED');
    return binaryOutput(file);
  }
  const output = await inject(browser, tabId, {
    ...context, op: step.op, at:step.at, commit:step.commit, gesture:step.gesture, selector: step.selector ?? adapter.targets?.[step.target],
    input: step.input ? inputs[step.input] : step.value, text: step.text, attribute: step.attribute,
    match: step.match && { ...step.match, text: step.match.text ?? inputs[step.match.input] },
    documentPaths: adapter.documentPaths, attributes: step.attributes, minRows:step.minRows, waitMs: step.waitMs,
    ...(step.scroll ? { scroll: true, ...(step.key ? { key: step.key } : {}) } : {}),
    ...(step.op === 'readImage' ? { media: adapter.media, size: step.size } : {}),
  }, target);
  if (step.op === 'followLink') {
    await navigateTo(browser, { ...tab, id: tabId }, adapter, output);
    return undefined;
  } else if (step.op === 'click') {
    await readyTab(browser, tabId, origin);
  } else if (step.op === 'readImage') {
    // The page named the picture, or (with a linked-page rule) the photo's own page; the background downloads the
    // picture from the declared media host.
    let source = output?.source;
    if (output && Object.hasOwn(output, 'linked')) {
      const page = adapter.media?.linkedPage && output.linked === inputs[step.match.input]
        ? linkedPhotoPage(output.linked, tab.url, adapter.origin) : null;
      if (!page) throw pageError('PATH_NOT_ALLOWED');
      try {
        source = await pictureFromLinkedPage(page, adapter.media, step.size);
      } catch (error) {
        throw error instanceof ImageError ? pageError(error.code, error.reason) : pageError('IMAGE_UNAVAILABLE');
      }
    }
    let host;
    try { host = new URL(source).origin; } catch { throw pageError('IMAGE_UNAVAILABLE'); }
    if (!adapter.media?.origins?.includes(host)) throw pageError('MEDIA_NOT_ALLOWED');
    await assertPermission(browser, host);
    let image;
    try {
      image = await downloadImage(source, adapter.media);
    } catch (error) {
      throw error instanceof ImageError ? pageError(error.code, error.reason) : pageError('IMAGE_UNAVAILABLE');
    }
    if ((await getTab(browser, tabId)).url !== tab.url) throw pageError('ORIGIN_CHANGED');
    return imageOutput(image);
  } else if (step.op === 'readAttachment') {
    let result;
    try {
      result = await readAttachment(browser, tabId, { ...output, allowedPathPrefix: step.allowedPathPrefix, target, topUrl:tab.url });
    } catch (error) {
      const attachmentErrors = {
        'file-too-large': 'OUTPUT_TOO_LARGE',
        'out-of-scope': 'PATH_NOT_ALLOWED',
        'tab-changed': 'ORIGIN_CHANGED',
      };
      throw pageError(Object.hasOwn(attachmentErrors, error?.code) ? attachmentErrors[error.code] : 'ATTACHMENT_FAILED');
    }
    return result.kind === 'file' ? binaryOutput(result) : result;
  }
  return output;
}

function validateArgs(args, allowed) {
  if (!record(args) || Object.keys(args).some(key => !allowed.includes(key))) {
    throw new RecipeError('INVALID_ARGUMENTS', 'The command received an unexpected argument.');
  }
}

export function createDispatcher(browser, loadCatalog) {
  const runningTabs = new Set();
  let logWrite = Promise.resolve();

  function logFailure(failure) {
    logWrite = logWrite.catch(() => {}).then(async () => {
      const { failures = [] } = await browser.storage.local.get('failures');
      await browser.storage.local.set({ failures: [failure, ...failures].slice(0, 30) });
    });
    return logWrite.catch(() => {});
  }

  async function run(tabId, adapter, recipe, inputs, runId = crypto.randomUUID(), identity) {
    if (runningTabs.has(tabId)) throw new RecipeError('TAB_BUSY', 'A recipe is already using the selected tab.');
    runningTabs.add(tabId);
    const outputs = Object.create(null);
    const metadata = Object.create(null);
    const completed = [];
    let binaryBytes = 0;
    const startedAt = performance.now();
    let stepStartedAt = startedAt;
    let index = 0;
    try {
      const bounds = recipe.calendarRange && requestedRange(inputs);
      if (bounds && recipe.entryPath) {
        const tab = await readyTab(browser, tabId, adapter.origin);
        const current = new URL(tab.url).pathname;
        const prefix = recipe.accountPrefix;
        const base = prefix?.slice(0, -1).replace(/[^/]+$/, '');
        const under = prefix && current.startsWith(prefix) ? prefix : undefined;
        const path = under ? '/' + recipe.entryPath.slice(base.length) : recipe.entryPath;
        const entry = under ? under + current.slice(under.length).split('/')[0] + path : path;
        if (current !== entry && !current.startsWith(entry.replace(/\/$/, '') + '/')) {
          await runStep(browser, tabId, adapter, {op:'navigate', path, under}, inputs, identity, recipe);
        }
      }
      let ranged;
      for (const [offset, step] of recipe.steps.entries()) {
        index = offset;
        stepStartedAt = performance.now();
        const execute = operation => runStep(browser, tabId, adapter, operation, inputs, identity, recipe);
        if (bounds && ['events','range'].includes(step.as) && !ranged) {
          const rangeStep = recipe.steps.find(s => s.as === 'range');
          const rowsStep = recipe.steps.find(s => s.as === 'events');
          ranged = await readCalendarRange(bounds, () => execute(rangeStep), direction => {
            const word = direction < 0 ? 'previous' : 'next';
            const selector = 'button[aria-label="'+word+' week" i],button[aria-label^="Go to '+word+' week " i]';
            return execute({op:'click',selector});
          }, () => execute(rowsStep));
        }
        const value = ranged && Object.hasOwn(ranged,step.as) ? ranged[step.as] : await execute(step);
        if (step.as) {
          outputs[step.as] = value;
          if (value?.kind === 'file') {
            const { base64, ...fileMetadata } = value;
            const padding = base64.endsWith('==') ? 2 : Number(base64.endsWith('='));
            binaryBytes += (base64.length * 3) / 4 - padding;
            metadata[step.as] = fileMetadata;
          } else {
            metadata[step.as] = value;
          }
          if (binaryBytes > MAX_BINARY_OUTPUT_BYTES ||
            new TextEncoder().encode(JSON.stringify(metadata)).length > MAX_METADATA_OUTPUT_BYTES) {
            throw pageError('OUTPUT_TOO_LARGE');
          }
        }
        completed.push({ step: offset + 1, op: step.op, elapsedMs: Math.round(performance.now() - stepStartedAt) });
      }
      if (adapter.id === 'google-calendar' && recipe.id === 'read-calendar-week' && Array.isArray(outputs.events)) {
        outputs.events = addGoogleCalendarSources(outputs.events, outputs["calendar-identities"]);
        metadata.events = outputs.events;
        if (new TextEncoder().encode(JSON.stringify(metadata)).length > MAX_METADATA_OUTPUT_BYTES) {
          throw pageError('OUTPUT_TOO_LARGE');
        }
      }
      return { runId, outputs };
    } catch (cause) {
      const reason = cause instanceof RecipeError ? cause : pageError('SCRIPT_FAILED');
      const step = recipe.steps[index];
      const details = {
        runId, adapterId: adapter.id, recipeId: recipe.id,
        step: index + 1, op: step.op, ...(step.target ? { target: step.target } : {}),
        elapsedMs: Math.round(performance.now() - startedAt),
        stepElapsedMs: Math.round(performance.now() - stepStartedAt),
        completed,
      };
      await logFailure({ ...details, timestamp: new Date().toISOString(), code: reason.code });
      throw new RecipeError(reason.code, reason.message, details);
    } finally {
      runningTabs.delete(tabId);
    }
  }

  return async (command, args = {}, runtimeRunId, identity) => {
    if (typeof command === 'string' && command.startsWith('dev.')) {
      const { devMode } = await browser.storage.local.get('devMode');
      if (devMode !== true) throw new RecipeError('DEV_DISABLED', 'Enable developer tools in extension settings.');
    }

    if (command === 'dev.failures') {
      validateArgs(args, []);
      await logWrite.catch(() => {});
      const { failures = [] } = await browser.storage.local.get('failures');
      return failures;
    }
    if (command === 'catalog' || command === 'tabs') {
      validateArgs(args, []);
      const catalog = await loadCatalog();
      const granted = [];
      for (const adapter of catalog) {
        if (await adapterGranted(browser, adapter)) granted.push(adapter);
      }
      if (command === 'catalog') {
        return granted.map(({ id, title, origin, recipes }) => ({
          id, title, origin, recipes: recipes.map(({ id, title, inputs = {}, steps }) => ({
            id, title,
            inputs: Object.fromEntries(Object.entries(inputs).map(([name, definition]) => [
              name,
              steps.some(step => step.input === name) ? { ...definition, required: true } : definition,
            ])),
          })),
        }));
      }
      const tabs = await browser.tabs.query({});
      return tabs.flatMap(tab => {
        const url = tab.pendingUrl || tab.url;
        const origin = originOf(url);
        if (!origin) return [];
        const { pathname } = new URL(url);
        const adapterIds = granted.filter(adapter => adapter.origin === origin && withinPaths(pathname, adapter.paths))
          .map(adapter => adapter.id);
        return adapterIds.length && Number.isInteger(tab.id) ? [{ tabId: tab.id, adapterIds }] : [];
      });
    }

    const keys = {
      run: ['tabId', 'adapterId', 'recipeId', 'inputs'],
      'dev.inspect': ['tabId', 'adapterId'],
      'dev.test': ['tabId', 'adapterId', 'recipe', 'inputs'],
    };
    if (typeof command !== 'string' || !Object.hasOwn(keys, command)) {
      throw new RecipeError('UNKNOWN_COMMAND', 'This command is not supported.');
    }
    validateArgs(args, keys[command]);
    if (!Number.isSafeInteger(args.tabId) || args.tabId < 0) {
      throw new RecipeError('TAB_REQUIRED', 'Provide an explicit browser tab ID.');
    }
    const catalog = await loadCatalog();
    const adapter = catalog.find(entry => entry.id === args.adapterId);
    if (!adapter) throw new RecipeError('ADAPTER_NOT_FOUND', 'This adapter is not installed.');
    await assertPermission(browser, adapter.origin);
    if (command === 'dev.inspect') {
      await assertSiteOperation(browser,adapter,'inspect');
      const tab = await readyTab(browser, args.tabId, adapter.origin);
      if (!withinPaths(new URL(tab.url).pathname,adapter.paths)) throw pageError('PATH_NOT_ALLOWED');
      if (!await adapterGranted(browser,adapter)) throw pageError('PERMISSION_REQUIRED');
      const target = await frameTarget(browser,args.tabId,adapter);
      return await inject(browser,args.tabId,{origin:adapter.frame?.origin ?? adapter.origin,paths:adapter.frame?.paths ?? adapter.paths,
        identity:adapter.identity,expected:await boundAccount(browser,target,adapter),op:'inspect'},target);
    }
    const recipe = command === 'dev.test'
      ? validateRecipe(args.recipe, adapter)
      : adapter.recipes.find(entry => entry.id === args.recipeId);
    if (!recipe) throw new RecipeError('RECIPE_NOT_FOUND', 'This recipe is not installed.');
    const inputs = args.inputs === undefined ? {} : args.inputs;
    validateInputs(recipe, inputs);
    return await run(args.tabId, adapter, recipe, inputs, runtimeRunId, identity);
  };
}

export function safeError(error) {
  if (error instanceof RecipeError) return { code: error.code, message: error.message, ...error.details };
  return { code: 'INTERNAL_ERROR', message: 'The extension could not complete the command.' };
}
