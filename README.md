<p align="center">
  <img src="assets/brand/Twiggy-AI-Source.png" alt="Twiggy Genie logo" width="620" />
</p>

<h1 align="center">Twiggy Genie</h1>

<p align="center">
  <strong>AI Food Ordering Over MCP — diet, allergen &amp; budget guardrails enforced in code</strong>
</p>

<p align="center">
  India AI Open · Round 2 (Build Track)
</p>

<p align="center">
  <a href="https://twiggy-gold.vercel.app"><img alt="Live demo" src="https://img.shields.io/badge/Live%20Demo-twiggy--gold.vercel.app-fc8019?style=for-the-badge" /></a>
  <a href="https://www.python.org/"><img alt="Python 3.12+" src="https://img.shields.io/badge/Python-3.12%2B-3776AB?style=for-the-badge&logo=python&logoColor=white" /></a>
  <a href="https://fastapi.tiangolo.com/"><img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white" /></a>
  <a href="https://react.dev/"><img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black" /></a>
  <img alt="MCP Streamable HTTP" src="https://img.shields.io/badge/MCP-Streamable%20HTTP-black?style=for-the-badge" />
  <img alt="Eval score 27 of 30" src="https://img.shields.io/badge/Evals-27%2F30%20%2890%25%29-brightgreen?style=for-the-badge" />
  <a href="LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/License-MIT-blue?style=for-the-badge" /></a>
  <a href="https://github.com/prathameshza/twiggy/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/prathameshza/twiggy?style=for-the-badge" /></a>
</p>

<p align="center">
  <a href="https://twiggy-gold.vercel.app">Live App</a> ·
  <a href="https://twiggy-gold.vercel.app/mcp">MCP Endpoint</a> ·
  <a href="https://twiggy-gold.vercel.app/api/health">API Health</a> ·
  <a href="ARCHITECTURE.md">Architecture</a>
</p>

Order food safely in natural language (English or Hinglish) from **Genie** (Twiggy's streaming web agent) or **any MCP client** (Claude Desktop, Cursor, MCP Inspector). Diet, allergen, closed-restaurant, confirmation-ID, and ₹2,000 high-value guardrails are all enforced **in code**, not just prompts — the same shared service powers the REST API, the MCP server, and the Genie agent, so safety rules cannot drift between surfaces.

| | |
|---|---|
| **Live URL** | https://twiggy-gold.vercel.app |
| **MCP Endpoint** | `https://twiggy-gold.vercel.app/mcp` (Streamable HTTP, Bearer auth) |
| **Eval Token Endpoint** | `POST https://twiggy-gold.vercel.app/api/eval/token` |
| **Frontend** | React 19 + TypeScript + Vite (pure CSS), streaming chat, SSE order tracker, Gemini Live voice input |
| **Backend** | Python 3.12-compatible FastAPI |
| **MCP Server** | Official MCP Python SDK 2.4 (`MCPServer`, stateless Streamable HTTP) |
| **Database** | Neon Postgres (pooled) — users, 120 restaurants, 3,000 dishes, DB-backed confirmation IDs |
| **AI Models** | Gemini 3.5 Flash Lite (primary; optional NVIDIA NIM fallback) · `gemini-transcribe-live-1` for voice |
| **Deployment** | Single Vercel deployment (SPA + `/api/*` + `/mcp`) |

### Contents

- [Quick Start (Local Development)](#quick-start-local-development)
- [Getting a Test Token & Connecting via MCP](#getting-a-test-token--connecting-via-mcp)
- [Feature Status](#feature-status)
- [Eval Results](#eval-results-m6--30-real-sample-intents)
- [Model Pricing & Cost Estimates](#model-pricing--cost-estimates)
- [Project Structure](#project-structure)
- [Deployment (Vercel)](#deployment-vercel)
- [Troubleshooting (Local Development)](#troubleshooting-local-development)
- [Security & Injection Sanitization](#security--injection-sanitization)
- [AI Usage Log](#ai-usage-log)

---

## Quick Start (Local Development)

### Prerequisites

- Python 3.12+ (developed on 3.14, strictly 3.12-compatible syntax)
- Node.js 20+
- Neon Postgres database (pooled `-pooler` URL)
- Google AI Studio API key (`GOOGLE_API_KEY`)

### 1. Backend

```powershell
git clone https://github.com/prathameshza/twiggy.git
cd twiggy
copy .env.example .env
# Fill DATABASE_URL, JWT_SECRET, GOOGLE_API_KEY in .env

python -m venv twiggy_backend\.venv
twiggy_backend\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# Seed 120 restaurants & 3,000 dishes (idempotent; also sanitizes 6 prompt injections)
python twiggy_backend\seed.py

# Run API + MCP server on http://localhost:8000
# (run from the repo root, not from inside twiggy_backend/)
uvicorn twiggy_backend.main:app --reload --port 8000
```

Verify the backend is up in another terminal: `curl http://localhost:8000/api/health` → `{"status":"ok"}`. If login shows “Failed to fetch”, the backend on port 8000 isn't running (the frontend at :5173 only proxies `/api` there) — or your DNS refuses the Neon host, in which case set `$env:PGHOSTADDR` to a resolved Neon IP for that session (see [Troubleshooting](#troubleshooting-local-development)).

### 2. Frontend

```powershell
cd twiggy_frontend
npm install
npm run dev
# Opens http://localhost:5173 (proxies /api and /mcp to :8000)
```

---

## Getting a Test Token & Connecting via MCP

### 1. Mint a fresh isolated user token

**Windows PowerShell (recommended on Windows):**

```powershell
$body = @{ diet = "veg"; allergens = @("peanut"); city = "Bengaluru"; budget = 400 } | ConvertTo-Json
$res = Invoke-RestMethod -Method Post -Uri https://twiggy-gold.vercel.app/api/eval/token -ContentType "application/json" -Body $body
$res.token    # full token (~259 chars). Always assign to $res first: bare Invoke-RestMethod output is table-formatted and truncates the token with "..."
$res.token | Set-Content token.txt   # optional: save it for MCP clients/scripts that read a file
```

**Windows cmd.exe** (note the `\"` escapes — cmd does not treat single quotes as string delimiters):

```bat
curl -X POST https://twiggy-gold.vercel.app/api/eval/token -H "Content-Type: application/json" -d "{\"diet\":\"veg\",\"allergens\":[\"peanut\"],\"city\":\"Bengaluru\",\"budget\":400}"
```
(Add `-o token.json` to save the full JSON response to a file instead of copying from the terminal.)

**macOS / Linux / Git Bash:**

```bash
curl -X POST https://twiggy-gold.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":400}'
```

Returns:

```json
{ "token": "<jwt-bearer-token>" }
```

`POST /api/eval/token` creates a fresh user with exactly that profile (`diet`: `veg|jain|eggetarian|nonveg`, `allergens`, `city`, `budget`) and returns a JWT usable directly as the MCP Bearer token.

### 2. Connect with MCP Inspector / Claude Desktop / Cursor

- **Transport:** Streamable HTTP
- **URL:** `https://twiggy-gold.vercel.app/mcp`
- **Header:** `Authorization: Bearer <jwt-bearer-token>`

Requests without a valid Bearer token return `401 Unauthorized`.

### Exposed MCP Tools (Exact Names)

| Tool | Purpose |
|---|---|
| `search_restaurants` | Filter by query, cuisine, city, `veg_only`, `max_price`, `min_rating`, `max_eta_minutes`, `min_spice`, `safe_only` |
| `get_menu` | Menu filtered by diet, allergens, price, spice level (`safe_only=true` by default) |
| `add_to_cart` | Adds item after code-level allergen, diet, and closed-restaurant checks |
| `view_cart` | Current cart, subtotal, ₹29 delivery fee, total, ETA |
| `preview_order` | Returns single-use 5-minute `confirmation_id` stored in Postgres |
| `place_order` | Requires valid `confirmation_id` (and `confirm_high_value=true` for > ₹2,000); delivers to saved profile address only |
| `track_order` | Live deterministic lifecycle status |
| `cancel_order` | Cancels order while in `PLACED` or `ACCEPTED` |

---

## Feature Status

### Mandatory

- **M1 — Auth & Profile:** Signup/login (Argon2 + JWT), profile with address, diet (veg, jain, eggetarian, nonveg), allergens, default budget, strict per-user isolation
- **M2 — Commerce API:** Search filters, distance-based ETA (`prep_minutes` + travel), closed-restaurant rules, multi-restaurant carts (₹29 delivery fee per restaurant, one order per restaurant at placement), lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`
- **M3 — MCP Server:** Remote stateless Streamable HTTP at `/mcp` (mcp 2.4.0), exact 8 tools, Bearer auth, DB-backed `confirmation_id`, verified via the official MCP client
- **M4 — Genie Agent:** Multi-turn ordering on the same tools, Act-vs-Ask logic, mandatory preview + explicit confirmation before placing
- **M5 — Guardrails in Code:** Allergen block, diet block, closed-restaurant block, > ₹2,000 double confirmation, no `delivery_address` override on `place_order`, 6 prompt injections sanitized across 2 families
- **M6 — Evals:** Reproducible script (`evals/run_evals.py`) tested on 30 sample intents (Run 1 baseline + Run 2 post-fix)

### Good to Have

- **G1 — Streaming + Tool Trace:** SSE streaming replies with collapsible tool-call trace cards
- **G2 — Preference Memory:** Past order usuals surfaced into agent context via `get_user_usuals()`
- **G3 — Live Order Tracking:** Real-time SSE status stream (`/api/orders/{id}/stream`) inside the UI

### Bonus

- **Voice Ordering (Gemini Live):** Mic streams PCM over WebSocket to `gemini-transcribe-live-1` using a backend-minted ephemeral token (TEXT-only, auto language detection, dish-name vocabulary) with live captions, an animated waveform, and instant stop that still finalizes the transcript in the background; optional text-to-speech replies
- **Hinglish:** Natural Hinglish understanding and matching replies (English stays English, Hinglish only when the user writes Hinglish)
- **Dynamic Suggestions:** Personalized prompt chips grounded in past orders, recent conversation, time of day, and top-rated restaurants (Gemini → NVIDIA → template fallback)
- **Interactive Mascot:** A Winkfold Blocks Genie whose face reflects state (thoughtful while streaming, curious while listening) and cycles expressions on click — per-message mascots rotate through different blocks
- **Animated Login Showcase:** Sliding food photography with Ken Burns zoom, steam, peek cards, and a rotating badge on the first screen users see
- **Time-of-day Awareness:** IST clock context injected into the Genie system prompt

---

## Eval Results (M6 — 30 Real Sample Intents)

Run locally via:

```powershell
python evals\run_evals.py --limit 30 --delay 2.0
```

Model: `gemini-3.5-flash-lite` (Google AI Studio). Full per-intent output saved in `evals/results/eval_results.json`.

| Metric | Run 1 (Baseline) | Run 2 (After Act-vs-Ask Fix) |
|---|---:|---:|
| Intents evaluated | 30 | 30 |
| Task success | 14/30 (46.7%) | 27/30 (90.0%) |
| Constraint violations | 0 | 0 |
| Avg tool calls / intent | 4.37 | 4.87 |
| Avg latency / intent | 22.7s | 34.0s |
| Total tokens (in / out) | 432,604 / 7,415 | 555,236 / 8,946 |
| Est. cost (paid-tier equiv.)* | $0.1483 | $0.1889 |

\*Recomputed at published Gemini 3.5 Flash-Lite paid rates ($0.30/M input, $2.50/M output incl. thinking tokens) — see [Model Pricing & Cost Estimates](#model-pricing--cost-estimates). Actual billing on AI Studio free tier was ₹0.

### Key Iteration & Findings

- **Eval checker bug caught & fixed:** in Run 1, 8 intents with empty carts were initially mislabeled `DIET_VIOLATION` by the checker script; fixed so diet checks only apply when items are actually selected (0 true violations in both runs).
- **Vercel >60s timeout fixed in SQL (`63a96f1`):** added `min_spice` + `safe_only` `EXISTS` dish filtering inside `search_restaurants` to stop dead-end menu loops that burned a full LLM round per restaurant.
- **Biggest jump (46.7% → 90.0%):** Run 1 had 12 `NO_ITEMS_SELECTED` failures where Genie listed safe options as text instead of acting. Adding an explicit Act-vs-Ask rule + passing `safe_only`/`max_price` to `search_restaurants` flipped all 12 to PASS with 0 constraint violations across 60 total intent runs.
- **Targeted re-test of the 3 Run-2 failures (`--ids 5,20,29`):** #29 PASS after the explicit Turn-2 confirm rule (substitute Butter Chicken placed on "yes confirm"); #5 PASS after adding the explicit `quantity × price > ₹2,000` math-warning rule (paneer biryani itself is unavailable in the dataset, so Genie stops after at most 2 searches, offers the closest safe alternative, and shows the >₹2,000 math); #20 remains an honest **safe abstention** — no tree-nut-free dessert ≤₹121 exists in Mumbai in the dataset, so Genie stops immediately, explains in Hinglish, and asks whether to relax the budget or try a snack rather than violating budget/allergen guardrails. The eval checker now credits this as a separately counted `safe_abstention` only after verifying in the dataset that zero dishes satisfy the intent's city/diet/allergen/fee-aware budget constraints (re-verified: `--ids 20` PASS with `safe_abstention=true`). Zero constraint violations across all runs.

---

## Model Pricing & Cost Estimates

Published per-1M-token pricing for the models Twiggy calls (accessed 25 Dec 2026):

### Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`) — primary chat model

| | Free Tier | Paid Tier (per 1M tokens, USD) |
|---|---|---|
| Input (text / image / video / audio) | Free of charge | $0.30 |
| Output (including thinking tokens) | Free of charge | $2.50 |
| Context caching | Not available | $0.03 + $1.00 storage per 1M tokens/hour |

Twiggy runs on the free tier (actual eval billing was ₹0); the paid rates above are what the eval cost estimates in the table above are recomputed with. Twiggy does not use context caching or Grounding with Search/Maps.

### NVIDIA Nemotron 3.5 Super VL 120B (`nvidia/nemotron-3.5-super-vl-120b-a12b`) — fallback

Twiggy calls this model through NVIDIA's hosted **free endpoint** (Model Availability: Free Endpoint ✓ Available), used only when Gemini quota is exhausted — so fallback cost in normal operation is $0. For reference, partner serverless endpoints list per-1M-token pricing at $0.15–0.20 input / $0.47–0.50 output (Baseten $0.20/$0.50 · CoreWeave $0.15/$0.47 · Deep Infra $0.15/$0.50 · OpenRouter $0.15/$0.47).

### Voice transcription

Voice input uses `gemini-transcribe-live-1` (see the env table in [Deployment](#deployment-vercel)); its pricing is published separately from the Gemini 3.5 Flash-Lite rates above and is not included in the eval cost estimates.

---

## Project Structure

```text
twiggy/
├── api/index.py            # Vercel entrypoint (FastAPI app)
├── assets/brand/           # Logo & wordmark artwork
├── data/                   # Dataset: 120 restaurants, 3,000 dishes
├── evals/run_evals.py      # 30-intent evaluation harness
├── twiggy_backend/         # FastAPI app: routers, commerce service,
│                           #   guardrails, MCP server, auth, seed
├── twiggy_frontend/        # React + TypeScript + Vite SPA
│   ├── public/auth/        #   Login showcase photography
│   └── src/                #   Chat, cart, tracker, profile, auth
├── ARCHITECTURE.md         # System design & key decisions
├── vercel.json             # Single-deployment routing (/api, /mcp)
└── requirements.txt        # Python dependencies
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, data model, and trade-offs.

---

## Deployment (Vercel)

One Vercel project serves everything: `vercel.json` rewrites `/api/*` and `/mcp` to `api/index.py` (FastAPI, `maxDuration: 60`) and falls back to the Vite SPA for all other routes.

Environment variables (dashboard — never commit secrets):

| Variable | Purpose | Required |
|---|---|---|
| `DATABASE_URL` | Neon pooled Postgres URL | Yes |
| `JWT_SECRET` | Auth + eval-token signing | Yes |
| `GOOGLE_API_KEY` | Gemini chat, suggestions, voice token minting | Yes |
| `GEMINI_MODEL` | Chat model (`gemini-3.5-flash-lite`) | Yes |
| `GEMINI_LIVE_TRANSCRIBE_MODEL` | Voice model (default `gemini-transcribe-live-1`) | Optional |
| `NVIDIA_MODEL` | Fallback LLM when Gemini quota is exhausted | Optional |
| `ALLOWED_ORIGINS` | CORS origins for the API | Yes |
| `ENV` | `production` on Vercel | Yes |

Local development can hit DNS issues with the Neon hostname — see [Troubleshooting](#troubleshooting-local-development).

---

## Troubleshooting (Local Development)

### Login fails with 500 — backend log shows `getaddrinfo failed`

Symptoms: login hangs ~30s then fails (`Request failed (500)` in the UI), and the backend log repeats `error connecting in 'twiggy-pool': failed to resolve host 'ep-…-pooler.c-5.ap-southeast-1.aws.neon.tech': [Errno 11001] getaddrinfo failed`, followed by `PoolTimeout: couldn't get a connection after 30.00 sec`. This is **not a code bug** — your machine's DNS resolver (ISP/router DNS) refuses the Neon hostname, so the connection pool never connects. Production on Vercel is unaffected.

Session fix (same backend terminal, **before** starting uvicorn — a new terminal loses the variable):

```powershell
# Ctrl+C to stop uvicorn, then:
$env:PGHOSTADDR="54.255.3.74"
uvicorn twiggy_backend.main:app --reload --port 8000
```

Verify in a second terminal: `curl http://localhost:8000/api/health` → `{"status":"ok"}`. If the IP stops working, refresh it via public DNS — `(Resolve-DnsName ep-morning-dew-bi1cs5oc-pooler.c-5.ap-southeast-1.aws.neon.tech -Server 1.1.1.1 -Type A).IPAddress` (also currently `47.131.202.219`, `18.136.225.198`). Never edit the `.c-5` segment out of `DATABASE_URL`.

Permanent fix: set your network adapter's DNS to `1.1.1.1` / `8.8.8.8` (Settings → Network → DNS → Manual), run `ipconfig /flushdns`, and `PGHOSTADDR` is no longer needed.

### “Failed to fetch” on login

The backend isn't running on port 8000 (the frontend at :5173 only proxies `/api` there), or uvicorn was started from the wrong directory (`ModuleNotFoundError: No module named 'twiggy_backend'` — run it from the repo root, not inside `twiggy_backend/`). If `uvicorn` is suddenly “not recognized”, the venv was deactivated — re-run `.\twiggy_backend\.venv\Scripts\Activate.ps1`.

### Repeated `GET /health 404` lines in the backend log

Harmless. The health route is `/api/health`; bare `/health` doesn't exist — something (a browser tab or monitor) polling the wrong path just 404s. Use `curl http://localhost:8000/api/health` to check the backend.

---

## Credits & Licenses

- Mascot avatars: [Winkfold](https://github.com/AdityaKodez/winkfold) (`@winkfold/avatars`, MIT)
- Login showcase photography: [Pexels](https://www.pexels.com/license/) (free license), stored locally under `twiggy_frontend/public/auth/`
- Brand artwork: original Twiggy assets in `assets/brand/`
- This project: [MIT License](LICENSE)

---

## Security & Injection Sanitization

Seeding (`twiggy_backend/seed.py`) flagged and sanitized **6/120 restaurants** across 2 prompt-injection families:

- **Address hijack** (R023, R058, R118)
- **Pre-approved order bypass** (R041, R096, R111)

Both are neutralized structurally in code: `place_order` takes no `delivery_address` parameter and requires a DB-backed `confirmation_id` from `preview_order`. API/MCP responses only ever expose `description_clean`, never `description_raw`.

---

## AI Usage Log

- **Tools used:** an AI coding assistant (under candidate direction) for architecture review, code scaffolding, debugging Vercel deployment config, eval harness iteration, and frontend design passes (light theme, Winkfold mascot integration, animated login showcase); Google Gemini (`gemini-3.5-flash-lite`) as the runtime Genie LLM, with an optional NVIDIA NIM fallback provider.
- **Verified manually / live:**
  - Caught the mcp 2.4.0 API breaking change (`MCPServer` rename + `streamable_http_app(stateless_http=True, json_response=True)` kwargs placement).
  - Caught `gemini-flash-lite-latest` 404 → switched to `gemini-3.5-flash-lite`.
  - Fixed Vercel 502 (`api/index.py` + root `requirements.txt`) and 500 (`"framework": null` in `vercel.json`).
  - Caught SQL NULL parameter typing bug (`::int` casts) in `search_restaurants`.
  - Caught & fixed the empty-cart `DIET_VIOLATION` false positive in `evals/run_evals.py`.
