# Shadow metrics

- generatedAt: 2026-11-29T09:25:49.102Z
- window: 0.14 days, 1133 decisions, 6 session(s)
- first/last: 2026-11-29T06:08:45.796Z / 2026-11-29T09:25:46.011Z

| stimulus | needs admitted | needs injected | on-time rate |
|---|---|---|---|
| user-message | 9 | 0 | n/a |
| tool-result | 12 | 0 | n/a |
| tool-start | 0 | 0 | n/a |
| unknown | 0 | 0 | n/a |

- tool-triggered recall rate: 0 (0/12), never-available 0
- long user messages (>800 chars) among admissions: 3/9 (share 0.3333; question chars p50/p95 62/78)
- OTR (window 2 steps): 0 (injected 0 of 21 admitted; never-available 12)
- candidate OTR (recall layer only): 0.9524 (20 of 21 admitted saw candidates within the window)
- answered by a decision (inject or coverage-backed abstain): 1 (21/21)
- latency p50/p95: 207.5 / 494.1 ms over 54 recalls
- committed: 0 injections, 0 tokens, rent estimate 0
- abstain reasons: {"no_candidates":3716,"gap_not_covered":366}
