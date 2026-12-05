# Release check

- result: **BLOCKED**
- generatedAt: 2026-12-05T15:43:39.073Z

| check | result | detail |
|---|---|---|
| documents | pass | 309 verified |
| tests | pass | {"tests":678,"pass":678,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=0.01 decisions=92 fingerprint=sha256:66988c516ec8ab9542d20ea15296588566e94fbada3267acd4c6e92f17ffcb66 current=sha256:2b687a70fbc243e52e8d64642813ee3e3c6852fa1d6c907d722175b7f9b2516b (requires >=14 days on the current runtime) |
| human-review | pass | labelSource=human_review reviewer=LYM reviewed=20 missing=0 malformed=0 |
| coverage-quality | pass | status=reviewed labelSource=human_review samples=100 disagreements=0 disagreementsReviewed=0 samplesReviewed=35 rawSha256=2ca692a3b795f0d43084bc6c10d7116ae45e903f2bb560edb9687f12a5cd347e (requires a human-reviewed coverage comparison that matches the current raw) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
