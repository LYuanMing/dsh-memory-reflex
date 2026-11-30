# Selection Evaluation (verified-anchored-v2)

> 20 rows are the user's 2026-11-28 human review. 40 positives are assistant-curated from anchored source facts (entity, attribute, answer span checked). 20 hard negatives and 20 unknown controls have no human label. This is an offline necessity benchmark, not Task Success and not a real Agent execution-trace dataset.

| 指标 | 值 |
|---|---|
| tasks | 100 (41 positive / 59 negative) |
| decision accuracy | 1 |
| expected-fact accuracy | 1 |
| injection precision | 1 |
| abstain accuracy | 1 |
| injected tokens | 5111 |
| failures | 0 |
| outcomes | {"correct_abstention":59,"correct_injection":41} |
