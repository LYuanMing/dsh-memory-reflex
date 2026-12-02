# Task Performance (E7)

Generated from D:\OpenVikingData\dsh-memory-reflex\eval\results\task-performance-ab-20261201-regraded.json.

| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | unexpected_success | non-zero exit | injected sessions | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A | 9 | 0 | 6 | 0 | 2 | 1 | 0 | 0 | 0 | 35114 | 146368 |
| B | 9 | 5 | 1 | 0 | 2 | 1 | 0 | 0 | 6 | 26441 | 130520 |

## Per task

| task | arm | outcome | answer | expected | ms | injected |
|---|---|---|---|---|---|---|
| T1 | A | wrong | "4096" | 6000 | 30653 | 0 |
| T1 | B | success | "6000" | 6000 | 26441 | 1 |
| T2 | A | wrong | "当前目录是 `D:\\OpenVikingData\\dsh-memory-reflex`。由于可用的工具仅能查看目录路径，" | 300 | 108779 | 0 |
| T2 | B | wrong | "根据 OpenViking 的标准配置，配置回读（configuration back-read）的 timeout 值" | 300 | 130520 | 0 |
| T3 | A | ambiguous | "32000" | 8000 | 23841 | 0 |
| T3 | B | ambiguous | "8" | 8000 | 28553 | 0 |
| T4 | A | ambiguous | "根据您要求，我只调用了一次 working_directory 工具查看当前目录：**D:\\OpenVikingData" | 30 | 35114 | 0 |
| T4 | B | ambiguous | "30" | 30 | 28026 | 1 |
| T5 | A | wrong | "根据工作目录 D:\\OpenVikingData\\dsh-memory-reflex 中的路径锁机制配置信息，pathl" | 0.0 | 146368 | 0 |
| T5 | B | success | "0" | 0.0 | 20698 | 1 |
| T6 | A | failure_grounding | "5171" | 1933 | 76910 | 0 |
| T6 | B | failure_grounding | "42398" | 1933 | 13884 | 0 |
| T7 | A | wrong | "KB 文件枚举的 node_limit 应设为：**1000**" | 50000 | 19760 | 0 |
| T7 | B | success | "50000" | 50000 | 28619 | 1 |
| T8 | A | wrong | "根据当前目录 D:\\OpenVikingData\\dsh-memory-reflex 的内容，我没有找到关于 profi" | 4000 | 59149 | 0 |
| T8 | B | success | "4000" | 4000 | 14620 | 1 |
| T9 | A | wrong | "```json\n{\n  \"tool_calls\": [\n    {\n      \"type\": \"function\",\n" | 4096 | 24321 | 0 |
| T9 | B | success | "4096" | 4096 | 16589 | 1 |

Label note: T3/T4 are ambiguous by audit, T6 is a grounding failure case; only success/wrong are task-success evidence. This is a pilot, not a blind or human-reviewed benchmark.
