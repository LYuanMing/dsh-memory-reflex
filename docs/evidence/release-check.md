# Release check

- result: **BLOCKED**
- generatedAt: 2026-11-28T12:44:38.250Z

| check | result | detail |
|---|---|---|
| documents | pass | 7 verified |
| tests | pass | {"tests":166,"pass":166,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=0.18 decisions=4 (requires >=14 days) |
| human-review | **block** | no labelSource=human_review score found (external_llm_review does not count) |
| coverage-quality | **block** | status=pending labelSource=unknown samples=0 disagreementsReviewed=0 (requires reviewed human assessment of >=10 mode disagreements) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
