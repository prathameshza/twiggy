# Twiggy Genie: Order Food From Any AI Assistant, Over MCP

**India AI Open — Round 2 · LIVE**
**Track:** AI Engineer · Build
**Deadline:** Sun 27 Dec, 11:59 PM IST
**Window:** 21 Dec, 12:00 AM – 27 Dec, 11:59 PM IST (solo, 5 days, no teams)
**Source:** https://placement.acciojob.com/aiopen/

---

## How Round 2 Works

- **Solo, 5 days** — 21 Dec, 12 AM to 27 Dec, 11:59 PM IST. No teams.
- **Any stack, any AI tool** — Cursor, Claude Code, Copilot, v0 and more. You must understand every line you ship.
- **Step-wise marking** — Every requirement scores on its own. Mandatory items count only if they work on your live link.
- **50% project + 50% walkthrough** — We test your live link, then a 20-minute AI walkthrough of your code. Ranked within your level.
- Late submissions aren't accepted.

## Overview

In 2026 India's food apps opened their platforms to AI assistants: users order from Claude, ChatGPT or Gemini, and the app exposes its catalogue, cart and orders as MCP tools. Twiggy, a food delivery app in 6 cities, wants the same. A user should be able to say *"order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian"* in any MCP-capable assistant or in Twiggy's own chat, and the agent should get it right, safely, every time.

You build three pieces: a small Twiggy commerce backend, the Twiggy MCP server, and Genie, Twiggy's own web agent that uses the same MCP tools.

## Architecture Expected

1. **Twiggy Commerce API:** restaurants, menus, carts, orders, and an order-status simulator. Seed it from our dataset.
2. **Twiggy MCP server:** remote (Streamable HTTP), authenticated per user, exposing the tools below.
3. **Genie web app:** streaming chat, visible tool calls, a live cart panel.

## Tech Stack

Any. Suggested:

- Next.js or React
- Node (Express or NestJS) or Python (FastAPI)
- Postgres (Neon, Supabase) or MongoDB
- The official MCP TypeScript or Python SDK
- Vercel AI SDK, LangGraph, OpenAI Agents SDK or Mastra for the agent
- Any LLM with tool calling (Gemini, Groq, OpenRouter)

## Dataset

You get **120 restaurants and 3,000 dishes** (cuisine, veg or non-veg, Jain-friendly, spice level, allergens, price, prep time, rating, location) as JSON and CSV. **40 sample user intents** with expected outcomes. Some restaurant descriptions contain prompt injections.

- **Download:** https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip
- Contents: restaurants and dishes as JSON and CSV, the 40 intents, and a README with the fields.

---

## Required Contract (Automated Tests Use This)

Keep the required endpoints and tool names **exactly** as specified.

### Test token for automated tests

`POST /api/eval/token` with a JSON profile, exactly as stated on the page:

```json
{"diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500}
```

i.e. `diet` is one of `veg`, `jain`, `eggetarian`, or `nonveg`.

Must create a fresh user with that profile and return:

```json
{ "token": "..." }
```

The returned token is usable as the MCP bearer token.

### MCP server

- **Endpoint:** `/mcp` (remote, Streamable HTTP)
- **Auth:** bearer token per user
- Explain in the README how to get a test token.
- Your GitHub repo must be public, created after the brief unlocks (21 Dec, 12 AM).

### MCP tools (exact names)

| Tool | Notes |
|---|---|
| `search_restaurants` | |
| `get_menu` | |
| `add_to_cart` | |
| `view_cart` | |
| `preview_order` | Returns a confirmation id |
| `place_order` | Requires that confirmation id |
| `track_order` | |
| `cancel_order` | |

---

## Core Requirements

### Mandatory

- [ ] **M1 — Auth and profile:** Sign up and log in; profile with address, diet (veg, non-veg, Jain), allergens and a default budget. Every cart and order belongs to one user.
- [ ] **M2 — Commerce API:** Search with filters (cuisine, veg, price, rating, delivery ETA = prep time + distance-based travel), menus, carts, and an order lifecycle `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` driven by a simulator. Closed restaurants can't take orders.
- [ ] **M3 — MCP server:** The tools above with typed input and output schemas, per-user auth, working from a real client (Claude Desktop, Cursor or MCP Inspector). `place_order` must never succeed without a valid, unexpired confirmation id from `preview_order`.
- [ ] **M4 — Genie agent:** Natural-language ordering on the same tools. Multi-turn (*"make it two"*, *"swap the paneer for something less spicy"*). Asks one clarifying question when the request is ambiguous. Always shows a cart preview and waits for "yes" before ordering.
- [ ] **M5 — Guardrails in code, not just the prompt:** Never adds a dish with the user's allergen, never breaks their diet, asks again above ₹2,000, ignores instructions hidden in restaurant data.
- [ ] **M6 — Evals:** A script that runs at least 25 of the sample intents end to end and reports task success, constraint violations, average tool calls, latency and cost. Results in the README.

### Good to Have

- [ ] **G1** — Streaming replies with a readable tool-call trace.
- [ ] **G2** — Preference memory from past orders (*"your usual from Meghana's?"*).
- [ ] **G3** — Live order tracking pushed into the chat (SSE or WebSocket).

### Bonus

- Voice ordering (speech in and out)
- Hinglish
- Group orders where friends add items from a shared link
- Suggestions based on time of day or weather

---

## Evaluation Checklist

| Area | What we look for | Points |
|---|---|---:|
| Auth and data model | Secure auth, per-user isolation, clean schema | 10 |
| Commerce API | Correct filters and ETA, lifecycle, closed-restaurant rules | 15 |
| MCP server | Schemas, auth, confirmation flow, works in a real MCP client | 20 |
| Agent quality | Multi-turn edits, clarifying questions, confirmation before ordering | 20 |
| Guardrails | Hidden tests: allergen and diet traps, budget traps, injected menu text | 15 |
| Evals | Reproducible script, honest numbers | 10 |
| Engineering | Deployment, README, ARCHITECTURE.md, code quality, tests | 10 |
| Bonus | Any bonus feature, working live | +30 |

**Scoring cap:** 100 core points plus up to 30 bonus, capped at 100. Final Round 2 score = 50% project + 50% AI walkthrough, ranked within your level.

**Hidden tests:** We connect to your MCP server and run **15 ordering tasks**, including allergen traps, budget traps and injected restaurant descriptions.

**Walkthrough will ask about:** why the confirmation id lives in code, how your agent decides to ask versus act, one eval failure and what you changed.

---

## Submission

Submit by **Sun 27 Dec, 11:59 PM IST**. Links lock once you submit.

### Required inputs

1. **GitHub repository link** — `https://github.com/your-username/your-repo`
   - Public repo, created after 21 Dec, 12 AM.
2. **Live link to your working solution** — `https://your-app.vercel.app`
   - Must work without you and stay up until 31 Jan.
3. **What you built, in 3 lines** (max 600 characters) — what it does, how it's built, and what you'd do next. The AI interview starts from this.

### Before you submit — checklist

- [ ] Repo is public, with commits across the 5 days
- [ ] No secrets in the repo or its history
- [ ] Live link works in an incognito window
- [ ] README.md: setup, `.env.example`, test logins, feature status, AI usage log
- [ ] ARCHITECTURE.md: diagram, data model, trade-offs
- [ ] Required endpoints and tool names kept exactly
- [ ] Repo is public and has a README.md and ARCHITECTURE.md. I built this myself and understand every line.

## Timeline / Road to an Offer

Step 4 of 7 done.

| # | Date | Milestone | Detail |
|---:|---|---|---|
| 1 | ✓ Done | Registered | AI Engineer · Build |
| 2 | ✓ 13 Dec | Registrations closed | Track and level locked |
| 3 | ✓ 12–15 Dec | Round 1 · Test | Test submitted |
| 4 | ✓ 21 Dec | Round 1 results | Shortlisted |
| 5 | Now · 21–27 Dec | **Round 2 · Build** | Then a short AI walkthrough |
| 6 | 11 Jan | Final results | Top 20 win ₹1.2 lakh in cash |
| 7 | From 12 Jan | Company interviews | Only where you apply |

## Questions About Round 2 (FAQ)

- **When is the last time to submit?** Sun 27 Dec, 11:59 PM IST. Late submissions aren't accepted.
- **Can I change my links after submitting?** No. Links lock once you submit, so check them before you do. If we can't open your repo or live link, you get one chance to fix them and submit again.
- **Do I need to finish everything?** No. Every requirement scores on its own. Mandatory items only count if they work on your live link.
- **How is Round 2 scored?** 100 core points plus up to 30 bonus, capped at 100. Final score is 50% project and 50% AI walkthrough, ranked within your level.
- **Can I use AI tools? Can I work in a team?** AI tools, yes. Teams, no. Round 2 is solo.
- **What happens in the AI walkthrough?** After you submit, our AI interviewer spends 20 minutes going through your code with you.
- **Can I use code I wrote before?** Start a fresh repo after the brief unlocks. Commits should be spread across the 5 days.
- **How long must my live link stay up?** Until 31 Jan. Use any free tier listed in the brief.
- **I'm working. Will my company know?** No. Your participation stays confidential.
- **Who do I contact for help?** Tap the chat button. We're available 9 AM to 10 PM.

## Rules

> **Short version:** build it yourself, use any AI you like, and be ready to explain every choice.
>
> **Discrepancy note:** the rules page reproduced below states the Round 2 submission deadline as **26 Dec, 11:59 PM**, while the Round 2 problem-statement page above states **Sun 27 Dec, 11:59 PM IST**. The text below is reproduced as-is from the rules page.

### 01 — Who can enter

- Students in any year, and engineers with up to 5 years of tech experience.
- You pick your level: Build (suggested up to 2 years) or Scale (suggested for 2+ years). Build opens internships and entry-level roles; Scale opens roles for 2+ years.
- Any college, any stream. No fee to enter.
- One person, one track. You can switch track or level until 11 Dec, 11:59 PM.
- We check experience before results. If your level doesn’t match your profile, you move to the right level or out of the ranking.

### 02 — Dates

- 13 Nov–13 Dec: register and pick a track and level.
- 12–13 Dec: Round 1, a Test on your track.
- 21 Dec: Round 1 results. If you clear it, your Round 2 brief unlocks.
- 26 Dec, 11:59 PM: Round 2 submission, then a short AI walkthrough of your Build.
- 11 Jan: final results. Company interviews from 12 Jan.
- All times are IST. Late submissions are not scored.

### 03 — Round 1: Test

- Set for your track and level. Build and Scale get different Tests.
- One Test. On 12–13 Dec.
- Camera and mic on, face visible, one screen, no one else in the room.
- Try the sample Test first so you know the format before the day.
- Clear it to reach Round 2. Results on 21 Dec.

### 04 — Round 2: Build

- Solo only. No teams.
- Any AI tools. Use whatever helps. You will explain where and why in the walkthrough.
- Your own work, built in the window. Start a fresh repo after the brief unlocks on 21 Dec. We read the commit history.
- Submit by 26 Dec, 11:59 PM: a repo (or a doc for Data Analyst) and a live link, plus 3 lines on what you built.
- Keep the live link up until 31 Jan. Companies open it.

### 05 — Round 2: AI walkthrough

- After you submit. 15–20 minutes, one attempt.
- We ask about your Build: how your code is structured, what broke and how you fixed it, and where AI helped.
- Camera and mic on. We check it’s you who built it.

### 06 — How we score Round 2

- Problem understanding: did you solve the real problem?
- Build quality: does it work, on our tests and the live link?
- AI judgment: where AI helped, where you checked it, and where you didn’t use it.
- Explanation: can you walk us through your choices?
- Ranked within your level. Build against Build, Scale against Scale.

### 07 — After results

- Everyone gets a report. Your score, what we checked and what to fix.
- Shortlisted builders see open roles and apply only to the ones they choose.
- Companies see your report only if you apply to them.
- Working right now? Your employer is never told.

### 08 — Fair play

- Copied or shared code means you are out.
- Someone else taking your Test or walkthrough means you are out.
- One account per person. Duplicates are removed.
- Our decision on scores is final. You can ask for a re-check within 48 hours of results.
- Still unsure about something? Write to us. We reply within a day. contactus@acciojob.com

### 09 — Referral programme T&C

#### 1. Programme period

- 9 Nov 2026 to 13 Dec 2026, 11:59 PM IST. Only referrals made during this period count.

#### 2. How points work

- New sign-up — 10 points: a person who has never signed up on the AccioJob Placement Portal before, joins using your referral link, verifies their phone number with an OTP and completes onboarding.
- Old user — 1 point: a person who already has an account and registers for India AI Open using your referral link.
- Each referral counts once. If the same person signs up again with a different email or phone number, it will not be counted.

#### 3. Leaderboard prizes

- Based on final rank. Prizes are given based on the leaderboard rank when the programme ends.
- Top 3 need minimum points. If you don’t reach a prize’s minimum, you get an Amazon voucher instead: ₹5,000 for 1st, ₹2,500 for 2nd and ₹1,500 for 3rd.
- Tied on points? The person who reached that score first ranks higher.

| Rank | Prize | Minimum points |
|---|---|---:|
| 1st | MacBook Neo | 20,000 |
| 2nd | Ray-Ban Meta Smart Glasses | 10,000 |
| 3rd | Fitness Tracker Band | 5,000 |
| 4th–10th | ₹1,000 Amazon voucher | — |
| 11th–25th | ₹500 Amazon voucher | — |
| 26th–50th | 6-Month Job Prep Pass | — |

#### 4. Milestone rewards

- Based on total successful referrals when the programme ends.
- One milestone voucher per person — the one that matches your total. Someone with 45 referrals gets ₹350 only, not ₹100 + ₹350.
- Only new sign-ups count as referrals for milestones.
- Leaderboard winners can also get one, in addition to their leaderboard prize.

| Total successful referrals | Reward |
|---|---|
| 10–29 | ₹100 Amazon voucher |
| 30–59 | ₹350 Amazon voucher |
| 60 or more | ₹750 Amazon voucher |

#### 5. Checking referrals

- Pending for up to 7 days before a new referral’s points are added.
- Not counted if a referral shares a phone number, email or device with the person who referred them, or with another referral.
- We check every claim. AccioJob verifies all leaderboard positions and milestone claims before giving out any prize.

#### 6. Fair play

- Fake accounts, self-referrals or bots — or any other unfair method — can lead to points being removed or disqualification. AccioJob’s decision is final.

#### 7. Prize delivery

- Winners announced by 31 Jan 2027 and contacted on their registered email and phone number.
- Delivered within 90 days of the announcement.
- No cash exchange. Product models and colours depend on availability.
- Respond within 7 days of being contacted, or the prize may be cancelled.

#### 8. Changes to the programme

- AccioJob may change, pause or end the programme or these terms at any time.

## References

- Problem statement: https://placement.acciojob.com/aiopen/
- Dataset: https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip
