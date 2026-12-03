# Release check

- result: **BLOCKED**
- generatedAt: 2026-12-03T22:12:59.290Z

| check | result | detail |
|---|---|---|
| documents | pass | 268 verified |
| tests | pass | {"tests":567,"pass":567,"fail":0,"skipped":0} |
| gates | pass | G01-G10 pass |
| capabilities | pass | 19/19 full |
| shadow-window | **block** | days=0.19 decisions=387 fingerprint=missing current=sha256:2b6485bf13a56d77d59044af2e139a0eedc9157b88f08a3d31a9eb9b65f31d93 (requires >=14 days on the current runtime) |
| human-review | **block** | no labelSource=human_review score found (external_llm_review does not count) |
| coverage-quality | **block** | status=pending-review labelSource=unknown samples=100 disagreements=0 disagreementsReviewed=0 samplesReviewed=0 rawSha256=missing (requires a human-reviewed coverage comparison that matches the current raw) |

> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。
