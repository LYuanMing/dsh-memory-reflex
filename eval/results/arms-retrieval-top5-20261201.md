# Real Retrieval A-F Arm Comparison

> Each arm uses the same real OpenViking 0.5.3 candidate pool per task; the pool is not seeded with expected facts. Offline selection-level comparison; labels are v2 machine/assistant labels, not Task Success.

| arm | decision | expected-fact | task injection precision | fact precision | fact recall | injection rate | false inject | abstain | facts | tokens |
|---|---|---|---|---|---|---|---|---|---|---|
| A_none | 0.59 | 0.59 | null | null | 0 | 0 | 0 | 1 | 0 | 0 |
| B_native_top1 | 0.44 | 0.14 | 0.4176 | 0.0879 | 0.1951 | 0.91 | 53 | 0.1017 | 91 | 16104 |
| C_native_top3 | 0.44 | 0.17 | 0.4176 | 0.041 | 0.2683 | 0.91 | 53 | 0.1017 | 268 | 46206 |
| D_indiscriminate | 0.41 | 0.12 | 0.41 | 0.0003 | 0.2927 | 1 | 59 | 0 | 35215 | 3328805 |
| E_reflex | 0.73 | 0.67 | 1 | 0.5714 | 0.1951 | 0.14 | 0 | 1 | 14 | 1251 |
| F_reflex_no_gap | 0.44 | 0.14 | 0.4176 | 0.0879 | 0.1951 | 0.91 | 53 | 0.1017 | 91 | 15816 |
| G_seed4 | 0.73 | 0.67 | 1 | 0.5714 | 0.1951 | 0.14 | 0 | 1 | 14 | 1251 |
| H_no_rent | 0.73 | 0.66 | 1 | 0.5 | 0.1707 | 0.14 | 0 | 1 | 14 | 1295 |
