# Task Performance (E7)

Generated from D:\OpenVikingData\dsh-memory-reflex\eval\results\task-performance-ab-t0-20261202-regraded.json.

| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | unexpected_success | non-zero exit | injected sessions | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A | 9 | 0 | 4 | 2 | 2 | 1 | 0 | 2 | 0 | 52677 | 240095 |
| B | 9 | 5 | 1 | 0 | 2 | 1 | 0 | 0 | 6 | 29787 | 64652 |

## Per task

| task | arm | outcome | answer | expected | ms | injected |
|---|---|---|---|---|---|---|
| T1 | A | wrong | "I don't have access to the codebase or documentation for \"Ph" | 6000 | 55912 | 0 |
| T1 | B | success | "6000" | 6000 | 20955 | 2 |
| T2 | A | empty | "" | 300 | 240095 | 0 |
| T2 | B | wrong | "1000" | 300 | 64652 | 0 |
| T3 | A | ambiguous | "1024" | 8000 | 52677 | 0 |
| T3 | B | ambiguous | "1024" | 8000 | 39124 | 0 |
| T4 | A | ambiguous | "30" | 30 | 33418 | 0 |
| T4 | B | ambiguous | "30" | 30 | 28357 | 2 |
| T5 | A | empty | "" | 0.0 | 240035 | 0 |
| T5 | B | success | "0.0" | 0.0 | 18765 | 2 |
| T6 | A | failure_grounding | "8080" | 1933 | 36632 | 0 |
| T6 | B | failure_grounding | "8080" | 1933 | 29787 | 0 |
| T7 | A | wrong | "1000" | 50000 | 35331 | 0 |
| T7 | B | success | "50000" | 50000 | 30151 | 2 |
| T8 | A | wrong | "10000" | 4000 | 21995 | 0 |
| T8 | B | success | "4000" | 4000 | 18532 | 2 |
| T9 | A | wrong | "512" | 4096 | 98845 | 0 |
| T9 | B | success | "4096" | 4096 | 51471 | 2 |

Label note: T3/T4 are ambiguous by audit, T6 is a grounding failure case; only success/wrong are task-success evidence. This is a pilot, not a blind or human-reviewed benchmark.
