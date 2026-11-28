# Real Retrieval A-F Arm Comparison

> Each arm uses the same real OpenViking 0.5.3 candidate pool per task; the pool is not seeded with expected facts. Offline selection-level comparison; labels are v2 machine/assistant labels, not Task Success.

| arm | decision | expected-fact | task injection precision | fact precision | fact recall | injection rate | false inject | abstain | facts | tokens |
|---|---|---|---|---|---|---|---|---|---|---|
| A_none | 0.59 | 0.59 | null | null | 0 | 0 | 0 | 1 | 0 | 0 |
| B_native_top1 | 0.43 | 0.18 | 0.413 | 0.1413 | 0.3171 | 0.92 | 54 | 0.0847 | 92 | 15551 |
| C_native_top3 | 0.43 | 0.21 | 0.413 | 0.0604 | 0.3902 | 0.92 | 54 | 0.0847 | 265 | 43083 |
| D_indiscriminate | 0.41 | 0.17 | 0.41 | 0.0004 | 0.4146 | 1 | 59 | 0 | 38761 | 3254571 |
| E_reflex | 0.76 | 0.7 | 1 | 0.6111 | 0.2683 | 0.17 | 0 | 1 | 18 | 1539 |
| F_reflex_no_gap | 0.43 | 0.16 | 0.413 | 0.1183 | 0.2683 | 0.92 | 54 | 0.0847 | 93 | 15444 |
| G_seed4 | 0.75 | 0.75 | 1 | 0.5517 | 0.3902 | 0.16 | 0 | 1 | 29 | 2225 |
| H_no_rent | 0.76 | 0.7 | 1 | 0.6111 | 0.2683 | 0.17 | 0 | 1 | 18 | 1539 |
