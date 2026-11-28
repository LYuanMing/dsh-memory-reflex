# Real Retrieval + Selection Evaluation

> Real OpenViking 0.5.3 read-only find with inline content; candidate pool is what retrieval returned, not expected facts. Labels come from the v2 dataset; not Task Success.

| metric | value |
|---|---|
| tasks | 100 (41 positive / 59 negative) |
| retrieval recall (expected fact in returned topics) | 0.439 |
| decision accuracy | 0.76 |
| expected-fact accuracy | 0.7 |
| injection precision | 0.9474 |
| abstain accuracy | 0.9831 |
| query mode | build |
| avg topics / candidates | 4.97 / 387.8 |
| empty retrievals / errors | 0 / 0 |
| injected tokens | 2196 |
| outcomes | {"false_injection":1,"correct_abstention":58,"retrieval_miss":23,"correct_injection":12,"partial_selection":6} |
| failure kinds | {"false_injection":1,"retrieval_miss":23,"partial_selection":6} |
