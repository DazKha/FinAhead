# FinAhead

FinAhead is a Vietnamese personal finance companion built around one session-owned ledger: understand spending, simulate a decision, plan for a goal, record real transactions, and adapt the plan as circumstances change. The default `/` route opens the four-screen product: Overview, AI Copilot, Transactions and Plans.

The default persona is a **fictional, research-informed synthetic** 24-year-old early-career office worker in Ho Chi Minh City. Its simulated date starts on December 3, 2026. The 90-day ledger comes from [`finahead_demo_data/young_professional_90d.json`](finahead_demo_data/young_professional_90d.json); the dataset README documents its assumptions and [`generate_dataset.py`](finahead_demo_data/generate_dataset.py) reproduces it. The data is not MoMo data or a real person's financial history. The original classic hero fixture remains available for regression tests.

## Product capabilities

The **Overview** combines financial health, baseline and stress safe-to-spend, payday forecast, obligations, historical insights, and the active goal. **AI Copilot** uses live DeepSeek Flash tool calls for financial questions, dated purchase simulations, alternatives, goal plans, and plan status. Every financial amount on result cards comes from deterministic engine output; the agent does not execute payments.

The **VSLIM Transaction Assistant** is available beside the transaction history. It sends natural-language commands to the actual VSLIM `/parse` endpoint and supports `add_expense`, `update_expense`, `delete_expense`, `search_expense`, and `stat_expense`. It supports multiple expenses in one utterance, supported mixed add/search/stat operations, missing-slot clarification, and ambiguity selection. Deletes require a separate confirmation. VSLIM predictions and measured latency are shown only in the optional technical details panel. Transaction responses use deterministic Vietnamese templates; DeepSeek is not used for routine transaction NLU or response generation.

Both assistants use the same session-owned ledger and persisted financial state, while keeping their conversation histories separate. VSLIM mutations update balance, forecasts, analytics, and goal adaptation. Search and statistics are read-only. Hypothetical purchases are redirected to Financial Copilot. If VSLIM is unavailable, FinAhead reports the failure and offers manual entry without recording a predicted transaction. Demo reset requires confirmation and restores the selected synthetic fixture, clearing both assistants, pending requests, plans, scenarios, and synthetic clock advancement.

## Verified synthetic reference values

The adapter preserves all 333 source events, descriptions, categories, dates, payment channels, and classifications. Opening-balance history is not deducted twice; new backdated expenses reconcile against the opening snapshot. Income and savings transfers remain visible without being counted as consumption. Fixed obligations and one-off expenses are excluded from recurring variable spending.

| Measure | Verified result |
| --- | ---: |
| Opening wallet balance | 3,397,000 VND |
| Next salary | 11,000,000 VND on 2026-12-15 |
| Spending days | 12 |
| Outstanding obligations | 599,000 VND |
| Protected reserve / essential floor | 500,000 / 65,000 VND per day |
| Baseline / stress daily variable spending | 147,557 / 158,000 VND |
| Baseline / stress safe-to-spend | 527,316 / 402,000 VND |
| December month-to-date expenses; largest category | 2,370,000 VND; Nhà ở at 2,100,000 VND |
| 800,000 VND purchase baseline / stress minimum | 227,316 / 102,000 VND |
| Goal plan allowance; after 220,000 VND actual spend and one day | 124,833 / 116,181 VND per day |

The deterministic financial engine derives these results from the fixtures and session state; they are not UI constants. Ordinary safe-to-spend is distinct from discretionary money remaining after an active goal.

## Local development

Requirements: Node.js 22 or newer. MongoDB is optional for local development. When `MONGODB_ENDPOINT` is absent, the backend uses its isolated file-backed development session store. Never point a demo or test session at production financial data.

Start the backend from `backend-app`:

```sh
npm install --no-package-lock
PORT=3001 ENV=DEV \
FINAHEAD_DB_NAME=FinAheadLocal \
DEEPSEEK_API_KEY=your_runtime_key \
npx ts-node src/demo.ts
```

`DEEPSEEK_API_KEY` is runtime-only. Without it, FinAhead labels the limited deterministic mode; those responses do not count as live DeepSeek success. Transaction recording uses `VSLIM_PARSE_URL`, defaulting to the deployed VSLIM `/parse` endpoint. If inference fails, the app reports the error and provides a clearly labelled manual alternative. `NODE_USE_ENV_PROXY=1` may be needed in environments that expose outbound HTTP only through their configured proxy.

Start the frontend from `frontend-app`:

```sh
npm ci
npm run dev -- --host 0.0.0.0
```

Open `http://localhost:3000/`. Vite proxies `/copilot-api` to the backend. For an isolated local MongoDB, set `MONGODB_ENDPOINT=mongodb://127.0.0.1:27017` and use a dedicated `FINAHEAD_DB_NAME`, such as `FinAheadLocal`. The final VSLIM/API and browser runs used the isolated databases `FinAheadResearchV23` and `FinAheadResearchV23Release` with separate session tokens. Do not use `FinAheadDemo` or any production financial database for test data.

## Verification and live evidence

Run frontend production build and backend regression tests:

```sh
cd frontend-app && npm ci && npm run build
cd ../backend-app && npm run test:copilot
```

To include the live classic-fixture hero integration in `test:copilot`, start the backend with an isolated MongoDB database and runtime DeepSeek credentials, then run:

```sh
DEMO_TEST_URL=http://127.0.0.1:3001/copilot-api npm run test:copilot
```

**Release verification on 2026-12-03:** backend regression suite passed **37/37** with no skips after the live integration was pointed at isolated local MongoDB; frontend production build passed. The seven supplied V2.2 journeys passed **7/7** (11 evaluated cases). DeepSeek Flash made 9 successful calls with no fallback, using 43,598 tokens at an estimated $0.00536774 and 2,296 ms median latency. The run captured 7 actual VSLIM parse responses: six `add_expense` and one `update_expense` prediction. A VSLIM outage probe returned an explicit recoverable error with the ledger unchanged; the no-key DeepSeek probe used its labelled degraded path. Raw task, mutation, tool, provider, and cost evidence is in [`evaluation/results/release-v2.2-live.json`](evaluation/results/release-v2.2-live.json). The prior run is preserved in [`evaluation/results/release-v2.2-live-before-v23-rerun.json`](evaluation/results/release-v2.2-live-before-v23-rerun.json).

The final V2.3 Chromium run passed **18 assertions** on desktop and at a 390px mobile viewport. It verified the default persona, purchase simulation and plan, confirmed 220,000 VND VSLIM actuals, DeepSeek reading the updated 3,177,000 VND balance from the same ledger, the 116,181 VND/day 11-day adaptation, search, category and all-category monthly statistics, reload persistence, independent-session isolation, reset, and no mobile horizontal overflow. Generic VSLIM monthly statistics matched the 2,370,000 VND fixture total across five categories. Its trace summary includes three successful DeepSeek Flash calls with no fallback (4,266, 9,504, and 4,673 tokens; latency 2,382, 4,693, and 1,713 ms) and four VSLIM calls. The latest VSLIM API rerun recorded 15 passes, zero failures, one explicitly skipped DeepSeek-only shared-ledger case on a VSLIM-only server, and 11 actual VSLIM predictions; the full live DeepSeek shared-ledger assertion passed in Chromium. A forced VSLIM outage test also returned the recovery card, persisted the conversation, and left the ledger unchanged. The mixed add-and-search UI was separately verified in Chromium with separate operation cards and a measured 1,320 ms VSLIM inference. See [`evaluation/results/v23-vslim-rerun.json`](evaluation/results/v23-vslim-rerun.json), [`evaluation/results/v23-vslim-ui-mixed.json`](evaluation/results/v23-vslim-ui-mixed.json), [`evaluation/results/v23-vslim-outage.json`](evaluation/results/v23-vslim-outage.json), and [`evaluation/screenshots/v2.3/browser-v23-summary.json`](evaluation/screenshots/v2.3/browser-v23-summary.json).

Selected real browser captures are in [`evaluation/screenshots/v2.3/`](evaluation/screenshots/v2.3/): overview, purchase simulation, shared-ledger Copilot answer, active/adapted plan, VSLIM mixed-intent result, transaction history, search, statistics, reload, reset, and the 390px assistant. The VSLIM live rerun used `FinAheadResearchV23`; the final hero browser run used `FinAheadResearchV23Release`. Both were separate local MongoDB databases marked isolated by the health endpoint. These are local Chromium results, not evidence of a public deployment.

## Deployment and known limitations

[`render.yaml`](render.yaml) targets `competition/momo-2026`, builds the research dataset with the repository, and keeps `MONGODB_ENDPOINT` and `DEEPSEEK_API_KEY` as runtime-only settings. Its configured database name is `FinAheadDemo`. Health checks ping MongoDB and report provider configuration separately. The live storage check verified Mongo connectivity and isolation (HTTP 200), invalid/expired session rejection (401), stale revision rejection (409), and an `expires_1` TTL index physically removing an expired document. Evidence: [`evaluation/results/v23-storage-live.json`](evaluation/results/v23-storage-live.json).

Public Render deployment and an HTTPS smoke test remain **blocked** because deployment/database credentials are not available in this environment. Do not treat the local browser run as public production verification. VSLIM's intent quality depends on the deployed model; unknown, ambiguous, and unsupported commands are clarified or rejected without mutation. No real payments are performed.

## Technology and contribution disclosure

The application uses React, TypeScript, Vite, Express, MongoDB's Node driver, Luxon, and the existing VSLIM PhoBERT multi-intent classifier. DeepSeek Flash provides the Financial Copilot; VSLIM handles transaction language understanding; the deterministic TypeScript engine owns arithmetic and mutations. The research-informed synthetic dataset and adapter, session-owned financial engine, goal simulation/adaptation flow, conversational transaction experience, regression/live evaluation work, and release assets are FinAhead competition contributions. Existing assets are disclosed in [`docs/PREEXISTING_ASSETS.md`](docs/PREEXISTING_ASSETS.md). ChatGPT and Codex assisted with implementation, code review, and test execution; provider calls and test results described above came from the actual configured DeepSeek and VSLIM services.
