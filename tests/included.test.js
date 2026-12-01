import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { communityBrowser, communityItems, communitySelection, installState, mergeSources, refreshIncluded } from '../extension/community.js';
import { combined, mergeDefinitions } from '../extension/library.js';
import { validateBundle } from '../extension/workflow.js';

const read = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const included = validateBundle(await read('../extension/included.json'));
const defaults = { adapters: await read('../extension/catalog.json'), workflows: [] };
const empty = { adapters: [], workflows: [] };
const photos = included.adapters.find(adapter => adapter.id === 'google-photos');

test('ships only reviewed, generic read-only recipes, and installs nothing by default', async () => {
  assert.deepEqual(defaults.adapters, [], 'bundled defaults stay empty, so nothing is active without the user');
  assert.deepEqual(included.adapters.map(a => a.id), ['google-photos', 'google-docs', 'google-drive']);
  assert.deepEqual(included.workflows, []);
  assert.deepEqual(photos.recipes.map(r => [r.id, r.effect]).sort(),
    [['fetch-shared-album-photo', 'read'], ['list-shared-album-photos', 'read']]);
  assert.ok(photos.recipes.every(recipe => recipe.steps.every(step => ['readList', 'readImage'].includes(step.op))));
  const docs = included.adapters.find(adapter => adapter.id === 'google-docs');
  const drive = included.adapters.find(adapter => adapter.id === 'google-drive');
  assert.deepEqual(docs.recipes.map(r => [r.id, r.effect]), [['download-original-file', 'read']]);
  assert.deepEqual(drive.recipes.map(r => [r.id, r.effect]).sort(),
    [['download-listed-file', 'read'], ['list-folder-files', 'read']]);
  for (const adapter of [docs, drive]) {
    assert.equal(adapter.files.origin, 'https://drive.usercontent.google.com', 'files come only from Drive\'s download host');
    assert.ok(adapter.recipes.every(recipe => recipe.steps.every(step => ['readList', 'readFile'].includes(step.op))));
  }
  const text = await readFile(new URL('../extension/included.json', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /AF1Qip|AP1Gcz|[A-Za-z0-9_-]{40,}/, 'no album, photo or media identifiers');
  assert.doesNotMatch(text, /@|fairy|goodmother/i, 'no account or project details');
  assert.deepEqual(combined(defaults, empty).adapters, []);
});

test('a clean profile lists the included adapter as installable, then as installed after the user chooses it', () => {
  const item = communityItems(included, included).find(entry => entry.kind === 'adapter');
  assert.equal(item.included, true);
  assert.match(item.detail, /^Included · https:\/\/photos\.google\.com/);
  const selection = communitySelection(included, item);
  assert.deepEqual(installState(item, selection, empty), { installed: false, exists: false });
  const after = mergeDefinitions(empty, selection);
  assert.doesNotThrow(() => combined(defaults, after));
  assert.deepEqual(installState(item, selection, after), { installed: true, exists: true });
});

test('an earlier import is recognized, and an older list-only adapter upgrades in place without losing other apps', () => {
  const item = communityItems(included, included).find(entry => entry.kind === 'adapter');
  const selection = communitySelection(included, item);
  assert.deepEqual(installState(item, selection, structuredClone(included)), { installed: true, exists: true });

  const { media, ...withoutMedia } = photos;
  const older = { adapters: [
    { ...withoutMedia, recipes: photos.recipes.filter(r => r.id === 'list-shared-album-photos') },
    { id: 'other-app', title: 'Other app', origin: 'https://app.example.test', recipes: [] },
  ], workflows: [] };
  assert.deepEqual(installState(item, selection, older), { installed: false, exists: true });
  const upgraded = mergeDefinitions(older, selection);
  const all = combined(defaults, upgraded);
  assert.deepEqual(all.adapters.map(a => a.id), ['google-photos', 'other-app']);
  assert.deepEqual(all.adapters[0].media, media);
  assert.deepEqual(all.adapters[0].recipes.map(r => r.id).sort(), ['fetch-shared-album-photo', 'list-shared-album-photos']);
});

test('a single included recipe installs only that recipe and keeps recipes the user removed absent', () => {
  const fetchItem = communityItems(included, included).find(entry => entry.recipe?.id === 'fetch-shared-album-photo');
  const selection = communitySelection(included, fetchItem);
  const listOnly = { adapters: [{ ...photos, recipes: photos.recipes.filter(r => r.id === 'list-shared-album-photos') }], workflows: [] };
  assert.deepEqual(installState(fetchItem, selection, listOnly), { installed: false, exists: false });
  const after = mergeDefinitions(listOnly, selection);
  assert.equal(after.adapters[0].recipes.length, 2);
  const fresh = mergeDefinitions(empty, selection);
  assert.deepEqual(fresh.adapters[0].recipes.map(r => r.id), ['fetch-shared-album-photo']);
});

test('an update that conflicts with a local recipe is rejected before anything is saved', () => {
  const custom = { adapters: [{ ...photos, targets: { 'viewer-photo': 'img' }, recipes: [
    { id: 'read-viewer', title: 'Read viewer', steps: [{ op: 'read', target: 'viewer-photo', as: 'label' }] },
  ] }], workflows: [] };
  const item = communityItems(included, included).find(entry => entry.kind === 'adapter');
  const next = mergeDefinitions(custom, communitySelection(included, item));
  assert.throws(() => combined(defaults, next), /Invalid recipe step/);
});

test('included definitions take precedence over community copies and other community items remain', () => {
  const community = { adapters: [
    { id: 'google-photos', title: 'Old Photos', origin: 'https://photos.google.com', recipes: [] },
    { id: 'news', title: 'News', origin: 'https://news.example.test', recipes: [] },
  ], workflows: [] };
  const merged = mergeSources(included, community);
  assert.deepEqual(merged.adapters.map(a => [a.id, a.title]), [['google-photos', 'Google Photos'],
    ['google-docs', 'Google Docs, Sheets and Slides'], ['google-drive', 'Google Drive'], ['news', 'News']]);
  const items = communityItems(merged, included);
  assert.equal(items.find(i => i.adapter?.id === 'news').included, false);
});

function fakeDocument() {
  const nodes = new Map();
  const make = tag => ({
    tag, children: [], hidden: false, disabled: false, textContent: '', value: '', attributes: {},
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    setAttribute(name, value) { this.attributes[name] = value; },
  });
  for (const id of ['browse-community', 'community-controls', 'community-search', 'community-kind', 'community-results', 'community-status']) {
    nodes.set(id, make('div'));
  }
  nodes.get('community-controls').hidden = true;
  nodes.get('community-kind').value = 'workflow';
  return { nodes, document: { getElementById: id => nodes.get(id), createElement: make } };
}

test('Settings shows included recipes without a network request, and Install only calls the reviewed library update', async t => {
  const { nodes, document } = fakeDocument();
  const previous = { document: globalThis.document, fetch: globalThis.fetch };
  globalThis.document = document;
  globalThis.fetch = async () => { throw new Error('no network on first run'); };
  t.after(() => Object.assign(globalThis, previous));

  let local = empty;
  const selections = [];
  const refresh = communityBrowser(async selection => {
    selections.push(selection);
    local = mergeDefinitions(local, selection);
  }, () => local, { included: async () => included, afterInstall: async () => 'Next, grant access to https://photos.google.com under Site access.' });
  await refresh.ready;

  assert.equal(nodes.get('community-controls').hidden, false);
  assert.equal(nodes.get('community-kind').value, 'adapter');
  const rows = nodes.get('community-results').children;
  assert.deepEqual(rows.map(row => row.children[0].children[0].textContent),
    ['Google Photos', 'Google Docs, Sheets and Slides', 'Google Drive']);
  const [text, button] = rows[0].children;
  assert.equal(text.children[0].tag, 'span', 'included items do not link to an unpublished catalog path');
  assert.equal(button.textContent, 'Install');
  assert.equal(selections.length, 0, 'nothing installs until the user clicks');

  await button.onclick();
  assert.equal(selections.length, 1);
  assert.equal(nodes.get('community-status').textContent,
    'Installed Google Photos. Next, grant access to https://photos.google.com under Site access.');
  refresh();
  assert.equal(nodes.get('community-results').children[0].children[1].textContent, 'Installed');

  await nodes.get('browse-community').onclick();
  assert.match(nodes.get('community-status').textContent, /Could not load the community catalog\..*Included recipes are still listed\./);
  assert.equal(nodes.get('community-controls').hidden, false);
});

test('Browse merges the community catalog after the included recipes', async t => {
  const { nodes, document } = fakeDocument();
  const previous = { document: globalThis.document, fetch: globalThis.fetch };
  globalThis.document = document;
  globalThis.fetch = async () => new Response(JSON.stringify({ adapters: [
    { id: 'news', title: 'News', origin: 'https://news.example.test', recipes: [] },
  ], workflows: [] }));
  t.after(() => Object.assign(globalThis, previous));
  const refresh = communityBrowser(async () => {}, () => empty, { included: async () => included });
  await nodes.get('browse-community').onclick();
  await refresh.ready;
  const titles = nodes.get('community-results').children.map(row => row.children[0].children[0].textContent);
  assert.deepEqual(titles, ['Google Photos', 'Google Docs, Sheets and Slides', 'Google Drive', 'News']);
});


test('an update moves installed copies of included recipes to this version, and installs nothing new', () => {
  const list = photos.recipes.find(recipe => recipe.id === 'list-shared-album-photos');
  const fetchPhoto = photos.recipes.find(recipe => recipe.id === 'fetch-shared-album-photo');
  const stale = { ...photos, media: { origins: photos.media.origins, sizing: 'google-fife' },
    recipes: [{ ...fetchPhoto, steps: fetchPhoto.steps.map(({ scroll, ...step }) => step) },
      { id: 'my-own', title: 'Mine', effect: 'read', inputs: {}, steps: [{ op: 'read', selector: 'h1', as: 'title' }] }] };
  const other = { id: 'elsewhere', title: 'Elsewhere', origin: 'https://example.test', recipes: [] };
  const local = { adapters: [stale, other], workflows: [] };
  const refreshed = refreshIncluded(local, included);
  const adapter = refreshed.adapters.find(a => a.id === 'google-photos');
  assert.deepEqual(adapter.media, photos.media, 'adapter settings follow the extension');
  assert.deepEqual(adapter.recipes.map(r => r.id), ['fetch-shared-album-photo', 'my-own'], 'no new recipe installed');
  assert.deepEqual(adapter.recipes[0], fetchPhoto, 'an installed included recipe takes this version');
  assert.equal(adapter.recipes.some(r => r.id === list.id), false);
  assert.deepEqual(adapter.recipes[1], stale.recipes[1], 'a recipe the extension does not include is kept');
  assert.equal(refreshed.adapters.find(a => a.id === 'elsewhere'), other);
  assert.doesNotThrow(() => combined(defaults, refreshed));
  assert.equal(refreshIncluded(refreshed, included), refreshed, 'nothing to change: same object');
  const moved = { ...stale, origin: 'https://photos.example.test' };
  assert.equal(refreshIncluded({ adapters: [moved], workflows: [] }, included).adapters[0], moved, 'another origin is left alone');
});
