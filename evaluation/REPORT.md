# Preliminary live evaluation

This is an incomplete smoke evaluation, not the requested full evaluation. Source baseline is FinAhead commit 8dfc3b9, whose tree matches VSLIM competition commit 6b777a4.

On this run the deployed VSLIM endpoint returned HTTP 200 on 10/10 hand-selected cases. Intent exact match was 8/10 using set equality, including the hypothetical case labelled none. These labels are preliminary and do not include slot annotations. Latencies include network time, with 10 samples p50 460.5 ms and p95 610 ms using nearest-rank p95. The first case was preceded by a smoke call, so cold-start latency is not measured.

A direct DeepSeek smoke request using the configured model returned HTTP 200 with 11 prompt and 2 completion tokens. This was a provider connectivity check and did not exercise the production financial agent. Cost remains unverified.

Three deterministic financial unit tests passed. The MongoDB integration test was skipped because no test server was supplied. These results do not establish correctness for the requested hero fixture. The browser journey, production agent evaluation, downstream CRUD execution, benchmark, judge, screenshots, total cost, and public deployment checks remain unexecuted. No Atlas database was accessed.

Reproduce the 10 model calls from the repository root using Node 22 or later and environment variables LLM_PARSE_URL and HTTPS_PROXY when needed: `node --use-env-proxy evaluation/smoke.cjs`. Results overwrite vslim_live.jsonl. Do not supply production database credentials.
