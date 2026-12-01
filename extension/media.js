// The background downloads a picture the page pointed at. A content script's request follows the page's cross-site
// rules even when the extension has host permissions, so a browser that refuses the credentialed cross-site request
// (for example one that blocks third-party cookies) left every photo unreadable. The background has the host
// permission for the adapter's declared media hosts and fetches directly.
const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];

export class ImageError extends Error {
  constructor(code, reason) {
    super(code);
    this.code = code;
    this.reason = reason;
  }
}

const typeOf = response => (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();

export async function downloadImage(address, media, fetchImpl = globalThis.fetch, decode = globalThis.createImageBitmap) {
  let source;
  try { source = new URL(address); } catch { throw new ImageError('IMAGE_UNAVAILABLE', 'the picture address is not valid'); }
  if (source.protocol !== 'https:' || source.username || source.password || !media?.origins?.includes(source.origin)) {
    throw new ImageError('MEDIA_NOT_ALLOWED');
  }
  let response;
  let problem = 'the picture download failed';
  // With the browser's cookies for the image host first, then without: Google's image addresses work without them.
  for (const credentials of ['include', 'omit']) {
    try {
      response = await fetchImpl(source.href, {
        credentials, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000),
      });
    } catch {
      response = undefined;
      problem = 'the picture download failed (network or cross-site rules)';
      continue;
    }
    const type = typeOf(response);
    const sameHost = new URL(response.url || source.href).origin === source.origin;
    if (response.ok && !response.redirected && response.body && sameHost && TYPES.includes(type)) break;
    problem = !response.ok ? `the picture download answered HTTP ${response.status}`
      : `the picture download returned ${type || 'no content type'}`;
    await response.body?.cancel().catch(() => {});
    response = undefined;
  }
  if (!response) throw new ImageError('IMAGE_UNAVAILABLE', problem);
  const mimeType = typeOf(response);
  const reader = response.body.getReader();
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    await reader.cancel();
    throw new ImageError('OUTPUT_TOO_LARGE');
  }
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new ImageError('OUTPUT_TOO_LARGE');
    }
    chunks.push(value);
  }
  if (!size) throw new ImageError('IMAGE_UNAVAILABLE', 'the picture download was empty');
  const blob = new Blob(chunks, { type: mimeType });
  let width;
  let height;
  try {
    const bitmap = await decode(blob);
    ({ width, height } = bitmap);
    bitmap.close?.();
  } catch {
    throw new ImageError('IMAGE_UNAVAILABLE', 'the picture could not be decoded');
  }
  const data = new Uint8Array(await blob.arrayBuffer());
  const parts = [];
  for (let offset = 0; offset < data.length; offset += 16_384) {
    parts.push(String.fromCharCode(...data.subarray(offset, offset + 16_384)));
  }
  return { mimeType, base64: btoa(parts.join('')), width, height };
}

// A page that isn't drawn (a minimized or covered window) never fills in its grid tiles' pictures. An adapter with a
// linked-page rule lets the background read the picture address from the photo's own page instead. Each rule is a
// fixed extractor here, never a pattern from a catalog.
const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const linkedPages = {
  // A Google Photos photo page lists the album's photos as ["<photo id>",["<picture address>",width,height,...]: the
  // entry for the requested photo's ID is its picture.
  'google-photos': (html, id) => [...html.matchAll(new RegExp(`\\["${id}",\\["(https://[^"\\\\]{1,2048})"`, 'g'))]
    .map(found => found[1]),
};

export const linkedPageRules = Object.keys(linkedPages);

// The photo's own page: the exact link the caller asked for, one level below the album the tab shows.
export function linkedPhotoPage(link, tabUrl, origin) {
  let linked;
  let album;
  try { linked = new URL(link); album = new URL(tabUrl); } catch { return null; }
  const parent = album.pathname.replace(/\/+$/, '') + '/';
  const id = linked.pathname.slice(parent.length);
  if (linked.href !== link || linked.origin !== origin || album.origin !== origin || linked.username ||
      linked.password || !linked.pathname.startsWith(parent) || !/^photo\/[A-Za-z0-9_-]{8,256}$/.test(id)) return null;
  return { address: linked.href, id: id.slice('photo/'.length) };
}

// Google image servers take rendering options after "=" in the last path segment.
export function sizedPicture(address, media, size) {
  const source = new URL(address);
  if (!size) return source.href;
  const segments = source.pathname.split('/');
  const name = /^([A-Za-z0-9_-]+)(?:=[A-Za-z0-9_-]*)?$/.exec(segments.pop());
  if (media.sizing !== 'google-fife' || !name || !Number.isInteger(size)) {
    throw new ImageError('IMAGE_UNAVAILABLE', 'the picture address is not in the expected form');
  }
  source.pathname = [...segments, `${name[1]}=w${size}-h${size}-no`].join('/');
  return source.href;
}

export async function pictureFromLinkedPage(page, media, size, fetchImpl = globalThis.fetch) {
  const extract = Object.hasOwn(linkedPages, media?.linkedPage) ? linkedPages[media.linkedPage] : null;
  if (!extract) throw new ImageError('IMAGE_UNAVAILABLE', 'the adapter has no photo page rule');
  let response;
  try {
    response = await fetchImpl(page.address, {
      credentials: 'include', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ImageError('IMAGE_UNAVAILABLE', 'the photo page download failed');
  }
  if (!response.ok || response.redirected || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new ImageError('IMAGE_UNAVAILABLE', `the photo page answered HTTP ${response.status}`);
  }
  if (typeOf(response) !== 'text/html') {
    await response.body.cancel().catch(() => {});
    throw new ImageError('IMAGE_UNAVAILABLE', 'the photo page is not a web page');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = '';
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > MAX_PAGE_BYTES) {
      await reader.cancel();
      throw new ImageError('IMAGE_UNAVAILABLE', 'the photo page is too large');
    }
    html += decoder.decode(value, { stream: true });
  }
  html += decoder.decode();
  const found = [...new Set(extract(html, page.id))];
  if (found.length !== 1) throw new ImageError('IMAGE_UNAVAILABLE', 'the photo page does not name exactly one picture');
  let source;
  try { source = new URL(found[0]); } catch { throw new ImageError('IMAGE_UNAVAILABLE', 'the picture address is not valid'); }
  if (source.protocol !== 'https:' || source.username || source.password || !media.origins.includes(source.origin)) {
    throw new ImageError('MEDIA_NOT_ALLOWED');
  }
  return sizedPicture(source.href, media, size);
}
