# Decision diagnostics

These suites are **not** part of `eval/decision-suite/suite.json` and are not held-out acceptance data.

- `t7-timeout-only.json`: T7 with `requireSafeMode:false`, so the default-timeout correction can be observed without the unstated safe-mode prerequisite. T7 itself remains the official confounded negative.

Run with:

```powershell
$env:DECISION_SUITE='eval/decision-suite/diagnostics/t7-timeout-only.json'
$env:DECISION_TASKS='T11'
$env:DECISION_ARMS='P'
node eval/run-decision-benchmark.mjs
```
