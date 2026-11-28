# Shadow metrics

- generatedAt: 2026-11-28T14:35:19.598Z
- window: 0.02 days, 228 decisions, 5 session(s)
- first/last: 2026-11-28T14:04:31.502Z / 2026-11-28T14:35:17.431Z

| stimulus | needs admitted | needs injected | on-time rate |
|---|---|---|---|
| user-message | 0 | 0 | n/a |
| tool-result | 20 | 0 | n/a |
| tool-start | 0 | 0 | n/a |
| unknown | 0 | 0 | n/a |

- tool-triggered recall rate: 0 (0/20), never-available 4
- OTR (window 2 steps): 0 (injected 0 of 20 admitted; never-available 4)
- candidate OTR (recall layer only): 0.7 (14 of 20 admitted saw candidates within the window)
- answered by a decision (inject or coverage-backed abstain): 0.8 (16/20)
- latency p50/p95: 164 / 374 ms over 291 recalls
- committed: 0 injections, 0 tokens, rent estimate 0
- abstain reasons: {"gap_not_covered":625,"no_candidates":173}
