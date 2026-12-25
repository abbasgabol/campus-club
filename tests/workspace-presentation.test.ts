import { test } from 'node:test';
import assert from 'node:assert/strict';
import { friendlyTime, memberProfileHref, searchResultDetails, notificationDestination, optimisticChange, groupThreadComments, pollPercentages } from '../client/workspace-presentation';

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

test('search results expose details and the relevant destination', () => {
  assert.deepEqual(searchResultDetails('posts', { body: 'A useful update' }), {
    title: 'Community post', description: 'A useful update', destination: '#home',
  });
  assert.equal(searchResultDetails('communities', { name: 'Design' }).destination, '#communities');
  assert.equal(searchResultDetails('requests', { title: 'Build a tool', idea: 'A prototype' }).description, 'A prototype');
});

test('activity destinations identify the corresponding conversation or post', () => {
  assert.equal(notificationDestination('post', 'abc'), '#post:abc');
  assert.equal(notificationDestination('conversation', 'abc'), '#messages:abc');
  assert.equal(notificationDestination('request', 'abc'), '#collaborate:abc');
  assert.equal(notificationDestination('connection', 'abc'), '#connections');
  assert.equal(notificationDestination(null, null), '#notifications');
});

test('optimistic changes apply immediately and roll back on failure', async () => {
  let value = 0;
  const request = optimisticChange(() => { value = 1; }, async () => { throw Error('failed'); }, () => { value = 0; });
  assert.equal(value, 1);
  await assert.rejects(request, /failed/);
  assert.equal(value, 0);
  assert.equal(await optimisticChange(() => { value = 2; }, async () => 'ok', () => { value = 0; }), 'ok');
  assert.equal(value, 2);
});

test('comments group replies under their parent and retain orphaned replies', () => {
  const groups = groupThreadComments([{id:'a'}, {id:'b',parentId:'a'}, {id:'c',parentId:'missing'}]);
  assert.deepEqual(groups.map(g=>[g.comment.id,g.replies.map(r=>r.id)]), [['a',['b']],['c',[]]]);
});

test('poll results show percentages and handle an empty poll', () => {
  assert.deepEqual(pollPercentages(['A','B'],{A:3,B:1}).map(x=>x.percent),[75,25]);
  assert.deepEqual(pollPercentages(['A','B']).map(x=>x.percent),[0,0]);
});
