import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortFeedEntries } from '../server/feed-order';

test('reposts appear at their repost time in the following feed', () => {
  const rows=[{id:'new',created_at:'2026-01-02'}, {id:'old',created_at:'2026-01-01',_repost:{created_at:'2026-01-03'}}];
  assert.deepEqual(sortFeedEntries(rows).map(r=>r.id),['old','new']);
  assert.deepEqual(rows.map(r=>r.id),['new','old']);
});
