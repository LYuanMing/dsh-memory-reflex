# J2 zero-call attribution

Run from the Reflex repository root:

- `node docs/joint/j2/attribution/build_attribution.mjs`
- `node docs/joint/j2/attribution/replay_zero_call.mjs`
- `node docs/joint/j2/attribution/prepare_next_pilot.mjs`
- `node docs/joint/j2/attribution/test_proxy_budget_entry.mjs`
- `node docs/joint/j2/j2-budget.selftest.mjs`

These scripts read existing T3-C/D traces and the frozen fact index. They make no external model call. The proxy test uses a local fake SSE upstream.

The five required results are in the parent directory. `J2_T3R1_ORACLE.json` and `J2_BUDGET_ENTRY_TEST.json` are supporting zero-call checks. Historical ledgers are not rewritten. T3-R1 is a new task version; the original T3 remains frozen.
