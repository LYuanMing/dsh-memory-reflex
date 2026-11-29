# Release check

- result: **BLOCKED**
- generatedAt: 2026-11-29T10:12:47.210Z

| check | result | detail |
|---|---|---|
| documents | pass | 19 verified |
| tests | pass | {"tests":314,"pass":314,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=0.14 decisions=1133 (requires >=14 days) |
| human-review | **block** | no labelSource=human_review score found (external_llm_review does not count) |
| coverage-quality | **block** | status=pending-review labelSource=unknown samples=0 disagreements=0 disagreementsReviewed=0 samplesReviewed=0 (requires a human-reviewed coverage comparison) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
