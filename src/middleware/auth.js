import { createHash, timingSafeEqual } from 'node:crypto';

// Paths that skip authentication entirely
const PUBLIC_PATHS = ['/', '/health', '/tools'];

// For apps that only report what they did
const LOG_ROUTES = ['POST /activity/log', 'POST /launchpad/view'];

// MCP_ADMIN_KEY is the legacy key. It keeps a fixed list of routes until each app has
// a key of its own.
const LEGACY_ROUTES = [
  ...LOG_ROUTES,
  // Totals
  'GET /activity/costs',
  'GET /benchpressonly/stats',
  'GET /fabstats/community',
  'GET /fabstats/stats',
  'GET /launchpad/stats',
  'GET /oldwaystoday/health',
  'GET /oldwaystoday/stats',
  'GET /rowcrew/stats',
  // Already public on the apps themselves
  'GET /moltbook/feed',
  'GET /moltbook/status',
  'GET /spellbrigade/leaderboard',
  'GET /spellbrigade/status',
  // My own training, for the chat on azoni.ai
  'GET /benchpressonly/consistency/azoni',
  'GET /benchpressonly/exercises/azoni',
  'GET /benchpressonly/goals/azoni',
  'GET /benchpressonly/maxes/azoni',
  'GET /benchpressonly/streak/azoni',
  'GET /benchpressonly/volume/azoni',
  'GET /benchpressonly/workouts/azoni',
];

const only = (routes) => {
  const allowed = new Set(routes);
  return (req) => allowed.has(`${req.method} ${req.path}`);
};

const digest = (value) => createHash('sha256').update(value).digest();

// Each key opens only what its holder needs. A key that isn't set opens nothing.
// The first match wins. The legacy key comes first, so its value never opens more than
// the list above, even if another setting holds the same value.
export function createAuth(env = process.env) {
  const keys = [
    { access: 'legacy', value: env.MCP_ADMIN_KEY, allows: only(LEGACY_ROUTES) },
    { access: 'log', value: env.MCP_LOG_KEY, allows: only(LOG_ROUTES) },
    { access: 'read', value: env.MCP_READ_KEY, allows: (req) => req.method === 'GET' },
    { access: 'owner', value: env.MCP_OWNER_KEY, allows: () => true },
  ]
    .filter((key) => key.value)
    .map((key) => ({ ...key, digest: digest(key.value) }));

  return function authMiddleware(req, res, next) {
    // Public paths bypass auth
    if (PUBLIC_PATHS.includes(req.path)) {
      return next();
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing or invalid Authorization header' });
    }

    const given = digest(authHeader.slice(7));
    const key = keys.find((k) => timingSafeEqual(k.digest, given));
    if (!key) {
      return res.status(401).json({ error: 'Invalid API key' });
    }
    if (!key.allows(req)) {
      return res.status(403).json({ error: `The ${key.access} key cannot use this route` });
    }

    req.access = key.access;
    // The legacy key gets each route's standard answer: ?limit= and ?days= do nothing
    if (key.access === 'legacy') req.query = {};
    next();
  };
}
