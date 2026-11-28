# Real Retrieval + Selection Evaluation

> Real OpenViking 0.5.3 read-only find with inline content; candidate pool is what retrieval returned, not expected facts. Labels come from the v2 dataset; not Task Success.

| metric | value |
|---|---|
| tasks | 100 (41 positive / 59 negative) |
| retrieval recall (expected fact in returned topics) | 0.9024 |
| decision accuracy | 0.96 |
| expected-fact accuracy | 0.88 |
| injection precision | 1 |
| abstain accuracy | 1 |
| query mode | build |
| avg topics / candidates | 13.73 / 824.12 |
| empty retrievals / errors | 0 / 0 |
| injected tokens | 4453 |
| outcomes | {"correct_abstention":59,"retrieval_miss":4,"correct_injection":29,"partial_selection":8} |
| failure kinds | {"retrieval_miss":4,"partial_selection":8} |
