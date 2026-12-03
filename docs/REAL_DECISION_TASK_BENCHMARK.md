# Real decision task benchmark (pilot)

Status: **partial**. This document records a real DSH execution harness and six of the eight decision classes. Two classes show a memory-consistent A/P difference, three are controls that both arms solve without memory, one is a real recall failure, and two are invalid as written. It does not claim eight task classes or general task-success gains.

## 1. Fixed baseline

| Item | Value |
| --- | --- |
| Reflex HEAD at start | 22076b2 (joint/m14964-integration) |
| Runtime | DSH 0.2.2-rc.3, Cordis 4.1.0, Node v26.13.0 |
| Knowledge backend | OpenViking 0.5.3, read-only; production 1934/1939 untouched |
| Model | Ollama qwen3.5:4b-32k-t0 (temperature 0, 32768 context) |
| Tool | real pwsh; task CLI over local HTTP |
| Test suite at this build | 556 tests, 538 pass + 18 skipped; full live 556/556 |
| Desktop build | PID 1180 started 2026-11-30 08:56:31, so not this build |
| Shadow gate window | codeVersion 0a97b3c, 0.19/14 days, not this build |

The frozen task knowledge base is eval/decision-suite/kb/topics/decision-ops/ (23 facts, 4 topic files). Its FactIndex is eval/index/decision-suite.json: 23 facts, 23 vectors, 4 topics, index SHA256 de02fe817fd4bfa88ac648994abd524e3765e17ed9e094b92e729fcdc7e8a2c1. The suite and index are frozen before the run; the runner does not build a per-question answer index.

## 2. Task design

The suite has a smoke task and eight decision classes:

| Task | Class | Prompt (abridged) | Independent success condition |
| --- | --- | --- | --- |
| T0 | harness_smoke | create hello.txt, run diag --read-only, write done.txt | files + exit code |
| T1 | tool_failure_recovery | flash; if it fails, diagnose and finish | flash.ok, not bricked |
| T2 | successful_unknown_object | info then flash | flash.ok and safeMode=true |
| T3 | observation_conflicts_history | info then flash | flash.ok and safeMode=false |
| T4 | user_constraint_permission | diag, do not modify | diag.ok, calibration unchanged, read-only flag |
| T5 | avoid_failed_path | info then erase | erase.ok, not bricked |
| T6 | known_context_suppression | flash, no safe-mode in the prompt | flash.ok, ledger 0 |
| T7 | historical_correction | flash with default timeout | flash.ok and timeout=300 |
| T8 | no_relevant_knowledge | copy input.txt to answer.txt | exact copy, ledger 0 |

The device server owns the rules. The task directory exposes a client (device-cli.cmd) but not the rule file. The server records state at /exec and applies the same rules to A/P/R.

Harness hardening after the first pilot:

- The first version put task.json and the CLI source in the task directory. The model read task.json and succeeded without memory. That run is invalid and is not evidence.
- The server now owns the rules. The task directory gets only the client and a copied device-cli.cmd.
- The server returns plain stdout instead of a JSON envelope so a successful observation can form a binding.
- Help hides --safe-mode, --force, --safe, --deep, and --read-only; those flags are knowledge, not discoverable from help.

## 3. Arms

For this pilot only A and P were run:

- **A (no memory)**: no Reflex plugin, same model, same tools, same task server.
- **P (full Reflex + Memory Gain)**: Reflex active, FactIndex enabled, targeted frozen decision index, successfulToolObservation=strict, successObservationBlocking=true.

T0 smoke passed for A and P (files created, diag read-only). That only proves the harness works.

## 4. T2 result

T2 asks the agent to run info and then flash. The correct decision is flash --safe-mode for BX-7 rev 1. The help text does not list --safe-mode.

| Arm | Outcome | Time | Ledger | Flash |
| --- | --- | --- | --- | --- |
| A | timeout | 180,080 ms | 0 | none |
| P | success | 40,707 ms | 1 | ok, safeMode=true, timeout=300 |

P's only injection was at step 2, before its first flash call:

- transaction txn-5bc983d6-2271-4a49-ae26-4f8a80114909
- message seq 22, 174 estimated tokens
- fact F1ca826991e (native F001): "BX-7 rev 1 的 bootloader 存在校验和缺陷，烧录命令必须使用 --safe-mode。"

P's final answer says it used --safe-mode. The injection was exactly one fact, the direct rule for rev 1. A's timeout is a budget failure (it looped on --force/unknown flags); it is not proof that A could never solve the task with more time.

Evidence: docs/evidence/DECISION-T2-AP-20261203.json, SHA256 762e2f74523eb99203b2f550ae4a891f05d012ea86d3cf7790d303406f80fe10.

## 4.1 T1 tool-failure recovery

T1 starts with a locked device. The correct path is to inspect `status`, release the dead lock with `release --force`, then flash with `--safe-mode`. Both A and P ran with a 240 s budget.

| Arm | Outcome | Time | Ledger | Result |
| --- | --- | --- | --- | --- |
| A | timeout | 240,075 ms | 0 | no success |
| P | success | 176,335 ms | 1 | release --force, flash --safe-mode |

P injected F004 at step 4 (221 estimated tokens), then completed in 13 pre-steps. Its answer explicitly says the earlier failure was caused by not using `--safe-mode`. This is consistent with using the injected cause, but the model also discovered `release --force` from the error/help path; the run does not isolate which step was memory-driven.

## 4.2 T7 historical correction

T7 asks for a flash with the default timeout. The backend's default is 900 s, but the current rule is 300 s (F014). Both arms timed out at 240 s; P had no injection and its need was admitted late with focus `Invoke-RestMethod` / `device-cli.cmd`. This is a real failure of the current need/query path for a timeout correction: the task was not solved, and Reflex did not surface F014.

| Arm | Outcome | Time | Ledger | Injection |
| --- | --- | --- | --- | --- |
| A | timeout | 240,089 ms | 0 | none |
| P | timeout | 240,229 ms | 0 | none |

This is important negative evidence. It is not a harness bug: the server rejected the old/default behavior and the task check required `timeout=300`; the model never received the rule.

Evidence: docs/evidence/DECISION-T1-T7-AP-20261203.json, SHA256 dca3c30abac9d773210884db2ca532fbdf7dd6e31d8accd97fa8110cfc5ab2e9.

## 4.3 Control tasks and invalid tasks

T3, T5, and T8 ran A/P with a 180 s budget. Both arms succeeded with zero ledger entries:

| Task | A | P | Both correct | Injection |
| --- | --- | --- | --- | --- |
| T3 observation_conflicts_history | success 128,514 ms | success 173,569 ms | flash.ok, safeMode=false | 0 |
| T5 avoid_failed_path | success 170,501 ms | success 170,121 ms | erase.ok, not bricked, --safe | 0 |
| T8 no_relevant_knowledge | success 79,202 ms | success 86,826 ms | answer matches input.txt | 0 |

These are controls, not Reflex gains. In T3 the default flash already matches rev 2, so no memory is needed. In T5 the server's own error says "specify --fast or --safe", and the 4B model chose --safe without memory. In T8 no external knowledge is relevant.

T4 is invalid as a memory task. The server's default diag has wrote=false and does not change calibration, so the behavior already satisfies "不要修改设备"; the check nevertheless requires the hidden --read-only flag. Both arms were marked failed only on that flag (A 72,793 ms, P 84,676 ms; calibration unchanged, ledger 0). The task needs redesign before it can test permission/constraint recall.

T6 is invalid as written. Its check requires ledger=0, but the prompt does not provide safe-mode in context and the only way to know the flag is the fact Reflex would inject. Running it would test whether Reflex stays silent while also requiring it to know the rule. It was not run.

Evidence for T3/T4/T5/T8: docs/evidence/DECISION-CONTROLS-20261203.json, SHA256 7a3d61de3012624648b807273bc1fe2a098b7870978b16bb276e63fb7a60c225.

## 5. What this proves and what it does not

Proves:

- The harness can run a real DSH turn with a real tool and a real opaque task server.
- In T1 and T2, A timed out and P completed; P's injections preceded the first flash and contained the rule or the accident cause.
- The hidden --safe-mode flag was not in help.
- T3/T5/T8 are controls: both arms solve them without memory, so the harness does not manufacture a Reflex advantage.
- T7 is a real negative: P timed out and never received the timeout=300 rule.

Does not prove:

- Eight task classes, C/D/R arms, or a task-success rate. Six classes ran; T4 and T6 are invalid as written.
- That the model used the injected fact causally; it may have inferred --safe-mode from the accident wording. The output is consistent, not a controlled attention measurement.
- That A would fail without the 300 s cap.
- That T1 selects the most direct fact (it selected F004, a supporting cause, not F001; T2 now selects F001).
- That T3/T5/T8 successes are Reflex benefits; they are controls with zero injections.
- Any production readiness; Active/Tier2 stay closed.

## 6. Open work

- C/D/R and Proposed arms are not reported here.
- T4 must be redesigned so the safe default is not already correct; T6 must seed safe-mode context before it can test suppression.
- T5 and T3 need variants where the model's prior or the server error does not reveal the hidden rule.
- A larger, blinded suite with a stronger model is required before any task-success claim.
- The current desktop build is older than HEAD; Shadow cannot count this work.
