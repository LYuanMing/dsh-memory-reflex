# Context Awareness benchmark (E4)

- Cases: 80, state accuracy: 100.0%, decision accuracy: 100.0%
- KnownSuppressionRate: 100.0% (expected suppress)
- NovelKnowledgeRecall: 100.0%, FalseSuppressionRate: 0.0%

| expected state | total | state correct | decision correct | suppressed |
|---|---|---|---|---|
| fully_known | 10 | 10 | 10 | 10 |
| partially_known | 10 | 10 | 10 | 0 |
| condition_missing | 10 | 10 | 10 | 0 |
| evidence_insufficient | 10 | 10 | 10 | 0 |
| conflicted | 10 | 10 | 10 | 0 |
| outdated | 10 | 10 | 10 | 5 |
| visibility_unknown | 10 | 10 | 10 | 0 |
| unknown | 10 | 10 | 10 | 0 |

Synthetic assistant_curated cases in lexical mode; not human review and not a production benchmark.
