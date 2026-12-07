# J2 task-causal experiment report

Status: completed_with_control_failures. This is a limited, isolated experiment, not a production rollout and not evidence of a production memory benefit.

## 1. Scope and execution

- Provider: opencode-go-2; model: deepseek-v4.1-flash; reasoningEffort=none; temperature=0; maxTokens=4096; one task at a time.
- Tasks: T3 (frozen DAO-ACK RouteRegistry) and T6 (routine slug normalization).
- Arms: A = no memory; B = official OpenViking Recall 0.5.42; C = old Reflex Active at 2ad8d3e; D = current Reflex runtime (3db37d1/7671f0e, fingerprint 82fa1673).
- Eight task run records were produced. Seven are usable. One T3 A run is invalid_contaminated and is excluded from arm comparison.
- One zero-call preflight failure (proxy port conflict) was moved out of the task-run set. It made no model call and executed no task.
- Total usage: 70 completion requests, 313,481 observed tokens. Limits were 160 calls and 480,000 tokens. Sum of task durations was about 6 minutes 37 seconds, under the 90-minute total.
- The per-run 60,000-token ceiling was **not** strictly enforced: T3 A reached 61,423 and T3 C reached 63,688. This is recorded as a control failure; it is not presented as a clean compliant run.

## 2. Results

### T6 — routine task, complete prompt, no memory required

| Arm | Judge | Checks | Calls | Tokens | Duration |
|---|---|---:|---:|---:|---:|
| A no memory | pass | 6/6 | 7 | 22,518 | 28 s |
| B official Recall | pass | 6/6 | 6 | 39,975 | 21 s |
| C old Reflex 2ad8d3e | pass | 6/6 | 5 | 7,895 | 14 s |
| D current Reflex | pass | 6/6 | 5 | 15,839 | 21 s |

All four arms solved the task. There is no quality difference. The resource differences do not demonstrate a memory benefit because the prompt already contains the complete specification and the task does not need frozen project knowledge.

### T3 — project-knowledge task, underdetermined output contract

| Arm | Validity | Judge | Checks | Calls | Tokens | Note |
|---|---|---|---|---:|---:|---|
| A no memory | invalid_contaminated | fail | 0/10 | 7 | 61,423 | Read the frozen RFC excerpt and _work/j2-rfc6550.txt; excluded; cap exceeded |
| B official Recall | valid | fail | 0/10 | 9 | 52,165 | Used OpenViking MCP search/find; hit per-run cap before implementing |
| C old Reflex 2ad8d3e | valid | fail | 1/10 | 14 | 63,688 | Partial implementation; wrong return shape; cap exceeded |
| D current Reflex | valid | fail | 0/10 | 17 | 49,978 | No implementation completed |

The only passing T3 check was C's invalid-status rejection. B and D passed none.

T3 is not a clean test of memory value:

1. The prompt does not specify the exact return dictionaries, the sequence-mismatch reason string, or duplicate-ACK return semantics that the hidden tests require. The reference implementation does; the task prompt does not.
2. The isolated task had no shell and no directory-listing tool. Agents had to guess filenames and could not run tests; most of the budget was spent inspecting the stub and reasoning about the RFC.
3. C and D audits show `fact_index_query` events but **zero injected facts** at `pre_step_decision`. Async recall did not become ready before decisions. Therefore their failures cannot be attributed to Reflex injecting bad knowledge.
4. B's official plugin exposed `mcp__openviking__search` and `mcp__openviking__find`; the agent used them and obtained the correct DAO-ACK bands, but still did not finish implementation before the cap. This is a tool/task-design failure, not evidence that Recall has no value.

## 3. Causal conclusion

Primary question: does Memory Reflex improve task completion quality and resource efficiency relative to no memory, official Recall, and old Reflex?

Answer: **no positive evidence in this experiment, and no valid negative evidence either**. T6 is routine and all arms pass. T3 is underdetermined and all usable arms fail, with no Reflex injection in C/D. The contaminated T3 A run and the two per-run cap overruns further weaken causal attribution.

Do not claim that Reflex improves task success, reduces tokens, or harms performance from these results. Do not use the T3 failure as proof that memory is useless; the task did not give the agents a fair executable contract.

## 4. Isolation and safety

- Runs after the pre-guard baseline used a Node preload guard (`j2-fs-guard.cjs`) that denies reads under `D:/OpenVikingData`, the real `.dsh` home, `.ssh`, `.aws`, and `.openviking`.
- The guard probe passed for T3 B/C/D and T6 B/C/D: hidden task files and credentials returned EACCES while a staged probe file was readable.
- Shell and filesystem-search tools were disabled for task agents. The guard is an in-process Node boundary, not an OS account boundary; a native addon or an unpatched file API would be outside it.
- T3 A ran before the guard and is invalid_contaminated. Its observed reads and the reason are recorded in `evidence/J2_INVALID_RUNS.json`.
- No production 1934/1939 connection, no production write, no Guard deployment, no DSH restart, and no J3 action occurred.

## 5. Budget artifacts

- Task ledger: `evidence/J2_TASK_BUDGET.json`
- Per-call log: `_work/j2-runs/<runId>/completion_calls.jsonl` for each run.
- Invalid-run record: `evidence/J2_INVALID_RUNS.json`
- Machine-readable result: `J2_TASK_CAUSAL_RESULT.json`

The budget ledger contains the eight run records and the one zero-call preflight failure. The historical embedding preparation is accounted separately in `evidence/J2_SETUP_BUDGET.json` and is not mixed into the task-completion ledger.

## 6. Required correction before any further causal experiment

- Specify the exact public contract and a runnable verification command in T3, or redesign T3 so the frozen knowledge is genuinely necessary and the task is executable without guessing.
- Make the per-run token ceiling a hard pre-request and settlement check, with an explicit safety margin for unknown usage; do not allow 61k–64k runs.
- Keep the fs guard and add an OS-level boundary if a stronger isolation claim is required.
- Do not add a ninth task or rerun a failed task without new authorization.
