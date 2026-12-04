// Exercise a real side panel alongside two tabs with different browser zoom levels.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const extension = fileURLToPath(new URL('../dist', import.meta.url));
const browser = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, executablePath: process.env.CHROMIUM_PATH,
  args: ['--load-extension=' + extension, '--disable-extensions-except=' + extension],
});
try {
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker');
  const probe = await browser.newPage();
  await probe.goto(new URL('/runner.html', worker.url()).href);
  const site = browser.pages()[0];
  await site.goto('data:text/html,<title>Zoom test</title>');
  await site.bringToFront();
  await probe.evaluate(async () => {
    const {id: windowId} = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({windowId});
  });

  async function headingHeightAt(zoom) {
    const result = await probe.waitForFunction(expected => {
      const panel = chrome.extension.getViews().find(view => view !== window && view.document.querySelector('.docked'));
      if (!panel || panel.innerWidth === 0) return false;
      if (Number(panel.getComputedStyle(panel.document.documentElement).zoom) !== expected) return false;
      return panel.document.querySelector('h1').getBoundingClientRect().height;
    }, zoom);
    return result.jsonValue();
  }

  const normal = await headingHeightAt(1);
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    await chrome.tabs.setZoom(tab.id, 1.5);
  });
  assert.ok(await headingHeightAt(1.5) > normal * 1.45);
  await probe.bringToFront();
  assert.equal(await headingHeightAt(1), normal);
  assert.equal(await probe.locator('html').evaluate(root => root.classList.contains('docked')), false);
  await site.bringToFront();
  assert.ok(await headingHeightAt(1.5) > normal * 1.45);
  console.log('PASS docked panel follows active-tab zoom and restores it across tab switches.');
} finally {
  await browser.close();
}
