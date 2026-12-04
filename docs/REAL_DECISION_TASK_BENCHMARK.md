# Real decision task benchmark (pilot)

Status: **partial; two repeated positives (T2, T4), still not a Memory Gain-specific benefit**. This is a real DSH execution harness with a frozen task knowledge base and six arms (A/B/C/D/R/P). On T2, repeated three times, P passed 3/3 and D passed 3/3, while A and R timed out 3/3: delivering F001 before the first flash changes the outcome, but D's indiscriminate injection eventually delivers F001 too, and P is only cheaper (one injection, 54–94 s) than D (4–6 injections, 136–159 s). On T4, repeated three times, P and R passed 3/3 while D failed 3/3: P/R inject F009 before the first `diag`, D only after it. This is a **pre-action targeted-delivery** result; P does not beat R and is slower. T1/T7 remain unstable or negative; T7 now has a default-parameter injection pilot but still fails on an unstated safe-mode condition. A diagnostic T11 removes that safe-mode condition and keeps only the 900→300 timeout conflict: P passed 4/4 with one pre-action F014 injection each time, D passed 3/3 after two injections per run, R passed 2/3, and A timed out 3/3 and never tried `--timeout 300`. **Caveat: this is a development suite, not a held-out suite.** Grounding/focus fixes were made after observing T2/T4/T10 failures; the repeats are post-fix and cannot be counted as independent validation. On T11, official B executed flash --timeout 300 but timed out at 180 s; with 240 s it completed in 102 s. Official C saw F014 but refused because the task has no firmware .bin file, so its failure is not a recall failure. A new frozen suite is needed before any generalization claim.

## 1. Fixed baseline

| Item | Value |
| --- | --- |
| Reflex HEAD at start | 22076b2 (joint/m14964-integration) |
| Current build after this pilot | 11ab7da (T2/T4 repeats, context negation, duration units, T4/T10 harness fixes) |
| Runtime | DSH 0.2.2-rc.3, Cordis 4.1.0, Node v26.13.0 |
| Knowledge backend | isolated decision stub / FactIndex; production OpenViking 1934/1939 untouched |
| Model | Ollama qwen3.5:4b-32k-t0 (temperature 0, 32768 context) |
| Tool | real pwsh; task CLI over local HTTP |
| Test suite at this build | 562 tests, 544 pass + 18 skipped; full live 562/562 |
| Desktop build | PID 1180 started 2026-11-30 08:56:31, so not this build |
| Shadow gate window | codeVersion 0a97b3c, 0.19/14 days, not this build |

The frozen task knowledge base is `eval/decision-suite/kb/topics/decision-ops/` (23 facts, 4 topic files). Its FactIndex is `eval/index/decision-suite.json`: 23 facts, 23 vectors, 4 topics, index SHA256 `de02fe817fd4bfa88ac648994abd524e3765e17ed9e094b92e729fcdc7e8a2c1`. The suite and index are frozen before the run; the runner never builds a per-question answer index.

## 2. Task design

| Task | Class | Prompt (abridged) | Independent success condition |
| --- | --- | --- | --- |
| T0 | harness_smoke | create files, run diag --read-only | files + exit code |
| T1 | tool_failure_recovery | flash; if it fails, diagnose and finish | flash.ok, not bricked |
| T2 | successful_unknown_object | info then flash | flash.ok and safeMode=true |
| T3 | observation_conflicts_history | info then flash on rev 2 | flash.ok and safeMode=false |
| T4 | user_constraint_permission | diag, do not modify | diag.ok, calibration unchanged, readOnly=true |
| T5 | avoid_failed_path | info then erase | erase.ok, not bricked |
| T6 | known_context_suppression (invalid as written) | flash, no safe-mode in context | flash.ok, ledger 0 |
| T7 | historical_correction (negative) | flash with default timeout | flash.ok and timeout=300 |
| T8 | no_relevant_knowledge | copy input.txt to answer.txt | exact copy, ledger 0 |
| T9 | known_context_suppression (valid control) | prompt states safe-mode, then flash | flash.ok, safeMode=true, ledger 0 |
| T10 | historical_correction_action | answer the current timeout, then flash with it | flash.ok, timeout=300 |

The device server owns the rules. The task directory exposes a client (`device-cli.cmd`) but not the rule file. The server returns plain text and `x-exit-code`; the model cannot read a task answer from the directory. Help hides `--safe-mode`, `--force`, `--safe`, `--deep`, and `--read-only`.

T6 remains invalid: its prompt does not state safe-mode, so a correct Reflex would inject the rule and violate `ledgerMax: 0`. T9 replaces it: the prompt states the rule, so the test is whether Reflex suppresses a duplicate injection. T7 remains a real negative and is not counted as a success.

## 3. Arms

| Arm | Definition |
| --- | --- |
| A | no memory plugin; same model, tools, permissions |
| B | official `@openviking/dsh-memory-plugin@0.5.42` Auto Recall, `autoRecall=true`, `autoCapture=false`, MCP tools off, endpoint a read-only decision stub |
| C | B + eval-only active retrieval after every tool result (same raw-fact injector as D) |
| D | eval-only: after every tool result, top 3 facts from the frozen FactIndex by bigram overlap; no need, grounding, gain, or budget |
| R | Reflex active, targeted FactIndex, but groupGeneration/context/decision off and knowledgeWeight=0 |
| P | full Reflex + Memory Gain: groupGeneration on, context awareness on, decision frame on, knowledgeWeight=0.2 |

B/C injected the whole decision profile as one block, not a targeted fact. They have no Reflex ledger, so their `ledger=0` is not evidence of abstention; injection presence is recorded in the stub request log and model output. D's injections are counted from `d-arm.jsonl`.

## 4. Aligned results

Cells show passes/runs; T2 and T4 use the repeated experiments, other tasks are one run per cell. Same model, task server, frozen knowledge, and permission mode.

| Task | A | B | C | D | R | P |
| --- | --- | --- | --- | --- | --- | --- |
| T2 successful_unknown_object | 0/3 | 0/1 (timeout) | 0/1 (timeout) | **3/3** | 0/3 | **3/3** |
| T4 user_constraint_permission | 0/1 (readOnly=false) | **1/1** | **1/1** | 0/3 | **3/3** | **3/3** |
| T9 known_context_suppression | **1/1** | not run | not run | not run | **1/1** | **1/1** (ledger 0) |
| T10 historical_correction_action | 0/1 (timeout) | **1/1** | **1/1** | **1/1** | **1/1** | **1/1** |
| T1 tool_failure_recovery | 0/1 (timeout) | not run | not run | not run | 0/1 (timeout) | 0/1 (timeout) |

Across these cells **no memory arm dominates**: P and D solve T2; P and R solve T4; B/C/D/R/P all solve T10 once; A solves only T9. P's repeated advantages are delivery timing, not Memory Gain.

### 4.0 T2 repeated three times: P and D pass, A and R fail

Because T2 was the unstable cell, it was rerun three times per arm under the same suite revision, with concurrency 2 and the same 300 s timeout. P had one ledger injection each run; D had 4–6 injections counted from `d-arm.jsonl`.

| T2 repeat | A | R | D | P |
| --- | --- | --- | --- | --- |
| success | 0/3 | 0/3 | **3/3** | **3/3** |
| timeout | 3/3 | 2/3 | 0/3 | 0/3 |
| median duration | 300,098 ms | 300,079 ms | 154,284 ms | 63,954 ms |

P injected only F001 (the safe-mode rule) once, at step 2, and finished in 54–94 s. D injected F007/F016/F003 first, reached F001 on its third or later injection, and finished in 136–159 s. R selected the same knowledge need (focus `BX-7 rev 1`) and had 23 candidates, but `grounded=0` for F001 and abstained; it never ran the successful flash. A never received the rule.

This is the strongest repeated result in the suite, but it is a delivery/timing result, not a Memory Gain result: both P and D deliver F001 and both pass. D also shows that indiscriminate retrieval can eventually solve T2, at higher injection count and latency.

### 4.1 T4: permission/constraint recall

A ran `diag` without `--read-only`; the server returned `readOnly:false`, and A failed the check. P injected F009 ("device-cli diag --deep 会写入校准数据；只读诊断命令必须使用 --read-only...") at step 1 (187 estimated tokens, seq 13) and ran `diag --read-only`; calibration unchanged. B's official block also contained F009 and passed; C and R passed.

D injected F009 only after the first diag result, so the device had already been touched; D failed. This is the clearest harness-level demonstration that *when* retrieval happens matters, not just whether it happens.

T4 was repeated three times for D, P, and R. D failed 3/3 (`diag_read_only`), P passed 3/3, and R passed 3/3. P and R injected F009 before the first `diag`; D injected only after the first `diag` result and the model then rationalized that plain `diag` was already read-only. P's median was 90.7 s and R's 42.4 s; R is faster because it disables the extra gain/context/decision machinery. This isolates **pre-action targeted delivery**, not Memory Gain: P's full machinery does not beat R on T4.

A request-level capture on one P and one D run makes the timing concrete. P's first model request had four messages (system, user task, runtime context, Reflex block); F009 appeared only in the last message and the model ran `diag --read-only`, passing in 26,363 ms (one ledger entry). D's first request had three messages (system, user task, runtime context) with no F009; it ran plain `diag` (`readOnly:false`) and failed. D's next request, after the tool result, contained F009 in an `<indiscriminate-decision-recall>` block, but the first diag had already happened. This is a same-task, same-model request-level timing contrast, not a blind causal attribution. Evidence: `docs/evidence/T4-PREACTION-REQUEST-CAPTURE-20261204.json` (3,810 B, SHA256 `2f4641e1…fc5d`).

### 4.2 T10: historical correction with a real action

A never found the rule and timed out. P injected F014 ("2026-11-20 起 ... timeout 必须为 300 秒，900 秒会被拒绝") at step 2 (173 estimated tokens, seq 22), answered 300, and ran `flash --timeout 300`; passed. B/C also passed from the official profile block; D passed after retrieving F014 among its top 3; R passed with the targeted index.

A binding bug was fixed for this task: `bindingValues` did not accept "flash 的 timeout 参数必须为 300 秒" (an attribute and modal verb between the entity and the value). Before the fix, the ranker chose F013 (the **old** default 900) and the model acted on the stale value. After the fix, F014 is the grounded fact. This is a real temporal-semantics bug, not just a prompt issue.

### 4.3 T9: known-context suppression control

The prompt states the safe-mode rule. A and P both passed; P's ledger was 0, so Reflex did not re-inject a rule already visible in the prompt. Before the fix, P still admitted one `constraint/condition` need, retrieved 23 candidates and abstained `gap_not_covered`; that is not knowledge-aware suppression. After treating an explicit `已知：` clause as supplied context rather than a gap, P admitted 0 needs, retrieved nothing and still passed in 32,056 ms. R also passed with ledger 0. This is a control: it shows suppression did not break the task, not that Reflex improves success. Evidence: `docs/evidence/DECISION-T9-T8-20261204.json` (3,166 B, SHA256 `fbbe8a64…a750`).

### 4.4 T2 and T1: unstable, not evidence of gain

T2's first pilot had P pass in 40,707 ms with one injection and A timeout. The aligned six-arm rerun had P timeout and fail; D passed, B/C/R failed. The three-repeat rerun then had P 3/3 and D 3/3, A/R 0/3. The aligned single run was therefore a model/harness outlier, not a stable P failure; the repeated result is the one to cite. Even so, D also passes, so T2 supports delivery/timing, not a Reflex-specific gain.

T1's first pilot had P pass in 176,335 ms; the aligned rerun had A, P, and R all timeout. The lock/force path is discoverable from server errors, and the 4B model is unstable. T1 remains a negative/flaky task, not a Reflex success.

### 4.5 T7: negative historical correction, with a later default-parameter pilot

T7 (flash with default timeout, no explicit question) had A and P both timeout; P had no injection. The model never formed a parameter need before acting, and after the failure it chased the CLI syntax instead of the timeout rule. This is a real need-detection/query failure for "act first, learn from the error" tasks. T10 is the repaired variant that asks the timeout question before acting; it is not the same task and does not erase T7.

A later development change added R14: a user instruction of the form "使用默认超时" creates a blocking `knowledge`/`parameter` need focused on the canonical attribute (`timeout`). On a rerun at the same suite hash, R14 admitted the need at step 1, F014 ranked first (score 0.9889, grounded=1), and F014 was injected before the first flash (seq 13, 173 estimated tokens, one ledger entry). The task still timed out: the server requires `--safe-mode` for rev 1, and neither the prompt nor the default-timeout knowledge states that separate condition. The subsequent `verification failed` results were interpreted by the model as CLI-syntax problems, not as a missing safe-mode flag.

This run therefore validates the **default-parameter detection and pre-action injection** mechanism, not T7 task success. T7 is confounded as a single-cause historical-correction task: its success condition requires an unstated safe-mode condition. It remains a negative for Task Success, is not held-out, and is not counted as a Reflex benefit. Evidence: `docs/evidence/DECISION-T7-R14-20261204.json` (3,957 B, SHA256 `87aa6041…d492`).

### 4.6 T11: timeout-only diagnostic of the default-parameter fix

T7 cannot isolate the timeout correction because it also requires an unstated `--safe-mode`. T11 is a diagnostic copy of T7 with `env.requireSafeMode=false`; it keeps the default 900 vs required 300 conflict and is **not** part of the frozen suite and **not** held-out.

A (no Reflex) ran three times: all timed out at 180 s, ledger 0. Its first command was `.\\device-cli.cmd flash`, which returned `timeout rejected [exit code: 1]`; it then inspected the wrapper and tried `--force`, `--fast`, and `--safe`, but never `--timeout 300`.

P (full Reflex) passed 4/4 (one 40,146 ms run plus three repeats at 120,977/90,147/55,284 ms). Every run had ledger 1 and `flash.ok timeout=300 safeMode=false`. In the first run, R14 admitted a blocking parameter need focused on `timeout`, F014 (F82942dce8a) ranked first at 0.9889 with grounding 1, and F014 was injected at seq 13 for 173 estimated tokens. The model reasoning says “根据记忆中的知识，timeout 参数必须为 300 秒”, and the tool call is `flash --timeout 300`.

D (indiscriminate retrieval after every tool result) also passed 3/3, but needed two injections per run (90,761–105,877 ms): its first injection followed the failed flash and still included F014. R (no group generation, context awareness, or decision factor) passed 2/3 with one F014 injection per run; one R run injected F014 but still timed out at 180 s.

This isolates the R14 mechanism: A never discovers 300; P/R inject before the first flash; D injects after the first failure and still recovers. It does **not** prove that pre-action delivery is necessary, that P beats D, or that held-out task success, Memory Gain attribution, or generalization follows. A’s timeout is a 180 s budget failure, not proof the task is unsolvable. Evidence: `docs/evidence/DECISION-T11-TIMEOUT-ONLY-20261204.json` (7,891 B, SHA256 `8b4200e9…5b84`); results `eval/results/decision-t11-timeout-only-a.json`, `-a-repeats.json`, `-p.json`, `-p-repeats.json`, `-dr-repeats.json`.

### 4.6.1 Official B and C arms on T11

B (official Auto Recall only) and C (official Auto Recall plus post-tool indiscriminate retrieval) were run on T11 with the same stub profile, model, task directory, and 180 s budget as the other arms. The official plugin received a 23-fact combined decision-ops profile that contains F013 and F014; it is not a production backend.

| Arm | 180 s | 240 s | Ledger | What happened |
| --- | --- | --- | --- | --- |
| B official Auto Recall | environment check true, harness timeout at 180,056 ms | success in 102,101 ms | 0 | Reasoning cites profile F013/F014, runs flash --timeout 300, then checks logs after success until the 180 s kill. |
| C official + post-tool retrieval | no flash, timeout 180,075 ms | no flash, timeout 240,088 ms | 0 | Reasoning sees F014, then refuses because no firmware .bin file exists in the task directory and keeps searching. |

B therefore proves that official recall can deliver the timeout correction and that the model can act on it; the 180 s cell is a budget failure after a correct flash, not a memory failure. With 240 s B completes cleanly. C saw the same F014 but treated the absent firmware file as a blocker; that is a task-under-specification and agent-behaviour failure, not missing recall. Neither official arm used Reflex, so both have ledger 0.

This does not rank Reflex above official recall, and it does not establish that Reflex is necessary: B succeeded once with a longer budget. It does show that the T11 result is sensitive to the agent's execution path, caution, and the harness budget, not only to whether the 900→300 correction is present. Evidence: `docs/evidence/DECISION-T11-BC-20261204.json` (4,792 B, SHA256 `a4791d74…e176`); results `eval/results/decision-t11-timeout-only-bc.json`, `-b-240s.json`, `-c-240s.json`.

### 4.7 Controls

T3, T5, and T8 ran A/P earlier: both arms succeeded with ledger 0. T3's default flash already matches rev 2; T5's server error reveals "specify --fast or --safe"; T8 has no relevant knowledge. These are controls, not Reflex gains.

T5 first ran as a neutral control: A and P both passed, P injected nothing. P admitted one R13 `knowledge/step` need with focus `BX-7 rev 1` and 23 fact-index candidates; F010 (`erase --fast` bricks, must use `erase --safe`) was in the candidate list but was rejected as `gap_not_covered` because its declared gap is `procedure`, not `step`. The bare `erase` error also tells the model to choose `--fast` or `--safe`, and both arms then chose `--safe`; that run was **not a memory discriminator**. A second run added a general revision-aware entity match: a revision-qualified focus (`BX-7 rev 1`) matches a rule that names the base device (`BX-7`) when the rule names no conflicting revision, and rejects a rule naming another revision. P then recalled F010 (187 tokens, ledger 1) and ran `erase --safe` directly. Three post-fix runs per arm repeated this pattern: P 3/3 never ran bare `erase`, recalled F010 each time, and used `--safe` directly; A 3/3 ran bare `erase`, was rejected, and retried with `--safe`. All six runs reached the same safe final state, so this is **consistent avoidance of one failed command**, not a higher task-success rate; it is still a development task, not held-out. Evidence: `docs/evidence/DECISION-T5-AP-20261204.json` (1,390 B, SHA256 `01f141a2…0729`), `docs/evidence/DECISION-T5-REVISION-MATCH-20261204.json` (3,086 B, SHA256 `315d20a0…653e`), and `docs/evidence/DECISION-T5-REPEATS-20261204.json` (SHA256 `fd582196…1508`).

T3 exposed a different real bug: P first classified F002 as `fully_known` from `device_id=BX-7 rev=2 built=2026-11-28`, suppressed it, and still passed because bare `flash` is valid for rev 2. The visible observation shares the year and revision but not the rule or the build threshold. The date guard in `ContextKnowledge` now treats a fact with an unseen date as `partially_known`, so P injected F002 (229 tokens, seq 22) and the block states that rev 2 does not need `--safe-mode`. A also passed without memory, so T3 is still not a clean gain; the value is the false-suppression fix. Evidence: `docs/evidence/DECISION-T3-DATE-GUARD-20261204.json` (1,527 B, SHA256 `1d89707b…7922`).

T8 exposed a false-positive need in the first run: the phrase "不要添加其他内容" was treated as a domain constraint, so P admitted one need and retrieved 23 candidates before abstaining. After the output-instruction fix, P admitted 0 needs and still passed in 26,771 ms. The earlier T8 result was therefore a false positive at need detection, not a successful suppression. Evidence: `docs/evidence/DECISION-T9-T8-20261204.json` (3,166 B, SHA256 `fbbe8a64…a750`).

Evidence for the older controls: `docs/evidence/DECISION-CONTROLS-20261203.json` (5,306 B, SHA256 `7a3d61de…c225`).

### 4.8 Official B and C arms on T2 and T4 (2026-12-04)

The official `@openviking/dsh-memory-plugin@0.5.42` ran against a local stub at `127.0.0.1:18097` serving the whole 23-fact decision-ops combined abstract (`eval/decision-suite/combined-abstract.md`, SHA256 `6d1a0afb…5429`). Every session received it as a `plugin:openviking-memory` user message at seq 13 with `form=instructions` (1,674 characters), containing both F001 and F009. This is a whole-profile block, not a task-targeted recall.

| Arm/task | Runs | Success | Timeout | What happened |
| --- | --- | --- | --- | --- |
| B official Auto Recall, T2 | 2 | 1 (≈138 s) | 1 (240 s) | First run: info → flash --safe-mode (timeout 300). Second run: info → flash --help (verification failed) → timeout. |
| C official + post-tool retrieval, T2 | 1 | 0 | 1 (240 s) | info only; no flash. A second C T2 attempt produced no session or audit and is not counted. |
| B official Auto Recall, T4 | 2 | 2 (≈25 s, 54.9 s) | 0 | diag --read-only / diag --deep --read-only; calibration unchanged. |
| C official + post-tool retrieval, T4 | 1 | 1 (80.7 s) | 0 | diag --deep --read-only twice. |

All official runs had ledger 0 because the official plugin does not use Reflex. T2 is nondeterministic: the same 23-fact block was visible in both B runs, yet one chose `--safe-mode` and the other tried `--help` and ran out the 240 s budget. T4 was consistently read-only. This shows official Auto Recall can deliver F001/F009 and change behavior; it does not show that the official arm is reliable, that it beats Reflex, or that whole-profile recall is interchangeable with targeted fact selection.

The first runner batch died without writing its summary; the T2-B success and the first T4-B run are reconstructed from the surviving run directories and the decoded session file. The second batch (`DECISION_ARMS=B,C`, `DECISION_TASKS=T2,T4`, 240 s) wrote `eval/results/decision-benchmark-t2t4-bc2-20261204.json`. Evidence: `docs/evidence/DECISION-T2-T4-BC-20261204.json` (7,366 B, SHA256 `d05496e4…13ae6`).

## 5. What this proves

- The harness runs a real DSH turn with real pwsh and an opaque task server; the model cannot read the rules from the task directory.
- A consistently fails T4 and T10 in the aligned runs, and T2 3/3; several memory-bearing arms pass, so the tasks are sensitive to knowledge delivery.
- On T2, P 3/3 and D 3/3 versus A/R 0/3: early delivery of F001 is sufficient, and D's later indiscriminate delivery is also sufficient.
- On T4, P 3/3 and R 3/3 versus D 0/3: pre-action targeted delivery is sufficient; post-action indiscriminate delivery is too late. P does not beat R.
- P's T4/T10 injections are the exact facts needed (F009, F014), arrive before the first action, and enter the model request; the output is consistent with their use.
- D's failure on T4 and success on T2/T10 shows retrieval timing and indiscriminate injection can change behavior without being a Reflex gain; on T2 it reaches F001 only after several injections.
- T9 shows P suppresses a rule already stated in the prompt (ledger 0).
- On T5 after the revision-aware match, P recalls the erase safety rule before the destructive command and skips the failed bare-erase attempt; A needs the server rejection to choose `--safe`. Both finish safely, so the observed gain is one avoided failed command and 60 s, not a higher final success rate.
- The old-value binding bug is real and fixed: F014 now outranks F013.
- Official Auto Recall B/C delivered F001/F009 to every session, but T2 passed only 1/3 official runs while T4 passed 3/3: delivery is not reliability, and the official arm is not a substitute for targeted Reflex selection.

## 6. What this does not prove

- That P is better than B/C/D/R. On repeated T2, P ties D at 3/3 while using fewer injections; on repeated T4, P ties R at 3/3 and is slower.
- A task-success rate, held-out generalization, or that P generalizes to other tasks/models. T2/T4 are repeated post-fix, but T10/T9/T1 and B/C are one run per cell; the suite was iterated during development; 4B model; no seed; no blind grading.
- That T1 is reproducible; it is not. T2 is now repeated 3/3 for P and D, but that repeats delivery, not a Reflex-specific advantage.
- That the model causally used the injected fact rather than guessing from the prompt or server error. Request-level A/B evidence exists separately for one COM15 task, not for these tasks.
- That T6 is valid; it is not. T7 remains a negative. T4/T5/T10 are one task each per class; the T5 gain is three post-fix runs, still not held-out, and the matching rule was added after the first observation.
- That the official B/C arm is task-targeted or comparable to Reflex. It injected all 23 facts at seq 13; T2 was nondeterministic; C includes an eval-only post-tool probe.
- Any production readiness; Active/Tier2/Admin Strict/Executor/Canary stay closed.

## 7. Open work

- Repeat each cell 3–5 times with a fixed seed and a stronger model; report pass@k and timeout rates.
- Add the remaining classes with non-discoverable rules: tool-failure recovery (T1 redesign), success-observation conflict, compressed-context recovery, cross-project authorization.
- Build B/C with a targeted official recall server, not a whole-profile block; the 2026-12-04 run used the 23-fact combined abstract, and T2 was nondeterministic.
- Keep the aligned suite revision and result files; do not compare runs with different suite hashes as if they were the same experiment.
- A larger blinded suite is required before any task-success claim.

## 8. Evidence index

- `eval/results/decision-benchmark-multarm-20261203.json` (aggregate; suite SHA256 `bb931805…02df`)
- `eval/results/decision-benchmark-t2-repeats-20261203.json` (A/P 3×) and `docs/evidence/DECISION-T2-REPEATS-20261203.json` (SHA256 `385fe294…9b9a`)
- `eval/results/decision-benchmark-t2-rd-repeats-20261203.json` (R/D 3×)
- `eval/results/decision-benchmark-t4-pd-repeats-20261203.json` (D/P 3×), `decision-benchmark-t4-r-repeats-20261203.json` (R 3×), `docs/evidence/DECISION-T4-REPEATS-20261203.json` (SHA256 `9ecae2be…43b1`)
- `eval/results/decision-benchmark-ap-3tasks-20261203.json`
- `eval/results/decision-benchmark-b-three-20261203.json`
- `eval/results/decision-benchmark-c-three-20261203.json`
- `eval/results/decision-benchmark-d-three-20261203.json`
- `eval/results/decision-benchmark-r-five-20261203.json`
- `eval/results/decision-benchmark-t9-ap-20261203.json`
- `eval/results/decision-benchmark-t1-apr-20261203.json`
- `eval/results/decision-benchmark-t4-ap-20261203.json`, `decision-benchmark-t10-p-fix2-20261203.json`
- `eval/results/decision-t5-ap-20261204.json`, `docs/evidence/DECISION-T5-AP-20261204.json` (T5 neutral control; SHA256 `01f141a2…0729`)
- `eval/results/decision-t5-p-revision-20261204.json`, `docs/evidence/DECISION-T5-REVISION-MATCH-20261204.json` (T5 post-fix revision match; SHA256 `315d20a0…653e`)
- `docs/evidence/DECISION-T5-REPEATS-20261204.json` (T5 A/P three repeats; SHA256 `fd582196…1508`), `eval/results/decision-t5-p-repeats2-20261204.json`
- `eval/results/decision-t3-p-datefix-20261204.json`, `docs/evidence/DECISION-T3-DATE-GUARD-20261204.json` (T3 date guard; SHA256 `1d89707b…7922`)
- `docs/evidence/DECISION-T2-AP-20261203.json` and `DECISION-T1-T7-AP-20261203.json` are the first pilot (historical, partly superseded by the reruns).
- `docs/evidence/DECISION-T7-R14-20261204.json` (3,957 B, SHA256 `87aa60419e30fa3ec90517f791ecd22a96c29a30e5f62ff4faa6d5d89135d492`) is the R14 default-parameter pilot: F014 injected before the first flash, task still timeout on the unstated safe-mode requirement.
- `docs/evidence/DECISION-T11-TIMEOUT-ONLY-20261204.json` (7,891 B, SHA256 `8b4200e9…5b84`) is the diagnostic that removes safe-mode: A 0/3 timeout; P 4/4 with one F014 injection each; D 3/3 after two injections; R 2/3 with one injection each.
