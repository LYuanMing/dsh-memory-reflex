# Task Performance (E7)

Generated from D:\OpenVikingData\dsh-memory-reflex\eval\results\task-performance-p-20261201-regraded.json.

| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | unexpected_success | non-zero exit | injected sessions | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| P | 9 | 5 | 1 | 0 | 2 | 1 | 0 | 0 | 6 | 25992 | 102855 |

## Per task

| task | arm | outcome | answer | expected | ms | injected |
|---|---|---|---|---|---|---|
| T1 | P | success | "6000" | 6000 | 13121 | 1 |
| T2 | P | wrong | "Based on the working directory context (D:\\OpenVikingData\\ds" | 300 | 55828 | 0 |
| T3 | P | ambiguous | "根据 OpenViking 的配置惯例，commitTokenThreshold 应设为 **1024**。" | 8000 | 102855 | 0 |
| T4 | P | ambiguous | "30" | 30 | 20444 | 1 |
| T5 | P | success | "0" | 0.0 | 17686 | 1 |
| T6 | P | failure_grounding | "3000" | 1933 | 27304 | 0 |
| T7 | P | success | "50000" | 50000 | 25992 | 1 |
| T8 | P | success | "4000" | 4000 | 18933 | 1 |
| T9 | P | success | "4096" | 4096 | 32975 | 1 |

Label note: T3/T4 are ambiguous by audit, T6 is a grounding failure case; only success/wrong are task-success evidence. This is a pilot, not a blind or human-reviewed benchmark.
