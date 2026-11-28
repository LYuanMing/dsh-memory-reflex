# Real Retrieval + Selection Evaluation

> Real OpenViking 0.5.3 read-only find with inline content; candidate pool is what retrieval returned, not expected facts. Labels come from the v2 dataset; not Task Success.

| metric | value |
|---|---|
| tasks | 100 (41 positive / 59 negative) |
| retrieval recall (expected fact in returned topics) | 0.6585 |
| decision accuracy | 0.86 |
| expected-fact accuracy | 0.78 |
| injection precision | 0.9355 |
| abstain accuracy | 0.9661 |
| query mode | build |
| avg topics / candidates | 7.95 / 567.39 |
| empty retrievals / errors | 0 / 0 |
| injected tokens | 3726 |
| outcomes | {"false_injection":2,"correct_abstention":57,"retrieval_miss":14,"correct_injection":21,"partial_selection":6} |
| failure kinds | {"false_injection":2,"retrieval_miss":14,"partial_selection":6} |
