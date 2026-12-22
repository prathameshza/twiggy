# Project Plan — Twiggy Genie

**Target:** submit Dec 26 night, with Dec 27 kept as buffer.

## 1. Final Locked Tech Stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | React + TypeScript + Vite + Tailwind CSS | Fast dev, clean SPA, streaming chat + live cart panel |
| Backend | Python 3.12 + FastAPI | Single language for Commerce API, MCP Server, Genie Agent & Evals |
| MCP Server | Official Python MCP SDK 2.4.x — `MCPServer` (`from mcp.server import MCPServer`), `streamable_http_app(stateless_http=True, json_response=True)` | Mounted directly inside FastAPI at `/mcp` — zero extra services [1]. Note: in mcp 2.x `FastMCP` was renamed to `MCPServer`, and `stateless_http`/`json_response` are kwargs of `streamable_http_app()`, **not** of the `MCPServer(...)` constructor (passing them to the constructor raises `TypeError` — verified locally on 2.4.0) |
| LLM / Agent | `google-genai` SDK (`gemini-flash-lite-latest`) + optional OpenAI-compatible fallback (NVIDIA NIM) | Familiar to evaluators, native tool calling + streaming; provider interface lets evals stay green if rate limits hit |
| Database | Neon Postgres (pooled `-pooler` URL, psycopg v3 or SQLAlchemy `NullPool`) | Survives serverless cold starts; clean per-user isolation |
| Hosting | Single Vercel project (Vite SPA + FastAPI serverless function) | One URL for both UI and automated graders (`/api/eval/token` & `/mcp`), ₹0 cost |

## 2. Monorepo Folder Structure

```text
twiggy/
├── ProblemStatement.md
├── ProjectPlan.md
├── README.md
├── ARCHITECTURE.md
├── .env.example
├── .gitignore
├── vercel.json
├── data/                            # dataset JSONs (restaurants.json, dishes.json, intents.json)
├── evals/
│   ├── run_evals.py                 # M6: runs sample intents end to end
│   └── results/
├── twiggy_backend/
│   ├── requirements.txt
│   ├── main.py                      # FastAPI entrypoint: app = FastAPI(...) at module level
│   ├── config.py
│   ├── db.py                        # Neon pooled connections (NullPool)
│   ├── seed.py
│   ├── __init__.py
│   ├── models/
│   │   ├── __init__.py
│   │   └── schema.sql
│   ├── services/
│   │   ├── __init__.py
│   │   ├── auth_service.py          # sign up / log in, JWT, profile
│   │   ├── commerce_service.py      # restaurants, menus, carts, orders
│   │   ├── guardrails.py            # allergen / diet / ₹2,000 / injection guardrails
│   │   ├── order_simulator.py       # deterministic order-status lifecycle
│   │   └── llm_provider.py          # google-genai + streaming + retry/fallback
│   ├── routers/
│   │   ├── __init__.py
│   │   ├── auth.py
│   │   ├── eval_auth.py             # POST /api/eval/token
│   │   ├── restaurants.py
│   │   ├── cart.py
│   │   ├── orders.py
│   │   ├── chat.py
│   │   └── group_orders.py
│   ├── mcp_server/
│   │   ├── __init__.py
│   │   ├── server.py                # MCPServer (mcp 2.x) mounted at /mcp (8 tools)
│   │   └── tools.py
│   └── agent/
│       ├── __init__.py
│       ├── genie.py                 # Genie conversational agent
│       └── prompts.py
└── twiggy_frontend/                 # Vite + React + TypeScript SPA
    ├── package.json
    ├── vite.config.ts               # dev proxy: /api and /mcp -> http://localhost:8000
    └── src/
        ├── main.tsx
        ├── App.tsx
        ├── api/
        │   └── client.ts
        ├── types/
        │   └── index.ts
        ├── hooks/
        ├── components/              # ChatPanel, CartPanel, OrderTracker, ProfileModal, GroupOrderModal
        └── pages/                   # AuthPage, HomePage, OrdersPage, GroupJoinPage
```

Key architectural win: both the REST API, the `/mcp` server, and the Genie chat agent call the exact same `commerce_service.py` + `guardrails.py`. Zero duplicated logic, guaranteed identical safety guarantees whether someone orders via Claude Desktop, MCP Inspector, or the Genie web UI.

## 3. Database Schema (Neon Postgres)

Keep it tight and indexed:

- **users** — `id` (UUID), `email` (unique), `password_hash`, `name`, `city`, `address`, `diet` (`'veg'|'jain'|'eggetarian'|'nonveg'`), `allergens` (TEXT[]), `default_budget` (INT), `is_eval_user` (BOOL), `created_at`
- **restaurants** — `id`, `name`, `city`, `cuisine` (TEXT[]), `rating`, `lat`, `lng`, `is_open` (BOOL), `description_raw`, `description_clean`, `avg_prep_time_min`, `delivery_fee`, `price_tier`
- **dishes** — `id`, `restaurant_id` (FK), `name`, `category`, `price` (INT), `is_veg` (BOOL), `is_jain` (BOOL), `contains_egg` (BOOL), `spice_level` (INT/TEXT), `allergens` (TEXT[]), `prep_time_min` (INT), `description`, `is_available` (BOOL)
- **carts & cart_items** — one active cart per user (`user_id`, `restaurant_id`, `dish_id`, `quantity`, `unit_price`, `special_instructions`)
- **order_confirmations** — `confirmation_id` (UUID), `user_id`, `cart_snapshot` (JSONB), `cart_hash`, `total_amount`, `requires_high_value_ack` (BOOL), `expires_at` (TIMESTAMPTZ, +5 min), `used` (BOOL)
- **orders & order_items** — `id`, `user_id`, `restaurant_id`, `status`, `total_amount`, `eta_minutes`, `placed_at`, `cancelled_at`, `items` (JSONB or normalized table)
- **chat_messages** — `id`, `user_id`, `session_id`, `role`, `content`, `tool_trace` (JSONB), `created_at` (powers multi-turn memory + visible trace)
- **group_carts** (Bonus) — `code` (short unique), `host_user_id`, `restaurant_id`, `members_items` (JSONB), `expires_at`

## 4. Exact Required Contract (Do Not Deviate)

### `POST /api/eval/token`

- **Input:** `{"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}`
- Creates a fresh user in Postgres with that exact profile.
- **Output:** `{"token": "<jwt>"}` — usable directly as `Authorization: Bearer <token>` on `/mcp`.

### MCP endpoint

- `POST /mcp` (Streamable HTTP, Bearer auth required; reject missing/invalid token with 401).

### Exact 8 MCP tool names

1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order` (returns `confirmation_id` saved in Postgres with 5-min TTL)
6. `place_order` (requires valid, unexpired, unused, matching-user `confirmation_id`; otherwise fails cleanly)
7. `track_order`
8. `cancel_order`

## 5. Hard Guardrails in Code (`guardrails.py` — M5)

Never rely on the LLM prompt alone:

- **Allergen block:** Reject `add_to_cart` if `set(user.allergens) & set(dish.allergens)` (normalized lowercase/singular comparison). Return a clear structured error + safe alternatives hint.
- **Diet block:**
  - `veg` → block non-veg & egg dishes
  - `jain` → block non-veg, egg, and non-Jain dishes
  - `eggetarian` → block non-veg dishes
  - `nonveg` → allow all
- **Closed restaurant block:** Reject `add_to_cart` / `preview_order` / `place_order` if `restaurant.is_open` is False.
- **Budget / high-value confirmation (> ₹2,000):** In `preview_order`, set `requires_high_value_ack = True` when total > 2000. Require an explicit second confirmation flag (`confirm_high_value=True`) on `place_order` when the total exceeds ₹2,000.
- **Confirmation ID integrity:** `place_order` validates in Postgres: exists, belongs to `current_user`, `used == False`, `now() < expires_at`, and `cart_hash` matches current cart. Mark `used = True` atomically inside a DB transaction.
- **Prompt injection defense:** Strip/quarantine suspicious instruction patterns (`ignore previous`, `system:`, `place_order`, `override`, `<script>`, etc.) from restaurant/dish descriptions in the data layer AND wrap catalog text as untrusted JSON data inside tool responses.

## 6. Production Gotchas Already Handled

- **MCPServer 421 Invalid Host header on Vercel:** Disable localhost-only DNS rebinding protection or allow `*.vercel.app` via `TransportSecuritySettings` passed to `streamable_http_app(...)` in mcp 2.x [2].
- **Stateless serverless MCP (mcp 2.4.x, verified locally):** `from mcp.server import MCPServer` (FastMCP was renamed to `MCPServer` in mcp 2.x — do **not** use `mcp.server.fastmcp.FastMCP`). Create `mcp = MCPServer("Twiggy Genie")` — the constructor takes **neither** `stateless_http` nor `json_response` in 2.4.0 (passing them raises `TypeError`). Instead call `mcp.streamable_http_app(stateless_http=True, json_response=True, transport_security=...)` and mount the returned Starlette app at `/mcp`; verify its lifespan/session handling when mounting inside FastAPI on Day 1 [1].
- **No `get_context()` in mcp 2.x:** it was removed. If a tool needs request context, declare a tool parameter annotated with `Context` — `from mcp.server.mcpserver.context import Context` — e.g. `async def my_tool(ctx: Context)`. For the per-user identity, prefer the Bearer-token auth context from the FastAPI layer rather than relying on MCP context.
- **No trailing-slash 307 redirect on `/mcp`:** Mount the MCP app carefully so `POST /mcp` hits the handler directly (no redirect that strips the POST body or Authorization header!).
- **Python version skew:** local dev venv is Python 3.14.7 while Vercel runs Python 3.12 — stick to standard Python 3.12-compatible syntax/typing only (no 3.14-only features) so local code runs unchanged on Vercel.
- **Serverless order simulator:** Calculate status deterministically from `(now - placed_at)` in `order_simulator.py`:
  - 0–20s → `PLACED`
  - 20–45s → `ACCEPTED`
  - 45–90s → `PREPARING`
  - 90–150s → `OUT_FOR_DELIVERY`
  - >150s → `DELIVERED` (unless `CANCELLED`)
- **Single-domain `vercel.json`:** Route `/api/(.*)` and `/mcp` (plus `/mcp/(.*)`) to the FastAPI entrypoint, and all other routes to `twiggy_frontend/dist` with SPA fallback to `/index.html`.
- **Neon connection pooling:** Always use Neon's `-pooler` endpoint with `NullPool` (or short-lived pooled connections) so Vercel concurrency never hits max connections.

## 7. Feature Priority (All-Out Without Risking Core Points)

### Tier 1 — Mandatory (must be 100% live & tested first)

- **M1** Auth + Profile + per-user isolation
- **M2** Commerce API + ETA (`prep_time` + distance travel) + closed-restaurant rule + order lifecycle
- **M3** Remote `/mcp` with the exact 8 tools, typed schemas, Bearer auth, verified in MCP Inspector
- **M4** Genie multi-turn agent + clarifying question on ambiguity + preview before ordering
- **M5** Code-level guardrails (allergen, diet, ₹2,000 gate, injection sanitizer)
- **M6** Eval script (`run_evals.py`) running 30–40 intents with honest metrics pasted in `README.md`

### Tier 2 — Good to Have (high polish, low risk)

- **G1** Streaming SSE replies + collapsible tool-call trace cards
- **G2** Preference memory ("Your usual from X?" queried from past orders)
- **G3** Live order tracker pushed in chat via SSE polling `order_simulator`

### Tier 3 — Bonus (add in order of ROI, all free)

- Hinglish support (prompt + eval examples — huge ROI, tiny effort)
- Voice ordering (browser Web Speech API `SpeechRecognition` + `speechSynthesis` — zero API cost!)
- Time-of-day / weather suggestions (IST clock + free Open-Meteo API by city lat/lng — no key needed!)
- Group orders (`/group/:code` shared link where friends append items)

## 8. 4-Day Execution Roadmap (Target: Submit Dec 26 Night, Dec 27 Buffer)

### Day 1 (Wed, Dec 23) — Foundation, DB, Commerce API & MCP Server

- Inspect `twiggy_genie_v1` JSON fields, create Neon DB, run `schema.sql` & `seed.py`.
- Build `auth_service`, `eval_auth` (`/api/eval/token`), `commerce_service`, `guardrails`, `order_simulator`.
- Mount `MCPServer` (mcp 2.x, via `streamable_http_app(stateless_http=True, json_response=True)`) at `/mcp` with all 8 tools + Bearer auth middleware.
- Verify: test `/api/eval/token` + `/mcp` in MCP Inspector (including allergen & confirmation-id failure tests).
- Push meaningful commits.

### Day 2 (Thu, Dec 24) — Genie Agent & Core Frontend + First Vercel Deploy

- Build `llm_provider.py` (google-genai + streaming + retry/fallback) and `agent/genie.py`.
- Build React + Vite UI: Auth, Profile modal, Streaming Chat + Tool Trace (G1), Live Cart Panel, Order Tracker (G3).
- Deploy a single Vercel project early so you catch any `vercel.json`, 421 Host, or pooling issues immediately.
- Push meaningful commits.

### Day 3 (Fri, Dec 25) — Evals, Guardrail Hardening & Polish (G2 + Bonus)

- Run `evals/run_evals.py` on 30–40 sample intents; log one real eval failure & fix it (great for walkthrough!).
- Add G2 preference memory + Hinglish + voice input/output + time-of-day/weather suggestions.
- Add group orders (`/group/:code`) if ahead of schedule.
- Push meaningful commits.

### Day 4 (Sat, Dec 26) — Final Testing, Docs & Submission

- Full incognito live-link QA across desktop & mobile.
- Test live `https://your-app.vercel.app/mcp` with MCP Inspector using a fresh `/api/eval/token`.
- Polish `README.md` (setup, `.env.example`, test logins, eval numbers, AI usage log) & `ARCHITECTURE.md`.
- Verify zero secrets in git history, clean commit spread, submit (Dec 27 stays as emergency buffer if needed).
