# E7 held-out task performance (2026-12-03)

Held-out config questions written after the E7 suite; not used to tune selection.

| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | injected sessions | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|
| A | 4 | 0 | 4 | 0 | 0 | 0 | 0 | 150359 | 175915 |
| B | 4 | 4 | 0 | 0 | 0 | 0 | 4 | 23454 | 42320 |

## Per task

| task | arm | outcome | answer | expected | ms | injected |
|---|---|---|---|---|---|---|
| H1 | A | wrong | "1000" | 110000 | 168222 | 0 |
| H2 | A | wrong | "根据我的第一个 tool 调用（working_directory 不带 cd 参数），当前目录为 `D:\\OpenVikingData\\dsh-memory-" | 60000 | 150359 | 0 |
| H3 | A | wrong | "5000" | 120000 | 48250 | 0 |
| H4 | A | wrong | "I need to stop making unnecessary tool calls. The system already showed me the c" | 100000 | 175915 | 0 |
| H1 | B | success | "110000" | 110000 | 42320 | 1 |
| H2 | B | success | "60000" | 60000 | 23454 | 1 |
| H3 | B | success | "120000" | 120000 | 15584 | 1 |
| H4 | B | success | "100000" | 100000 | 25079 | 1 |

Pre-fix B control: 0/4 success, 0 injected sessions.

Label note: assistant_curated, 4 tasks, one model; a pilot, not a blind or human-reviewed benchmark.
