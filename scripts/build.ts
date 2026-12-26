import { build } from 'esbuild';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { demoData } from './generate-demo-data.js';
await build({ entryPoints: ['client/community.ts'], bundle: true, minify: true, format: 'esm', target: ['es2022'], outfile: 'dist/community.js', sourcemap: false });
const assets = ['club.css', 'club.js', 'community.css', 'community.js', 'site-config.js'] as const;
const versions = new Map<string, string>();
for (const asset of assets) {
  const content = await readFile(`dist/${asset}`);
  versions.set(asset, createHash('sha256').update(content).digest('hex').slice(0, 16));
}
const shellVersion = createHash('sha256').update(JSON.stringify([...versions])).digest('hex').slice(0, 16);
async function versionHtmlAssets(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) await versionHtmlAssets(path);
    else if (entry.isFile() && entry.name.endsWith('.html')) {
      const html = await readFile(path, 'utf8');
      const versioned = html.replace(/(href|src)="\/(club\.css|club\.js|community\.css|community\.js|site-config\.js)(?:\?[^\"]*)?"/g,
        (_match, attribute: string, asset: string) => `${attribute}="/${asset}?v=${versions.get(asset)}"`);
      if (versioned !== html) await writeFile(path, versioned);
    }
  }
}
await versionHtmlAssets('dist');
const homePath = 'dist/index.html';
const home = await readFile(homePath, 'utf8');
if (!home.includes('id="classroom-demo-link"')) {
  await writeFile(homePath, home.replace('</body>', '<a id="classroom-demo-link" href="/demo/" style="position:fixed;bottom:16px;right:16px;z-index:20;background:#1453cf;color:white;padding:10px 16px;border-radius:24px;text-decoration:none;font:600 14px system-ui">Classroom demo</a></body>'));
}
const workerPath = 'dist/sw.js';
const worker = await readFile(workerPath, 'utf8');
const shell = ['/offline.html', ...assets.map(asset => `/${asset}?v=${versions.get(asset)}`), '/club-icon.svg'];
await writeFile(workerPath, worker
  .replace(/^const CACHE = .*;$/m, `const CACHE = 'campus-club-shell-${shellVersion}';`)
  .replace(/^const SHELL = .*;$/m, `const SHELL = ${JSON.stringify(shell)};`));
await mkdir('dist/tour', { recursive: true });
await copyFile('dist/index.html', 'dist/tour/index.html');
await mkdir('dist/demo', { recursive: true });
await writeFile('dist/demo/data.json', JSON.stringify(demoData));
console.log('Campus Club client built. Server secrets are not included in the browser bundle.');
