import assert from 'node:assert/strict';
import test from 'node:test';
import { executeDom } from '../extension/dom.js';
import { createDispatcher } from '../extension/runtime.js';
import { validateCatalog, validateRecipe } from '../extension/schema.js';

const origin = 'https://photos.example.test';
const album = '/share/ALBUM1';
const imageOrigin = 'https://media.example.test';
const media = { origins: [imageOrigin], sizing: 'google-fife' };
const links = 'a[href*="/photo/"]';
const photo = id => `${origin}${album}/photo/${id}`;
const thumbnail = id => `${imageOrigin}/pw/TOKEN${id}=w236-h315-no?authuser=0`;
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

class Node {
  constructor({ tag = 'div', href, label, background = 'none', src, children = [], visible = true } = {}) {
    Object.assign(this, { tag, rawHref: href, label, background, src, children, isVisible: visible });
  }
  get localName() { return this.tag; }
  get href() { return new URL(this.rawHref, globalThis.document.baseURI).href; }
  get currentSrc() { return this.src ?? ''; }
  get innerText() { return ''; }
  getClientRects() { return this.isVisible ? [1] : []; }
  getAttribute(name) { return name === 'href' ? this.rawHref ?? null : name === 'aria-label' ? this.label ?? null : null; }
  matches(selector) { return selector === 'a[href]' && this.tag === 'a' && this.rawHref !== undefined; }
  closest() { return null; }
  querySelectorAll(selector) {
    assert.equal(selector, '*');
    return this.children.flatMap(child => [child, ...child.querySelectorAll('*')]);
  }
}

// Mirrors a Google Photos grid tile: the photo layer plus two selection-shade gradients.
const shade = 'linear-gradient(color(srgb 0 0 0 / 0.38), rgba(0, 0, 0, 0) 56px, rgba(0, 0, 0, 0))';
const tile = (id, { href = `.${album}/photo/${id}`, background = `url("${thumbnail(id)}")`, ...rest } = {}) =>
  new Node({ tag: 'a', href, label: 'Photo - Portrait - Nov 28, 2026, 2:16:25 PM', children: [
    new Node({ background, children: [new Node({ background: shade }), new Node({ background: shade })] }),
  ], ...rest });

function page(t, { tiles, fetchImage, path = album } = {}) {
  const location = { origin, pathname: path, href: origin + path };
  const fetches = [];
  const globals = {
    HTMLElement: Node, location,
    // Google Photos declares <base href="/">, so tiles use root-relative "./share/..." links.
    document: { baseURI: origin + '/', querySelectorAll: selector => (assert.equal(selector, links), tiles) },
    getComputedStyle: node => ({ visibility: 'visible', opacity: '1', display: 'block', backgroundImage: node.background }),
    createImageBitmap: async () => ({ width: 1542, height: 2048, close() {} }),
    fetch: async (url, options) => {
      fetches.push({ url, options });
      return fetchImage ? fetchImage(url, location) : new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
    },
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
  return { fetches, location };
}

const read = (input, extra = {}) => executeDom({
  origin, paths: ['/share/'], op: 'readImage', selector: links,
  match: { input: 'photo-url', attribute: 'href', text: input }, media, size: 2048, ...extra,
});

test('fetches only the requested photo, resized, with the tab session and no redirects', async t => {
  const { fetches } = page(t, { tiles: [tile('P1'), tile('P2')] });
  const result = await read(photo('P2'));
  assert.deepEqual(result, { ok: true, value: {
    mimeType: 'image/jpeg', base64: Buffer.from(jpeg).toString('base64'), width: 1542, height: 2048,
  } });
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].url, `${imageOrigin}/pw/TOKENP2=w2048-h2048-no?authuser=0`);
  assert.equal(fetches[0].options.credentials, 'include');
  assert.equal(fetches[0].options.redirect, 'error');
});

test('fetches the rendered URL unchanged when no size is requested and accepts an img element', async t => {
  const img = new Node({ tag: 'img', src: `${imageOrigin}/abc=s512` });
  const { fetches } = page(t, { tiles: [tile('P1', { children: [img] })] });
  assert.equal((await read(photo('P1'), { size: undefined })).ok, true);
  assert.equal(fetches[0].url, `${imageOrigin}/abc=s512`);
});

test('matches the exact absolute link, never a relative spelling, label, or another photo', async t => {
  const { fetches } = page(t, { tiles: [tile('P1')] });
  assert.deepEqual(await read(`.${album}/photo/P1`), { ok: false, code: 'TARGET_UNAVAILABLE' });
  assert.deepEqual(await read(photo('P1') + 'X'), { ok: false, code: 'TARGET_UNAVAILABLE' });
  assert.equal(fetches.length, 0);
});

test('rejects photo links outside the open album, including a shared path prefix', async t => {
  const other = `${origin}/share/ALBUM2/photo/P1`;
  const prefixed = `${origin}/share/ALBUM10/photo/P1`;
  const { fetches } = page(t, { tiles: [tile('X', { href: other }), tile('Y', { href: prefixed }), tile('Z', { href: album })] });
  assert.deepEqual(await read(other), { ok: false, code: 'PATH_NOT_ALLOWED' });
  assert.deepEqual(await read(prefixed), { ok: false, code: 'PATH_NOT_ALLOWED' });
  assert.deepEqual(await read(origin + album), { ok: false, code: 'PATH_NOT_ALLOWED' });
  assert.equal(fetches.length, 0);
});

test('refuses ambiguous links before fetching anything', async t => {
  const { fetches } = page(t, { tiles: [tile('P1'), tile('P1')] });
  assert.deepEqual(await read(photo('P1')), { ok: false, code: 'AMBIGUOUS_TARGET' });
  assert.equal(fetches.length, 0);
});

test('fetches only HTTPS images from declared media origins', async t => {
  const { fetches } = page(t, { tiles: [
    tile('P1', { background: 'url("https://elsewhere.example.test/pw/T=w236")' }),
    tile('P2', { background: 'url("data:image/png;base64,AAAA")' }),
    tile('P3', { background: `url("${imageOrigin.replace('https', 'http')}/pw/T")` }),
  ] });
  for (const id of ['P1', 'P2', 'P3']) assert.deepEqual(await read(photo(id)), { ok: false, code: 'MEDIA_NOT_ALLOWED' });
  assert.equal(fetches.length, 0);
});

test('requires exactly one rendered image inside the link', async t => {
  const twoImages = tile('P1', { children: [new Node({ background: `url("${thumbnail('A')}")` }), new Node({ background: `url("${thumbnail('B')}")` })] });
  const layered = tile('P2', { background: `url("${thumbnail('A')}"), url("${thumbnail('B')}")` });
  const placeholder = tile('P3', { background: 'none' });
  const gradientOnly = tile('P4', { background: shade });
  const { fetches } = page(t, { tiles: [twoImages, layered, placeholder, gradientOnly] });
  const reasons = [];
  for (const id of ['P1', 'P2', 'P3', 'P4']) {
    const result = await read(photo(id));
    assert.deepEqual([result.ok, result.code], [false, 'IMAGE_UNAVAILABLE']);
    reasons.push(result.reason);
  }
  assert.deepEqual(reasons, ['the photo tile shows several images', 'the photo tile shows several images',
    'the photo tile has no picture yet', 'the photo tile has no picture yet']);
  assert.equal(fetches.length, 0);
});

test('rejects sign-in pages, failed downloads, undecodable bytes and oversized images', async t => {
  let response;
  const { fetches } = page(t, { tiles: [tile('P1')], fetchImage: () => response() });
  const failure = async reason => assert.deepEqual(await read(photo('P1')), { ok: false, code: 'IMAGE_UNAVAILABLE', reason });
  response = () => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } });
  await failure('the picture download returned text/html');
  response = () => new Response(jpeg, { status: 403, headers: { 'content-type': 'image/jpeg' } });
  await failure('the picture download answered HTTP 403');
  fetches.length = 0;
  response = () => { throw new TypeError('redirect'); };
  await failure('the picture download failed (network or cross-site rules)');
  assert.deepEqual(fetches.map(f => f.options.credentials), ['include', 'omit'], 'tried with, then without cookies');
  response = () => new Response(new Uint8Array(0), { headers: { 'content-type': 'image/jpeg' } });
  await failure('the picture download was empty');
  response = () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg', 'content-length': String(9 * 1024 * 1024) } });
  assert.deepEqual(await read(photo('P1')), { ok: false, code: 'OUTPUT_TOO_LARGE' });
  response = () => new Response(new Uint8Array(8 * 1024 * 1024 + 1), { headers: { 'content-type': 'image/jpeg' } });
  assert.deepEqual(await read(photo('P1')), { ok: false, code: 'OUTPUT_TOO_LARGE' });
  globalThis.createImageBitmap = async () => { throw new Error('decode'); };
  response = () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  await failure('the picture could not be decoded');
});

test('retries without cookies when the signed-in download is refused', async t => {
  page(t, { tiles: [tile('P1')], fetchImage: (url, location) => {
    throw new TypeError('cross-site cookies blocked');
  } });
  globalThis.fetch = async (url, options) => options.credentials === 'include'
    ? Promise.reject(new TypeError('blocked'))
    : new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  const result = await read(photo('P1'));
  assert.equal(result.ok, true, JSON.stringify(result));
});

test('discards the image when the tab leaves the album during the download', async t => {
  page(t, { tiles: [tile('P1')], fetchImage: (url, location) => {
    location.href = `${origin}/share/ALBUM2`;
    return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  } });
  assert.deepEqual(await read(photo('P1')), { ok: false, code: 'ORIGIN_CHANGED' });
});

test('schema requires declared media, an exact link input and a supported sizing scheme', () => {
  const adapter = { id: 'photos', title: 'Photos', origin, paths: ['/share/'], media, targets: { photo: links } };
  const step = { op: 'readImage', target: 'photo', match: { input: 'photo-url', attribute: 'href' }, size: 2048, as: 'image' };
  const recipe = steps => ({ id: 'fetch', title: 'Fetch', inputs: { 'photo-url': { type: 'string' } }, steps });
  const valid = (steps, owner = adapter) => validateRecipe(recipe(steps), owner);
  assert.doesNotThrow(() => validateCatalog([{ ...adapter, recipes: [recipe([step])] }]));
  assert.throws(() => valid([step], { ...adapter, media: undefined }), /Invalid recipe step/);
  assert.throws(() => valid([step], { ...adapter, media: { origins: [imageOrigin] } }), /Invalid recipe step/);
  assert.doesNotThrow(() => valid([{ ...step, size: undefined }], { ...adapter, media: { origins: [imageOrigin] } }));
  for (const bad of [
    { ...step, match: { input: 'photo-url', attribute: 'aria-label' } },
    { ...step, match: { input: 'photo-url' } },
    { ...step, match: { text: photo('P1'), attribute: 'href' } },
    { ...step, size: 100 }, { ...step, size: 5000 }, { ...step, size: 1024.5 },
  ]) assert.throws(() => valid([bad]), /Invalid recipe step/);
  assert.throws(() => valid([{ op: 'assert', target: 'photo', match: { input: 'photo-url', attribute: 'href' } }]), /Invalid recipe step/);
  for (const bad of [
    { origins: ['http://media.example.test'] }, { origins: ['https://*.example.test'] }, { origins: [] },
    { origins: [imageOrigin], sizing: 'other' }, { origins: [imageOrigin], extra: true },
    { origins: [imageOrigin + '/path'] },
  ]) assert.throws(() => validateCatalog([{ ...adapter, media: bad, recipes: [] }]), /adapter media/);
});

test('the dispatcher passes media rules to the page and returns a file, gated by document access', async () => {
  const adapter = {
    id: 'photos', title: 'Photos', origin, paths: ['/share/'], media, targets: { photo: links },
    recipes: [{ id: 'fetch', title: 'Fetch', effect: 'read', inputs: { 'photo-url': { type: 'string' } },
      steps: [{ op: 'readImage', target: 'photo', match: { input: 'photo-url', attribute: 'href' }, size: 2048, as: 'image' }] }],
  };
  validateCatalog([adapter]);
  const storage = { approvedOrigins: [origin] };
  const operations = [];
  const base64 = Buffer.from(jpeg).toString('base64');
  const browser = {
    permissions: { async contains() { return true; } },
    storage: { local: { async get(key) { return { [key]: storage[key] }; }, async set(values) { Object.assign(storage, values); } } },
    tabs: { async get() { return { id: 7, url: origin + album, active: true, status: 'complete' }; } },
    scripting: { async executeScript({ args: [operation] }) {
      operations.push(operation);
      return [{ result: { ok: true, value: { mimeType: 'image/jpeg', base64, width: 1542, height: 2048 } } }];
    } },
  };
  const dispatch = createDispatcher(browser, async () => [adapter]);
  const args = { tabId: 7, adapterId: 'photos', recipeId: 'fetch', inputs: { 'photo-url': photo('P1') } };
  const { outputs } = await dispatch('run', args);
  assert.deepEqual(outputs.image, { kind: 'file', name: 'image.jpg', mimeType: 'image/jpeg', base64, width: 1542, height: 2048 });
  assert.deepEqual(operations[0].media, media);
  assert.equal(operations[0].size, 2048);
  assert.deepEqual(operations[0].match, { input: 'photo-url', attribute: 'href', text: photo('P1') });
  await assert.rejects(dispatch('run', { ...args, inputs: {} }), { code: 'INVALID_INPUTS' });
  storage[`allow:${origin}:documents`] = false;
  await assert.rejects(dispatch('run', args), { code: 'OPERATION_DISABLED' });
});
