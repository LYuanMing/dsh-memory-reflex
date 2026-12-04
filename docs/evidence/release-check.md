# Release check

- result: **BLOCKED**
- generatedAt: 2026-12-04T06:27:46.464Z

| check | result | detail |
|---|---|---|
| documents | pass | 290 verified |
| tests | pass | {"tests":602,"pass":602,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=0 decisions=4 fingerprint=sha256:66988c516ec8ab9542d20ea15296588566e94fbada3267acd4c6e92f17ffcb66 current=sha256:66988c516ec8ab9542d20ea15296588566e94fbada3267acd4c6e92f17ffcb66 (requires >=14 days on the current runtime) |
| human-review | **block** | no labelSource=human_review score found (external_llm_review does not count) |
| coverage-quality | **block** | status=pending-review labelSource=human_review samples=100 disagreements=0 disagreementsReviewed=0 samplesReviewed=12 rawSha256=2ca692a3b795f0d43084bc6c10d7116ae45e903f2bb560edb9687f12a5cd347e (requires a human-reviewed coverage comparison that matches the current raw) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
