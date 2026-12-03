# Initial findings

P0: VSLIM predicted add_expense with date, description and amount slots for the hypothetical shoe purchase. The legacy chat controller executes complete frames; downstream mutation has not been tested, so an actual mutation is unconfirmed. Route hypothetical utterances to a read-only simulation boundary and test with synthetic database state.

P0: The existing financial engine and demo lack the requested separate stress forecast, essential floor, goal-linked plan, conversation persistence and clock advancement. The requested three-run hero journey cannot currently complete. These are implementation gaps found by code inspection, not completed browser tests.

The incomplete utterance “Hôm nay mình đi ăn” was predicted as add_expense and stat_expense rather than the labelled add_expense alone. Clarification and downstream behavior remain untested.

P0 financial calculation: analyze counts day zero through payday inclusive as spending before income. The 12-day fixture is charged 13 times. The returned limit omits expected baseline variable spending and is a different quantity from safe-to-spend. The product is not ready for submission.

P0 routing: in a real browser the shoe question returned only a baseline forecast, omitting the purchase. The API does not expose whether DeepSeek selected forecast or a fallback was used. There is no timing parameter or conversation state. Further trace instrumentation and regression checks are needed before identifying a narrower cause.
