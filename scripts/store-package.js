// Check the built extension against Chrome Web Store upload rules and zip it for upload.
// Usage: npm run build && npm run package:store
// The ZIP is written to release/ and is only an upload file for the publisher.
// It is not an install path for end users.
import { readFile, readdir, mkdir, writeFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { zipSync } from 'fflate';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function pngSize(bytes) {
  if (bytes.length < 24 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

// Returns a list of problems. readFile(path) resolves to a packaged file's bytes, or null when missing.
export async function storeProblems(manifest, readFile) {
  const problems = [];
  if (manifest.manifest_version !== 3) problems.push('manifest_version must be 3');
  if ('key' in manifest) problems.push('Remove "key": the Chrome Web Store assigns the extension ID');
  if (!/^\d+(\.\d+){0,3}$/.test(manifest.version ?? '') ||
      manifest.version.split('.').some(part => Number(part) > 65535 || (part.length > 1 && part.startsWith('0')))) {
    problems.push('version must be one to four dot-separated integers from 0 to 65535');
  }
  if (!manifest.name || manifest.name.length > 75) problems.push('name must be 1 to 75 characters');
  if (!manifest.description || manifest.description.length > 132) problems.push('description must be 1 to 132 characters');
  const icon = manifest.icons?.['128'];
  if (!icon) {
    problems.push('Add icons["128"]: the store requires a 128x128 PNG icon in the package');
  } else {
    const bytes = await readFile(icon);
    const size = bytes && pngSize(bytes);
    if (!bytes) problems.push(`Icon ${icon} is missing from the package`);
    else if (!size) problems.push(`Icon ${icon} is not a PNG`);
    else if (size.width !== 128 || size.height !== 128) problems.push(`Icon ${icon} is ${size.width}x${size.height}, expected 128x128`);
  }
  // Settings offers the reviewed recipes from included.json without a network request or file import.
  const included = await readFile('included.json');
  if (!included) problems.push('included.json is missing: Settings would not offer the included recipes');
  else {
    try { JSON.parse(new TextDecoder().decode(included)); } catch { problems.push('included.json is not valid JSON'); }
  }
  return problems;
}

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name));
}

async function main(directory = 'dist', output = 'release') {
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  const problems = await storeProblems(manifest, path => readFile(join(directory, path)).catch(() => null));
  if (problems.length) {
    console.error('The build is not ready for the Chrome Web Store:\n- ' + problems.join('\n- '));
    process.exitCode = 1;
    return;
  }
  const archive = {};
  for (const path of await files(directory)) {
    archive[relative(directory, path).split(sep).join('/')] = new Uint8Array(await readFile(path));
  }
  await mkdir(output, { recursive: true });
  const target = join(output, `browser-recipes-${manifest.version}-chrome-web-store.zip`);
  await writeFile(target, zipSync(archive, { level: 9 }));
  console.log(`${target} (${(await stat(target)).size} bytes, manifest.json at the root)`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main(...process.argv.slice(2));
