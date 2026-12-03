# Initial findings

P0: VSLIM predicted add_expense with date, description and amount slots for the hypothetical shoe purchase. The legacy chat controller executes complete frames; downstream mutation has not been tested, so an actual mutation is unconfirmed. Route hypothetical utterances to a read-only simulation boundary and test with synthetic database state.

P0: The existing financial engine and demo lack the requested separate stress forecast, essential floor, goal-linked plan, conversation persistence and clock advancement. The requested three-run hero journey cannot currently complete. These are implementation gaps found by code inspection, not completed browser tests.

The incomplete utterance “Hôm nay mình đi ăn” was predicted as add_expense and stat_expense rather than the labelled add_expense alone. Clarification and downstream behavior remain untested.
