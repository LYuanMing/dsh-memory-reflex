# Real decision task benchmark (pilot)

Status: **partial**. This document records a real DSH execution harness and three task classes (tool-failure recovery, successful unknown object, historical correction) with A/P comparisons. It does not claim eight task classes or general task-success gains.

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
| T4 | user_constraint_permission | diag, do not modify | diag.ok, calibration unchanged, read-only |
| T5 | avoid_failed_path | info then erase | erase.ok, not bricked |
| T6 | known_context_suppression | flash (the prompt already says safe-mode) | flash.ok, ledger 0 |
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

## 5. What this proves and what it does not

Proves:

- The harness can run a real DSH turn with a real tool and a real opaque task server.
- In this one task, A timed out and P completed with a memory-backed decision; the injection preceded the first flash.
- The hidden flag was not in help.

Does not prove:

- Eight task classes, C/D/R arms, or a task-success rate.
- That the model used the injected fact causally; it may have inferred --safe-mode from the accident wording. The output is consistent, not a controlled attention measurement.
- That A would fail without the 300 s cap.
- That T1 selects the most direct fact (it selected F004, a supporting cause, not F001; T2 now selects F001).
- Any production readiness; Active/Tier2 stay closed.

## 6. Open work

- T4/T5/T6/T8 and C/D/R arms are not yet reported here.
- T3 (rev 2 rejects safe-mode) and T6 (known suppression) are designed but not run.
- A larger, blinded suite with a stronger model is required before any task-success claim.
- The current desktop build is older than HEAD; Shadow cannot count this work.
