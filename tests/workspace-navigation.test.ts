import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceNavigation, workspaceViewLabel } from '../client/workspace-navigation';

test('workspace navigation exposes collaboration destinations once', () => {
  const destinations = workspaceNavigation.map(([view]) => view);
  for (const view of ['connections', 'teams', 'mentorship']) {
    assert.equal(destinations.filter(destination => destination === view).length, 1);
  }
  assert.equal(new Set(destinations).size, destinations.length);
});

test('workspace titles identify every destination', () => {
  assert.equal(workspaceViewLabel('connections'), 'Connections');
  for (const [view, , label] of workspaceNavigation) assert.equal(workspaceViewLabel(view), label);
  assert.equal(workspaceViewLabel('member:someone'), 'Member profile');
});
