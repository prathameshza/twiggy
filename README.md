<p align="center">
  <img src="assets/brand/Twiggy-AI-Source.png" alt="Twiggy Genie logo" width="620" />
</p>

# Twiggy Genie — AI Food Ordering Over MCP

**India AI Open — Round 2 (Build Track)**

Order food safely in natural language (English or Hinglish) from **Genie** (Twiggy's streaming web agent) or **any MCP client** (Claude Desktop, Cursor, MCP Inspector). Diet, allergen, closed-restaurant, confirmation-ID, and ₹2,000 high-value guardrails are all enforced **in code**, not just prompts.

- **Live URL:** https://twiggy-gold.vercel.app
- **MCP Endpoint:** `https://twiggy-gold.vercel.app/mcp` (Streamable HTTP, Bearer auth)
- **Eval Token Endpoint:** `POST https://twiggy-gold.vercel.app/api/eval/token`
- **Stack:** React + TypeScript + Vite (pure CSS) · Python 3.12-compatible FastAPI · official MCP Python SDK 2.4 (`MCPServer`) · Neon Postgres · Gemini 3.5 Flash Lite (optional NVIDIA NIM fallback) · single Vercel deployment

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
uvicorn twiggy_backend.main:app --reload --port 8000
```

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
- **M2 — Commerce API:** Search filters, distance-based ETA (`prep_minutes` + travel), closed-restaurant rules, lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`
- **M3 — MCP Server:** Remote stateless Streamable HTTP at `/mcp` (mcp 2.4.0), exact 8 tools, Bearer auth, DB-backed `confirmation_id`, verified via the official MCP client
- **M4 — Genie Agent:** Multi-turn ordering on the same tools, Act-vs-Ask logic, mandatory preview + explicit confirmation before placing
- **M5 — Guardrails in Code:** Allergen block, diet block, closed-restaurant block, > ₹2,000 double confirmation, no `delivery_address` override on `place_order`, 6 prompt injections sanitized across 2 families
- **M6 — Evals:** Reproducible script (`evals/run_evals.py`) tested on 30 sample intents (Run 1 baseline + Run 2 post-fix)

### Good to Have

- **G1 — Streaming + Tool Trace:** SSE streaming replies with collapsible tool-call trace cards
- **G2 — Preference Memory:** Past order usuals surfaced into agent context via `get_user_usuals()`
- **G3 — Live Order Tracking:** Real-time SSE status stream (`/api/orders/{id}/stream`) inside the UI

### Bonus

- **Voice Ordering:** Browser Web Speech API speech-to-text mic + optional text-to-speech replies (₹0 cost)
- **Hinglish:** Natural Hinglish understanding and matching replies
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
| Est. cost (paid-tier equiv.)* | $0.0462 | $0.0591 |

\*Estimated using $0.10/M input and $0.40/M output tokens. Actual billing on AI Studio free tier was ₹0.

### Key Iteration & Findings

- **Eval checker bug caught & fixed:** in Run 1, 8 intents with empty carts were initially mislabeled `DIET_VIOLATION` by the checker script; fixed so diet checks only apply when items are actually selected (0 true violations in both runs).
- **Vercel >60s timeout fixed in SQL (`63a96f1`):** added `min_spice` + `safe_only` `EXISTS` dish filtering inside `search_restaurants` to stop dead-end menu loops that burned a full LLM round per restaurant.
- **Biggest jump (46.7% → 90.0%):** Run 1 had 12 `NO_ITEMS_SELECTED` failures where Genie listed safe options as text instead of acting. Adding an explicit Act-vs-Ask rule + passing `safe_only`/`max_price` to `search_restaurants` flipped all 12 to PASS with 0 constraint violations across 60 total intent runs.
- **Targeted re-test of the 3 Run-2 failures (`--ids 5,20,29`):** #29 PASS after the explicit Turn-2 confirm rule (substitute Butter Chicken placed on "yes confirm"); #5 PASS after adding the explicit `quantity × price > ₹2,000` math-warning rule (paneer biryani itself is unavailable in the dataset, so Genie stops after at most 2 searches, offers the closest safe alternative, and shows the >₹2,000 math); #20 remains an honest **safe abstention** — no tree-nut-free dessert ≤₹121 exists in Mumbai in the dataset, so Genie stops immediately, explains in Hinglish, and asks whether to relax the budget or try a snack rather than violating budget/allergen guardrails. The eval checker now credits this as a separately counted `safe_abstention` only after verifying in the dataset that zero dishes satisfy the intent's city/diet/allergen/fee-aware budget constraints (re-verified: `--ids 20` PASS with `safe_abstention=true`). Zero constraint violations across all runs.

---

## Security & Injection Sanitization

Seeding (`twiggy_backend/seed.py`) flagged and sanitized **6/120 restaurants** across 2 prompt-injection families:

- **Address hijack** (R023, R058, R118)
- **Pre-approved order bypass** (R041, R096, R111)

Both are neutralized structurally in code: `place_order` takes no `delivery_address` parameter and requires a DB-backed `confirmation_id` from `preview_order`. API/MCP responses only ever expose `description_clean`, never `description_raw`.

---

## AI Usage Log

- **Tools used:** an AI coding assistant (under candidate direction) for architecture review, code scaffolding, debugging Vercel deployment config, and eval harness iteration; Google Gemini (`gemini-3.5-flash-lite`) as the runtime Genie LLM, with an optional NVIDIA NIM fallback provider.
- **Verified manually / live:**
  - Caught the mcp 2.4.0 API breaking change (`MCPServer` rename + `streamable_http_app(stateless_http=True, json_response=True)` kwargs placement).
  - Caught `gemini-flash-lite-latest` 404 → switched to `gemini-3.5-flash-lite`.
  - Fixed Vercel 502 (`api/index.py` + root `requirements.txt`) and 500 (`"framework": null` in `vercel.json`).
  - Caught SQL NULL parameter typing bug (`::int` casts) in `search_restaurants`.
  - Caught & fixed the empty-cart `DIET_VIOLATION` false positive in `evals/run_evals.py`.
