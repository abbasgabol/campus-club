import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
await build({ entryPoints: ['client/community.ts'], bundle: true, minify: true, format: 'esm', target: ['es2022'], outfile: 'dist/community.js', sourcemap: false });
await mkdir('dist/tour', { recursive: true });
await copyFile('dist/index.html', 'dist/tour/index.html');
console.log('Campus Club client built. Server secrets are not included in the browser bundle.');
