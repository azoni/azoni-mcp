import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// Runs the real server in a process of its own, with a stand-in for the database and no
// outgoing requests.

const SERVER = fileURLToPath(new URL('../src/index.js', import.meta.url));
const ENV = {
  MCP_ADMIN_KEY: 'legacy', MCP_LOG_KEY: 'log', MCP_READ_KEY: 'read', MCP_OWNER_KEY: 'owner',
  MOLTBOOK_ADMIN_KEY: 'x', MOLTBOOK_AGENT_URL: 'http://moltbook.invalid', ORCHESTRATOR_URL: 'http://orchestrator.invalid',
};

// Loaded before the server. Every query finds the entries in ENTRIES. What the server saves
// or sends is printed, and it listens on a free port.
const STAND_INS = `
  import http from 'node:http';
  import { registerHooks } from 'node:module';
  const database = 'data:text/javascript,' + encodeURIComponent(\`
    const docs = JSON.parse(process.env.ENTRIES || '[]').map((entry, i) => (
      { id: String(i), data: () => ({ ...entry, timestamp: { toDate: () => new Date() } }) }));
    const query = {
      where: () => query, orderBy: () => query, limit: () => query, startAfter: () => query,
      get: async () => ({ empty: docs.length === 0, size: docs.length, docs }),
      count: () => ({ get: async () => ({ data: () => ({ count: docs.length }) }) }),
      doc: () => ({ get: async () => ({ exists: false }), set: async (value) => console.log('COUNTED ' + JSON.stringify(value)) }),
      add: async (entry) => { console.log('SAVED ' + JSON.stringify(entry)); return { id: '1' }; },
    };
    export const initializeFirebase = () => {};
    export const getDb = () => ({ collection: () => query });
    export const getFabStatsDb = getDb;
    export const serverTimestamp = () => 'now';
    export const increment = (n) => n;\`);
  registerHooks({
    resolve: (name, from, next) => (name.endsWith('/firebase.js') ? { url: database, shortCircuit: true } : next(name, from)),
  });
  globalThis.fetch = async (url) => { console.log('SENT ' + url); return Response.json({}); };
  const { listen } = http.Server.prototype;
  http.Server.prototype.listen = function (port, ready) {
    return listen.call(this, 0, '127.0.0.1', () => { ready(); console.log('PORT ' + this.address().port); });
  };
`;

// Returns a function that sends one request, and one that finds lines the server has printed
async function start(t, entries = []) {
  const { PATH, SYSTEMROOT } = process.env;
  const server = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(STAND_INS)}`, SERVER], {
    env: { PATH, SYSTEMROOT, ...ENV, ENTRIES: JSON.stringify(entries) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => server.kill());

  const lines = [];
  const port = await new Promise((resolve, reject) => {
    server.on('exit', () => reject(new Error('the server stopped')));
    createInterface({ input: server.stdout }).on('line', (line) => {
      lines.push(line);
      if (line.startsWith('PORT ')) resolve(line.slice(5));
    });
  });

  const send = (key, route, body = {}) => new Promise((resolve, reject) => {
    const [method, path] = route.split(' ');
    const headers = { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) };
    const req = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, (res) => {
      let text = '';
      res.on('data', (data) => { text += data; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(method === 'GET' ? undefined : JSON.stringify(body));
  });
  const printed = (word) => lines.filter((line) => line.startsWith(`${word} `)).map((line) => line.slice(word.length + 1));
  return { send, printed };
}

const LOG = ['POST /activity/log', 'POST /launchpad/view'];
const LEGACY = [
  ...LOG,
  'GET /activity/costs', 'GET /benchpressonly/stats', 'GET /fabstats/community', 'GET /fabstats/stats',
  'GET /launchpad/stats', 'GET /oldwaystoday/health', 'GET /oldwaystoday/stats', 'GET /rowcrew/stats',
  'GET /moltbook/feed', 'GET /moltbook/status', 'GET /spellbrigade/leaderboard', 'GET /spellbrigade/status',
  ...['consistency', 'exercises', 'goals', 'maxes', 'streak', 'volume', 'workouts'].map((name) => `GET /benchpressonly/${name}/azoni`),
];
const OPENS = {
  none: () => false,
  legacy: (route) => LEGACY.includes(route),
  log: (route) => LOG.includes(route),
  read: (route) => route.startsWith('GET '),
  owner: () => true,
};

for (const [key, expected] of Object.entries(OPENS)) {
  test(`key "${key}" opens its own routes and no others`, async (t) => {
    const { send } = await start(t);
    const routes = new Set(['GET /fabstats/stats']);
    for (const { method, endpoint } of (await send(null, 'GET /tools')).body.tools) {
      for (const name of ['azoni', 'someone']) routes.add(`${method} ${endpoint.replace(/:\w+/, name)}`);
    }
    const opened = [];
    for (const route of routes) {
      const { status } = await send(key === 'none' ? null : key, route);
      if (status !== 401 && status !== 403) opened.push(route);
    }
    assert.deepEqual(opened.sort(), [...routes].filter(expected).sort());
  });
}

test('only the owner key sets other agents to work', async (t) => {
  const { send, printed } = await start(t);
  const blog = { type: 'blog_published', title: 't', source: 's' };
  const error = { type: 'error_logged', title: 't', source: 's', metadata: { severity: 'critical' } };
  for (const key of ['legacy', 'log']) {
    assert.equal((await send(key, 'POST /activity/log', blog)).status, 403);
    assert.equal((await send(key, 'POST /activity/log', error)).status, 200);
  }
  for (const entry of [blog, error]) assert.equal((await send('owner', 'POST /activity/log', entry)).status, 200);
  await send(null, 'GET /health');
  assert.deepEqual(printed('SENT'), ['http://moltbook.invalid/run', 'http://orchestrator.invalid']);
});

test('calls with the legacy key are marked', async (t) => {
  const { send, printed } = await start(t);
  for (const key of ['legacy', 'log']) await send(key, 'POST /activity/log', { type: 't', title: key, source: 's' });
  await send(null, 'GET /health');
  const saved = printed('SAVED').map(JSON.parse);
  assert.deepEqual(saved.map((entry) => [entry.title, entry.legacyKey]), [['legacy', true], ['log', undefined]]);
  const counted = printed('COUNTED').map(JSON.parse).filter((value) => value.counts);
  assert.deepEqual(counted.map((value) => value.legacyCounts), [{ activity__log_activity: 1 }, undefined]);
});

test('the legacy key always gets the standard answer', async (t) => {
  const { send } = await start(t);
  assert.equal((await send('legacy', 'GET /activity/costs?days=365')).body.period, '30 days');
  assert.equal((await send('read', 'GET /activity/costs?days=365')).body.period, '365 days');
});

test('only the legacy key has an hourly limit, and page views are free', async (t) => {
  const { send } = await start(t);
  const limit = async (key, route) => (await send(key, route, { app: 'my-app' })).headers['ratelimit-policy'];
  assert.equal(await limit('legacy', 'GET /rowcrew/stats'), '300;w=3600');
  assert.equal(await limit('legacy', 'POST /activity/log'), '300;w=3600');
  assert.equal(await limit('legacy', 'POST /launchpad/view'), '60;w=60');
  assert.equal(await limit('read', 'GET /rowcrew/stats'), '100;w=60');
});

test('log entries keep what apps send, and nothing odd', async (t) => {
  const { send, printed } = await start(t);
  const entry = { type: 't', title: 'ok', source: 's', description: 'line 1\nline 2', model: 'm', tokens: { input: 5, output: 7, total: 12 }, cost: 0.002 };
  const odd = { type: 't'.repeat(99), title: 'odd', source: '__proto__', description: { a: 1 }, model: 7, tokens: { total: '9', other: 1 }, cost: '\n' };
  for (const body of [entry, { ...entry, tokens: 340, cost: 0 }, odd]) assert.equal((await send('log', 'POST /activity/log', body)).status, 200);
  for (const wrong of [{ type: { a: 1 } }, { title: 3 }, { source: ['s'] }, { source: '' }]) {
    assert.equal((await send('log', 'POST /activity/log', { ...entry, ...wrong })).status, 400);
  }
  await send(null, 'GET /health');
  assert.deepEqual(printed('SAVED').map(JSON.parse), [
    { ...entry, timestamp: 'now' },
    { ...entry, tokens: 340, cost: 0, timestamp: 'now' },
    { type: 't'.repeat(64), title: 'odd', source: '__proto__', description: '', model: null, tokens: null, cost: null, timestamp: 'now' },
  ]);
});

test('an odd entry in the database can’t break the totals', async (t) => {
  const odd = { type: 'constructor', title: 'odd', source: '__proto__', model: 'toString', cost: 'free', tokens: { total: 'many' } };
  const fine = { type: 'llm_call', title: 'ok', source: 'my-app', model: 'm', cost: 0.5, tokens: { total: 12 } };
  const { send } = await start(t, [odd, fine, odd]);
  for (let i = 0; i < 2; i++) {
    const { body } = await send('read', 'GET /activity/costs');
    assert.deepEqual([body.totalCost, body.totalTokens, body.totalEvents], ['$0.5', 12, 3]);
    assert.deepEqual(body.bySource['my-app'], { events: 1, cost: '$0.5', tokens: 12 });
    assert.deepEqual(Object.keys(body.bySource).sort(), ['__proto__', 'my-app']);
    assert.deepEqual(Object.keys(body.byModel).sort(), ['m', 'toString']);
    assert.deepEqual(Object.keys(body.byType).sort(), ['constructor', 'llm_call']);
  }
  const { mostActiveSource } = (await send('read', 'GET /activity/stats')).body;
  assert.deepEqual(mostActiveSource, { source: '__proto__', events: 2 });
});

test('the Row Crew totals don’t say who rowed', async (t) => {
  const { send } = await start(t, [{ meters: 2000, userId: 'uid-of-someone' }]);
  const { body } = await send('read', 'GET /rowcrew/stats');
  assert.equal(body.totals.meters, 2000);
  assert.deepEqual(body.recentSessions.map(Object.keys), [['meters', 'timestamp']]);
  assert.ok(!JSON.stringify(body).includes('uid-of-someone'));
});

test('page views are counted per app, and extra names count as "other"', async (t) => {
  const { send } = await start(t);
  for (let i = 0; i < 52; i++) await send('legacy', 'POST /launchpad/view', { app: `app-${i}`, page: '/' });
  const { apps, totalViews24h } = (await send('legacy', 'GET /launchpad/stats')).body;
  assert.equal(totalViews24h, 52);
  assert.equal(apps.length, 51);
  assert.equal(apps.find((app) => app.name === 'other').viewsTotal, 2);
});
