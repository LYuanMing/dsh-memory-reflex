# Arm Comparison (real snapshot)

> Offline selection-level comparison; not Task Success and not human-labelled.

| arm | decision | expected-fact | fact precision | fact recall | injection rate | tokens |
|---|---|---|---|---|---|---|
| A_none | 0.2 | 0.2 | null | 0 | 0 | 0 |
| B_native_top1 | 0.84 | 0.66 | 0.6795 | 0.6625 | 0.78 | 10989 |
| C_native_top3 | 0.84 | 0.78 | 0.3736 | 0.8125 | 0.78 | 24543 |
| D_indiscriminate | 0.8 | 0.8 | 0.0385 | 1 | 1 | 202534 |
| E_reflex | 0.91 | 0.84 | 0.9014 | 0.8 | 0.71 | 9874 |
| F_reflex_no_gap | 0.84 | 0.77 | 0.8205 | 0.8 | 0.78 | 11164 |
| G_seed4 | 0.89 | 0.89 | 0.7188 | 0.8625 | 0.69 | 13760 |
| H_no_rent | 0.91 | 0.84 | 0.9014 | 0.8 | 0.71 | 9874 |
