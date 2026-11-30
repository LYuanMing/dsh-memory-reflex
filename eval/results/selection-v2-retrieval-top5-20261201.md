# Real Retrieval + Selection Evaluation

> Real OpenViking 0.5.3 read-only find with inline content; candidate pool is what retrieval returned, not expected facts. Labels come from the v2 dataset; not Task Success.

| metric | value |
|---|---|
| tasks | 100 (41 positive / 59 negative) |
| retrieval recall (expected fact in returned topics) | 0.2927 |
| decision accuracy | 0.73 |
| expected-fact accuracy | 0.67 |
| injection precision | 1 |
| abstain accuracy | 1 |
| query mode | build |
| avg topics / candidates | 4.97 / 352.15 |
| empty retrievals / errors | 0 / 0 |
| injected tokens | 1563 |
| outcomes | {"correct_abstention":59,"retrieval_miss":29,"correct_injection":8,"partial_selection":4} |
| failure kinds | {"retrieval_miss":29,"partial_selection":4} |
