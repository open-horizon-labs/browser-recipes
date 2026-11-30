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
