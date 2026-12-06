# Release check

- result: **BLOCKED**
- generatedAt: 2026-12-06T05:53:11.607Z

| check | result | detail |
|---|---|---|
| documents | pass | 324 verified |
| tests | pass | {"tests":723,"pass":723,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=0.01 decisions=92 fingerprint=sha256:66988c516ec8ab9542d20ea15296588566e94fbada3267acd4c6e92f17ffcb66 current=sha256:5f87e44c65a9a6d147f983169e5688a3fd6a3b54429b0eb1caa38db415f630a0 (requires >=14 days on the current runtime) |
| human-review | pass | labelSource=human_review reviewer=LYM reviewed=20 missing=0 malformed=0 |
| coverage-quality | pass | status=reviewed labelSource=human_review samples=100 disagreements=0 disagreementsReviewed=0 samplesReviewed=35 rawSha256=2ca692a3b795f0d43084bc6c10d7116ae45e903f2bb560edb9687f12a5cd347e (requires a human-reviewed coverage comparison that matches the current raw) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
