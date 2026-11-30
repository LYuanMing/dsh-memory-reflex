# Shadow metrics

- generatedAt: 2026-11-30T21:28:07.308Z
- window: 1.43 days, 6652 decisions, 27 session(s)
- first/last: 2026-11-29T11:12:31.032Z / 2026-11-30T21:28:03.407Z

| stimulus | needs admitted | needs injected | on-time rate |
|---|---|---|---|
| user-message | 22 | 0 | n/a |
| tool-result | 18 | 0 | n/a |
| tool-start | 0 | 0 | n/a |
| unknown | 0 | 0 | n/a |

- tool-triggered recall rate: 0 (0/18), never-available 1
- long user messages (>800 chars) among admissions: 6/22 (share 0.2727; question chars p50/p95 39/81)
- OTR (window 2 steps): 0 (injected 0 of 40 admitted; never-available 37)
- candidate OTR (recall layer only): 0.875 (35 of 40 admitted saw candidates within the window)
- answered by a decision (inject or coverage-backed abstain): 0.875 (35/40)
- latency p50/p95: 181 / 753.2 ms over 102 recalls
- committed: 0 injections, 0 tokens, rent estimate 0
- abstain reasons: {"no_candidates":18901,"gap_not_covered":6895}
