# DSH real request observation

- Generated: 2026-12-05T15:00:02.347Z
- DSH CLI: `D:/DSHarness/resources/runtime/cli/bin/dsh.cmd`
- Local provider ports: OpenViking mock 62751, LLM mock 62752

## first-user-turn

Prompt: `fixture 设备的 commitTokenThreshold 是多少？`
Session: `session-5729d6af-6d4e-45c6-a7bb-b709ffdc1d47`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 4 | 0 | 0 |
| 2 | title | 2 | 0 | 0 |


## resume-same-session

Prompt: `再确认一次：fixture 设备的 commitTokenThreshold 是多少？`
Session: `session-5729d6af-6d4e-45c6-a7bb-b709ffdc1d47`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 6 | 0 | 0 |


## new-session-same-question

Prompt: `fixture 设备的 commitTokenThreshold 是多少？`
Session: `session-a6449db6-ade1-44f2-a783-5cec949d1991`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 4 | 0 | 0 |
| 2 | title | 2 | 0 | 0 |


## tool-error-next-step

Prompt: `触发工具错误：请读取 fixture 的缺失文件，然后说明失败原因。`
Session: `session-df942e48-57b4-437c-b074-d2305c0e4a72`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 4 | 0 | 0 |
| 2 | title | 2 | 0 | 0 |
| 3 | main | 6 | 0 | 0 |


## unrelated-new-session

Prompt: `记录：这是一条测试笔记。`
Session: `session-930d21a5-9161-4a50-b816-909f6b6a70f0`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 4 | 0 | 0 |
| 2 | title | 2 | 0 | 0 |

