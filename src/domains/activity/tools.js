import { getDb, serverTimestamp } from '../../firebase.js';

// What an entry may hold: longer text is cut, and a value that can't be right is left out
const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const amount = (value, max) => (typeof value === 'number' && value >= 0 && value <= max ? value : null);
const MAX_COST = 100;
const MAX_TOKENS = 1e9;

// Apps send a total, or a set: { prompt, completion, total } or { input, output, total }
function tokenCounts(tokens) {
  if (typeof tokens === 'number') return amount(tokens, MAX_TOKENS) || null;
  const counts = {};
  for (const name of ['prompt', 'completion', 'input', 'output', 'total']) {
    const count = amount(tokens?.[name], MAX_TOKENS);
    if (count !== null) counts[name] = count;
  }
  return Object.keys(counts).length > 0 ? counts : null;
}

// ============ RECENT ACTIVITY ============

export async function getRecentActivity(limitCount = 20, source = null) {
  const db = getDb();
  let q = db.collection('agent_activity')
    .orderBy('timestamp', 'desc')
    .limit(limitCount);

  if (source) {
    q = db.collection('agent_activity')
      .where('source', '==', source)
      .orderBy('timestamp', 'desc')
      .limit(limitCount);
  }

  const snapshot = await q.get();
  const activities = snapshot.docs.map(doc => {
    const data = doc.data();
    return {
      id: doc.id,
      type: data.type,
      title: data.title,
      description: data.description || '',
      source: data.source || 'unknown',
      model: data.model || null,
      tokens: data.tokens || null,
      cost: data.cost ?? null,
      timestamp: data.timestamp?.toDate?.().toISOString() || null,
      legacyKey: data.legacyKey === true,
    };
  });

  return {
    count: activities.length,
    activities,
  };
}

// ============ COST SUMMARY ============

export async function getCostSummary(days = 30) {
  const db = getDb();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);

  const snapshot = await db.collection('agent_activity')
    .where('timestamp', '>=', cutoff)
    .orderBy('timestamp', 'desc')
    .get();

  let totalCost = 0;
  let totalTokens = 0;
  let totalEvents = 0;
  // The names come from the entries, so these objects have no built-in ones
  const bySource = Object.create(null);
  const byModel = Object.create(null);
  const byType = Object.create(null);

  snapshot.docs.forEach(doc => {
    const data = doc.data();
    const cost = amount(data.cost, MAX_COST) ?? 0;
    const tokens = amount(data.tokens?.total, MAX_TOKENS) ?? 0;
    const source = data.source || 'unknown';
    const model = data.model || 'unknown';
    const type = data.type || 'unknown';

    totalCost += cost;
    totalTokens += tokens;
    totalEvents++;

    // By source
    if (!bySource[source]) bySource[source] = { events: 0, cost: 0, tokens: 0 };
    bySource[source].events++;
    bySource[source].cost += cost;
    bySource[source].tokens += tokens;

    // By model
    if (data.model) {
      if (!byModel[model]) byModel[model] = { events: 0, cost: 0, tokens: 0 };
      byModel[model].events++;
      byModel[model].cost += cost;
      byModel[model].tokens += tokens;
    }

    // By type
    if (!byType[type]) byType[type] = { events: 0, cost: 0 };
    byType[type].events++;
    byType[type].cost += cost;
  });

  // Round costs
  const round = (n) => Math.round(n * 1000000) / 1000000;

  return {
    period: `${days} days`,
    totalCost: `$${round(totalCost)}`,
    totalTokens,
    totalEvents,
    bySource: Object.fromEntries(
      Object.entries(bySource).map(([k, v]) => [k, { ...v, cost: `$${round(v.cost)}` }])
    ),
    byModel: Object.fromEntries(
      Object.entries(byModel).map(([k, v]) => [k, { ...v, cost: `$${round(v.cost)}` }])
    ),
    byType: Object.fromEntries(
      Object.entries(byType)
        .sort((a, b) => b[1].events - a[1].events)
        .map(([k, v]) => [k, { ...v, cost: `$${round(v.cost)}` }])
    ),
  };
}

// ============ LOG ACTIVITY (WRITE) ============

// Portfolio workspace Firestore — the azoni-website reads from this project.
// Mirror events to the portfolio site's Netlify function so they appear
// on the Agent Workspace dashboard (portfolio uses a different Firebase project).
const PORTFOLIO_LOG_URL = 'https://azoni.netlify.app/.netlify/functions/log-agent-activity';

async function mirrorToPortfolio(doc) {
  try {
    const secret = process.env.AGENT_WEBHOOK_SECRET;
    if (!secret) return;

    await fetch(PORTFOLIO_LOG_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: doc.type,
        title: doc.title,
        source: doc.source,
        description: doc.description || '',
        model: doc.model || undefined,
        tokens: doc.tokens || undefined,
        cost: doc.cost ?? undefined,
        secret,
      }),
    });
  } catch {
    // Fire-and-forget — never block the main write
  }
}

// legacyKey marks entries sent with the legacy key, to show which apps still log with it
export async function logActivity(entry, { legacyKey = false } = {}) {
  const type = text(entry.type, 64);
  const title = text(entry.title, 200);
  const source = text(entry.source, 64);
  if (!type || !title || !source) {
    throw new Error('Missing required fields: type, title, source');
  }

  const db = getDb();
  const doc = {
    type,
    title,
    source,
    description: text(entry.description, 2000),
    model: text(entry.model, 100) || null,
    tokens: tokenCounts(entry.tokens),
    cost: amount(entry.cost, MAX_COST),
    timestamp: serverTimestamp(),
  };
  if (legacyKey) doc.legacyKey = true;

  const ref = await db.collection('agent_activity').add(doc);

  // Mirror to portfolio workspace Firestore (fire-and-forget)
  mirrorToPortfolio({ type, title, source, description: doc.description, model: doc.model, tokens: doc.tokens, cost: doc.cost });

  return { id: ref.id, ...doc, timestamp: new Date().toISOString() };
}

// ============ ACTIVITY STATS ============

export async function getActivityStats(days = 7) {
  const db = getDb();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);

  const snapshot = await db.collection('agent_activity')
    .where('timestamp', '>=', cutoff)
    .orderBy('timestamp', 'desc')
    .get();

  const dailyCounts = {};
  const mostActiveSource = Object.create(null);

  snapshot.docs.forEach(doc => {
    const data = doc.data();
    const date = data.timestamp?.toDate?.();
    if (!date) return;

    const dayKey = date.toISOString().split('T')[0];
    if (!dailyCounts[dayKey]) dailyCounts[dayKey] = 0;
    dailyCounts[dayKey]++;

    const source = data.source || 'unknown';
    if (!mostActiveSource[source]) mostActiveSource[source] = 0;
    mostActiveSource[source]++;
  });

  const topSource = Object.entries(mostActiveSource)
    .sort((a, b) => b[1] - a[1])[0];

  return {
    period: `${days} days`,
    totalEvents: snapshot.size,
    avgPerDay: snapshot.size > 0 ? Math.round((snapshot.size / days) * 10) / 10 : 0,
    mostActiveSource: topSource ? { source: topSource[0], events: topSource[1] } : null,
    dailyBreakdown: dailyCounts,
  };
}