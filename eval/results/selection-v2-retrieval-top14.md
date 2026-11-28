# Real Retrieval + Selection Evaluation

> Real OpenViking 0.5.3 read-only find with inline content; candidate pool is what retrieval returned, not expected facts. Labels come from the v2 dataset; not Task Success.

| metric | value |
|---|---|
| tasks | 100 (41 positive / 59 negative) |
| retrieval recall (expected fact in returned topics) | 0.9024 |
| decision accuracy | 0.93 |
| expected-fact accuracy | 0.85 |
| injection precision | 0.925 |
| abstain accuracy | 0.9492 |
| query mode | build |
| avg topics / candidates | 13.71 / 829.63 |
| empty retrievals / errors | 0 / 0 |
| injected tokens | 4896 |
| outcomes | {"false_injection":3,"correct_abstention":56,"retrieval_miss":4,"correct_injection":29,"partial_selection":8} |
| failure kinds | {"false_injection":3,"retrieval_miss":4,"partial_selection":8} |
