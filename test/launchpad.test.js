import { test } from 'node:test';
import assert from 'node:assert/strict';
import { logView } from '../src/domains/launchpad/tools.js';

test('page views count for short lowercase app names', async () => {
  for (const app of ['notes', 'my-app', 'tool-2025']) {
    assert.deepEqual(await logView({ app, page: '/' }), { ok: true });
  }
});

test('other app names are refused', async () => {
  for (const app of [undefined, '', 'Has Spaces', '<b>x</b>', '__proto__', 'a'.repeat(41)]) {
    await assert.rejects(logView({ app, page: '/' }), undefined, String(app));
  }
});

test('odd page values never break counting', async () => {
  for (const page of [undefined, null, 42, {}, 'no-slash', '/'.repeat(5000)]) {
    assert.deepEqual(await logView({ app: 'my-app', page }), { ok: true });
  }
});
