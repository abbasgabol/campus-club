import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { app } from '../server/app';
import './build';
const dev = new Hono();
dev.use('*', async (c, next) => {
  // A browser cannot spoof the address used by our development limiter.
  c.req.raw.headers.set('x-campus-client-ip', '127.0.0.1');
  await next();
});
dev.all('/api/*', c => app.fetch(c.req.raw));
dev.use('*', serveStatic({ root: './dist' }));
serve({ fetch: dev.fetch, hostname: '127.0.0.1', port: 3000 }, info => console.log(`Campus Club: http://localhost:${info.port}`));
