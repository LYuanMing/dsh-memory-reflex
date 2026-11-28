# Real Retrieval + Selection Evaluation

> Real OpenViking 0.5.3 read-only find with inline content; candidate pool is what retrieval returned, not expected facts. Labels come from the v2 dataset; not Task Success.

| metric | value |
|---|---|
| tasks | 100 (41 positive / 59 negative) |
| retrieval recall (expected fact in returned topics) | 0.6829 |
| decision accuracy | 0.89 |
| expected-fact accuracy | 0.81 |
| injection precision | 1 |
| abstain accuracy | 1 |
| query mode | build |
| avg topics / candidates | 7.95 / 572.87 |
| empty retrievals / errors | 0 / 0 |
| injected tokens | 3416 |
| outcomes | {"correct_abstention":59,"retrieval_miss":13,"correct_injection":22,"partial_selection":6} |
| failure kinds | {"retrieval_miss":13,"partial_selection":6} |
