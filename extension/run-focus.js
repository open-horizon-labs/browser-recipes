export async function focusPending(browser,runService,{runId,actionId}) {
  const run = await runService('runs.get',{runId},'terminal');
  if (run.status !== 'waiting' || run.pending?.id !== actionId) return {focused:false};
  if (['auth','account-review','open-app'].includes(run.pending.tag)) {
    await runService('runs.open',{runId,actionId},'terminal');
  } else {
    const url = browser.runtime.getURL('runs.html')+'#'+runId;
    const target = Number.isInteger(run.pending.tabId)
      ? await browser.tabs.get(run.pending.tabId).catch(() => null) : null;
    const window = target ? {windowId:target.windowId} : {};
    const existing = (await browser.tabs.query(window)).find(tab => tab.url === url);
    const tab = existing ? await browser.tabs.update(existing.id,{active:true})
      : await browser.tabs.create({...window,url,active:true});
    await browser.windows.update(tab.windowId,{focused:true});
  }
  return {focused:true};
}
