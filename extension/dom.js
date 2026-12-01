// Chromium serializes this function into the isolated world of the selected document.
export async function executeDom({ origin, paths, identity, expected, op, at, commit, gesture, selector, input, text, match, attribute, documentPaths, attributes = [], minRows, waitMs = 0, media, size, scroll = false, key }) {
  // reason: a short, fixed phrase saying which check failed (no page content), shown with the error.
  const fail = (code, reason) => (reason ? { ok: false, code, reason } : { ok: false, code });
  const success = value => ({ ok: true, value });
  if (location.origin !== origin) return fail('ORIGIN_CHANGED');

  function visible(element) {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    if (style.visibility !== 'visible') return false;
    return element.getClientRects().length > 0 ||
      (['read', 'readList', 'readImage', 'assert'].includes(op) && style.display === 'contents' &&
        [...element.children].some(child => child.getClientRects().length > 0 &&
          getComputedStyle(child).visibility === 'visible'));
  }

  function shown(selector) {
    return [...document.querySelectorAll(selector)].filter(element =>
      visible(element) && getComputedStyle(element).opacity !== '0');
  }

  // Some account widgets populate the current email before opening their flyout.
  // Only trust a collapsed panel explicitly owned by its visible account button.
  function collapsedEmail() {
    if (!identity?.reveal || identity.format !== 'email' || identity.attribute) return null;
    const triggers = shown(identity.reveal.trigger);
    const panels = document.querySelectorAll(identity.reveal.panel);
    if (triggers.length !== 1 || panels.length !== 1) return null;
    const [trigger] = triggers, [panel] = panels;
    if (trigger.getAttribute('aria-expanded') !== 'false' ||
        trigger.ariaControlsElements?.length !== 1 || trigger.ariaControlsElements[0] !== panel) return null;
    const nodes = document.querySelectorAll(identity.selector);
    if (nodes.length !== 1) return null;
    const [node] = nodes;
    if (!(node instanceof HTMLElement) || !panel.contains(node) || node.childElementCount ||
        node.isContentEditable || node.matches('input,textarea,script,style,template')) return null;
    const value = node.textContent.trim();
    return value.length <= 512 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value.toLowerCase() : null;
  }

  function accountValue() {
    const collapsed = collapsedEmail();
    if (collapsed) return collapsed;
    const nodes = shown(identity.selector);
    if (nodes.length !== 1 || nodes[0].matches('input,textarea,[contenteditable]')) return null;
    const value = (identity.attribute ? nodes[0].getAttribute(identity.attribute) : nodes[0].innerText)?.trim();
    if (!value || value.length > 512 || identity.format === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return null;
    return identity.format === 'email' ? value.toLowerCase() : value;
  }

  function checkLocation() {
    if (location.origin !== origin) return fail('ORIGIN_CHANGED');
    if (paths && (/%(?:25|2e|2f|5c|00)/i.test(location.pathname) || !paths.some(p =>
      p.endsWith('/') ? location.pathname.startsWith(p) : location.pathname === p))) return fail('PATH_NOT_ALLOWED');
    if (at) {
      const current = location.pathname;
      const segment = at.under && current.startsWith(at.under) ? current.slice(at.under.length).split('/')[0] : '';
      const expectedPath = at.under ? (/^[a-zA-Z0-9_-]+$/.test(segment) ? at.under + segment + at.path : null) : at.path;
      if (current !== expectedPath) return fail('PATH_NOT_ALLOWED');
    }
    return null;
  }

  function checkScope() {
    const denied = checkLocation();
    if (denied) return denied;
    if (identity && (!accountValue() || op !== 'identify' && accountValue() !== expected)) return fail('ACCOUNT_CHANGED');
    return null;
  }

  const outside = checkLocation();
  if (outside) return outside;
  let opened = false;
  try {
    if (identity?.reveal && !shown(identity.reveal.panel).length && !collapsedEmail()) {
      const triggers = shown(identity.reveal.trigger);
      if (triggers.length !== 1) return fail('ACCOUNT_UNAVAILABLE');
      triggers[0].click();
      opened = true;
      const until = Date.now() + 2500;
      while (Date.now() < until && !accountValue()) await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (identity?.reveal && shown(identity.reveal.panel).length !== 1 && !collapsedEmail()) return fail('ACCOUNT_UNAVAILABLE');
    const denied = checkScope();
    if (denied) return denied;
    if (op === 'identify') return success(accountValue());
    if (op === 'identity') return success();
    return await perform();
  } finally {
    if (opened) {
      const panels = shown(identity.reveal.panel);
      if (panels.length === 1) panels[0].dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true}));
    }
  }

  async function perform() {
    function clean(value, limit) {
      return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
    }

    function safePath(href, includeFragment = false) {
      if (!href) return undefined;
      try {
        const url = new URL(href, document.baseURI);
        if (url.origin !== origin || url.username || url.password) return undefined;
        // Strip query data, including queries embedded in SPA fragment routes.
        const fragment = includeFragment ? url.hash.split(/[?&]/, 1)[0] : '';
        return `${url.pathname}${fragment}`;
      } catch {
        return undefined;
      }
    }

    function structuralSelector(element) {
      const parts = [];
      for (let current = element; current && current !== document.body; current = current.parentElement) {
        const siblings = [...current.parentElement.children].filter(sibling => sibling.localName === current.localName);
        parts.unshift(`${CSS.escape(current.localName)}:nth-of-type(${siblings.indexOf(current) + 1})`);
      }
      return ['body', ...parts].join(' > ');
    }

    function credential(element) {
      const hint = `${element.autocomplete ?? ''} ${element.name ?? ''} ${element.id ?? ''}`;
      return element.matches('input[type="password"], input[type="hidden"]') ||
        /password|passwd|one-time-code|otp|sec(?:urity)?[-_ ]?code|cc[-_]|credit[-_ ]?card/i.test(hint);
    }

    function publicLink(item) {
      if (!item.matches('a[href]')) return null;
      try {
        const url = new URL(item.href);
        return ['http:','https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
      } catch { return null; }
    }

    function labelOf(element, attributeName) {
      if (attributeName === 'label') {
        return element.getAttribute('aria-label') ??
          [...(element.labels ?? [])].map(label => label.textContent).join(' ');
      }
      // Compare a link by its resolved address so relative markup cannot alias another resource.
      if (attributeName === 'href') return element.matches('a[href]') ? element.href : null;
      return attributeName ? element.getAttribute(attributeName) : element.innerText;
    }

    // Read the one image the page renders for a link to a child of the current page.
    // A photo link belongs to the open album: same origin, one level below the album's own path.
    const albumPhoto = linked => {
      const parent = location.pathname.replace(/\/+$/, '') + '/';
      return linked.origin === origin && !linked.username && !linked.password &&
        !/%(?:25|2e|2f|5c|00)/i.test(linked.pathname) && !/\/\.\.?(?:\/|$)/.test(linked.pathname) &&
        linked.pathname.startsWith(parent) && linked.pathname.length > parent.length;
    };
    // An adapter with a linked-page rule can name the photo's own page instead of a drawn picture: the extension's
    // background then reads the picture address from that page (media.js). A page that isn't drawn (a minimized or
    // covered window) never fills in its tiles' pictures, so the tile alone isn't enough.
    const pageFallback = media?.linkedPage !== undefined;

    async function readImage(link) {
      const maxBytes = 8 * 1024 * 1024;
      let linked;
      try { linked = new URL(link.href); } catch { return fail('UNSUPPORTED_CONTROL'); }
      if (!link.matches('a[href]') || !albumPhoto(linked)) return fail('PATH_NOT_ALLOWED');
      const collect = () => {
        const sources = new Set();
        const nodes = [link, ...link.querySelectorAll('*')];
        if (nodes.length > 64) return { problem: 'the photo tile has too many parts' };
        for (const node of nodes) {
          if (node.localName === 'img') {
            const src = node.currentSrc || node.src;
            if (src) sources.add(src);
          }
          // Gradient overlays are not image sources. A node may contribute at most one URL layer.
          const layers = [...(getComputedStyle(node).backgroundImage || '').matchAll(/url\(\s*(?:"((?:[^"\\]|\\.)*)"|([^\s"'()]+))\s*\)/g)];
          if (layers.length > 1) return { problem: 'the photo tile shows several images' };
          if (layers.length === 1) sources.add(layers[0][1] ?? layers[0][2]);
        }
        if (sources.size > 1) return { problem: 'the photo tile shows several images' };
        return sources.size ? { src: [...sources][0] } : null;
      };
      // A lazily loaded grid sets a tile's picture only once it's on screen: bring it into view and wait. With a
      // linked-page rule the wait is short, because the photo's own page names the picture anyway.
      let found = collect();
      const pictureDeadline = Date.now() + (pageFallback ? 2000 : 10000);
      for (let tries = 0; found === null && Date.now() < pictureDeadline; tries++) {
        if (tries === 0) link.scrollIntoView?.({ block: 'center' });
        await new Promise(resolve => setTimeout(resolve, 200));
        found = collect();
      }
      if ((found === null || found.problem) && pageFallback) return success({ linked: linked.href });
      if (found === null) return fail('IMAGE_UNAVAILABLE', 'the photo tile has no picture yet');
      if (found.problem) return fail('IMAGE_UNAVAILABLE', found.problem);
      let source;
      try { source = new URL(found.src, document.baseURI); } catch { return fail('IMAGE_UNAVAILABLE', 'the picture address is not valid'); }
      if (source.protocol !== 'https:' || source.username || source.password || !media?.origins?.includes(source.origin)) {
        return fail('MEDIA_NOT_ALLOWED');
      }
      if (size) {
        // Google image servers take rendering options after "=" in the last path segment.
        const segments = source.pathname.split('/');
        const name = /^([A-Za-z0-9_-]+)(?:=[A-Za-z0-9_-]*)?$/.exec(segments.pop());
        if (media.sizing !== 'google-fife' || !name || !Number.isInteger(size)) {
          return fail('IMAGE_UNAVAILABLE', 'the picture address is not in the expected form');
        }
        source.pathname = [...segments, `${name[1]}=w${size}-h${size}-no`].join('/');
      }
      // The extension's background downloads it (see media.js); the page only names the exact picture.
      return success({ source: source.href });
    }

    if (op === 'inspect') {
      const controls = [];
      const candidates = document.querySelectorAll('a[href],button,input,select,textarea,[role="button"],[role="link"],h1,h2,h3,[contenteditable]');
      for (const element of candidates) {
        if (!visible(element) || credential(element)) continue;
        const label = element.getAttribute('aria-label') ??
          (element.labels ? [...element.labels].map(label => label.innerText).join(' ') : '');
        const path = element.matches('a[href]') ? safePath(element.href, true)?.slice(0, 1024) : undefined;
        controls.push({
          selector: structuralSelector(element),
          tag: element.localName,
          label: clean(label || (!element.matches('input,select,textarea,[contenteditable]') ? element.innerText : ''), 120),
          ...(path ? { path } : {}),
          ...(element.matches('input') ? { type: element.type } : {}),
        });
        if (controls.length === 100) break;
      }
      return success({ origin, controls });
    }


    let element;
    let observedTarget = false;
    const listDeadline = Date.now() + waitMs;
    let deadline = Date.now() + 3500;
    let search = null;  // scroll search for a matched readImage target in a virtualized list
    const scroller = start => {
      for (let node = start?.parentElement; node; node = node.parentElement) {
        if (/(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY ?? '') && node.scrollHeight > node.clientHeight + 1) return node;
      }
      return document.scrollingElement || document.documentElement;
    };
    const isValueControl = target => target.matches('input:not([type=file]),select,textarea') && !credential(target);
    try {
      for (;;) {
        const denied = checkScope();
        if (denied) return denied;
        const candidates = document.querySelectorAll(selector);
        const matches = match ? [...candidates].filter(candidate => visible(candidate) &&
          !credential(candidate) && (!candidate.matches('input,textarea,select,[contenteditable]') || match.attribute || match.within) &&
          clean(match.within ? candidate.closest(match.within)?.innerText : labelOf(candidate, match.attribute), 131072)
            === clean(match.text, 16384))
          : candidates;
        if (op === 'readList' && scroll && matches.length) {
          // A virtualized list (such as a photo grid) renders only rows near the viewport and drops the rest.
          // Scroll its container from the top in screen-sized steps, keep each row once by its key attribute,
          // stop when scrolling no longer moves or finds anything new, then put the scroll position back.
          let box = document.scrollingElement || document.documentElement;
          for (let node = matches[0].parentElement; node; node = node.parentElement) {
            if (/(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY ?? '') && node.scrollHeight > node.clientHeight + 1) {
              box = node;
              break;
            }
          }
          const pause = () => new Promise(resolve => setTimeout(resolve, 400));
          const found = new Map();
          const original = box.scrollTop;
          const scrollDeadline = Date.now() + 40000;
          box.scrollTop = 0;
          await pause();
          for (let still = 0; still < 3 && Date.now() < scrollDeadline;) {
            const denied = checkScope();
            if (denied) return denied;
            const before = found.size;
            for (const item of document.querySelectorAll(selector)) {
              if (!visible(item)) continue;
              if (credential(item) || item.closest('input,select,textarea,[contenteditable]')) return fail('UNSUPPORTED_CONTROL');
              const renderedText = item.innerText.trim();
              if (text !== undefined && !clean(renderedText,4096).toLowerCase().includes(clean(text,160).toLowerCase())) continue;
              const values = Object.fromEntries(attributes.flatMap(name => {
                const value = name === 'href' ? publicLink(item) : labelOf(item, name);
                return value === null ? [] : [[name, value]];
              }));
              if (values[key] === undefined || found.has(values[key])) continue;
              if (found.size === 500 || renderedText.length > 4096 || Object.values(values).some(value => value.length > 4096)) {
                box.scrollTop = original;
                return fail('OUTPUT_TOO_LARGE');
              }
              found.set(values[key], { text: renderedText, attributes: values });
            }
            const top = box.scrollTop;
            box.scrollTop = top + Math.max(200, Math.floor(box.clientHeight * 0.8));
            await pause();
            still = box.scrollTop === top && found.size === before ? still + 1 : 0;
          }
          box.scrollTop = original;
          const rows = [...found.values()];
          return rows.length >= (minRows ?? 1) || !minRows ? success(rows) : fail('LIST_INCOMPLETE');
        }
        if (op === 'readList') {
          const rows = [];
          for (const item of matches) {
            if (!visible(item)) continue;
            const checkbox = item.matches('input[type="checkbox"]');
            if (credential(item) || (!checkbox && item.closest('input,select,textarea,[contenteditable]'))) {
              return fail('UNSUPPORTED_CONTROL');
            }
            const renderedText = checkbox ? '' : item.innerText.trim();
            if (text !== undefined && !clean(renderedText,4096).toLowerCase().includes(clean(text,160).toLowerCase())) continue;
            const values = Object.fromEntries(attributes.flatMap(name => {
              const value = name === 'href' ? publicLink(item) : name === 'checked' && checkbox ? String(item.checked) : labelOf(item, name);
              return value === null ? [] : [[name, value]];
            }));
            if (rows.length === 500 || renderedText.length > 4096 || Object.values(values).some(value => value.length > 4096)) {
              return fail('OUTPUT_TOO_LARGE');
            }
            rows.push({ text: renderedText, attributes: values });
          }
          if (rows.length >= (minRows ?? 1)) return success(rows);
          if (Date.now() >= listDeadline) return minRows ? fail('LIST_INCOMPLETE') : success(rows);
          await new Promise(resolve => setTimeout(resolve, 100));
          continue;
        }
        if (op === 'assertValues') {
          const controls = [...matches].filter(visible);
          if (!controls.every(isValueControl)) return fail('UNSUPPORTED_CONTROL');
          return JSON.stringify(controls.map(control => control.value)) === JSON.stringify(JSON.parse(input))
            ? success() : fail('ASSERTION_FAILED');
        }
        // Every readFile match carries the caller's exact file ID, so nested copies of one row are the same file.
        if (op === 'readImage' && pageFallback && match && !matches.length && candidates.length) {
          // The grid is showing but not this photo: name its own page rather than scrolling the volunteer's view.
          let linked;
          try { linked = new URL(match.text); } catch { return fail('TARGET_UNAVAILABLE'); }
          if (linked.href !== match.text) return fail('TARGET_UNAVAILABLE');
          if (!albumPhoto(linked)) return fail('PATH_NOT_ALLOWED');
          return success({ linked: linked.href });
        }
        if (op === 'readImage' && scroll && match && !matches.length && candidates.length) {
          // Not rendered: scroll the list from the top, a screen at a time, until the match appears.
          if (!search) {
            search = { box: scroller(candidates[0]) };
            search.box.scrollTop = 0;
            deadline = Date.now() + 40000;
          } else {
            const top = search.box.scrollTop;
            search.box.scrollTop = top + Math.max(200, Math.floor(search.box.clientHeight * 0.8));
            if (search.box.scrollTop === top) return fail('TARGET_UNAVAILABLE');
          }
          if (Date.now() >= deadline) return fail('TARGET_UNAVAILABLE');
          await new Promise(resolve => setTimeout(resolve, 400));
          continue;
        }
        if (matches.length > 1 && op !== 'readFile') return fail('AMBIGUOUS_TARGET');
        element = matches[0];
        if (element && (visible(element) || (op === 'attach' && element.matches('input[type="file"]')))) {
          observedTarget = true;
          if (credential(element)) return fail('UNSUPPORTED_CONTROL');
          if (op === 'assertValue') {
            if (!isValueControl(element)) return fail('UNSUPPORTED_CONTROL');
            if (element.value === input) return success();
          } else {
            if (op !== 'assert' || (text === undefined && attribute === undefined)) break;
            if (attribute !== undefined && element.getAttribute(attribute) === input) return success();
            if (element.closest('input,select,textarea,[contenteditable]')) return fail('UNSUPPORTED_CONTROL');
            if (text !== undefined && clean(element.innerText, 131072).includes(clean(text, 1024))) return success();
          }
        }
        if (Date.now() >= deadline) return fail(observedTarget ? 'ASSERTION_FAILED' : 'TARGET_UNAVAILABLE');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    } catch {
      return fail('INVALID_SELECTOR');
    }
    if (op === 'readValue') {
      if (!element.matches('input[readonly]:not([type=file]),textarea[readonly]')) return fail('UNSUPPORTED_CONTROL');
      return element.value.length <= 131072 ? success(element.value) : fail('OUTPUT_TOO_LARGE');
    }
    if (op === 'read' || op === 'assert') {
      if (op === 'assert') return success();
      if (element.closest('input,select,textarea,[contenteditable]')) return fail('UNSUPPORTED_CONTROL');
      const value = element.innerText.trim();
      return value.length <= 131072 ? success(value) : fail('OUTPUT_TOO_LARGE');
    }

    if (op === 'document') {
      const path = location.pathname;
      if (/%(?:25|2e|2f|5c|00)/i.test(path) || !documentPaths.some(allowed => allowed.endsWith('/') ? path.startsWith(allowed) : path === allowed)) {
        return fail('PATH_NOT_ALLOWED');
      }
      if (element.closest('input,select,textarea,[contenteditable]')) return fail('UNSUPPORTED_CONTROL');
      const clone = element.cloneNode(true);
      clone.querySelectorAll('script,style,template,form,input,textarea,select,[contenteditable],[hidden]').forEach(node => node.remove());
      const headings = 'h1,h2,h3,h4,h5,h6';
      const contentElements = [clone, ...clone.querySelectorAll(`article,section,p,li,pre,${headings}`)];
      for (const heading of contentElements.filter(node => node.matches(headings))) {
        heading.prepend(`${'#'.repeat(Number(heading.localName.slice(1)))} `);
      }
      for (const item of clone.querySelectorAll('li')) item.prepend('- ');
      for (const section of contentElements.slice(1)) {
        section.after(document.createTextNode('\n\n'));
      }
      for (const lineBreak of clone.querySelectorAll('br')) lineBreak.replaceWith('\n');
      const markdown = clone.textContent.trim().replace(/\n{3,}/g, '\n\n');
      return markdown.length <= 131072
        ? success({ kind: 'markdown', name: clean(document.title, 120) || 'Document', markdown })
        : fail('OUTPUT_TOO_LARGE');
    }

    if (op === 'followLink') {
      if (!(element instanceof HTMLAnchorElement) || element.hasAttribute('download') ||
          !safePath(element.href) || element.href.length > 2048) return fail('UNSUPPORTED_NAVIGATION');
      return success(element.href);
    }

    if (op === 'readFile') {
      // Only the ID: the background builds the download address from the adapter's declared file host.
      const listed = match?.attribute === 'data-id' ? element.getAttribute('data-id') : null;
      return listed && /^[A-Za-z0-9_-]{1,128}$/.test(listed) ? success(listed) : fail('TARGET_UNAVAILABLE');
    }

    if (op === 'readImage') {
      try { return await readImage(element); } catch { return fail('IMAGE_UNAVAILABLE'); }
    }

    if (op === 'readAttachment') {
      if (!(element instanceof HTMLAnchorElement) || !safePath(element.href)) return fail('UNSUPPORTED_CONTROL');
      return success({
        pageUrl: location.href,
        href: element.href,
        name: element.getAttribute('download') || undefined,
      });
    }

    if (element.matches(':disabled,[aria-disabled="true"]')) return fail('CONTROL_DISABLED');

    if (op === 'click') {
      const link = element.closest('a[href]');
      if (link && (!safePath(link.href) || link.hasAttribute('download') ||
        (link.target && link.target !== '_self') || (!link.target && document.querySelector('base[target]:not([target="_self"])')))) {
        return fail('UNSUPPORTED_NAVIGATION');
      }
      const submit = element.closest('button[type="submit"],button:not([type]),input[type="submit"],input[type="image"]');
      if (submit?.form) {
        const form = submit.form;
        const action = submit.hasAttribute('formaction') ? submit.formAction : form.action;
        const target = submit.hasAttribute('formtarget') ? submit.formTarget : form.target;
        if (!safePath(action) || (target && target !== '_self') ||
          (!target && document.querySelector('base[target]:not([target="_self"])'))) {
          return fail('UNSUPPORTED_NAVIGATION');
        }
      }
      if (gesture === 'tap') {
        const bounds = element.getBoundingClientRect();
        const events = [
          ['pointerdown', PointerEvent, 1], ['mousedown', MouseEvent, 1],
          ['pointerup', PointerEvent, 0], ['mouseup', MouseEvent, 0], ['click', MouseEvent, 0],
        ];
        for (const [kind, EventType, buttons] of events) {
          if (kind === 'pointerup') await new Promise(resolve => setTimeout(resolve, 30));
          if (!element.isConnected) return fail('TARGET_UNAVAILABLE');
          const denied = checkScope();
          if (denied) return denied;
          element.dispatchEvent(new EventType(kind, {
            bubbles:true, cancelable:true, composed:true, button:0, buttons,
            clientX:bounds.left + bounds.width / 2, clientY:bounds.top + bounds.height / 2,
            pointerId:1, pointerType:'mouse', isPrimary:true, view:window,
          }));
        }
      } else {
        element.click();
      }
      return success();
    }

    if (op === 'fill') {
      if (element.readOnly) return fail('UNSUPPORTED_CONTROL');
      const prototypes = [HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement];
      const type = prototypes.find(constructor => element instanceof constructor);
      if (!type || (type === HTMLInputElement &&
        !['text', 'search', 'email', 'url', 'tel', 'number', 'date', 'datetime-local', 'time', 'month', 'week'].includes(element.type))) {
        return fail('UNSUPPORTED_CONTROL');
      }
      if (commit) element.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));
      Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(element, input);
      if (element.value !== input) return fail('VALUE_REJECTED');
    } else if (op === 'attach') {
      if (!(element instanceof HTMLInputElement) || element.type !== 'file') return fail('UNSUPPORTED_CONTROL');
      const bytes = Uint8Array.from(atob(input.base64), character => character.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], input.name, { type: input.mimeType }));
      element.files = transfer.files;
    }

    const inputEvent = commit
      ? new InputEvent('input', { bubbles:true, composed:true, inputType:'insertText', data:input })
      : new Event('input', { bubbles:true, composed:true });
    element.dispatchEvent(inputEvent);
    element.dispatchEvent(new Event('change', { bubbles: true }));
    if (commit === 'enter') {
      for (const kind of ['keydown','keyup']) element.dispatchEvent(new KeyboardEvent(kind, {
        key:'Enter', code:'Enter', keyCode:13, which:13, bubbles:true, cancelable:true,
      }));
    }
    if (commit) element.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));
    return success();
  }
}
