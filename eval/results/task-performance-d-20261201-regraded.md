# Task Performance (E7)

Generated from D:\OpenVikingData\dsh-memory-reflex\eval\results\task-performance-d-20261201-regraded.json.

| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | unexpected_success | non-zero exit | injected sessions | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| D | 9 | 0 | 6 | 0 | 2 | 1 | 0 | 0 | 7 | 40749 | 57721 |

## Per task

| task | arm | outcome | answer | expected | ms | injected |
|---|---|---|---|---|---|---|
| T1 | D | wrong | "基于提供的记忆摘要，**Phase 4.2** 相关的 `max_tokens` 信息未在召回内容中明确显示。\n\nops" | 6000 | 40749 | 2 |
| T2 | D | wrong | "30" | 300 | 53752 | 2 |
| T3 | D | ambiguous | "10" | 8000 | 16057 | 0 |
| T4 | D | ambiguous | "5" | 30 | 46269 | 1 |
| T5 | D | wrong | "120" | 0.0 | 44675 | 2 |
| T6 | D | failure_grounding | "8080" | 1933 | 39848 | 1 |
| T7 | D | wrong | "1000" | 50000 | 15272 | 0 |
| T8 | D | wrong | "1000" | 4000 | 57721 | 1 |
| T9 | D | wrong | "无" | 4096 | 30112 | 1 |

Label note: T3/T4 are ambiguous by audit, T6 is a grounding failure case; only success/wrong are task-success evidence. This is a pilot, not a blind or human-reviewed benchmark.
