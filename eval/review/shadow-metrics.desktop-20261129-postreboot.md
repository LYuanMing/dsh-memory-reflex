# Shadow metrics

- generatedAt: 2026-11-29T12:30:55.446Z
- window: 0.05 days, 341 decisions, 2 session(s)
- first/last: 2026-11-29T11:12:31.032Z / 2026-11-29T12:30:52.164Z

| stimulus | needs admitted | needs injected | on-time rate |
|---|---|---|---|
| user-message | 0 | 0 | n/a |
| tool-result | 4 | 0 | n/a |
| tool-start | 0 | 0 | n/a |
| unknown | 0 | 0 | n/a |

- tool-triggered recall rate: 0 (0/4), never-available 0
- long user messages (>800 chars) among admissions: 0/0 (share n/a; question chars p50/p95 n/a/n/a)
- OTR (window 2 steps): 0 (injected 0 of 4 admitted; never-available 0)
- candidate OTR (recall layer only): 1 (4 of 4 admitted saw candidates within the window)
- answered by a decision (inject or coverage-backed abstain): 1 (4/4)
- latency p50/p95: 217 / 1769.5 ms over 12 recalls
- committed: 0 injections, 0 tokens, rent estimate 0
- abstain reasons: {"no_candidates":1116,"gap_not_covered":49}
