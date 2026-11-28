# Real Runtime Trace Selection (real-runtime-trace-pilot-v1)

> Five real runtime sessions recorded from DSH headless runs on 2026-11-27/28. Observed decisions are runtime observations, not independent gold labels; selection output is compared to what the plugin actually did. TRACE-003 did not log its 64 candidate fact ids; TRACE-004 carries its exact 64-id pool; TRACE-005 is a real active injection with the exact 57-id pool and persisted seq=23.

| 指标 | 值 |
|---|---|
| tasks | 5 |
| sessions | 5 |
| observed inject / abstain | 2 / 3 |
| decision agreement | 0.8 |
| fact agreement | 0.8 |
| mismatches | 1 |

> 这是与运行时记录的漂移比较，不是准确率或 Task Success。
