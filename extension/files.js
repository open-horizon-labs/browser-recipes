// Download the file that is open in the tab, unconverted, from the host the adapter declares for it.
//
// The adapter's `files` block names one HTTPS origin and path, the page paths a file ID may come from,
// and the download query. The runtime builds the address only from the open page's own path, so a
// recipe can fetch the open file and nothing else. With `item`, the file ID instead comes from one
// element on the open page (a file listed in a folder), which the page step found by the caller's exact ID.

const MAX_BYTES = 8 * 1024 * 1024;
const placeholder = /\{([a-z][a-z0-9-]{0,31})\}/g;
const value = /^[A-Za-z0-9_-]{1,128}$/;

export class FileError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function segments(template) {
  // "/spreadsheets/d/{id}/" -> prefix match on ["", "spreadsheets", "d", "{id}"]
  const parts = template.split('/');
  return template.endsWith('/') ? { parts: parts.slice(0, -1), prefix: true } : { parts, prefix: false };
}

// The download address for the page, or null when the page path matches none of the declared templates.
// `listed` is the file ID read from the page when the adapter declares `item`.
export function fileUrl(files, pageUrl, listed) {
  let page;
  try { page = new URL(pageUrl); } catch { return null; }
  if ((files.item !== undefined) !== (listed !== undefined) || (listed !== undefined && !value.test(listed))) return null;
  if (/%/.test(page.pathname)) return null;
  const path = page.pathname.split('/');
  for (const template of files.pages) {
    const { parts, prefix } = segments(template);
    if (prefix ? path.length <= parts.length : path.length !== parts.length) continue;
    const values = { ...(files.defaults ?? {}), ...(files.item ? { [files.item]: listed } : {}) };
    const matched = parts.every((part, index) => {
      const name = /^\{([a-z][a-z0-9-]{0,31})\}$/.exec(part);
      if (!name) return part === path[index];
      if (!value.test(path[index]) || name[1] === files.item) return false;
      values[name[1]] = path[index];
      return true;
    });
    if (!matched) continue;
    const url = new URL(files.path, files.origin);
    for (const [key, raw] of Object.entries(files.query ?? {})) {
      let complete = true;
      const filled = raw.replace(placeholder, (_, name) => {
        if (!Object.hasOwn(values, name)) complete = false;
        return values[name] ?? '';
      });
      if (!complete) return null;
      url.searchParams.set(key, filled);
    }
    return url;
  }
  return null;
}

export function fileName(header) {
  let name = '';
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header ?? '');
  if (encoded) {
    try { name = decodeURIComponent(encoded[1].trim()); } catch { name = ''; }
  }
  if (!name) {
    const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(header ?? '');
    name = (plain?.[1]?.replace(/\\(.)/g, '$1') ?? plain?.[2] ?? '').trim();
  }
  return name.replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0, 180) || 'download';
}

// Fetch with the browser's own cookies for the declared host. Redirects, HTML pages (sign-in,
// warnings, errors), empty bodies and files over 8 MiB fail; nothing is converted.
export async function downloadFile(files, pageUrl, fetchImpl = globalThis.fetch, listed = undefined) {
  const url = fileUrl(files, pageUrl, listed);
  if (!url) throw new FileError('PATH_NOT_ALLOWED');
  let response;
  try {
    response = await fetchImpl(url.href, {
      credentials: 'include', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new FileError('FILE_UNAVAILABLE');
  }
  const mimeType = (response.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  if (!response.ok || response.redirected || !response.body || new URL(response.url || url.href).origin !== files.origin ||
      ['text/html', 'application/xhtml+xml'].includes(mimeType)) {
    await response.body?.cancel().catch(() => {});
    throw new FileError('FILE_UNAVAILABLE');
  }
  const reader = response.body.getReader();
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    await reader.cancel();
    throw new FileError('OUTPUT_TOO_LARGE');
  }
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new FileError('OUTPUT_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  if (!size) throw new FileError('FILE_UNAVAILABLE');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: 'file', name: fileName(response.headers.get('content-disposition')), mimeType, bytes };
}
