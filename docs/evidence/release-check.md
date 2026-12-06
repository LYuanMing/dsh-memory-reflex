# Release check

- result: **BLOCKED**
- generatedAt: 2026-12-06T17:57:09.703Z

| check | result | detail |
|---|---|---|
| documents | pass | 331 verified |
| tests | pass | {"tests":723,"pass":723,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=0.01 decisions=92 fingerprint=sha256:66988c516ec8ab9542d20ea15296588566e94fbada3267acd4c6e92f17ffcb66 current=sha256:d0c4893f719c66e5f5e7bf09d2c4933b19911b397e894a3d25d25ff4a7e3113d (requires >=14 days on the current runtime) |
| human-review | pass | labelSource=human_review reviewer=LYM reviewed=20 missing=0 malformed=0 |
| coverage-quality | pass | status=reviewed labelSource=human_review samples=100 disagreements=0 disagreementsReviewed=0 samplesReviewed=35 rawSha256=2ca692a3b795f0d43084bc6c10d7116ae45e903f2bb560edb9687f12a5cd347e (requires a human-reviewed coverage comparison that matches the current raw) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
