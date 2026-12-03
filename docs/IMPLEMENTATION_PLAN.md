# Implementation plan
Baseline c0f24bc603f1d04d110ecc397b2cd03976d2bac0 on main. Competition branch competition/momo-2026.

1. Model a fixed-date synthetic household with an opening balance, dated salary, outstanding bill and categorized ledger. Treat the balance as inclusive of historical transactions.
2. Test a pure integer-VND engine for historical comparison, daily liquidity before salary, purchase scenarios and plan progress.
3. Mount a session-owned MongoDB document per household. Hash bearer tokens and use revision checks for concurrent changes. Keep legacy collections inaccessible on the public demo origin.
4. Use DeepSeek Flash to select read-only tools. Extract purchase amounts independently from user text and render financial evidence from tool results.
5. Add a mobile React journey and serve the build from Express on a single demo origin. Verify builds, financial tests and the journey with MongoDB.

## Run and release
Use Node 22.16 or later. In frontend-app run `npm ci && VITE_DEMO=true npm run build`. In backend-app install with `yarn install --frozen-lockfile`, build with `npm run build`, then run `node dist/src/demo.js`. Supply MONGODB_ENDPOINT and DEEPSEEK_API_KEY in the service environment. Use a Mongo account restricted to the synthetic demo collection with index creation privileges. The public entry point serves the frontend and demo API from the same origin. The Render blueprint builds and runs this entry point. A Render service and its secrets must be provisioned to publish a stable URL.

The synthetic clock starts on 3 December 2026. The MVP models one upcoming paycheck and one outstanding bill. Paying the bill moves it into actual spending and removes it from scheduled outflows. New discretionary entries consume the active plan. Replacing a plan resets its tracking window after explicit confirmation. Sessions expire after 24 hours. Limits apply per Express client IP per process. A proxy shared by several visitors can cause them to share a limit.

For integrated local development use Vite on port 5173 and the original Express service on port 8000. Open /copilot from the calendar. Configure LLM_PARSE_URL for legacy chat. The legacy expense ledger and demo ledger use separate collections. Run `npm run test:copilot` in backend-app. Set DEMO_TEST_URL to the test demo origin to include HTTP journey checks.
