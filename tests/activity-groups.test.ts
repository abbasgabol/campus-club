import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupActivity } from '../server/activity-groups';

test('likes group per post and messages per conversation, retaining unread state', () => {
  const rows=[
    {id:'1',kind:'like',entity_type:'post',entity_id:'p',read_at:'yesterday'},
    {id:'2',kind:'like',entity_type:'post',entity_id:'p',read_at:null},
    {id:'3',kind:'message',entity_type:'conversation',entity_id:'c',read_at:null},
    {id:'4',kind:'message',entity_type:'conversation',entity_id:'c',read_at:null},
  ];
  const groups=groupActivity(rows);
  assert.deepEqual(groups.map(g=>[g.groupIds,g.read_at]),[[['1','2'],null],[['3','4'],null]]);
});
