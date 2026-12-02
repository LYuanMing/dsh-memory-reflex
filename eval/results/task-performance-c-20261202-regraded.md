# Task Performance (E7)

Generated from D:\OpenVikingData\dsh-memory-reflex\eval\results\task-performance-c-20261202-regraded.json.

| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | unexpected_success | non-zero exit | injected sessions | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| C | 9 | 0 | 5 | 1 | 2 | 1 | 0 | 1 | 0 | 106164 | 200050 |

## Per task

| task | arm | outcome | answer | expected | ms | injected |
|---|---|---|---|---|---|---|
| T1 | C | wrong | "0" |  | 80882 | 0 |
| T2 | C | wrong | "根据当前检索的 OpenViking 上下文和可用文档，**没有找到关于配置回读（fetch）timeout 值的明确记" |  | 106164 | 0 |
| T3 | C | ambiguous | "10000" |  | 141657 | 0 |
| T4 | C | ambiguous | "30" |  | 144048 | 0 |
| T5 | C | empty | "" |  | 200050 | 0 |
| T6 | C | failure_grounding | "9248" |  | 56179 | 0 |
| T7 | C | wrong | "100" |  | 47229 | 0 |
| T8 | C | wrong | "10000000" |  | 110944 | 0 |
| T9 | C | wrong | "根据当前上下文中的记忆文件和信息，**未能找到 embedding 的 max_input_tokens 具体数值**。" |  | 65243 | 0 |

Label note: T3/T4 are ambiguous by audit, T6 is a grounding failure case; only success/wrong are task-success evidence. This is a pilot, not a blind or human-reviewed benchmark.
