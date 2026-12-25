import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceNavigation } from '../client/workspace-navigation';

test('workspace navigation exposes collaboration destinations once', () => {
  const destinations = workspaceNavigation.map(([view]) => view);
  for (const view of ['connections', 'teams', 'mentorship']) {
    assert.equal(destinations.filter(destination => destination === view).length, 1);
  }
  assert.equal(new Set(destinations).size, destinations.length);
});
