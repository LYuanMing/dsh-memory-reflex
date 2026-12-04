# Release check

- result: **BLOCKED**
- generatedAt: 2026-12-04T09:06:03.015Z

| check | result | detail |
|---|---|---|
| documents | pass | 290 verified |
| tests | pass | {"tests":605,"pass":605,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=0.01 decisions=92 fingerprint=sha256:66988c516ec8ab9542d20ea15296588566e94fbada3267acd4c6e92f17ffcb66 current=sha256:66988c516ec8ab9542d20ea15296588566e94fbada3267acd4c6e92f17ffcb66 (requires >=14 days on the current runtime) |
| human-review | **block** | no labelSource=human_review score found (external_llm_review does not count) |
| coverage-quality | pass | status=reviewed labelSource=human_review samples=100 disagreements=0 disagreementsReviewed=0 samplesReviewed=35 rawSha256=2ca692a3b795f0d43084bc6c10d7116ae45e903f2bb560edb9687f12a5cd347e (requires a human-reviewed coverage comparison that matches the current raw) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
