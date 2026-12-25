import test from 'node:test';
import assert from 'node:assert/strict';
import { rankForYou } from '../server/feed-ranking';

test('For you rewards follows, shared signals and open calls with explanations', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const posts = [
    { id: 'new', author_id: 'other', created_at: '2026-12-25T11:00:00Z' },
    { id: 'match', author_id: 'friend', created_at: '2026-12-24T11:00:00Z' },
  ];
  const ranked = rankForYou(posts, {
    viewer: { skills: ['React'], interests: ['Design'] },
    authors: new Map([['friend', { skills: ['react'], interests: ['design'] }]]),
    followed: new Set(['friend']), openCallOwners: new Set(['friend']), now,
  });
  assert.equal(ranked[0].id, 'match');
  assert.deepEqual(ranked[0]._reasons, ['you follow this member', 'shared skills', 'shared interests', 'author has an open teammate call', 'recent update']);
  assert.equal(posts[0].id, 'new');
});
