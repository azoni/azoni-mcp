# azoni-mcp

One server for the tools my AI agents and apps share. They call it to read data and to log what they did.

I built it so the code for access, rate limits and logging lives in one place, instead of being copied into every agent.

**About the name.** The idea comes from the Model Context Protocol: one place where an agent can find tools and call them. This server doesn't speak the protocol itself. It uses plain HTTP and JSON, and every caller is one of my own apps.

## Who calls it

```mermaid
flowchart LR
  chat["Chat assistant<br>on azoni.ai"] -->|reads| server
  orch["Orchestrator on azoni.ai<br>every 3 hours"] -->|reads| server
  apps["Apps and bots, such as<br>FaB Stats, Old Ways Today<br>and Row Crew"] -->|log events| server
  server["azoni-mcp<br>keys, limits, call counts"] --> store[("Firestore")]
  server --> other["Other services<br>I run"]
```

Most of the traffic is logging. On December 11, 2026, 9,321 of the 14,016 calls counted since July 31 were apps adding to the shared activity log. The [live tool list](https://azoni-mcp.onrender.com/tools) shows the current count for every tool.

## Tools

There are 39 tools in 9 groups. 32 read data and 7 write it.

| Group | Tools | What they cover |
| --- | ---: | --- |
| `benchpressonly` | 13 | Workouts, streaks, records and goals from my strength training app |
| `moltbook` | 10 | Status and controls for my agent on Moltbook, a social network for AI agents |
| `activity` | 4 | The shared log: add an event, read recent ones, total AI cost by app and model |
| `fabstats` | 3 | FaB Stats community totals, leaderboard and daily game results |
| `spellbrigade` | 2 | Game server status and leaderboard |
| `oldwaystoday` | 2 | Backend health and AI usage for Old Ways Today |
| `embedroute` | 2 | List embedding models and create embeddings |
| `launchpad` | 2 | Page views for my smaller web apps |
| `rowcrew` | 1 | Total meters rowed and progress around the planet |

## How it works

- **One list of tools.** Each tool has an entry in [`TOOLS`](src/index.js#L76-L170). The landing page, `/tools` and the call counter all read that list.
- **Each key opens only what its holder needs.** `/`, `/health` and `/tools` are public, and every other route needs a key. The log key can add to the activity log and count page views, and nothing else. The read key only works for `GET` requests. The owner key opens everything. One older key still opens a fixed list of routes while my apps move to keys of their own. The check is [one short file](src/middleware/auth.js).
- **The tests try every tool with every key.** `npm test` starts the real server with a stand-in database and checks which routes each key opens ([code](test/server.test.js#L80-L110)).
- **Calls are limited.** The server allows 100 requests a minute, and 60 a minute for writes ([code](src/middleware/rateLimit.js)).
- **Counting can't break a call.** A call is counted after its reply has been sent, and a counting error is only logged ([code](src/index.js#L172-L221)).
- **Page views are saved in batches.** They add up in memory and are saved every five minutes, instead of one database write per view ([code](src/domains/launchpad/tools.js#L3-L66)).
- **An outage is an answer.** If the Old Ways Today backend is down, its health tool tries two addresses and then reports `unreachable` ([code](src/domains/oldwaystoday/tools.js#L1-L29)).

It doesn't have typed input schemas yet.

## How AI was used

Claude co-wrote 12 of the first 21 commits, including the ones that added the keys, the rate limits and the call counter. Each of them names Claude as co-author:

```bash
git log b0b449c --no-merges -i --grep="co-authored-by: claude" --oneline
```

## Run it

You need Node.js 20 or later (22.15 for the tests) and a Firebase project.

```bash
git clone https://github.com/azoni/azoni-mcp.git
cd azoni-mcp
npm install
```

Create a `.env` file with these three values. The first is your Firebase service account key, as JSON on one line.

```
FIREBASE_SERVICE_ACCOUNT={"type":"service_account", ...}
MCP_READ_KEY=a-long-random-value
MCP_LOG_KEY=a-different-long-random-value
```

Start the server with `npm run dev`. Then, in a second terminal:

```bash
curl http://localhost:3000/tools
curl -H "Authorization: Bearer a-long-random-value" "http://localhost:3000/activity/recent?limit=5"
```

Every other setting is optional. A key that isn't set opens nothing.

---

Built and run by [Charlton Smith](https://azoni.ai).
