import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { pngSize, storeProblems } from '../scripts/store-package.js'

const included = new TextEncoder().encode('{"adapters":[]}')
const files = icon => async path => (path === 'included.json' ? included : icon)

function png(width, height) {
  const bytes = new Uint8Array(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

const ready = { manifest_version: 3, name: 'Browser Recipes', version: '0.2.0', description: 'Runs recipes.', icons: { 128: 'icons/128.png' } }

test('reads PNG dimensions and rejects other files', () => {
  assert.deepEqual(pngSize(png(128, 128)), { width: 128, height: 128 })
  assert.equal(pngSize(new Uint8Array(24)), null)
})

test('accepts a store-ready manifest with a 128x128 icon', async () => {
  assert.deepEqual(await storeProblems(ready, files(png(128, 128))), [])
})

test('reports a pinned key, a bad version, and a wrong or missing icon', async () => {
  const problems = await storeProblems({ ...ready, key: 'abc', version: '1.02' }, files(png(64, 64)))
  assert.equal(problems.length, 3)
  assert.match(problems.join('\n'), /key/)
  assert.match(problems.join('\n'), /version/)
  assert.match(problems.join('\n'), /64x64/)
  assert.match((await storeProblems(ready, files(null))).join(), /icons\/128.png is missing/)
  assert.match((await storeProblems(ready, async path => path === 'included.json' ? null : png(128, 128))).join(), /included\.json is missing/)
})

test('the source manifest lists what still blocks a store upload', async () => {
  const manifest = JSON.parse(await readFile(new URL('../extension/manifest.source.json', import.meta.url), 'utf8'))
  const problems = await storeProblems(manifest, files(null))
  // When icons are added, replace this with an assertion that problems is empty.
  assert.ok(problems.every(problem => /icon/i.test(problem)), problems.join('\n'))
})
