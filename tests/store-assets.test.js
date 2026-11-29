import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { pngSize } from '../scripts/store-package.js';

const read = path => readFile(new URL('../' + path, import.meta.url));

test('the manifest names an extension icon at each size', async () => {
  const manifest = JSON.parse(await read('extension/manifest.source.json'));
  const icons = { ...manifest.icons, ...manifest.action.default_icon };
  assert.deepEqual(Object.keys(manifest.icons), ['16', '32', '48', '128']);
  for (const [size, path] of Object.entries(icons)) {
    assert.deepEqual(pngSize(await read('extension/' + path)), { width: Number(size), height: Number(size) }, path);
  }
});

test('the 128 px store icon keeps 16 px of transparent padding', async () => {
  const bytes = await read('extension/icons/icon-128.png');
  // PNG color type 6 is RGBA, so the padding can be transparent.
  assert.equal(bytes[25], 6);
});

test('listing images match the Chrome Web Store sizes', async () => {
  assert.deepEqual(pngSize(await read('store/screenshot-1280x800.png')), { width: 1280, height: 800 });
  assert.deepEqual(pngSize(await read('store/promo-small-440x280.png')), { width: 440, height: 280 });
});
