# Cognitive Need benchmark (strict)

- Cases 64, points 72; labelSource=assistant_curated; rubric=cognitive-need-v2.
- Admission: precision 1.0000, recall 1.0000, accuracy 1.0000; detection recall 1.0000.
- Duplicate failures: first admitted 8/8, second suppressed 8/8.

| Class | cases | correct | expected | admitted | dup suppressed |
|---|---:|---:|---:|---:|---:|
| tool_failure_recovery | 8 | 8 | 8 | 8 | 0 |
| successful_unknown_object | 8 | 8 | 8 | 8 | 0 |
| success_conflicts_history | 8 | 8 | 8 | 8 | 0 |
| constraint_before_action | 8 | 8 | 8 | 8 | 0 |
| active_counterevidence | 8 | 8 | 8 | 8 | 0 |
| known_or_ordinary_success | 8 | 8 | 0 | 0 | 0 |
| existing_candidates_duplicate | 8 | 8 | 8 | 8 | 8 |
| unrelated_new_question | 8 | 8 | 0 | 0 | 0 |

Detection/admission are not retrieval: no backend was queried.
