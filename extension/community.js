import {roleAdapters, validateBundle} from './workflow.js';
import {recipeContract} from './schema.js';

const repo = 'open-horizon-labs/browser-recipes-catalog';
export const communitySource = 'https://github.com/' + repo;
export const catalogUrl = 'https://raw.githubusercontent.com/' + repo + '/main/distribution/catalog.json';

export const includedUrl = 'included.json';

// Reviewed definitions shipped with this extension version. Nothing is installed until the user chooses Install.
export async function loadIncluded() {
  const response = await fetch(chrome.runtime.getURL(includedUrl));
  if (!response.ok) throw new Error('The included recipes are unavailable.');
  return validateBundle(await response.json());
}

// Installed copies of included definitions follow the extension version. An update never touches the installed
// library by itself, so a fix to an included recipe would otherwise reach only people who install it afterwards.
// After an update, each installed adapter this version includes (same ID and origin) takes the included adapter's
// settings and its versions of the recipes already installed. Nothing new is installed, and recipes the extension
// doesn't include stay as they are. Returns the same object when nothing changes.
export function refreshIncluded(local, included) {
  const shipped = new Map(included.adapters.map(adapter => [adapter.id, adapter]));
  const shippedWorkflows = new Map(included.workflows.map(workflow => [workflow.id, workflow]));
  let changed = false;
  const adapters = local.adapters.map(adapter => {
    const update = shipped.get(adapter.id);
    if (!update || update.origin !== adapter.origin) return adapter;
    const recipes = adapter.recipes.map(recipe => update.recipes.find(item => item.id === recipe.id) ?? recipe);
    const next = {...update, recipes};
    if (JSON.stringify(next) === JSON.stringify(adapter)) return adapter;
    changed = true;
    return next;
  });
  const workflows = local.workflows.map(workflow => {
    const update = shippedWorkflows.get(workflow.id);
    if (!update || JSON.stringify(update) === JSON.stringify(workflow)) return workflow;
    changed = true;
    return update;
  });
  return changed ? {...local, adapters, workflows} : local;
}

// Included definitions are known to run on this extension version, so they replace community copies with the same ID.
export function mergeSources(included, community) {
  const adapters = new Set(included.adapters.map(adapter => adapter.id));
  const workflows = new Set(included.workflows.map(workflow => workflow.id));
  return validateBundle({
    adapters:[...included.adapters, ...community.adapters.filter(adapter => !adapters.has(adapter.id))],
    workflows:[...included.workflows, ...community.workflows.filter(workflow => !workflows.has(workflow.id))],
  });
}

export async function fetchCommunity() {
  const response = await fetch(catalogUrl,{credentials:'omit',redirect:'error',cache:'no-cache',signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error('The community catalog returned HTTP ' + response.status + '.');
  return validateBundle(await response.json());
}

export function communityItems(catalog, included = {adapters:[], workflows:[]}) {
  const items = [];
  const shipped = new Set(included.adapters.map(adapter => adapter.id));
  const shippedWorkflows = new Set(included.workflows.map(workflow => workflow.id));
  const label = (local, detail) => local ? 'Included · ' + detail : detail;
  for (const adapter of catalog.adapters) {
    const local = shipped.has(adapter.id);
    items.push({kind:'adapter', title:adapter.title, detail:label(local, adapter.origin + ' · ' + adapter.recipes.length + ' recipes'),
      path:'adapters/'+adapter.id, adapter, included:local});
    for (const recipe of adapter.recipes) {
      items.push({kind:'recipe',title:recipe.title, detail:label(local, adapter.title + ' · ' + recipeContract(recipe).effect),
        path:'adapters/'+adapter.id+'/recipes/'+recipe.id+'.json', adapter,recipe, included:local});
    }
  }
  for (const workflow of [...catalog.workflows].sort((a,b) => (a.onboardingOrder ?? Number.MAX_SAFE_INTEGER) - (b.onboardingOrder ?? Number.MAX_SAFE_INTEGER))) {
    const local = shippedWorkflows.has(workflow.id);
    items.push({kind:'workflow',title:workflow.title, detail:label(local, workflow.description || workflow.steps.length + ' steps'),
      path:'workflows/'+workflow.id+'.json',workflow, included:local});
  }
  return items;
}

// Compare a selection with the user's installed library without changing it.
export function installState(item, selection, local) {
  const identical = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  const installed = selection.adapters.every(({recipes,...metadata}) => {
    const found = local.adapters.find(a => a.id === metadata.id);
    if (!found) return false;
    const {recipes: prior,...old} = found;
    return identical(metadata,old) && recipes.every(r => identical(r,prior.find(p => p.id === r.id)));
  }) && selection.workflows.every(w => identical(w,local.workflows.find(p => p.id === w.id)));
  const prior = item.workflow ? local.workflows.find(w => w.id === item.workflow.id)
    : local.adapters.find(a => a.id === item.adapter.id);
  const exists = item.recipe ? !!prior?.recipes.some(r => r.id === item.recipe.id) : !!prior;
  return {installed, exists};
}

export function communitySelection(catalog,item) {
  if (item.recipe) return {adapters:[{...item.adapter,recipes:[item.recipe]}], workflows:[]};
  if (item.adapter) return {adapters:[item.adapter], workflows:[]};
  const workflow = item.workflow;
  const required = new Map();
  for (const role of Object.values(workflow.tabs)) {
    for (const id of roleAdapters(role)) required.set(id,new Set());
  }
  for (const step of workflow.steps.filter(s => s.op === 'recipe')) {
    for (const id of roleAdapters(workflow.tabs[step.tab])) {
      required.get(id).add(step.recipeId);
      if (step.repeat?.verify) required.get(id).add(step.repeat.verify.recipeId);
    }
  }
  return {workflows:[workflow],adapters:catalog.adapters.filter(a => required.has(a.id)).map(a =>
    ({...a,recipes:a.recipes.filter(r => required.get(a.id).has(r.id))}))};
}

export function communityBrowser(onSelect, getLocal, {included: loadShipped = loadIncluded, afterInstall} = {}) {
  const byId = id => document.getElementById(id);
  const browse = byId('browse-community'), controls = byId('community-controls');
  const search = byId('community-search'), kind = byId('community-kind');
  const results = byId('community-results'), status = byId('community-status');
  let catalog, items, included = {adapters:[], workflows:[]};
  function render() {
    results.replaceChildren();
    const query = search.value.toLowerCase().trim();
    const matches = items.filter(item => item.kind === kind.value &&
      [item.title,item.detail,item.path].join(' ').toLowerCase().includes(query));
    status.textContent = matches.length ? matches.length + (matches.length === 1 ? ' result' : ' results') : 'No matches. Try another search or definition type.';
    for (const item of matches) {
      const row = document.createElement('li'), text = document.createElement('div');
      const source = document.createElement(item.included ? 'span' : 'a'), info = document.createElement('small');
      if (!item.included) {
        source.href = communitySource + (item.kind === 'adapter' ? '/tree/main/' : '/blob/main/') + item.path;
        source.target = '_blank'; source.rel = 'noreferrer';
      }
      source.textContent = item.title;
      info.textContent = item.detail;
      text.append(source,info);
      const selection = communitySelection(catalog,item);
      const {installed, exists} = installState(item, selection, getLocal());
      const button = document.createElement('button');
      button.type = 'button';
      const verb = exists ? 'Update' : 'Install';
      button.textContent = installed ? 'Installed' : verb;
      button.disabled = installed;
      button.setAttribute('aria-label',installed ? item.title + ' is installed' : verb + ' ' + item.title);
      button.onclick = async () => {
        button.disabled = true;
        try {
          await onSelect(selection);
          const next = afterInstall ? await afterInstall(selection) : '';
          status.textContent = (exists ? 'Updated ' : 'Installed ') + item.title + '.' + (next ? ' ' + next : '');
        } catch (error) {
          status.textContent = error.message;
          button.disabled = false;
        }
      };
      row.append(text,button); results.append(row);
    }
  }
  browse.onclick = async () => {
    browse.disabled = true; status.textContent = 'Loading the community catalog…';
    try {
      await shown;
      catalog = mergeSources(included, await fetchCommunity());
      items = communityItems(catalog, included);
      controls.hidden = false;
      browse.textContent = 'Refresh catalog';
      render();
    } catch (error) {
      status.textContent = 'Could not load the community catalog. ' + error.message +
        (included.adapters.length || included.workflows.length ? ' Included recipes are still listed.' : ' Try again or install from a file.');
    } finally { browse.disabled = false; }
  };
  search.oninput = kind.onchange = render;
  // Show the shipped recipes without a network request.
  const shown = Promise.resolve().then(loadShipped).then(bundle => {
    included = bundle;
    if (items || (!bundle.adapters.length && !bundle.workflows.length)) return;
    catalog = bundle;
    items = communityItems(bundle, bundle);
    if (!bundle.workflows.length) kind.value = 'adapter';
    controls.hidden = false;
    render();
  }).catch(() => {});
  const refresh = () => { if (items) render(); };
  refresh.ready = shown;
  return refresh;
}
