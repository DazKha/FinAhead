# Preliminary live evaluation

This is an incomplete smoke evaluation, not the requested full evaluation. Source baseline is FinAhead commit 8dfc3b9, whose tree matches VSLIM competition commit 6b777a4.

On this run the deployed VSLIM endpoint returned HTTP 200 on 10/10 hand-selected cases. Intent exact match was 8/10 using set equality, including the hypothetical case labelled none. These labels are preliminary and do not include slot annotations. Latencies include network time, with 10 samples p50 460.5 ms and p95 610 ms using nearest-rank p95. The first case was preceded by a smoke call, so cold-start latency is not measured.

A direct DeepSeek smoke request using the configured model returned HTTP 200 with 11 prompt and 2 completion tokens. This was a provider connectivity check and did not exercise the production financial agent. Cost remains unverified.

Three deterministic financial unit tests passed. The MongoDB integration test was skipped because no test server was supplied. These results do not establish correctness for the requested hero fixture. The browser journey, production agent evaluation, downstream CRUD execution, benchmark, judge, screenshots, total cost, and public deployment checks remain unexecuted. No Atlas database was accessed.

Reproduce the 10 model calls from the repository root using Node 22 or later and environment variables LLM_PARSE_URL and HTTPS_PROXY when needed: `node --use-env-proxy evaluation/smoke.cjs`. Results overwrite vslim_live.jsonl. Do not supply production database credentials.

## Additional local run

The existing integration suite passed 4/4 including an HTTP journey against an isolated local MongoDB and the configured DeepSeek endpoint. Its product code silently falls back when DeepSeek fails, so this result alone does not establish model availability or count model calls.

A headless Chromium session loaded the default fixture. The exact requested shoe question returned “Số dư thấp nhất dự kiến: -220000 ₫.” This failed the purchase simulation assertion. Screenshots record the dashboard and observed result. The specified fixture was evaluated directly against the engine, not in the browser. With 12 days, 75,000 VND daily and the specified balance, bill and reserve, the current engine reported limit 1,400,000 VND rather than 500,000 VND safe-to-spend, and minimum -75,000 VND after a purchase rather than 0 VND. It charges 13 days of spending before applying salary. Stress forecast, adaptation and three complete journeys were not executed.

Twenty prompts were sent to the actual local production /ask endpoint. The before/after dashboard revisions were unchanged for all 20 requests. Output is in agent_live.jsonl. The product does not expose selected intent, tokens, provider status or true tool traces, and silently falls back, so these requests cannot be counted as confirmed live DeepSeek calls or scored as a complete agent evaluation. It has no conversation context persisted. No reviewer scores or cost estimates were fabricated. DeepSeek usage beyond the earlier 13-token connectivity smoke is unknown.
