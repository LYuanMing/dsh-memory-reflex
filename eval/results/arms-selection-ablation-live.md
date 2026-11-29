# Real Retrieval A-F Arm Comparison

> Each arm uses the same real OpenViking 0.5.3 candidate pool per task; the pool is not seeded with expected facts. Offline selection-level comparison; labels are v2 machine/assistant labels, not Task Success.

| arm | decision | expected-fact | task injection precision | fact precision | fact recall | injection rate | false inject | abstain | facts | tokens |
|---|---|---|---|---|---|---|---|---|---|---|
| A_none | 0.59 | 0.59 | null | null | 0 | 0 | 0 | 1 | 0 | 0 |
| B_native_top1 | 0.44 | 0.18 | 0.4194 | 0.1398 | 0.3171 | 0.93 | 54 | 0.0847 | 93 | 12876 |
| C_native_top3 | 0.44 | 0.21 | 0.4194 | 0.0582 | 0.3902 | 0.93 | 54 | 0.0847 | 275 | 44289 |
| D_indiscriminate | 0.41 | 0.17 | 0.41 | 0.0003 | 0.4146 | 1 | 59 | 0 | 51767 | 4806778 |
| E_reflex | 0.77 | 0.7 | 1 | 0.5789 | 0.2683 | 0.18 | 0 | 1 | 19 | 1706 |
| F_reflex_no_gap | 0.44 | 0.16 | 0.4194 | 0.117 | 0.2683 | 0.93 | 54 | 0.0847 | 94 | 12831 |
| G_seed4 | 0.76 | 0.75 | 1 | 0.5333 | 0.3902 | 0.17 | 0 | 1 | 30 | 2392 |
| H_no_rent | 0.77 | 0.7 | 1 | 0.5789 | 0.2683 | 0.18 | 0 | 1 | 19 | 1706 |
| E_no_grounding | 0.67 | 0.55 | 0.625 | 0.25 | 0.1951 | 0.32 | 12 | 0.7966 | 32 | 2497 |
| E_no_relevance | 0.79 | 0.7 | 1 | 0.5238 | 0.2683 | 0.2 | 0 | 1 | 21 | 2313 |
| E_no_gap_conf | 0.77 | 0.7 | 1 | 0.5789 | 0.2683 | 0.18 | 0 | 1 | 19 | 1706 |
| E_no_dedupe | 0.77 | 0.7 | 1 | 0.5789 | 0.2683 | 0.18 | 0 | 1 | 19 | 1706 |
| E_seed4_no_dedupe | 0.76 | 0.75 | 1 | 0.5333 | 0.3902 | 0.17 | 0 | 1 | 30 | 2392 |
| E_blocking0 | 0.77 | 0.7 | 1 | 0.5789 | 0.2683 | 0.18 | 0 | 1 | 19 | 1706 |
| E_evidence0 | 0.77 | 0.7 | 1 | 0.5789 | 0.2683 | 0.18 | 0 | 1 | 19 | 1706 |
| E_uniqueness0 | 0.77 | 0.7 | 1 | 0.5789 | 0.2683 | 0.18 | 0 | 1 | 19 | 1706 |
| E_gap0 | 0.77 | 0.7 | 1 | 0.5789 | 0.2683 | 0.18 | 0 | 1 | 19 | 1706 |
| E_weights_half | 0.77 | 0.7 | 1 | 0.5789 | 0.2683 | 0.18 | 0 | 1 | 19 | 1706 |
