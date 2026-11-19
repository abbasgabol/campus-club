import { build } from 'esbuild';
await build({ entryPoints: ['client/community.ts'], bundle: true, minify: true, format: 'esm', target: ['es2022'], outfile: 'dist/community.js', sourcemap: false });
console.log('Campus Club client built. Server secrets are not included in the browser bundle.');
