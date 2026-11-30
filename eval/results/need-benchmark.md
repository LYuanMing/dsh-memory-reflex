# E1 Need Detection benchmark

- Cases: 100 (50 expected need / 50 expected no-need); 30 real excerpts, 70 scenarios; labelSource=assistant_curated.
- Decision: precision 1.0000, recall 1.0000, F1 1.0000, accuracy 1.0000, specificity 1.0000.
- Positives: kind accuracy 1.0000, gap accuracy 1.0000, over-generation 0/50.

| Class | n | expected admit | admitted | correct |
|---|---:|---:|---:|---:|
| question | 10 | 10 | 10 | 10 |
| constraint | 10 | 10 | 10 | 10 |
| correction | 10 | 10 | 10 | 10 |
| history_reference | 10 | 10 | 10 | 10 |
| format_instruction | 10 | 0 | 0 | 10 |
| acknowledgement | 10 | 0 | 0 | 10 |
| routine_instruction | 10 | 0 | 0 | 10 |
| tool_error | 10 | 10 | 10 | 10 |
| successful_tool | 10 | 0 | 0 | 10 |
| delegated_envelope | 10 | 0 | 0 | 10 |

Not a real-workload prevalence estimate; not Task Success.
