import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client/community.ts', import.meta.url), 'utf8');

test('workspace forms use disclosures and poll fields follow the selected type', () => {
  assert.match(source, /preparePostComposer\(\$<HTMLFormElement>\('#post-form'\)!\)/);
  assert.match(source, /poll\.disabled=!active/);
  for (const id of ['project-form', 'request-form', 'event-create']) {
    assert.ok(source.includes(`collapseWorkspaceForm($<HTMLFormElement>('#${id}'`));
  }
});
