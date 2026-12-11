import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../src/middleware/auth.js';

const ENV = { MCP_ADMIN_KEY: 'legacy', MCP_LOG_KEY: 'log', MCP_READ_KEY: 'read', MCP_OWNER_KEY: 'owner' };

// Runs one request through the check. Returns 200 if it gets through, or the status it's refused with.
function ask(env, key, method, path) {
  let status = 200;
  const req = { method, path, headers: key ? { authorization: `Bearer ${key}` } : {} };
  const res = { status(code) { status = code; return this; }, json() { return this; } };
  let passed = false;
  createAuth(env)(req, res, () => { passed = true; });
  assert.equal(passed, status === 200);
  return status;
}

test('the landing page, health check and tool list need no key', () => {
  for (const path of ['/', '/health', '/tools']) assert.equal(ask(ENV, null, 'GET', path), 200);
});

test('everything else needs a key that is set', () => {
  assert.equal(ask(ENV, null, 'GET', '/rowcrew/stats'), 401);
  assert.equal(ask(ENV, 'wrong', 'GET', '/rowcrew/stats'), 401);
  for (const key of ['legacy', 'log', 'read', 'owner', 'undefined', '']) {
    assert.equal(ask({}, key, 'GET', '/rowcrew/stats'), 401, `"${key}" with no keys set`);
  }
});

test('the legacy key keeps the routes that apps still call', () => {
  const routes = [
    ['POST', '/activity/log'], ['POST', '/launchpad/view'],
    ['GET', '/benchpressonly/stats'], ['GET', '/rowcrew/stats'], ['GET', '/oldwaystoday/stats'],
    ['GET', '/fabstats/stats'], ['GET', '/launchpad/stats'], ['GET', '/activity/costs'],
    ['GET', '/benchpressonly/streak/azoni'],
  ];
  for (const [method, path] of routes) assert.equal(ask(ENV, 'legacy', method, path), 200, `${method} ${path}`);
});

test('the legacy key opens nothing else', () => {
  const routes = [
    ['GET', '/benchpressonly/body/azoni'], ['GET', '/benchpressonly/profile/azoni'],
    ['GET', '/benchpressonly/streak/someone'], ['GET', '/benchpressonly/workouts/someone'],
    ['GET', '/benchpressonly/coach/azoni'], ['GET', '/benchpressonly/coach/azoni/athletes'],
    ['GET', '/benchpressonly/workouts/azoni2'], ['GET', '/activity/log'], ['POST', '/activity/costs'],
    ['GET', '/activity/recent'], ['GET', '/activity/stats'],
    ['GET', '/fabstats/leaderboard'], ['GET', '/fabstats/minigame/fabdoku'],
    ['GET', '/moltbook/config'], ['PATCH', '/moltbook/config'], ['POST', '/moltbook/run'],
    ['POST', '/moltbook/post'], ['POST', '/moltbook/comment'], ['POST', '/embedroute/embeddings'],
    // Express would route these the same way, so they have to be refused too
    ['GET', '/BenchPressOnly/body/azoni'], ['GET', '/benchpressonly/workouts/someone/'],
    ['GET', '/benchpressonly/streak/azon%69'], ['HEAD', '/benchpressonly/workouts/someone'],
  ];
  for (const [method, path] of routes) assert.equal(ask(ENV, 'legacy', method, path), 403, `${method} ${path}`);
});

test('the log key only logs', () => {
  assert.equal(ask(ENV, 'log', 'POST', '/activity/log'), 200);
  assert.equal(ask(ENV, 'log', 'POST', '/launchpad/view'), 200);
  assert.equal(ask(ENV, 'log', 'GET', '/rowcrew/stats'), 403);
  assert.equal(ask(ENV, 'log', 'POST', '/moltbook/run'), 403);
});

test('the read key reads everything and writes nothing', () => {
  assert.equal(ask(ENV, 'read', 'GET', '/benchpressonly/workouts/someone'), 200);
  assert.equal(ask(ENV, 'read', 'GET', '/activity/recent'), 200);
  assert.equal(ask(ENV, 'read', 'HEAD', '/activity/recent'), 403);
  assert.equal(ask(ENV, 'read', 'POST', '/activity/log'), 403);
  assert.equal(ask(ENV, 'read', 'PATCH', '/moltbook/config'), 403);
});

test('the owner key does everything', () => {
  assert.equal(ask(ENV, 'owner', 'POST', '/moltbook/run'), 200);
  assert.equal(ask(ENV, 'owner', 'GET', '/benchpressonly/workouts/someone'), 200);
});

test('the legacy key stays limited, even if other settings hold the same value', () => {
  const env = { MCP_ADMIN_KEY: 'same', MCP_LOG_KEY: 'same', MCP_READ_KEY: 'same', MCP_OWNER_KEY: 'same' };
  assert.equal(ask(env, 'same', 'POST', '/launchpad/view'), 200);
  assert.equal(ask(env, 'same', 'GET', '/benchpressonly/workouts/someone'), 403);
  assert.equal(ask(env, 'same', 'POST', '/moltbook/run'), 403);
});
