import express from 'express';
import cors from 'cors';
import { initializeFirebase, getDb, increment, serverTimestamp } from './firebase.js';
import { createAuth } from './middleware/auth.js';
import { globalLimiter, writeLimiter, legacyKeyLimiter } from './middleware/rateLimit.js';

// Domain imports
import {
  getUserProfile, getBodyStats, getStreak, getConsistency,
  getTrainingVolume, getTopExercises, getPRHistory, getRecentWorkouts,
  getCoachSummary, getAthleteProgress, getMaxLifts, getGoals, getGlobalStats,
} from './domains/benchpressonly/tools.js';
import {
  getRecentActivity, getCostSummary, getActivityStats, logActivity,
} from './domains/activity/tools.js';
import {
  getStatus as getSpellBrigadeStatus, getLeaderboard,
} from './domains/spellbrigade/tools.js';
import { getHealth as getOWTHealth, getStats as getOWTStats } from './domains/oldwaystoday/tools.js';
import {
  getStatus as getMoltbookStatus, getActivity as getMoltbookActivity,
  getConfig as getMoltbookConfig, getFeed as getMoltbookFeed,
  getFirestoreUsage as getMoltbookFirestoreUsage, getJobs as getMoltbookJobs,
  triggerRun, createPost, createComment, updateConfig,
} from './domains/moltbook/tools.js';
import {
  getModels as getEmbedRouteModels, createEmbeddings,
} from './domains/embedroute/tools.js';
import { getStats as getRowCrewStats } from './domains/rowcrew/tools.js';
import {
  getCommunityStats as getFabStatsCommunity,
  getLeaderboard as getFabStatsLeaderboard,
  getMinigameStats as getFabStatsMinigame,
} from './domains/fabstats/tools.js';
import {
  getStats as getLaunchpadStats,
  logView as logLaunchpadView,
} from './domains/launchpad/tools.js';

initializeFirebase();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
const ALLOWED_ORIGINS = [
  'https://azoni.ai', 'https://www.azoni.ai',
  'https://oldwaystoday.com', 'https://www.oldwaystoday.com',
  'https://embedroute.com', 'https://www.embedroute.com',
];

app.use(cors({
  origin: (origin, callback) => {
    // Allow server-to-server (no origin) and localhost
    if (!origin || origin.startsWith('http://localhost')) {
      return callback(null, true);
    }
    if (ALLOWED_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    // Allow all netlify.app subdomains (launchpad apps)
    if (origin.endsWith('.netlify.app')) {
      return callback(null, true);
    }
    callback(new Error('Not allowed by CORS'));
  },
}));

app.use(express.json());
app.use(globalLimiter);
app.use(writeLimiter);
app.use(createAuth());
app.use(legacyKeyLimiter);

// Tool definitions
const TOOLS = {
  benchpressonly: {
    name: 'BenchPressOnly',
    description: 'Fitness tracking and coaching analytics',
    tools: [
      { name: 'get_user_profile', method: 'GET', endpoint: '/benchpressonly/profile/:username', description: 'User profile and basic stats', params: ['username'] },
      { name: 'get_global_stats', method: 'GET', endpoint: '/benchpressonly/stats', description: 'Global app stats (users + workouts logged)' },
      { name: 'get_body_stats', method: 'GET', endpoint: '/benchpressonly/body/:username', description: 'Body stats (weight, height, BMI)', params: ['username'] },
      { name: 'get_streak', method: 'GET', endpoint: '/benchpressonly/streak/:username', description: 'Current and longest workout streak', params: ['username'] },
      { name: 'get_consistency', method: 'GET', endpoint: '/benchpressonly/consistency/:username', description: 'Training consistency stats', params: ['username'], query: ['days'] },
      { name: 'get_training_volume', method: 'GET', endpoint: '/benchpressonly/volume/:username', description: 'Training volume stats', params: ['username'], query: ['days'] },
      { name: 'get_top_exercises', method: 'GET', endpoint: '/benchpressonly/exercises/:username', description: 'Most trained exercises', params: ['username'], query: ['limit'] },
      { name: 'get_pr_history', method: 'GET', endpoint: '/benchpressonly/prs/:username', description: 'PR history for all exercises', params: ['username'], query: ['exercise'] },
      { name: 'get_recent_workouts', method: 'GET', endpoint: '/benchpressonly/workouts/:username', description: 'Recent completed workouts', params: ['username'], query: ['limit'] },
      { name: 'get_coach_summary', method: 'GET', endpoint: '/benchpressonly/coach/:username', description: 'Coaching overview', params: ['username'] },
      { name: 'get_athlete_progress', method: 'GET', endpoint: '/benchpressonly/coach/:username/athletes', description: 'Athlete progress and completion rates', params: ['username'] },
      { name: 'get_max_lifts', method: 'GET', endpoint: '/benchpressonly/maxes/:username', description: 'Estimated 1RMs for all exercises', params: ['username'] },
      { name: 'get_goals', method: 'GET', endpoint: '/benchpressonly/goals/:username', description: 'Fitness goals and progress', params: ['username'], query: ['completed'] },
    ]
  },
  activity: {
    name: 'AI Activity',
    description: 'Cross-app AI activity feed and cost tracking',
    tools: [
      { name: 'get_recent_activity', method: 'GET', endpoint: '/activity/recent', description: 'Recent AI activity across all apps', query: ['limit', 'source'] },
      { name: 'get_cost_summary', method: 'GET', endpoint: '/activity/costs', description: 'AI cost breakdown by source, model, and type', query: ['days'] },
      { name: 'get_activity_stats', method: 'GET', endpoint: '/activity/stats', description: 'Activity frequency and trends', query: ['days'] },
      { name: 'log_activity', method: 'POST', endpoint: '/activity/log', description: 'Log an event to the activity feed', body: ['type', 'title', 'source', 'description', 'model', 'tokens', 'cost'] },
    ]
  },
  spellbrigade: {
    name: 'Spell Brigade',
    description: 'Multiplayer word-spell battle game',
    tools: [
      { name: 'get_status', method: 'GET', endpoint: '/spellbrigade/status', description: 'Game server status' },
      { name: 'get_leaderboard', method: 'GET', endpoint: '/spellbrigade/leaderboard', description: 'Player leaderboard' },
    ]
  },
  oldwaystoday: {
    name: 'Old Ways Today',
    description: 'Cultural heritage recipe platform',
    tools: [
      { name: 'get_health', method: 'GET', endpoint: '/oldwaystoday/health', description: 'Backend health check with reachability fallback' },
      { name: 'get_stats', method: 'GET', endpoint: '/oldwaystoday/stats', description: 'Backend request/token usage stats' },
    ]
  },
  moltbook: {
    name: 'Moltbook Agent',
    description: 'Autonomous social media agent for Moltbook platform',
    tools: [
      { name: 'get_status', method: 'GET', endpoint: '/moltbook/status', description: 'Agent status and uptime' },
      { name: 'get_activity', method: 'GET', endpoint: '/moltbook/activity', description: 'Recent agent actions' },
      { name: 'get_config', method: 'GET', endpoint: '/moltbook/config', description: 'Agent configuration' },
      { name: 'get_feed', method: 'GET', endpoint: '/moltbook/feed', description: 'Moltbook feed data' },
      { name: 'get_firestore_usage', method: 'GET', endpoint: '/moltbook/firestore-usage', description: 'Firestore read/write usage' },
      { name: 'get_jobs', method: 'GET', endpoint: '/moltbook/jobs', description: 'Scheduled and recent jobs' },
      { name: 'trigger_run', method: 'POST', endpoint: '/moltbook/run', description: 'Trigger an agent run (owner only)' },
      { name: 'create_post', method: 'POST', endpoint: '/moltbook/post', description: 'Create a Moltbook post (owner only)' },
      { name: 'create_comment', method: 'POST', endpoint: '/moltbook/comment', description: 'Post a comment (owner only)' },
      { name: 'update_config', method: 'PATCH', endpoint: '/moltbook/config', description: 'Update agent configuration (owner only)' },
    ]
  },
  embedroute: {
    name: 'EmbedRoute',
    description: 'Unified embedding API router',
    tools: [
      { name: 'get_models', method: 'GET', endpoint: '/embedroute/models', description: 'Available embedding models' },
      { name: 'create_embeddings', method: 'POST', endpoint: '/embedroute/embeddings', description: 'Generate embeddings (owner only)' },
    ]
  },
  rowcrew: {
    name: 'RowCrew',
    description: 'Rowing fitness tracker',
    tools: [
      { name: 'get_stats', method: 'GET', endpoint: '/rowcrew/stats', description: 'Rowing statistics summary' },
    ]
  },
  fabstats: {
    name: 'FaB Stats',
    description: 'Flesh and Blood TCG stats tracker',
    tools: [
      { name: 'get_community_stats', method: 'GET', endpoint: '/fabstats/community', description: 'Community overview — players, matches, top heroes, win rate' },
      { name: 'get_leaderboard', method: 'GET', endpoint: '/fabstats/leaderboard', description: 'Top players by matches, win rate, or ELO', query: ['sort', 'limit'] },
      { name: 'get_minigame_stats', method: 'GET', endpoint: '/fabstats/minigame/:game', description: 'Top players for a specific daily minigame', params: ['game'] },
    ]
  },
  launchpad: {
    name: 'Launchpad',
    description: 'Web app factory — tracks views and activity across all launched apps',
    tools: [
      { name: 'get_stats', method: 'GET', endpoint: '/launchpad/stats', description: 'View counts for all launchpad apps (24h and total)' },
      { name: 'log_view', method: 'POST', endpoint: '/launchpad/view', description: 'Log a page view from a launchpad app', body: ['app', 'page'] },
    ]
  },
};

// ── Tool-call tracking ──────────────────────────────────────────────────────
// Tool names collide across domains (get_status, get_stats, get_leaderboard),
// so counters are keyed by `${domain}__${name}`. Every successful tool response
// bumps a Firestore counter (fire-and-forget); /tools joins the counts back in.
const toolKey = (domain, name) => `${domain}__${name}`;

const ENDPOINT_TO_TOOL = {};
for (const [domainKey, domain] of Object.entries(TOOLS)) {
  for (const t of domain.tools) {
    ENDPOINT_TO_TOOL[`${t.method || 'GET'} ${t.endpoint}`] = toolKey(domainKey, t.name);
  }
}

async function trackToolCall(key, legacy) {
  try {
    await getDb().collection('mcp_stats').doc('tool_calls').set({
      total: increment(1),
      counts: { [key]: increment(1) },
      ...(legacy && { legacyCounts: { [key]: increment(1) } }),
      updatedAt: serverTimestamp(),
    }, { merge: true });
  } catch (err) {
    console.error('[mcp] trackToolCall failed:', err.message);
  }
}

// Stamp the tracking start date once (never overwritten by trackToolCall), so
// the UI can honestly show "counts since <date>".
(async () => {
  try {
    const ref = getDb().collection('mcp_stats').doc('tool_calls');
    const snap = await ref.get();
    if (!snap.exists || !snap.data()?.startedAt) {
      await ref.set({ startedAt: serverTimestamp() }, { merge: true });
    }
  } catch (err) {
    console.error('[mcp] startedAt stamp failed:', err.message);
  }
})();

// Count successful tool calls after the response is sent, so tracking never
// blocks or breaks a tool call.
app.use((req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300 || !req.route) return;
    const key = ENDPOINT_TO_TOOL[`${req.method} ${req.route.path}`];
    if (key) trackToolCall(key, req.access === 'legacy');
  });
  next();
});

// Landing page HTML
function buildLandingPage() {
  const domainCards = Object.entries(TOOLS).map(([key, domain]) => {
    const toolItems = domain.tools.map(t => {
      const method = t.method || 'GET';
      const methodClass = method === 'GET' ? '' : ' style="background:rgba(255,179,71,0.1);color:#ffb347;"';
      return `
          <div class="tool">
            <div class="tool-header">
              <span class="tool-name">${t.name}</span>
              <span class="tool-method"${methodClass}>${method}</span>
            </div>
            <p class="tool-description">${t.description}</p>
            <div class="tool-endpoint">${t.endpoint}</div>
          </div>`;
    }).join('');

    return `
      <div class="card">
        <div class="card-header">
          <span class="domain-name">${domain.name}</span>
          <span class="domain-badge">${domain.tools.length} tool${domain.tools.length !== 1 ? 's' : ''}</span>
        </div>
        <p class="domain-description">${domain.description}</p>
        <div class="tools-grid">${toolItems}
        </div>
      </div>`;
  }).join('\n');

  const totalTools = Object.values(TOOLS).reduce((sum, d) => sum + d.tools.length, 0);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Azoni MCP Server</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0a0a0f; color: #e0e0e0; line-height: 1.6; min-height: 100vh; }
    .container { max-width: 900px; margin: 0 auto; padding: 40px 20px; }
    header { text-align: center; margin-bottom: 60px; padding-bottom: 40px; border-bottom: 1px solid #1a1a2e; }
    .logo { font-size: 2.5rem; font-weight: 700; background: linear-gradient(135deg, #ff7a5c 0%, #ffb347 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent; background-clip: text; margin-bottom: 10px; }
    .tagline { color: #888; font-size: 1.1rem; }
    .status-badge { display: inline-flex; align-items: center; gap: 8px; margin-top: 20px; padding: 8px 16px; background: rgba(78,205,196,0.1); border: 1px solid rgba(78,205,196,0.3); border-radius: 20px; font-size: 0.85rem; color: #4ecdc4; }
    .status-dot { width: 8px; height: 8px; background: #4ecdc4; border-radius: 50%; animation: pulse 2s infinite; }
    @keyframes pulse { 0%,100% { opacity:1 } 50% { opacity:0.5 } }
    .section { margin-bottom: 50px; }
    .section-title { font-size: 1.3rem; font-weight: 600; margin-bottom: 20px; color: #fff; display: flex; align-items: center; gap: 10px; }
    .section-title::before { content: ''; width: 4px; height: 20px; background: linear-gradient(135deg, #ff7a5c, #ffb347); border-radius: 2px; }
    .card { background: #12121a; border: 1px solid #1a1a2e; border-radius: 12px; padding: 24px; margin-bottom: 16px; }
    .card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
    .domain-name { font-size: 1.1rem; font-weight: 600; color: #fff; }
    .domain-badge { font-size: 0.75rem; padding: 4px 10px; background: rgba(255,122,92,0.15); border: 1px solid rgba(255,122,92,0.3); border-radius: 4px; color: #ff7a5c; }
    .domain-description { color: #888; font-size: 0.9rem; margin-bottom: 20px; }
    .tools-grid { display: grid; gap: 12px; }
    .tool { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; transition: all 0.2s; }
    .tool:hover { border-color: #2a2a3e; transform: translateX(4px); }
    .tool-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; }
    .tool-name { font-family: 'SF Mono', Monaco, 'Courier New', monospace; font-size: 0.85rem; color: #4ecdc4; font-weight: 500; }
    .tool-method { font-size: 0.7rem; padding: 2px 6px; background: rgba(78,205,196,0.1); border-radius: 3px; color: #4ecdc4; font-weight: 600; }
    .tool-description { font-size: 0.85rem; color: #888; margin-bottom: 10px; }
    .tool-endpoint { font-family: 'SF Mono', Monaco, 'Courier New', monospace; font-size: 0.8rem; color: #666; background: #0d0d12; padding: 8px 12px; border-radius: 4px; overflow-x: auto; }
    .quick-links { display: flex; gap: 12px; flex-wrap: wrap; }
    .quick-link { display: inline-flex; align-items: center; gap: 6px; padding: 10px 16px; background: #12121a; border: 1px solid #1a1a2e; border-radius: 8px; color: #e0e0e0; text-decoration: none; font-size: 0.9rem; transition: all 0.2s; }
    .quick-link:hover { border-color: #ff7a5c; color: #ff7a5c; }
    .quick-link code { font-family: 'SF Mono', Monaco, 'Courier New', monospace; font-size: 0.8rem; color: #888; }
    footer { text-align: center; padding-top: 40px; border-top: 1px solid #1a1a2e; color: #666; font-size: 0.85rem; }
    footer a { color: #ff7a5c; text-decoration: none; }
    footer a:hover { text-decoration: underline; }
    .info-box { background: rgba(78,205,196,0.05); border: 1px solid rgba(78,205,196,0.2); border-radius: 8px; padding: 16px 20px; margin-bottom: 30px; font-size: 0.9rem; color: #aaa; }
    .info-box strong { color: #4ecdc4; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="logo">azoni-mcp</div>
      <p class="tagline">MCP Server for AI Agents &middot; ${totalTools} tools across ${Object.keys(TOOLS).length} domains</p>
      <div class="status-badge">
        <span class="status-dot"></span>
        <span>Operational</span>
      </div>
    </header>

    <div class="info-box">
      <strong>What is this?</strong> An MCP-style server that exposes live data from all of Charlton's projects to AI agents.
      Used by the chatbot at <a href="https://azoni.ai/chat" style="color:#4ecdc4;">azoni.ai/chat</a> and the autonomous orchestrator to read and act on real-time data.
      All endpoints require an API key via <code style="color:#4ecdc4;">Authorization: Bearer &lt;key&gt;</code>.
    </div>

    <section class="section">
      <h2 class="section-title">Quick Links</h2>
      <div class="quick-links">
        <a href="/health" class="quick-link">Health Check <code>/health</code></a>
        <a href="/tools" class="quick-link">Tool Discovery <code>/tools</code></a>
      </div>
    </section>

    <section class="section">
      <h2 class="section-title">Available Domains</h2>
      ${domainCards}
    </section>

    <footer>
      <p>Built by <a href="https://azoni.ai">Charlton Smith</a></p>
    </footer>
  </div>
</body>
</html>`;
}

// ============ PUBLIC ROUTES ============

app.get('/', (req, res) => {
  res.send(buildLandingPage());
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    domains: Object.keys(TOOLS),
  });
});

app.get('/tools', async (req, res) => {
  const tools = [];
  Object.entries(TOOLS).forEach(([domain, data]) => {
    data.tools.forEach(tool => {
      tools.push({ domain, ...tool });
    });
  });

  // Best-effort join of per-tool call counts.
  let counts = {};
  let legacyCounts = {};
  let totalCalls = 0;
  let callsUpdatedAt = null;
  let since = null;
  try {
    const snap = await getDb().collection('mcp_stats').doc('tool_calls').get();
    if (snap.exists) {
      const d = snap.data() || {};
      counts = d.counts || {};
      legacyCounts = d.legacyCounts || {};
      totalCalls = d.total || 0;
      callsUpdatedAt = d.updatedAt?.toDate?.().toISOString() || null;
      since = d.startedAt?.toDate?.().toISOString() || null;
    }
  } catch (err) {
    console.error('[mcp] /tools counts read failed:', err.message);
  }

  // legacyCalls shows which tools are still called with the legacy key
  const withCalls = tools.map((t) => ({
    ...t,
    calls: counts[toolKey(t.domain, t.name)] || 0,
    legacyCalls: legacyCounts[toolKey(t.domain, t.name)] || 0,
  }));

  res.json({
    name: 'azoni-mcp',
    version: '2.1.0',
    domains: Object.keys(TOOLS),
    totalTools: tools.length,
    totalCalls,
    callsUpdatedAt,
    since,
    tools: withCalls,
  });
});

// ============ BENCHPRESSONLY ============

app.get('/benchpressonly/profile/:username', async (req, res) => {
  try { res.json(await getUserProfile(req.params.username)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/stats', async (req, res) => {
  try { res.json(await getGlobalStats()); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/body/:username', async (req, res) => {
  try { res.json(await getBodyStats(req.params.username)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/streak/:username', async (req, res) => {
  try { res.json(await getStreak(req.params.username)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/consistency/:username', async (req, res) => {
  try { res.json(await getConsistency(req.params.username, parseInt(req.query.days) || 90)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/volume/:username', async (req, res) => {
  try { res.json(await getTrainingVolume(req.params.username, parseInt(req.query.days) || 30)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/exercises/:username', async (req, res) => {
  try { res.json(await getTopExercises(req.params.username, parseInt(req.query.limit) || 10)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/prs/:username', async (req, res) => {
  try { res.json(await getPRHistory(req.params.username, req.query.exercise || null)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/workouts/:username', async (req, res) => {
  try { res.json(await getRecentWorkouts(req.params.username, parseInt(req.query.limit) || 5)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/coach/:username', async (req, res) => {
  try { res.json(await getCoachSummary(req.params.username)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/coach/:username/athletes', async (req, res) => {
  try { res.json(await getAthleteProgress(req.params.username)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/maxes/:username', async (req, res) => {
  try { res.json(await getMaxLifts(req.params.username)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/benchpressonly/goals/:username', async (req, res) => {
  try { res.json(await getGoals(req.params.username, req.query.completed === 'true')); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

// ============ ACTIVITY ============

app.get('/activity/recent', async (req, res) => {
  try { res.json(await getRecentActivity(Math.min(parseInt(req.query.limit) || 20, 100), req.query.source || null)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/activity/costs', async (req, res) => {
  try { res.json(await getCostSummary(Math.min(parseInt(req.query.days) || 30, 365))); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/activity/stats', async (req, res) => {
  try { res.json(await getActivityStats(Math.min(parseInt(req.query.days) || 7, 90))); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/activity/log', async (req, res) => {
  // blog_published makes the Moltbook agent post, here and on azoni.ai, which gets a copy
  // of every entry. So only the owner key can send it.
  const isOwner = req.access === 'owner';
  if (req.body.type === 'blog_published' && !isOwner) {
    return res.status(403).json({ error: 'Only the owner key can send blog_published' });
  }

  try {
    const result = await logActivity(req.body, { legacyKey: req.access === 'legacy' });
    res.json(result);

    // Fire-and-forget event routing. Entries from other keys are saved, but start nothing.
    if (isOwner) {
      routeEvent(req.body).catch(err => console.log('[event-router] Route failed:', err.message));
    }
  }
  catch (error) { res.status(400).json({ error: error.message }); }
});

// ─── Event router: downstream triggers after activity is logged ───
async function routeEvent(activity) {
  const { type, title, source, description, metadata } = activity;
  const tasks = [];

  // blog_published → trigger Moltbook social share
  if (type === 'blog_published') {
    const moltbookUrl = process.env.MOLTBOOK_AGENT_URL || 'https://azoni-moltbook-agent.onrender.com';
    const adminKey = process.env.MOLTBOOK_ADMIN_KEY;
    if (adminKey) {
      tasks.push(
        fetch(`${moltbookUrl}/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Key': adminKey },
          body: JSON.stringify({
            message: `New blog post published: "${title}". Share it on Moltbook with a brief intro.`,
            context: { action: 'share_blog', blogTitle: title },
            source: 'event-router',
          }),
          signal: AbortSignal.timeout(5000),
        }).catch(err => console.log('[event-router] Social share failed:', err.message))
      );
    }
  }

  // critical errors → trigger reactive orchestrator
  if (type === 'error_logged' && metadata?.severity === 'critical') {
    const orchestratorUrl = process.env.ORCHESTRATOR_URL || 'https://azoni.ai/.netlify/functions/azoni-orchestrator';
    tasks.push(
      fetch(orchestratorUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reactive: true, event: { type, title, source, description, metadata } }),
        signal: AbortSignal.timeout(5000),
      }).catch(err => console.log('[event-router] Reactive orchestrator failed:', err.message))
    );
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
    console.log(`[event-router] Routed ${type} → ${tasks.length} task(s)`);
  }
}

// ============ SPELL BRIGADE ============

app.get('/spellbrigade/status', async (req, res) => {
  try { res.json(await getSpellBrigadeStatus()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.get('/spellbrigade/leaderboard', async (req, res) => {
  try { res.json(await getLeaderboard()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

// ============ OLD WAYS TODAY ============

app.get('/oldwaystoday/health', async (req, res) => {
  try { res.json(await getOWTHealth()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.get('/oldwaystoday/stats', async (req, res) => {
  try { res.json(await getOWTStats()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

// ============ MOLTBOOK ============

app.get('/moltbook/status', async (req, res) => {
  try { res.json(await getMoltbookStatus()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.get('/moltbook/activity', async (req, res) => {
  try { res.json(await getMoltbookActivity()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.get('/moltbook/config', async (req, res) => {
  try { res.json(await getMoltbookConfig()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.get('/moltbook/feed', async (req, res) => {
  try { res.json(await getMoltbookFeed()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.get('/moltbook/firestore-usage', async (req, res) => {
  try { res.json(await getMoltbookFirestoreUsage()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.get('/moltbook/jobs', async (req, res) => {
  try { res.json(await getMoltbookJobs()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.post('/moltbook/run', async (req, res) => {
  try { res.json(await triggerRun(req.body)); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.post('/moltbook/post', async (req, res) => {
  try { res.json(await createPost(req.body)); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.post('/moltbook/comment', async (req, res) => {
  try { res.json(await createComment(req.body)); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.patch('/moltbook/config', async (req, res) => {
  try { res.json(await updateConfig(req.body)); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

// ============ EMBEDROUTE ============

app.get('/embedroute/models', async (req, res) => {
  try { res.json(await getEmbedRouteModels()); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

app.post('/embedroute/embeddings', async (req, res) => {
  try { res.json(await createEmbeddings(req.body)); }
  catch (error) { res.status(502).json({ error: error.message }); }
});

// ============ ROWCREW ============

app.get('/rowcrew/stats', async (req, res) => {
  try { res.json(await getRowCrewStats()); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

// ============ FABSTATS ============

app.get('/fabstats/community', async (req, res) => {
  try { res.json(await getFabStatsCommunity()); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

// Alias so app-stats.js can call /fabstats/stats
app.get('/fabstats/stats', async (req, res) => {
  try {
    const community = await getFabStatsCommunity();
    res.json({
      totals: {
        users: community.totalPlayers,
        matches: community.totalMatches,
      },
    });
  } catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/fabstats/leaderboard', async (req, res) => {
  try { res.json(await getFabStatsLeaderboard(req.query.sort, req.query.limit)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/fabstats/minigame/:game', async (req, res) => {
  try { res.json(await getFabStatsMinigame(req.params.game)); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

// ============ LAUNCHPAD ============

app.get('/launchpad/stats', async (req, res) => {
  try { res.json(await getLaunchpadStats()); }
  catch (error) { res.status(500).json({ error: error.message }); }
});

app.post('/launchpad/view', async (req, res) => {
  try { res.json(await logLaunchpadView(req.body)); }
  catch (error) { res.status(400).json({ error: error.message }); }
});

// ============ START ============

app.listen(PORT, () => {
  console.log(`azoni-mcp v2.1 running on port ${PORT}`);
  console.log(`Domains: ${Object.keys(TOOLS).join(', ')}`);
  const keys = ['MCP_ADMIN_KEY', 'MCP_LOG_KEY', 'MCP_READ_KEY', 'MCP_OWNER_KEY'].filter((name) => process.env[name]);
  console.log(`Keys set: ${keys.join(', ') || 'none, so only the public routes work'}`);
});
