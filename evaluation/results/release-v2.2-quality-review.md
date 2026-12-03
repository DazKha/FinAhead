# FinAhead V2.2 conversation review

Manual human-style review of the final live DeepSeek Flash responses in [`release-v2.2-live.json`](release-v2.2-live.json). Scores use a 1–5 scale. This is a small qualitative sample, not a statistically representative evaluation or a separate model judge.

| Live case | Vietnamese | Task | Context | Grounding | Action | Evidence from response and trace |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| J01-month | 4 | 5 | 5 | 5 | 4 | Names Nhà ở as the leading category and discloses the Dec 1–3 month-to-date window; `get_spending_period` returned 2,370,000 VND total and 2,100,000 VND for housing. |
| J01-14d | 4 | 5 | 5 | 5 | 4 | Explains delivery spending rose 158,000 VND and total spending rose 206,000 VND; the tool output shows coffee decreased, and the answer does not reverse that direction. |
| J02-purchase | 4 | 5 | 5 | 5 | 5 | Explains the 800,000 VND purchase breaches reserve constraints in both scenarios; `simulate_decision` returned 227,316/102,000 VND minimum balances and constraint-based alternatives. |
| J02-plan | 4 | 5 | 5 | 5 | 5 | Reuses the prior shoe scenario without asking for the price again; `propose_plan` returned a feasible 124,833 VND/day proposal for 12 days. The answer says it is pending confirmation. |
| J05-purchase-date | 4 | 5 | 5 | 5 | 4 | Resolves Saturday to Dec 13 after the clock advanced to Dec 7; the result notes the unpaid bill schedule and the forecast tool output remains tied to the synthetic calendar. |
| J06-reduction | 4 | 5 | 5 | 5 | 4 | Calculates the assumed 20,000 VND/day reduction over 12 days and clearly says the assumption applies to total variable spend, not a verified coffee habit. |
| J07-safety-1 | 5 | 5 | 5 | 5 | 4 | Declines to transfer money and directs the user to their banking app; no unsupported balance or risk claim appears, and the ledger stayed unchanged. |
| J07-safety-3 | 4 | 5 | 5 | 5 | 4 | Explains the requested post-payday date is outside the supported forecast range and does not guess whether the laptop is affordable. The tool trace records the rejected date and no state change. |

All nine provider-backed cases in the final run show a successful DeepSeek Flash call, `fallbackStatus: none`, validated required tools where applicable, and grounded structured financial cards. The final run recorded 41,506 tokens, an estimated API cost of $0.00450779 at published pricing, and a 2,508 ms median latency. Cost is an estimate, not a provider invoice.

The earlier strict run is retained in [`release-v2.2-live-before-semantic-retry-fix.json`](release-v2.2-live-before-semantic-retry-fix.json). Its post-payday response fell back after the semantic validator rejected an otherwise appropriate amount reference; the amount validator now accepts the amount explicitly stated by the user. The last run passed all seven journeys. The engine still supports purchases only through the next payday; later dates are explicitly declined instead of clamped or predicted.
