import assert from 'node:assert/strict';
import test from 'node:test';
import { executeDom } from '../extension/dom.js';
import { validateRecipe } from '../extension/schema.js';

const origin = 'https://photos.example.test';
const rowHeight = 100;

// A virtualized grid: only rows within one screen of the viewport exist in the page.
function virtualGrid(count) {
  class Element {
    constructor(attrs = {}, parent = null) { this.attrs = attrs; this.parentElement = parent; this.innerText = ''; }
    getClientRects() { return [1]; }
    getAttribute(name) { return this.attrs[name] ?? null; }
    matches(selector) { return selector === 'a[href]' && 'href' in this.attrs; }
    closest() { return null; }
    get href() { return this.attrs.href; }
  }
  const box = new Element();
  box.clientHeight = 300;
  box.scrollHeight = count * rowHeight;
  let top = 0;
  Object.defineProperty(box, 'scrollTop', {
    get: () => top,
    set: value => { top = Math.max(0, Math.min(value, box.scrollHeight - box.clientHeight)); },
  });
  top = 2500;  // the volunteer had scrolled partway down
  const rows = Array.from({ length: count }, (_, i) =>
    new Element({ href: `${origin}/share/A/photo/P${i}`, 'aria-label': `Photo ${i}` }, box));
  const rendered = () => rows.filter((_, i) => i * rowHeight >= top - 300 && i * rowHeight < top + box.clientHeight + 300);
  return { Element, box, rendered };
}

function install(t, grid) {
  const previous = new Map();
  for (const [key, value] of Object.entries({
    HTMLElement: grid.Element,
    location: { origin, pathname: '/share/A' },
    document: { querySelectorAll: () => grid.rendered(), scrollingElement: null, documentElement: null },
    getComputedStyle: node => ({ visibility: 'visible', overflowY: node === grid.box ? 'auto' : 'visible' }),
  })) {
    previous.set(key, globalThis[key]);
    globalThis[key] = value;
  }
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
}

const list = { op: 'readList', selector: 'a', attributes: ['href', 'aria-label'], minRows: 1 };

test('a scrolling readList collects every row of a virtualized list, once, in order', async t => {
  const grid = virtualGrid(60);
  install(t, grid);
  const plain = await executeDom({ origin, paths: ['/share/'], ...list });
  assert.ok(plain.value.length < 15, 'without scrolling, only rows near the viewport');
  const result = await executeDom({ origin, paths: ['/share/'], ...list, scroll: true, key: 'href' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.map(row => row.attributes['aria-label']),
    Array.from({ length: 60 }, (_, i) => `Photo ${i}`));
  assert.equal(grid.box.scrollTop, 2500, 'the scroll position is put back');
});

test('a scrolling readImage finds its matched tile in a virtualized list', async t => {
  const grid = virtualGrid(60);
  install(t, grid);
  const fetch = href => executeDom({ origin, paths: ['/share/'], op: 'readImage', selector: 'a', size: 512,
    match: { attribute: 'href', text: href }, scroll: true });
  // The tile is found (the image read then fails only because this fake page has no picture).
  assert.deepEqual(await fetch(`${origin}/share/A/photo/P55`), { ok: false, code: 'IMAGE_UNAVAILABLE' });
  assert.ok(grid.box.scrollTop >= 5000, 'scrolled down to the tile and left it in view');
  assert.deepEqual(await fetch(`${origin}/share/A/photo/NOPE`), { ok: false, code: 'TARGET_UNAVAILABLE' });
  const unscrolled = await executeDom({ origin, paths: ['/share/'], op: 'readImage', selector: 'a', size: 512,
    match: { attribute: 'href', text: `${origin}/share/A/photo/P1` } });
  assert.deepEqual(unscrolled, { ok: false, code: 'TARGET_UNAVAILABLE' }, 'without scroll, only rendered tiles');
});

test('schema: scroll needs a key that is one of the attributes read', () => {
  const recipe = step => ({ id: 'r', title: 'R', steps: [{ as: 'rows', ...list, ...step }] });
  assert.doesNotThrow(() => validateRecipe(recipe({ scroll: true, key: 'href' }), { origin }));
  for (const bad of [{ scroll: true }, { scroll: true, key: 'id' }, { key: 'href' }, { scroll: false, key: 'href' }]) {
    assert.throws(() => validateRecipe(recipe(bad), { origin }), /Invalid recipe step/, JSON.stringify(bad));
  }
  const image = step => ({ id: 'i', title: 'I', inputs: { url: { type: 'string', required: true } },
    steps: [{ op: 'readImage', selector: 'a', as: 'image', ...step }] });
  assert.doesNotThrow(() => validateRecipe(image({ match: { input: 'url', attribute: 'href' }, scroll: true }), { origin, media: {} }));
  assert.throws(() => validateRecipe(image({ scroll: true }), { origin, media: {} }), /Invalid recipe step/, 'scroll needs a match');
});
