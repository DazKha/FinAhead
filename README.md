# FinAhead

FinAhead is a Vietnamese personal finance assistant built around a closed loop: understand current finances, simulate a decision, create a goal plan, record real transactions, and adapt the plan as the ledger changes.

The default `/` route opens the FinAhead experience. Its Overview, AI Copilot, Transactions and Plans screens share one isolated session ledger. The deterministic TypeScript finance engine calculates forecasts and plan results; DeepSeek orchestrates finance tools when `DEEPSEEK_API_KEY` is configured. Actual transaction recording calls VSLIM inference at `VSLIM_PARSE_URL` and writes validated results to that same session ledger.

## Local development

Requirements: Node.js 22 or newer, npm, and Docker for the isolated local MongoDB.

Start a local database in a terminal:

```sh
docker run --rm --name finahead-mongo -p 127.0.0.1:27017:27017 mongo:7.0
```

Start the backend from `backend-app`:

```sh
npm install --no-package-lock
NODE_USE_ENV_PROXY=1 PORT=3001 ENV=DEV \
MONGODB_ENDPOINT=mongodb://127.0.0.1:27017 \
FINAHEAD_DB_NAME=FinAheadLocal \
DEEPSEEK_API_KEY=your_key \
npx ts-node src/demo.ts
```

`DEEPSEEK_API_KEY` is optional for local UI work. Without it, FinAhead clearly labels its limited deterministic routing mode and still shows validated tool results. Transaction entries continue to call the real VSLIM endpoint; if that endpoint is unreachable, the UI reports the failure and offers clearly labelled manual entry.

Start the frontend from `frontend-app`:

```sh
npm ci
npm run dev -- --host 0.0.0.0
```

Open `http://localhost:3000/`. The Vite server proxies `/copilot-api` to the local backend. Sessions use a separate `FinAheadLocal` Mongo database and hashed bearer tokens; no legacy expense API is used by the product screens. The backend has a filesystem session fallback for development when Mongo is not configured.

## Financial demo fixture

Each new isolated session receives a deterministic 90-day history. The engine derives a 2,500,000 VND balance, 800,000 VND upcoming bill, 300,000 VND protected reserve, 12 days to income, 75,000 VND baseline daily spending, 95,000 VND stress spending and 40,000 VND essential daily floor. These values are fixture inputs and engine outputs, not production financial data.

From the dashboard, ask the Copilot about an 800,000 VND weekend shoe purchase, request a plan in the same conversation, confirm the proposal, record two separate natural-language transactions through VSLIM, advance the demo clock, confirm the adapted allowance and reload to check persistence.

## Verification

```sh
cd backend-app && npm run build && node --test test/finance.cjs
cd ../frontend-app && npm run build
```

The financial functions are in `backend-app/src/copilot/engine.ts`; authenticated session APIs and the financial agent are in `backend-app/src/copilot/`.
