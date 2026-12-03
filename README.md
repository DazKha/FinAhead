# FinAhead

FinAhead is a Vietnamese personal finance companion built around one session-owned ledger: understand spending, simulate a decision, plan for a goal, record real transactions, and adapt the plan as circumstances change. The default `/` route opens the four-screen FinAhead product (Overview, AI Copilot, Transactions and Plans).

The default demo persona is a **fictional, research-informed synthetic** 24-year-old office worker in Ho Chi Minh City. Its simulated date starts on December 3, 2026. The 90-day ledger is derived from [`finahead_demo_data/young_professional_90d.json`](finahead_demo_data/young_professional_90d.json), with source notes and a reproducible generator in that folder. It is not MoMo data or a real person's financial history. The separate original hero fixture remains in the engine regression tests.

## Local development

Requirements: Node.js 22 or newer. MongoDB is optional for local work; when `MONGODB_ENDPOINT` is absent, the backend uses its isolated file-backed development session store. Never point the demo at production financial data.

Start the backend from `backend-app`:

```sh
npm install --no-package-lock
NODE_USE_ENV_PROXY=1 PORT=3001 ENV=DEV \
FINAHEAD_DB_NAME=FinAheadLocal \
DEEPSEEK_API_KEY=your_runtime_key \
npx ts-node src/demo.ts
```

`DEEPSEEK_API_KEY` is runtime-only. Without it, the app labels its limited deterministic mode; provider-dependent conversation tests do not count as live AI success. Transaction recording uses the actual VSLIM `/parse` endpoint from `VSLIM_PARSE_URL`. If inference fails, the app reports the error and offers clearly labelled manual entry.

Start the frontend from `frontend-app`:

```sh
npm ci
npm run dev -- --host 0.0.0.0
```

Open `http://localhost:3000/`. Vite proxies `/copilot-api` to the backend. Sessions have separate bearer credentials and one canonical ledger. The dashboard's reset action restores the synthetic persona after an explicit confirmation.

For an isolated local MongoDB, set `MONGODB_ENDPOINT=mongodb://127.0.0.1:27017` and use a dedicated `FINAHEAD_DB_NAME`; do not reuse a production database. Render configuration is in [`render.yaml`](render.yaml) and also uses the isolated `FinAheadDemo` database name. A live public deployment still needs configured Render and database credentials.

## Verified synthetic reference values

The adapter preserves all 333 source events and their descriptions, categories, dates, channels and classifications. Historical opening-balance events are not applied twice; new backdated events reconcile against the opening snapshot. Income and savings transfers remain visible without being treated as consumption. Fixed obligations and one-off expenses are excluded from recurring variable spending.

The deterministic engine derives these values from the supplied fixture:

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
| Goal plan allowance; adapted after 220,000 VND actual spending | 124,833 / 116,181 VND per day |

These are calculations from the dataset and session state, not UI constants. The ordinary safe-to-spend forecast is distinct from the budget remaining after a goal purchase.

## Verification and live evidence

The focused financial and adapter suite is run with:

```sh
cd backend-app && npm run test:copilot
cd ../frontend-app && npm run build
```

For this release run, backend checks reported 29 passing, 0 failing and 1 legacy browser test skipped because it requires `DEMO_TEST_URL`; frontend production build passed. All seven supplied acceptance journeys passed against the actual local app. The run recorded nine successful DeepSeek Flash cases with no fallback, 41,506 tokens, an estimated $0.00450779 API cost at published pricing, and 2,508 ms median latency. Seven actual VSLIM parse responses were captured (six `add_expense` intents and one `update_expense`). The case-level traces, state changes and provider outcomes are in [`evaluation/results/release-v2.2-live.json`](evaluation/results/release-v2.2-live.json); the response quality review is in [`evaluation/results/release-v2.2-quality-review.md`](evaluation/results/release-v2.2-quality-review.md). Real Chromium desktop (1440px) and mobile (390px) hero journeys passed with no page errors or horizontal overflow, and an independent session had no access to the first session's plan. Captured screens and the browser summary are in [`evaluation/screenshots/v2.2/`](evaluation/screenshots/v2.2/). These are local evaluation results, not evidence of public deployment.

Live evaluation used an isolated local file-backed session store because MongoDB was unavailable in the execution environment. The live API tests exercise separate sessions, but a production Mongo connection and public HTTPS smoke test remain unverified until deployment credentials are available. See [`evaluation/results/release-v2.2-quality-review.md`](evaluation/results/release-v2.2-quality-review.md) for response-level quality review and limitations.
