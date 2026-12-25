import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('phone navigation wraps and the search field can shrink beside Create', () => {
  const css = readFileSync(new URL('../dist/community.css', import.meta.url), 'utf8');
  const mobile = css.slice(css.lastIndexOf('@media (max-width: 780px)'));
  assert.match(mobile, /repeat\(auto-fit, minmax\(min\(136px, 100%\), 1fr\)\)/);
  assert.match(mobile, /\.cc-app-topbar form input\s*\{[^}]*min-width:\s*0/s);
  assert.match(mobile, /grid-template-columns:\s*minmax\(0, 1fr\) auto/);
});

test('workspace profile photos stay within the sidebar avatar', () => {
  const css = readFileSync(new URL('../dist/community.css', import.meta.url), 'utf8');
  assert.match(css, /\.cc-sidebar-avatar\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;[^}]*overflow:\s*hidden/s);
  assert.match(css, /body\.cc-member-page \.cc-avatar-photo\s*\{[^}]*width:\s*44px/s);
});
