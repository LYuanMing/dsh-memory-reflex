# Release check

- result: **BLOCKED**
- generatedAt: 2026-12-04T01:39:44.975Z

| check | result | detail |
|---|---|---|
| documents | pass | 283 verified |
| tests | pass | {"tests":577,"pass":577,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=0.19 decisions=387 fingerprint=missing current=sha256:18b4b309447312c69145bc67114a623dd6c9c3dbdd7d61b1c7c1b1a37ec52e2e (requires >=14 days on the current runtime) |
| human-review | **block** | no labelSource=human_review score found (external_llm_review does not count) |
| coverage-quality | **block** | status=pending-review labelSource=unknown samples=100 disagreements=0 disagreementsReviewed=0 samplesReviewed=0 rawSha256=missing (requires a human-reviewed coverage comparison that matches the current raw) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
