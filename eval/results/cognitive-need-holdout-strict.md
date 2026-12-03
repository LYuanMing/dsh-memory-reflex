# Cognitive Need benchmark (strict)

- Cases 32, points 36; labelSource=assistant_curated; rubric=cognitive-need-v2.
- Admission: precision 0.9600, recall 1.0000, accuracy 0.9722; detection recall 1.0000.
- Duplicate failures: first admitted 4/4, second suppressed 4/4.

| Class | cases | correct | expected | admitted | dup suppressed |
|---|---:|---:|---:|---:|---:|
| tool_failure_recovery | 4 | 4 | 4 | 4 | 0 |
| successful_unknown_object | 4 | 4 | 4 | 4 | 0 |
| success_conflicts_history | 4 | 4 | 4 | 4 | 0 |
| constraint_before_action | 4 | 4 | 4 | 4 | 0 |
| active_counterevidence | 4 | 4 | 4 | 4 | 0 |
| known_or_ordinary_success | 4 | 4 | 0 | 0 | 0 |
| existing_candidates_duplicate | 4 | 4 | 4 | 4 | 4 |
| unrelated_new_question | 4 | 3 | 0 | 1 | 0 |

Detection/admission are not retrieval: no backend was queried.
