// Full extension tabs already receive native browser zoom.
async function followPanelTab() {
  if (await chrome.tabs.getCurrent()) return;
  const {id: windowId} = await chrome.windows.getCurrent();
  const root = document.documentElement;
  root.classList.add('docked');
  let revision = 0;
  async function refresh() {
    const request = ++revision;
    let zoom = 1;
    try {
      const [tab] = await chrome.tabs.query({windowId, active: true});
      if (tab) zoom = await chrome.tabs.getZoom(tab.id);
    } catch {
      // The active tab can close during either lookup.
    }
    if (request === revision) root.style.setProperty('--tab-zoom', String(zoom));
  }
  chrome.tabs.onActivated.addListener(tab => {
    if (tab.windowId === windowId) void refresh();
  });
  chrome.tabs.onZoomChange.addListener(refresh);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh();
  });
  await refresh();
}
void followPanelTab();
