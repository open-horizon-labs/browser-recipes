import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadFile, fileName, fileUrl } from '../extension/files.js';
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
