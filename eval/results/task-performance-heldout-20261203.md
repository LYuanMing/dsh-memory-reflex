# E7 held-out task performance (2026-12-03)

Eight held-out config questions written after the E7 suite; not used to tune selection.

| arm | tasks | success | wrong | empty | ambiguous | failure_grounding | injected sessions | p50 ms | p95 ms |
|---|---|---|---|---|---|---|---|---|---|
| A | 8 | 0 | 8 | 0 | 0 | 0 | 0 | 130266 | 175915 |
| B | 8 | 8 | 0 | 0 | 0 | 0 | 8 | 23886 | 42320 |
| C | 8 | 1 | 2 | 5 | 0 | 0 | 0 | 240044 | 240087 |
| D | 8 | 0 | 8 | 0 | 0 | 0 | 8 | 33619 | 70514 |
| P | 8 | 8 | 0 | 0 | 0 | 0 | 8 | 17872 | 43694 |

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
| H5 | A | wrong | "25" | 50000 | 39614 | 0 |
| H5 | B | success | "50000" | 50000 | 30249 | 1 |
| H6 | A | wrong | "我没有找到 recallMaxTokens 的当前生效值。只提供了目录信息，无法获取模型配置参数。建议通过读取配置文件或查看项目文档来获取该数值。" | 6000 | 153057 | 0 |
| H6 | B | success | "6000" | 6000 | 19859 | 1 |
| H7 | A | wrong | "I cannot determine the exact value of recallDedupTurns without accessing the act" | 3 | 130266 | 0 |
| H7 | B | success | "3" | 3 | 25934 | 1 |
| H8 | A | wrong | "D:\\OpenVikingData\\dsh-memory-reflex" | 30000 | 74351 | 0 |
| H8 | B | success | "30000" | 30000 | 23886 | 1 |
| H1 | P | success | "110000" | 110000 | 17872 | 1 |
| H2 | P | success | "60000" | 60000 | 17032 | 1 |
| H3 | P | success | "120000" | 120000 | 23922 | 1 |
| H4 | P | success | "100000" | 100000 | 24327 | 1 |
| H5 | P | success | "50000" | 50000 | 17178 | 1 |
| H6 | P | success | "6000" | 6000 | 17791 | 1 |
| H7 | P | success | "3" | 3 | 19518 | 1 |
| H8 | P | success | "30000" | 30000 | 43694 | 1 |
| H1 | D | wrong | "500" | 110000 | 70514 | 2 |
| H2 | D | wrong | "没有关于 captureTimeoutMs 的当前值信息。" | 60000 | 37976 | 1 |
| H3 | D | wrong | "500" | 120000 | 58586 | 2 |
| H4 | D | wrong | "没有明确的信息说明 captureToolMaxChars 的当前生效值是多少。" | 100000 | 30738 | 1 |
| H5 | D | wrong | "100" | 50000 | 31936 | 1 |
| H6 | D | wrong | "0" | 6000 | 33619 | 1 |
| H7 | D | wrong | "1" | 3 | 24637 | 1 |
| H8 | D | wrong | "10000" | 30000 | 58274 | 1 |
| H1 | C | empty | "" | 110000 | 240056 | 0 |
| H2 | C | wrong | "我无法通过当前工具集查找 captureTimeoutMs 的具体值。这个配置项通常存在于浏览器自动化脚本（如 consult_chatgpt.py）中，但无法" | 60000 | 88550 | 0 |
| H3 | C | empty | "" | 120000 | 240087 | 0 |
| H4 | C | empty | "" | 100000 | 240044 | 0 |
| H5 | C | wrong | "I cannot answer this question based on the available information. The variable \"" | 50000 | 158601 | 0 |
| H6 | C | empty | "" | 6000 | 240051 | 0 |
| H7 | C | success | "3" | 3 | 166301 | 0 |
| H8 | C | empty | "" | 30000 | 240065 | 0 |

Pre-fix B control on H1-H4: 0/4 success, 0 injected sessions.

Label note: assistant_curated, 8 tasks, one model; a pilot, not a blind or human-reviewed benchmark.
