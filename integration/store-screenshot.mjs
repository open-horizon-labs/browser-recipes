// Capture the Chrome Web Store screenshot from the built extension.
// Usage: npm run build && node integration/store-screenshot.mjs [output.png]
// Uses only a synthetic local task page; no real account or site data appears in the image.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { installDefinitions } from './install-library.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.resolve(process.argv[2] ?? path.join(root, 'store/screenshot-1280x800.png'));
const width = 1280, height = 800, panel = 400;

const tasks = [
  ['Draft the spring volunteer schedule', 'Avery', 'Mar 4'],
  ['Order supplies for the open house', 'Jordan', 'Mar 6'],
  ['Confirm the community room booking', 'Sam', 'Mar 7'],
  ['Send the newsletter to the print shop', 'Riley', 'Mar 11'],
  ['Collect sign-up sheets from the front desk', 'Casey', 'Mar 12'],
];
const page = `<!doctype html><meta charset="utf-8"><title>Example Tasks</title>
<style>
  body { margin: 0; font: 15px/1.5 system-ui, sans-serif; color: #1f2933; background: #f7f7f2; }
  header { background: #2f5d50; color: #fff; padding: 18px 32px; font-size: 20px; font-weight: 600; }
  main { padding: 24px 32px; }
  h1 { font-size: 22px; margin: 0 0 16px; }
  ul { list-style: none; margin: 0; padding: 0; background: #fff; border: 1px solid #dcdcd2; border-radius: 8px; }
  li { display: flex; justify-content: space-between; gap: 16px; padding: 14px 18px; border-top: 1px solid #ecece4; }
  li:first-child { border-top: 0; }
  .meta { color: #5c6670; white-space: nowrap; }
</style>
<header>Example Tasks</header>
<main><h1>Open tasks</h1><ul id="tasks">${tasks.map(([title, owner, due]) =>
  `<li><span class="task">${title}</span><span class="meta">${owner} · due ${due}</span></li>`).join('')}</ul></main>`;

const server = createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(page);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const bundle = {
  adapters: [{
    id: 'example-tasks', title: 'Example Tasks', origin,
    targets: { task: '#tasks .task' },
    recipes: [
      { id: 'list-open-tasks', title: 'List open tasks', steps: [
        { op: 'navigate', path: '/tasks' }, { op: 'readList', target: 'task', as: 'tasks' }] },
      { id: 'read-first-task', title: 'Read the next task due', steps: [
        { op: 'navigate', path: '/tasks' }, { op: 'read', target: 'task', as: 'task' }] },
    ],
  }],
  workflows: [],
};

const stage = await mkdtemp(path.join(tmpdir(), 'store-screenshot-'));
let browser;
try {
  const extension = path.join(stage, 'extension');
  await cp(path.join(root, 'dist'), extension, { recursive: true });
  const manifestPath = path.join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath));
  manifest.host_permissions = ['http://127.0.0.1/*'];
  await writeFile(manifestPath, JSON.stringify(manifest));
  browser = await chromium.launchPersistentContext(path.join(stage, 'profile'), {
    channel: 'chromium', headless: true, colorScheme: 'light', executablePath: process.env.CHROMIUM_PATH,
    args: ['--load-extension=' + extension, '--disable-extensions-except=' + extension],
  });
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker');
  const extensionOrigin = 'chrome-extension://' + new URL(worker.url()).host;

  const options = await browser.newPage();
  await options.goto(extensionOrigin + '/options.html');
  await installDefinitions(options, bundle);
  await options.getByRole('button', { name: `Grant access for ${origin}`, exact: true }).click();
  await options.getByRole('button', { name: `Revoke access for ${origin}`, exact: true }).waitFor();
  await options.close();

  const site = await browser.newPage();
  await site.setViewportSize({ width: width - panel, height });
  await site.goto(origin + '/tasks');
  const tabId = await worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, site.url());

  const runner = await browser.newPage();
  await runner.setViewportSize({ width: panel, height });
  await runner.goto(extensionOrigin + '/runner.html?fromTab=' + tabId);
  await runner.getByRole('heading', { name: 'Recipes for this tab' }).waitFor();
  await runner.locator('#read-list').getByRole('button', { name: /List open tasks/ }).click();
  await runner.locator('#results').getByText(tasks[0][0]).first().waitFor();
  await runner.evaluate(() => document.activeElement?.blur());

  const shots = [await site.screenshot(), await runner.screenshot()].map(png => 'data:image/png;base64,' + png.toString('base64'));
  const frame = await browser.newPage();
  await frame.setViewportSize({ width, height });
  await frame.setContent(`<body style="margin:0;display:flex;background:#c9d7e7">
    <img src="${shots[0]}" width="${width - panel - 1}" height="${height}" style="object-fit:cover;object-position:left top">
    <img src="${shots[1]}" width="${panel}" height="${height}" style="margin-left:1px"></body>`);
  await frame.screenshot({ path: output });
  console.log(output);
} finally {
  await browser?.close();
  server.close();
  await rm(stage, { recursive: true, force: true });
}
