import assert from 'node:assert/strict';
import test from 'node:test';
import { executeDom } from '../extension/dom.js';
import { downloadImage, linkedPageRules, linkedPhotoPage, pictureFromLinkedPage } from '../extension/media.js';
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
  // A fake clock: the page's waits for a lazily drawn picture pass instantly.
  const clock = { now: Date.now() };
  globals.setTimeout = (resolve, ms = 0) => { clock.now += ms; queueMicrotask(resolve); return 0; };
  const realNow = Date.now;
  Date.now = () => clock.now;
  t.after(() => { Date.now = realNow; });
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

test('the page names only the requested photo, resized, and downloads nothing itself', async t => {
  const { fetches } = page(t, { tiles: [tile('P1'), tile('P2')] });
  assert.deepEqual(await read(photo('P2')), { ok: true, value: { source: `${imageOrigin}/pw/TOKENP2=w2048-h2048-no?authuser=0` } });
  assert.equal(fetches.length, 0, 'the background downloads it (media.js)');
});

test('names the rendered URL unchanged when no size is requested and accepts an img element', async t => {
  const img = new Node({ tag: 'img', src: `${imageOrigin}/abc=s512` });
  page(t, { tiles: [tile('P1', { children: [img] })] });
  assert.deepEqual(await read(photo('P1'), { size: undefined }), { ok: true, value: { source: `${imageOrigin}/abc=s512` } });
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

// The background download (media.js): the extension's own request, not the page's.
const fetcher = respond => {
  const calls = [];
  return { calls, fetchImpl: async (url, options) => { calls.push({ url, options }); return respond(options); } };
};
const decoded = async () => ({ width: 1542, height: 2048, close() {} });
const picture = `${imageOrigin}/pw/TOKEN=w2048-h2048-no`;
const ok = () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });

test('downloads the picture with the browser session first, without redirects', async () => {
  const { calls, fetchImpl } = fetcher(ok);
  assert.deepEqual(await downloadImage(picture, media, fetchImpl, decoded),
    { mimeType: 'image/jpeg', base64: Buffer.from(jpeg).toString('base64'), width: 1542, height: 2048 });
  assert.deepEqual(calls.map(c => [c.url, c.options.credentials, c.options.redirect]), [[picture, 'include', 'error']]);
});

test('retries without cookies when the signed-in download is refused', async () => {
  const { calls, fetchImpl } = fetcher(options => {
    if (options.credentials === 'include') throw new TypeError('blocked');
    return ok();
  });
  assert.equal((await downloadImage(picture, media, fetchImpl, decoded)).mimeType, 'image/jpeg');
  assert.deepEqual(calls.map(c => c.options.credentials), ['include', 'omit']);
});

test('says why a download failed, and refuses hosts the adapter did not declare', async () => {
  const fails = async (respond, code, reason, decode = decoded) =>
    assert.rejects(downloadImage(picture, media, fetcher(respond).fetchImpl, decode),
      error => error.code === code && error.reason === reason);
  await fails(() => new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } }),
    'IMAGE_UNAVAILABLE', 'the picture download returned text/html');
  await fails(() => new Response(jpeg, { status: 403, headers: { 'content-type': 'image/jpeg' } }),
    'IMAGE_UNAVAILABLE', 'the picture download answered HTTP 403');
  await fails(() => { throw new TypeError('redirect'); },
    'IMAGE_UNAVAILABLE', 'the picture download failed (network or cross-site rules)');
  await fails(() => new Response(new Uint8Array(0), { headers: { 'content-type': 'image/jpeg' } }),
    'IMAGE_UNAVAILABLE', 'the picture download was empty');
  await fails(() => new Response(jpeg, { headers: { 'content-type': 'image/jpeg', 'content-length': String(9 * 1024 * 1024) } }),
    'OUTPUT_TOO_LARGE', undefined);
  await fails(() => new Response(new Uint8Array(8 * 1024 * 1024 + 1), { headers: { 'content-type': 'image/jpeg' } }),
    'OUTPUT_TOO_LARGE', undefined);
  await fails(ok, 'IMAGE_UNAVAILABLE', 'the picture could not be decoded', async () => { throw new Error('decode'); });
  for (const address of ['https://elsewhere.example.test/pw/T', picture.replace('https', 'http'), 'not a url']) {
    await assert.rejects(downloadImage(address, media, fetcher(ok).fetchImpl, decoded),
      error => ['MEDIA_NOT_ALLOWED', 'IMAGE_UNAVAILABLE'].includes(error.code));
  }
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

test('the dispatcher passes media rules to the page and returns a file, gated by document access', async t => {
  const adapter = {
    id: 'photos', title: 'Photos', origin, paths: ['/share/'], media, targets: { photo: links },
    recipes: [{ id: 'fetch', title: 'Fetch', effect: 'read', inputs: { 'photo-url': { type: 'string' } },
      steps: [{ op: 'readImage', target: 'photo', match: { input: 'photo-url', attribute: 'href' }, size: 2048, as: 'image' }] }],
  };
  validateCatalog([adapter]);
  const storage = { approvedOrigins: [origin, imageOrigin] };  // the picture host is part of the site grant
  const operations = [];
  const base64 = Buffer.from(jpeg).toString('base64');
  const browser = {
    permissions: { async contains() { return true; } },
    storage: { local: { async get(key) { return { [key]: storage[key] }; }, async set(values) { Object.assign(storage, values); } } },
    tabs: { async get() { return { id: 7, url: origin + album, active: true, status: 'complete' }; } },
    scripting: { async executeScript({ args: [operation] }) {
      operations.push(operation);
      return [{ result: { ok: true, value: { source: `${imageOrigin}/pw/TOKENP1=w2048-h2048-no` } } }];
    } },
  };
  const previous = { fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap };
  globalThis.fetch = async () => new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  globalThis.createImageBitmap = decoded;
  t.after(() => Object.assign(globalThis, previous));
  const dispatch = createDispatcher(browser, async () => [adapter]);
  const args = { tabId: 7, adapterId: 'photos', recipeId: 'fetch', inputs: { 'photo-url': photo('P1') } };
  const { outputs } = await dispatch('run', args);
  assert.deepEqual(outputs.image, { kind: 'file', name: 'image.jpg', mimeType: 'image/jpeg', base64, width: 1542, height: 2048 });
  assert.deepEqual(operations[0].media, media);
  assert.equal(operations[0].size, 2048);
  assert.deepEqual(operations[0].match, { input: 'photo-url', attribute: 'href', text: photo('P1') });
  await assert.rejects(dispatch('run', { ...args, inputs: {} }), { code: 'INVALID_INPUTS' });
  // The picture host is part of the site grant: without it, nothing is downloaded.
  browser.permissions.contains = async ({ origins }) => !origins.some(o => o.startsWith(imageOrigin));
  await assert.rejects(dispatch('run', args), { code: 'PERMISSION_REQUIRED' });
  browser.permissions.contains = async () => true;
  // The tab leaves the album during the download: the picture is discarded.
  const tabs = browser.tabs;
  let moved = false;
  browser.tabs = { async get() { return { id: 7, url: origin + (moved ? '/share/ALBUM2' : album), active: true, status: 'complete' }; } };
  globalThis.fetch = async () => { moved = true; return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } }); };
  await assert.rejects(dispatch('run', args), { code: 'ORIGIN_CHANGED' });
  browser.tabs = tabs;
  storage[`allow:${origin}:documents`] = false;
  await assert.rejects(dispatch('run', args), { code: 'OPERATION_DISABLED' });
});


// The linked-page rule: a page that isn't drawn never fills in its tiles, so the photo's own page names the picture.
const linkedMedia = { ...media, linkedPage: 'google-photos' };

test('waits up to 10 seconds for a lazily drawn picture before saying it has none', async t => {
  const started = Date.now();
  page(t, { tiles: [tile('P1', { background: 'none' })] });
  const result = await read(photo('P1'));
  assert.deepEqual([result.ok, result.reason], [false, 'the photo tile has no picture yet']);
  assert.ok(Date.now() - started >= 10000, 'waited the full 10 seconds on the page clock');
});

test('with a linked-page rule, an undrawn or missing tile names the photo page instead', async t => {
  const { fetches } = page(t, { tiles: [tile('P1', { background: 'none' }), tile('P2'), tile('P3', { visible: false })] });
  const linked = id => ({ ok: true, value: { linked: photo(id) } });
  assert.deepEqual(await read(photo('P1'), { media: linkedMedia }), linked('P1'), 'tile without a picture');
  assert.deepEqual(await read(photo('P9'), { media: linkedMedia }), linked('P9'), 'tile not rendered: no scrolling');
  assert.deepEqual(await read(photo('P3'), { media: linkedMedia }), linked('P3'), 'tile hidden');
  assert.deepEqual(await read(photo('P2'), { media: linkedMedia }),
    { ok: true, value: { source: `${imageOrigin}/pw/TOKENP2=w2048-h2048-no?authuser=0` } }, 'a drawn tile is still used');
  assert.equal(fetches.length, 0);
});

test('the linked page is only ever the exact photo link inside the open album', async t => {
  page(t, { tiles: [tile('P1')] });
  const opts = { media: linkedMedia };
  assert.deepEqual(await read(`.${album}/photo/P9`, opts), { ok: false, code: 'TARGET_UNAVAILABLE' });
  assert.deepEqual(await read(`${origin}/share/ALBUM2/photo/P9`, opts), { ok: false, code: 'PATH_NOT_ALLOWED' });
  assert.deepEqual(await read(`${origin}/share/ALBUM10/photo/P9`, opts), { ok: false, code: 'PATH_NOT_ALLOWED' });
  assert.deepEqual(await read(`https://elsewhere.example.test${album}/photo/P9`, opts), { ok: false, code: 'PATH_NOT_ALLOWED' });
  // The URL parser folds an encoded dot segment, so the link no longer matches its own spelling.
  assert.deepEqual(await read(`${origin}${album}/photo/%2e%2e`, opts), { ok: false, code: 'TARGET_UNAVAILABLE' });
});

const photoId = 'AF1QipPhotoOne_123';
const albumPage = (entries) => `<html><script>AF_initDataCallback({data:[[${entries.map(([id, url]) =>
  `["${id}",["${url}",3072,4080,null]]`).join(',')}]]});</script></html>`;
const html = body => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } });
const pageOf = (id = photoId) => linkedPhotoPage(photo(id), origin + album, origin);

test('the photo page check accepts only a photo one level inside the tab album', () => {
  assert.deepEqual(pageOf(), { address: photo(photoId), id: photoId });
  assert.equal(linkedPhotoPage(photo(photoId), origin + album + '/', origin)?.id, photoId);
  for (const [link, tab] of [
    [`${origin}/share/ALBUM2/photo/${photoId}`, origin + album],
    [`${origin}/share/ALBUM10/photo/${photoId}`, origin + album],
    [`${origin}${album}/photo/${photoId}/x`, origin + album],
    [`${origin}${album}/photo/short`, origin + album],
    [`${origin}${album}/photo/a%2fb_cdefghij`, origin + album],
    [`${origin}${album}/other/${photoId}`, origin + album],
    [`https://elsewhere.example.test${album}/photo/${photoId}`, origin + album],
    [`${origin}${album}/photo/${photoId}`, `https://elsewhere.example.test${album}`],
    [`${origin}${album}/./photo/${photoId}`, origin + album],
  ]) assert.equal(linkedPhotoPage(link, tab, origin), null, link);
});

test('reads the one picture the photo page pairs with that photo ID, sized', async () => {
  const { calls, fetchImpl } = fetcher(() => html(albumPage([
    ['AF1QipNeighbour_999', `${imageOrigin}/pw/NEIGHBOUR`], [photoId, `${imageOrigin}/pw/MINE`], [photoId, `${imageOrigin}/pw/MINE`],
  ])));
  assert.equal(await pictureFromLinkedPage(pageOf(), linkedMedia, 2048, fetchImpl), `${imageOrigin}/pw/MINE=w2048-h2048-no`);
  assert.equal(calls[0].url, photo(photoId));
  assert.deepEqual([calls[0].options.credentials, calls[0].options.redirect], ['include', 'error']);
  assert.equal(await pictureFromLinkedPage(pageOf(), linkedMedia, undefined, fetchImpl), `${imageOrigin}/pw/MINE`);
});

test('refuses a photo page that is missing, ambiguous, foreign, or not a page', async () => {
  const fails = async (respond, expected) => assert.rejects(
    pictureFromLinkedPage(pageOf(), linkedMedia, 2048, fetcher(respond).fetchImpl), error => {
      assert.deepEqual([error.code, error.reason], expected);
      return true;
    });
  const one = 'the photo page does not name exactly one picture';
  await fails(() => html(albumPage([['AF1QipNeighbour_999', `${imageOrigin}/pw/X`]])), ['IMAGE_UNAVAILABLE', one]);
  await fails(() => html(albumPage([[photoId, `${imageOrigin}/pw/A`], [photoId, `${imageOrigin}/pw/B`]])), ['IMAGE_UNAVAILABLE', one]);
  await fails(() => html(albumPage([[photoId + 'X', `${imageOrigin}/pw/A`]])), ['IMAGE_UNAVAILABLE', one]);
  await fails(() => html(albumPage([[photoId, 'https://elsewhere.example.test/pw/A']])), ['MEDIA_NOT_ALLOWED', undefined]);
  await fails(() => new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } }),
    ['IMAGE_UNAVAILABLE', 'the photo page answered HTTP 404']);
  await fails(() => new Response('{}', { headers: { 'content-type': 'application/json' } }),
    ['IMAGE_UNAVAILABLE', 'the photo page is not a web page']);
  await fails(() => html('x'.repeat(8 * 1024 * 1024 + 1)), ['IMAGE_UNAVAILABLE', 'the photo page is too large']);
  await fails(() => { throw new TypeError('offline'); }, ['IMAGE_UNAVAILABLE', 'the photo page download failed']);
  await assert.rejects(pictureFromLinkedPage(pageOf(), media, 2048, fetcher(() => html('')).fetchImpl),
    { code: 'IMAGE_UNAVAILABLE', reason: 'the adapter has no photo page rule' });
});

test('schema accepts only the extractors media.js has', () => {
  const adapter = { id: 'photos', title: 'Photos', origin, paths: ['/share/'], targets: { photo: links }, recipes: [] };
  assert.doesNotThrow(() => validateCatalog([{ ...adapter, media: linkedMedia }]));
  assert.throws(() => validateCatalog([{ ...adapter, media: { ...media, linkedPage: 'other' } }]), /adapter media/);
  assert.deepEqual(linkedPageRules, ['google-photos']);
});

test('the dispatcher reads a picture from the photo page when the tile is not drawn', async t => {
  const adapter = {
    id: 'photos', title: 'Photos', origin, paths: ['/share/'], media: linkedMedia, targets: { photo: links },
    recipes: [{ id: 'fetch', title: 'Fetch', effect: 'read', inputs: { 'photo-url': { type: 'string' } },
      steps: [{ op: 'readImage', target: 'photo', match: { input: 'photo-url', attribute: 'href' }, size: 2048, as: 'image' }] }],
  };
  validateCatalog([adapter]);
  const storage = { approvedOrigins: [origin, imageOrigin] };
  let pageResult = { linked: photo(photoId) };
  const browser = {
    permissions: { async contains() { return true; } },
    storage: { local: { async get(key) { return { [key]: storage[key] }; }, async set(values) { Object.assign(storage, values); } } },
    tabs: { async get() { return { id: 7, url: origin + album, active: true, status: 'complete' }; } },
    scripting: { async executeScript() { return [{ result: { ok: true, value: pageResult } }]; } },
  };
  const fetched = [];
  const previous = { fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap };
  globalThis.fetch = async url => {
    fetched.push(url);
    return url.startsWith(origin) ? html(albumPage([[photoId, `${imageOrigin}/pw/MINE`]]))
      : new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
  };
  globalThis.createImageBitmap = decoded;
  t.after(() => Object.assign(globalThis, previous));
  const dispatch = createDispatcher(browser, async () => [adapter]);
  const args = { tabId: 7, adapterId: 'photos', recipeId: 'fetch', inputs: { 'photo-url': photo(photoId) } };
  const { outputs } = await dispatch('run', args);
  assert.equal(outputs.image.mimeType, 'image/jpeg');
  assert.deepEqual(fetched, [photo(photoId), `${imageOrigin}/pw/MINE=w2048-h2048-no`]);
  // The page may only name the photo the caller asked for.
  pageResult = { linked: photo('AF1QipSomeoneElse_1') };
  await assert.rejects(dispatch('run', args), { code: 'PATH_NOT_ALLOWED' });
  // Without the rule, a named page is refused.
  pageResult = { linked: photo(photoId) };
  adapter.media = media;
  await assert.rejects(dispatch('run', args), { code: 'PATH_NOT_ALLOWED' });
});
