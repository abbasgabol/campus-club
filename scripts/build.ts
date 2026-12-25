import { build } from 'esbuild';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
await build({ entryPoints: ['client/community.ts'], bundle: true, minify: true, format: 'esm', target: ['es2022'], outfile: 'dist/community.js', sourcemap: false });
const assetVersion = 'campus-club-release-15';
async function versionHtmlAssets(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) await versionHtmlAssets(path);
    else if (entry.isFile() && entry.name.endsWith('.html')) {
      const html = await readFile(path, 'utf8');
      const versioned = html.replace(/(href|src)="\/(club\.css|club\.js|community\.css|community\.js)(?:\?[^\"]*)?"/g, `$1="/$2?v=${assetVersion}"`);
      if (versioned !== html) await writeFile(path, versioned);
    }
  }
}
await versionHtmlAssets('dist');
await mkdir('dist/tour', { recursive: true });
await copyFile('dist/index.html', 'dist/tour/index.html');
console.log('Campus Club client built. Server secrets are not included in the browser bundle.');
