# DSH real request observation

- Generated: 2026-12-06T04:21:47.979Z
- DSH CLI: `D:/DSHarness/resources/runtime/cli/bin/dsh.cmd`
- Local provider ports: OpenViking mock 56101, LLM mock 56102

## first-user-turn

Prompt: `fixture 设备的 commitTokenThreshold 是多少？`
Session: `session-c2ea965a-55a5-4160-b9c7-a11139c14d56`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 4 | 0 | 0 |
| 2 | title | 2 | 0 | 0 |


## resume-same-session

Prompt: `再确认一次：fixture 设备的 commitTokenThreshold 是多少？`
Session: `session-c2ea965a-55a5-4160-b9c7-a11139c14d56`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 6 | 0 | 0 |


## new-session-same-question

Prompt: `fixture 设备的 commitTokenThreshold 是多少？`
Session: `session-0a268646-ac83-4abb-bb98-0540dae70112`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 4 | 0 | 0 |
| 2 | title | 2 | 0 | 0 |


## tool-error-next-step

Prompt: `触发工具错误：请读取 fixture 的缺失文件，然后说明失败原因。`
Session: `session-2c94222b-9ebc-4bea-977d-3f4c419be17c`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 4 | 0 | 0 |
| 2 | title | 2 | 0 | 0 |
| 3 | main | 6 | 0 | 0 |


## unrelated-new-session

Prompt: `记录：这是一条测试笔记。`
Session: `session-4fe16dc5-4a3c-48b8-ae1f-fa1240fffe50`; exit 0; OpenViking calls 0

| request | kind | messages | memory blocks | unique blocks |
| --- | --- | ---: | ---: | ---: |
| 1 | main | 4 | 0 | 0 |
| 2 | title | 2 | 0 | 0 |

