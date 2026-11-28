# 24-session mechanism arms

Same 24 sessions; counterfactual replay; no model and no injection.

| arm | definition | admitted | inject | tokens | R13 | R5 | p50/p95 ms |
|---|---|---:|---:|---:|---:|---:|---|
| A | no DecisionFrame, arrival order (64 cap) | 29 | 0 | 0 | 5 | 18 | 117/138 |
| B | fact ranking, no DecisionFrame | 29 | 1 | 52 | 5 | 18 | 109/136 |
| C | DecisionFrame, arrival order (64 cap) | 28 | 0 | 0 | 1 | 20 | 115/142 |
| D | DecisionFrame + Provisional Recall | 28 | 0 | 0 | 1 | 20 | 114/144 |
| F | DecisionFrame + ranking + provisional | 28 | 1 | 52 | 1 | 20 | 109/138 |
| F-NO-FRAME | F minus DecisionFrame | 29 | 1 | 52 | 5 | 18 | 110/137 |
| F-NO-RANK | F minus fact ranking | 28 | 0 | 0 | 1 | 20 | 111/140 |
| F-NO-PROVISIONAL | F minus provisional | 28 | 1 | 52 | 1 | 20 | 108/139 |

Provisional hits: A=0, B=0, C=0, D=0, F=0, F-NO-FRAME=0, F-NO-RANK=0, F-NO-PROVISIONAL=0.
Tier2 is disabled in every arm: this replay has no model endpoint and does not call one.
