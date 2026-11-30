import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadFile, fileName, fileUrl } from '../extension/files.js';
import { executeDom } from '../extension/dom.js';
import { createDispatcher } from '../extension/runtime.js';
import { canReadActiveTab, operationOrigins } from '../extension/scope.js';
import { validateCatalog, validateRecipe } from '../extension/schema.js';

const origin = 'https://sheets.example.test';
const fileOrigin = 'https://download.example.test';
const files = {
  origin: fileOrigin,
  path: '/download',
  pages: ['/spreadsheets/d/{id}/', '/spreadsheets/u/{user}/d/{id}/'],
  query: { id: '{id}', export: 'download', authuser: '{user}' },
  defaults: { user: '0' },
};
const page = (path = '/spreadsheets/d/FILE_1-x/edit') => origin + path + '?gid=7#gid=7';
const xlsx = new Uint8Array([0x50, 0x4b, 3, 4, 9, 8, 7]);
const headers = (extra = {}) => ({
  'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'content-disposition': `attachment; filename="Inventory.xlsx"; filename*=UTF-8''Copy%20of%20Inventory%2010-31.xlsx`,
  ...extra,
});

function fetcher(respond = () => new Response(xlsx, { headers: headers() })) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return respond(url);
  };
  return { calls, fetchImpl };
}

test('builds the download address only from the open page path', () => {
  assert.equal(fileUrl(files, page())?.href, `${fileOrigin}/download?id=FILE_1-x&export=download&authuser=0`);
  assert.equal(fileUrl(files, page('/spreadsheets/u/2/d/FILE2/edit'))?.href,
    `${fileOrigin}/download?id=FILE2&export=download&authuser=2`);
  for (const path of [
    '/spreadsheets/d/FILE1', '/spreadsheets/d/', '/spreadsheets/x/FILE1/edit', '/document/d/FILE1/edit',
    '/spreadsheets/d/FILE%2F1/edit', '/spreadsheets/d/FILE.1/edit', '/spreadsheets/u/1/x/FILE1/edit',
  ]) assert.equal(fileUrl(files, page(path)), null, path);
  assert.equal(fileUrl({ ...files, defaults: undefined }, page()), null, 'a query value without a source is refused');
});

test('downloads with the browser session, unconverted, and names the file from the response', async () => {
  const { calls, fetchImpl } = fetcher();
  const file = await downloadFile(files, page(), fetchImpl);
  assert.deepEqual({ ...file, bytes: [...file.bytes] }, {
    kind: 'file', name: 'Copy of Inventory 10-31.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: [...xlsx],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${fileOrigin}/download?id=FILE_1-x&export=download&authuser=0`);
  assert.equal(calls[0].options.credentials, 'include');
  assert.equal(calls[0].options.redirect, 'error');
});

test('reads plain and unsafe filenames safely', () => {
  assert.equal(fileName('attachment; filename="a \\"b\\".xlsx"'), 'a "b".xlsx');
  assert.equal(fileName('attachment; filename=../../x.xlsx'), '.._.._x.xlsx');
  assert.equal(fileName("attachment; filename*=UTF-8''%E0%A4%A"), 'download');
  assert.equal(fileName(null), 'download');
});

test('rejects sign-in pages, errors, redirects, other hosts, empty and oversized files', async () => {
  const cases = [
    [() => new Response('<html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }), 'FILE_UNAVAILABLE'],
    [() => new Response(xlsx, { status: 403, headers: headers() }), 'FILE_UNAVAILABLE'],
    [() => Object.defineProperty(new Response(xlsx, { headers: headers() }), 'redirected', { value: true }), 'FILE_UNAVAILABLE'],
    [() => Object.defineProperty(new Response(xlsx, { headers: headers() }), 'url', { value: 'https://elsewhere.example.test/x' }), 'FILE_UNAVAILABLE'],
    [() => { throw new TypeError('redirect'); }, 'FILE_UNAVAILABLE'],
    [() => new Response(new Uint8Array(), { headers: headers() }), 'FILE_UNAVAILABLE'],
    [() => new Response(xlsx, { headers: headers({ 'content-length': String(9 * 1024 * 1024) }) }), 'OUTPUT_TOO_LARGE'],
    [() => new Response(new Uint8Array(8 * 1024 * 1024 + 1), { headers: headers() }), 'OUTPUT_TOO_LARGE'],
  ];
  for (const [respond, code] of cases) {
    await assert.rejects(downloadFile(files, page(), fetcher(respond).fetchImpl), { code });
  }
  const { calls, fetchImpl } = fetcher();
  await assert.rejects(downloadFile(files, page('/spreadsheets/x/FILE1/edit'), fetchImpl), { code: 'PATH_NOT_ALLOWED' });
  assert.equal(calls.length, 0, 'nothing is fetched for a page outside the templates');
});

const adapter = {
  id: 'sheets', title: 'Sheets', origin, paths: ['/spreadsheets/'], files,
  recipes: [{ id: 'download', title: 'Download', kind: 'get', effect: 'read', steps: [{ op: 'readFile', as: 'file' }] }],
};

test('schema requires a declared HTTPS file host and page templates inside the adapter paths', () => {
  assert.doesNotThrow(() => validateCatalog([adapter]));
  const recipe = adapter.recipes[0];
  assert.throws(() => validateRecipe(recipe, { ...adapter, files: undefined }), /Invalid recipe step/);
  for (const bad of [
    { op: 'readFile', as: 'file', target: 'x' }, { op: 'readFile', as: 'file', selector: 'a' }, { op: 'readFile' },
  ]) assert.throws(() => validateRecipe({ ...recipe, steps: [bad] }, adapter), /Invalid recipe step/);
  for (const bad of [
    { ...files, origin: 'http://download.example.test' }, { ...files, origin: 'https://*.example.test' },
    { ...files, origin: fileOrigin + '/x' }, { ...files, path: '/download?x=1' }, { ...files, path: '/../x' },
    { ...files, pages: [] }, { ...files, pages: ['/spreadsheets/d/'] }, { ...files, pages: ['/spreadsheets/../{id}/'] },
    { ...files, pages: ['//x/{id}/'] }, { ...files, pages: ['/spreadsheets/d/{ID}/'] },
    { ...files, pages: ['/drive/d/{id}/'] }, { ...files, query: {} }, { ...files, query: { id: '{id}&x=1' } },
    { ...files, query: { id: '{other}' } }, { ...files, defaults: undefined }, { ...files, defaults: { user: '../' } },
    { ...files, extra: true },
  ]) assert.throws(() => validateCatalog([{ ...adapter, files: bad }]), /adapter files/, JSON.stringify(bad));
});

test('the file host is part of the adapter grant and readFile counts as reading documents', () => {
  assert.deepEqual(operationOrigins(adapter), [origin, fileOrigin]);
  assert.equal(canReadActiveTab(adapter, adapter.recipes[0], { url: page() }), true);
});

const tab = { url: page() };

function harness({ approved = [origin, fileOrigin] } = {}) {
  tab.url = page();
  const storage = { approvedOrigins: approved };
  const browser = {
    permissions: { async contains() { return true; } },
    storage: { local: { async get(key) { return { [key]: storage[key] }; }, async set(values) { Object.assign(storage, values); } } },
    tabs: { async get() { return { id: 7, url: tab.url, active: true, status: 'complete' }; } },
    scripting: { async executeScript() { throw new Error('readFile must not run page script'); } },
  };
  return { storage, dispatch: createDispatcher(browser, async () => [adapter]) };
}

test('the dispatcher downloads the open file in the background, gated by the file host grant', async t => {
  const { calls, fetchImpl } = fetcher();
  const previous = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  t.after(() => { globalThis.fetch = previous; });
  const args = { tabId: 7, adapterId: 'sheets', recipeId: 'download', inputs: {} };

  const { outputs } = await harness().dispatch('run', args);
  assert.deepEqual(outputs.file, {
    kind: 'file', name: 'Copy of Inventory 10-31.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', base64: Buffer.from(xlsx).toString('base64'),
  });
  assert.equal(calls.length, 1);

  await assert.rejects(harness({ approved: [origin] }).dispatch('run', args), { code: 'PERMISSION_REQUIRED' });
  const disabled = harness();
  disabled.storage[`allow:${fileOrigin}:documents`] = false;
  await assert.rejects(disabled.dispatch('run', args), { code: 'OPERATION_DISABLED' });
  assert.equal(calls.length, 1, 'no fetch without the file host grant or with documents turned off');

  // The tab moves to another file while the download runs: the bytes are discarded.
  const moving = harness();
  globalThis.fetch = async (url, options) => {
    tab.url = page('/spreadsheets/d/OTHER/edit');
    return fetchImpl(url, options);
  };
  await assert.rejects(moving.dispatch('run', args), { code: 'ORIGIN_CHANGED' });
});

// A Drive-style folder: the file ID comes from one listed row, never from the caller alone.
const driveOrigin = 'https://drive.example.test';
const listedFiles = {
  origin: fileOrigin, path: '/download', item: 'id',
  pages: ['/drive/folders/{folder}', '/drive/u/{user}/folders/{folder}', '/drive/my-drive'],
  query: { id: '{id}', export: 'download', authuser: '{user}' }, defaults: { user: '0' },
};
const folder = (path = '/drive/u/1/folders/FOLDER1') => driveOrigin + path + '?usp=sharing';
const drive = {
  id: 'drive', title: 'Drive', origin: driveOrigin, paths: ['/drive/'], files: listedFiles,
  targets: { files: '[data-id]' },
  recipes: [{
    id: 'download', title: 'Download a listed file', kind: 'get', effect: 'read',
    inputs: { 'file-id': { type: 'string', required: true } },
    steps: [{ op: 'readFile', target: 'files', match: { input: 'file-id', attribute: 'data-id' }, as: 'file' }],
  }],
};

test('a listed file ID builds the address; the folder path never supplies it', () => {
  assert.equal(fileUrl(listedFiles, folder(), 'FILE_9')?.href, `${fileOrigin}/download?id=FILE_9&export=download&authuser=1`);
  assert.equal(fileUrl(listedFiles, folder('/drive/my-drive'), 'FILE_9')?.href,
    `${fileOrigin}/download?id=FILE_9&export=download&authuser=0`);
  assert.equal(fileUrl(listedFiles, folder(), undefined), null, 'a listed-file adapter needs the ID from the page');
  assert.equal(fileUrl(listedFiles, folder(), 'FILE/9'), null);
  assert.equal(fileUrl(listedFiles, folder('/drive/shared-with-me'), 'FILE_9'), null);
  assert.equal(fileUrl(files, page(), 'FILE_9'), null, 'an open-file adapter takes no listed ID');
});

test('schema ties a listed-file adapter to an exact data-id match on a caller input', () => {
  assert.doesNotThrow(() => validateCatalog([drive]));
  const recipe = drive.recipes[0];
  for (const bad of [
    { op: 'readFile', as: 'file' },
    { op: 'readFile', as: 'file', target: 'files' },
    { op: 'readFile', as: 'file', target: 'files', match: { text: 'FILE_9', attribute: 'data-id' } },
    { op: 'readFile', as: 'file', target: 'files', match: { input: 'file-id', attribute: 'aria-label' } },
    { op: 'readFile', as: 'file', target: 'files', match: { input: 'file-id', attribute: 'data-id' }, at: { path: '/drive/my-drive' } },
  ]) assert.throws(() => validateRecipe({ ...recipe, steps: [bad] }, drive), /Invalid recipe step/, JSON.stringify(bad));
  assert.throws(() => validateRecipe({ ...recipe, steps: [{ op: 'readFile', as: 'file', target: 'files', match: recipe.steps[0].match }] },
    { ...drive, files }), /Invalid recipe step/, 'an open-file adapter takes no element');
  for (const bad of [
    { ...listedFiles, item: 'ID' }, { ...listedFiles, item: 'folder', pages: ['/drive/folders/{folder}'] },
    { ...listedFiles, defaults: { user: '0', id: 'X' } }, { ...listedFiles, query: { export: 'download', authuser: '{user}' } },
  ]) assert.throws(() => validateCatalog([{ ...drive, files: bad }]), /adapter files/, JSON.stringify(bad));
  assert.throws(() => validateCatalog([{ ...adapter, files: { ...files, pages: ['/spreadsheets/list'] } }]), /adapter files/,
    'a page without values is only allowed when the ID comes from the page');
});

test('the page returns only the exact listed ID, nested copies included, and nothing for an unlisted one', async t => {
  const row = (id, children = []) => ({
    id, children, getAttribute: name => (name === 'data-id' ? id : null), getClientRects: () => [1], innerText: id,
    matches: () => false, closest: () => null, localName: 'div',
    querySelectorAll: () => children.flatMap(child => [child, ...child.querySelectorAll()]),
  });
  const rows = [row('FILE_1'), row('FILE_9', [row('FILE_9')]), row('FOLDER_2')];
  const all = rows.flatMap(r => [r, ...r.querySelectorAll()]);
  const globals = {
    HTMLElement: Object, location: { origin: driveOrigin, pathname: '/drive/folders/FOLDER1', href: folder('/drive/folders/FOLDER1') },
    document: { querySelectorAll: () => all },
    getComputedStyle: () => ({ visibility: 'visible', opacity: '1', display: 'block' }),
  };
  const previous = new Map();
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  t.after(() => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const pick = id => executeDom({ origin: driveOrigin, paths: ['/drive/'], op: 'readFile', selector: '[data-id]',
    match: { input: 'file-id', attribute: 'data-id', text: id } });
  assert.deepEqual(await pick('FILE_9'), { ok: true, value: 'FILE_9' });
  assert.equal((await pick('FILE_7')).ok, false);
});

test('the dispatcher downloads only the file the page lists for the caller', async t => {
  const { calls, fetchImpl } = fetcher();
  const previous = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  t.after(() => { globalThis.fetch = previous; });
  let listed = 'FILE_9';
  const pageCalls = [];
  const storage = { approvedOrigins: [driveOrigin, fileOrigin] };
  const browser = {
    permissions: { async contains() { return true; } },
    storage: { local: { async get(key) { return { [key]: storage[key] }; }, async set(values) { Object.assign(storage, values); } } },
    tabs: { async get() { return { id: 7, url: folder(), active: true, status: 'complete' }; } },
    scripting: { async executeScript({ args: [operation] }) {
      pageCalls.push(operation);
      return [{ result: { ok: true, value: listed } }];
    } },
  };
  const dispatch = createDispatcher(browser, async () => [drive]);
  const args = { tabId: 7, adapterId: 'drive', recipeId: 'download', inputs: { 'file-id': 'FILE_9' } };
  const { outputs } = await dispatch('run', args);
  assert.equal(outputs.file.name, 'Copy of Inventory 10-31.xlsx');
  assert.equal(calls[0].url, `${fileOrigin}/download?id=FILE_9&export=download&authuser=1`);
  const step = pageCalls.find(operation => operation.op === 'readFile');
  assert.deepEqual([step.selector, step.match], ['[data-id]', { input: 'file-id', attribute: 'data-id', text: 'FILE_9' }]);

  listed = 'FILE_OTHER';
  await assert.rejects(dispatch('run', args), { code: 'TARGET_UNAVAILABLE' });
  assert.equal(calls.length, 1, 'nothing is fetched when the page does not list that exact file');
});
