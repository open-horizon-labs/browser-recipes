import assert from 'node:assert/strict';
import {readFile, stat} from 'node:fs/promises';
import test from 'node:test';
import {unpackCatalog} from '../extension/workflow.js';

test('the extension source has no bundled recipe definitions', async () => {
  const directory = new URL('../extension/', import.meta.url);
  const catalog = JSON.parse(await readFile(new URL('catalog.json', directory), 'utf8'));
  assert.deepEqual(unpackCatalog(catalog), {adapters:[], workflows:[]});
  await assert.rejects(stat(new URL('included.json', directory)), {code:'ENOENT'});
});
