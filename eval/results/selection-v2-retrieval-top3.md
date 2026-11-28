# Real Retrieval + Selection Evaluation

> Real OpenViking 0.5.3 read-only find with inline content; candidate pool is what retrieval returned, not expected facts. Labels come from the v2 dataset; not Task Success.

| metric | value |
|---|---|
| tasks | 100 (41 positive / 59 negative) |
| retrieval recall (expected fact in returned topics) | 0.3171 |
| decision accuracy | 0.72 |
| expected-fact accuracy | 0.66 |
| injection precision | 0.9333 |
| abstain accuracy | 0.9831 |
| query mode | build |
| avg topics / candidates | 2.99 / 250.64 |
| empty retrievals / errors | 0 / 0 |
| injected tokens | 1714 |
| outcomes | {"false_injection":1,"correct_abstention":58,"retrieval_miss":28,"correct_injection":8,"partial_selection":5} |
| failure kinds | {"false_injection":1,"retrieval_miss":28,"partial_selection":5} |
