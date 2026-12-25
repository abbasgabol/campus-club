import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyTime, memberProfileHref } from '../client/workspace-presentation';

test('profile links and missing usernames', () => {
  assert.equal(memberProfileHref('sara_k'), '#member:sara_k');
  assert.equal(memberProfileHref(undefined), null);
});

test('friendly times handle recent, older and invalid timestamps', () => {
  const now = Date.parse('2026-01-08T12:00:00Z');
  assert.equal(friendlyTime('2026-01-08T11:57:00Z', now), '3 min ago');
  assert.equal(friendlyTime('2026-01-08T10:00:00Z', now), '2 hr ago');
  assert.equal(friendlyTime('2026-01-06T12:00:00Z', now), '2 d ago');
  assert.equal(friendlyTime('invalid', now), 'time unavailable');
});
