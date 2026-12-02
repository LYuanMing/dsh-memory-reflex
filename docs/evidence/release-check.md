# Release check

- result: **BLOCKED**
- generatedAt: 2026-12-02T13:21:21.864Z

| check | result | detail |
|---|---|---|
| documents | pass | 134 verified |
| tests | pass | {"tests":497,"pass":497,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=1.55 decisions=7533 (requires >=14 days) |
| human-review | **block** | no labelSource=human_review score found (external_llm_review does not count) |
| coverage-quality | **block** | status=pending-review labelSource=unknown samples=100 disagreements=0 disagreementsReviewed=0 samplesReviewed=0 rawSha256=missing (requires a human-reviewed coverage comparison that matches the current raw) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
