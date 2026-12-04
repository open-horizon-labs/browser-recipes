import { cp, mkdir, unlink } from 'node:fs/promises';
import { build } from 'esbuild';

await mkdir('dist', { recursive: true });
await unlink('dist/included.json').catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
await build({
  entryPoints: ['extension/background.js', 'extension/options.js', 'extension/runner.js', 'extension/agent-ui.js', 'extension/run-ui.js'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: 'chrome120',
});
await cp('extension/manifest.source.json', 'dist/manifest.json');
await Promise.all(
  ['panel-sizing.js', 'options.html', 'options.css', 'runner.html', 'runner.css', 'agent.html', 'agent.css', 'runs.html', 'runs.css', 'catalog.json', 'THIRD_PARTY_NOTICES.txt'].map(
    file => cp(`extension/${file}`, `dist/${file}`)
  )
);

await cp('extension/icons', 'dist/icons', { recursive: true });

await Promise.all(['standard_fonts', 'cmaps'].map(
  directory => cp(`node_modules/pdfjs-dist/${directory}`, `dist/${directory}`, { recursive: true })
));
