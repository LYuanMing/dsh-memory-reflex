# Reflex acceptance status

Status as of 2026-12-04. This is the unified baseline and acceptance table required by m39784. It records what is implemented, what has been tested, what has only been tested in isolation, and what has not been independently validated.

**Headline: the production release remains blocked.** Production Active, Tier2, Admin Strict, Executor and Canary are not authorized. The desktop GUI is still running an older build than the repository HEAD, so the live Shadow window cannot be used as evidence for the current code.

## 1. Version inventory

| Item | Value | How verified |
|---|---|---|
| Implementation build under test | `d11e29b` plus the uncommitted D-204 selection-retry change | `git log -1`; `runtimeBuild()` |
| Runtime fingerprint | `sha256:b3d4307d9fdf820fd329f01f8ec162a11bfc59682becd0ed397c33bfa64fe843` (after D-204 second-stale boundary) | `runtimeBuild()` over index.mjs, package.json, core/**/*.mjs |
| Tests | 593 tests / 575 pass + 18 skipped; full live 593/593 | `docs/evidence/tests-full-20261204z.txt`, `aa.txt` |
| Branch | `joint/m14964-integration` | `git status` |
| DSH | 0.2.2-rc.3 | `package.json` / runtime |
| Cordis | 4.1.0 | runtime |
| Node | v26.13.0 | `node -v` |
| OpenViking server | 0.5.3 | `GET http://127.0.0.1:1934/health` |
| Official plugin | `@openviking/dsh-memory-plugin` 0.5.42 | installed package |
| Desktop process | PID 1180, started 2026-11-30 08:56:31 | process table |
| Desktop loaded build | inferred `69c11a3` (last commit before start) | `git log` timestamps |
| Model (E7 / task tests) | `qwen3.5:4b-32k`; `qwen3.5:4b-32k-t0` for temperature 0; `qwen3.5:4b-128k` available | Ollama `/api/tags` |
| Embedding model | `bge-m3:latest` / `bge-m3-8k:latest` | Ollama `/api/tags` |
| Production OpenViking | 1934 (API) and 1939 (recall proxy), both `/health` 200 | live probe |
| Frozen dev snapshot | `eval/snapshot-v2`: 782 facts, 14 topics, 100 tasks, 41 positives | `eval/freeze-snapshot.mjs` |
| Real registry snapshot | `_work/joint-registry-3`: 10,429 facts, 381 topics; corpus `a65fb23a…`, facts `19ae540b…`, index `dd590978…` | registry build |
| KSC snapshot | `_work/ksc-snapshot-1`: generation `gen-d71ec77d894471682c7e4dbe`, 12,257 assertions, 2,049 keys, 944 relations, 864 risks, `corpus_completeness=partial`, read-only | Fact API v2 health |
| Isolated Fact API | 1946 (when started); v2, key from `_work/fact-api/keys-1941.json` | probe logs |

The repository HEAD and the desktop build are different. All CLI experiments in this round use HEAD. The desktop Shadow window uses `69c11a3` and is therefore not comparable with the new detector/parser changes.

## 2. Status levels

| Level | Meaning |
|---|---|
| Implemented | code exists and is wired |
| Unit | unit/integration tests pass |
| Isolated live | a real local service or real DSH process was used, in isolation |
| Real model | a real model, not a mock, produced the decision/answer |
| Independent quality | labels or judgments not produced by the implementation author, or a frozen held-out set |
| Production | enabled for real users, with release approval |

`partial` means the evidence exists but is incomplete (synthetic labels, one seed, proxy timing, no human review, etc.).

## 3. Capability matrix

| Capability | Implemented | Unit | Isolated live | Real model | Independent quality | Production |
|---|---|---|---|---|---|---|
| E1 cognitive need detection | yes | yes | no (offline replay) | no | partial (assistant-curated 36-point holdout) | no |
| E2 fact retrieval (Topic / FactIndex) | yes | yes | yes (real OpenViking; isolated FactIndex + Fact API v2 stale-drop case `session-1c430081`, then retry case `session-1832633d` selecting the current sibling) | indirect (E7) | partial (frozen 100-task dev set; selected FactIndex rows are resolved against KSC before injection; the retry runs once) | no |
| E3 binding / mixed corpus validity | yes | yes | yes (real corpus, offline selection; selected stale FactIndex drop on real Fact API) | no | partial (assistant-curated 78 labels; step grounding guard rejects design principles and changelogs) | no |
| E4 context awareness (8 states) | yes | yes | yes (stub + official plugin) | no | partial (synthetic 80-case benchmark) | no |
| E5 Memory Gain group selection | yes | yes | no (synthetic candidate pools) | no | partial (40-case controlled) | no |
| E6 runtime delivery / OTR | yes | yes | yes (real DSH audit logs) | yes (request-capture A/B at t0) | partial (proxy timing; one raw request) | no |
| E7 real execution Task Success | yes | partial | yes (real tools + real OpenViking + official B/C on a decision stub) | yes (qwen3.5:4b) | partial (8/8 held-out Q&A; 3/5 execution recall cases (tool failure + 2 success-triggered) + repeat-dedup + unknown-port no-injection control + exact-known suppression (paraphrase still injects) + injection captured in the real model request + request-level A/B where only the Reflex block differs; 1-task A/B/C where C timed out; official B/C T2 1/3, T4 3/3) | no |
| E8 memory evolution | yes | yes | yes (isolated Executor + KSC) | no | partial (synthetic sequences) | no |
| KSC v2 client | yes | yes | yes (1943/1946/1949) | no | partial | no |
| Knowledge Validity Gate | yes | yes | yes (P036, risk, condition, generation) | no | partial | no |
| Pre-step revalidation | yes | yes | yes (revision refresh, generation switch) | no | partial | no |
| Multi-project scope | yes | yes | yes (8 real projects) | no | partial | no |
| Official plugin coexistence | yes | contract | yes (one live session) | no | partial | official on, Reflex off |
| Service lifecycle | yes | yes | yes (isolated stack) | no | partial | not installed |
| Reflex→Memory Ops feedback | yes | yes | yes (isolated audit sink) | no | partial | not enabled |
| Shadow observation | yes | yes | yes (desktop audit) | n/a | **0.19/14 days on old build** | no |
| Human review of acceptance set | tooling yes | yes | coverage review only | no | **0 human labels for E1–E8** | no |

## 4. What the current evidence actually says

- **E1**: the strict detector found 24/24 real positives and produced one false positive among the 12 negatives on the frozen 36-point holdout (precision 0.960, recall 1.000, accuracy 0.9722). The default-safe mode misses all four successful-unknown-object cases. This is a detector result only; retrieval and injection are excluded.
- **E3**: item-pool binding remains 78/78. The mixed corpus is 72/78; all six failures are yes/no negation or modality questions, not retrieval, unit, owner, condition or lifecycle failures. The 31 unresolved-conflict cases are annotated, not silently resolved.
- **E7**: the strongest real-model result is the 8-task held-out set with `B` (Reflex + FactIndex) at 8/8. The v2-only arm was 3/8, and the combined FactIndex + v2 arm was 8/8 but selected only base Topic facts; that arm does not prove v2 retrieval gain. All E7 runs use a 4B local model, one run per task, and assistant-curated gold answers. The execution-time autonomy pilot is mixed: two negative cases then one positive tool-failure case after the FactIndex quota and port-held grounding fixes (session-eb5bbdc1; 176 tokens, F006, 9/9 checks), plus two success-observation cases that inject the same F006 (session-2fbc54da and session-0f83e7b3; 176 tokens, seq 22; the second user message does not contain COM15). A same-prompt A/B/C in the same report shows A answering only 'access denied', B adding the remembered port-held condition, and the official Auto Recall arm timing out after 7/6 steps without a final answer; it is one task per arm, not a success rate.
- **Delivery timing**: T4 request capture shows P put F009 in the first model request (4 messages) and the model ran `diag --read-only`; D had no F009 in its first request, ran plain `diag`, and received F009 only after the tool result. This explains the repeated P 3/3 vs D 0/3 result as pre-action vs post-action delivery. T9/T8 are specificity controls: before the fix P admitted one false-positive constraint need and retrieved 23 candidates on each; after the `已知：` and `不要添加…` guards, P admitted 0 needs and injected nothing while still passing.
- **E8**: automatic consolidation converges in three rounds with 12/12 checks, but the five-fact fixture is synthetic. Automatic correction of ordinary prose stops at the conservation gate (`identity_ambiguous`, `not_composite`, `whole_claim_scope`); that is a real boundary, not a Reflex selection failure.
- **KSC v2 / validity**: real v2 responses are consumed and gated, but the real corpus is mostly `unknown` lifecycle and has no blocking risks; most lifecycle semantics are therefore exercised with isolated fixtures, not production knowledge.

## 5. Open gates

| Gate | Current | Required |
|---|---|---|
| Shadow window | 0.19 / 14 days, build `0a97b3c`, `runtimeFingerprint` missing, desktop not restarted | 14 days on the current runtime fingerprint; see [SHADOW_UPDATE_PLAN.md](SHADOW_UPDATE_PLAN.md) and authorize a restart first |
| Human review | 0 for E1–E8 | independent human labels, kept separate from `external_llm_review` and `assistant_curated` |
| Coverage quality | pending after the raw rebuild | reviewed with human labels and disagreement review |
| Task Success generalization | one 4B model, small samples | larger sample, independent tasks, real model(s) |
| Memory Ops auto-correction | blocked at conservation gate | Memory Ops decision on claim identity/normalization |

## 6. Report inventory

| Report | Status |
|---|---|
| `docs/REAL_COGNITIVE_NEED_EVALUATION.md` | written this round |
| `docs/SHADOW_UPDATE_PLAN.md` | written; restart not authorized |
| `docs/MIXED_CORPUS_FACT_VALIDITY_EVALUATION.md` | written this round |
| `docs/MEMORY_GAIN_CAUSAL_ABLATION.md` | written (G0/G1/G2/G3 fixed-pool + 4-task pilot) |
| `docs/USEFUL_ON_TIME_RECALL_REPORT.md` | written (12 injected cases; full denominator open) |
| `docs/REAL_EXECUTION_TASK_BENCHMARK.md` | written (execution pilot, one positive A/B) |
| `docs/REFLEX_ACCEPTANCE_STATUS.md` | this file |

Earlier reports (`KSC_V2_CLIENT_INTEGRATION_REPORT.md`, `KNOWLEDGE_VALIDITY_GATE_REPORT.md`, `PRE_STEP_REVALIDATION_REPORT.md`, `CONTEXT_AWARENESS_EVALUATION.md`, `MEMORY_GAIN_EVALUATION.md`, `REAL_RUNTIME_RECALL_EVALUATION.md`, `BACKEND_CLIENT_ATTRIBUTION_MATRIX.md`) remain valid for their recorded builds. They are not silently promoted to the current build.


## 8. 2026-12-03 addendum: decision and semantic checks

These results are from build 22076b2 plus the uncommitted changes in this round. They are not a production acceptance.

| Capability | Status | Evidence | Limit |
|---|---|---|---|
| Real decision tasks, T2 successful unknown object | repeated 3× | A 0/3 (all timeout), R 0/3, D 3/3 (136–159 s, 4–6 injections), P 3/3 (54–94 s, one F001 injection at step 2); `docs/evidence/DECISION-T2-REPEATS-20261203.json` | Delivery/timing result, not Memory Gain: P ties D; 4B model, no seed |
| Real decision tasks, T1 tool-failure recovery | one A/P pilot | A timed out at 240 s; P succeeded in 176 s, ledger 1, 221 tokens at step 4; `docs/evidence/DECISION-T1-T7-AP-20261203.json` | same |
| Real decision tasks, T7 historical correction | negative; R14 pilot injected F014 | before R14, A/P timed out and F014 was never surfaced; after R14, step 1 admitted a blocking parameter need (focus `timeout`), F014 ranked first (0.9889, grounded), injected seq 13 / 173 tokens; task still timed out because rev 1 requires an unstated `--safe-mode`; `docs/evidence/DECISION-T7-R14-20261204.json` | default-parameter detection improved, but T7 is confounded; not Task Success, not held-out |
| Real decision tasks, T3/T5/T8 controls | T3 fixes false suppression; T5 post-fix avoids a failed erase attempt; T8 specificity passes | T3 before fix P 105.5 s, `fully_known` suppression, 0 injections; after date guard P 51.1 s, injects F002 229 tokens, A also passes. T5 first run A 103.8 s / P 116.1 s, P injected 0 of 23 candidates; after revision-aware entity matching, A 3/3 ran bare `erase` then `--safe`, P 3/3 skipped bare `erase`, injected F010 187 tokens, and used `--safe` directly; all six final states safe; T8 79/87 s | T3 value is avoiding false suppression; T5 gain is consistent avoidance of one failed command, not a higher final success rate; T8 is a control |
| Real decision tasks, T4 permission | repeated 3× | D 0/3 (`diag_read_only`), P 3/3 (90.7 s median, pre-action F009 injection), R 3/3 (42.4 s); D injects only after the first diag; `docs/evidence/DECISION-T4-REPEATS-20261203.json` | Pre-action targeted delivery, not Memory Gain: P ties R and is slower |
| Context semantic evaluation | partial | 20 development + 6 held-out cases: state 0.95, decision 0.95, known suppression 0.90, novel recall 1.00, false suppression 0; negation 2/2, outdated 2/2, held-out 6/6; `docs/CONTEXT_AWARENESS_SEMANTIC_EVALUATION.md` | assistant labels, lexical, one Chinese paraphrase still partial; held-out only covers negation/old labels |
| Memory Gain causal ablation | implemented/tested | G0 20/40, G1 32/40, G2 35/40, G3 40/40; G3 is not equal to G1/G2; `docs/MEMORY_GAIN_CAUSAL_ABLATION.md` | fixed synthetic pools; real pilot 4/4 per arm |
| Request-level useful OTR | partial | 12/12 injected cases useful and on time (injection denominator); 15/29 admitted needs over T2/T4/T11 (need-level); actual request capture for COM15 A/B; `docs/REQUEST_LEVEL_USEFUL_OTR.md` | still a delivery proxy; need-level join covers only T2/T4/T11, not the 4 held-out config tasks |

The reports and T1/T2/T4/T7/T5 evidence are committed on the current branch head; the control rows come from the following runs. The desktop build is still older than this code; Shadow still cannot count this build.


## 7. Rules for reading this file

- A test count is not a capability proof.
- A green unit test is not an isolated live result.
- An isolated live result with mock LLM or stub backend is not a real-model result.
- A synthetic label set is not independent quality.
- No capability is marked `Production` while Active/Tier2 are disabled.
- When the desktop is restarted and the Shadow window is re-cut, this table must be updated with the new build hash and window start.


## 9. m42356 verdict（2026-12-03）

- **真实决策套件**：11 个任务覆盖 8 类；T2/T4 各重复 3 次。T2：P/D 3/3、A/R 0/3；T4：P/R 3/3、D 0/3。两次重复都指向**送达时机/定向选择**，不是 Memory Gain；P 未超过 D（T2）或 R（T4），且在 T4 更慢。
- **开发套件，不是 held-out**：T2/T4/T10 的 grounding/focus 修复是在观察到失败后做的；重复是修复后结果，不能算独立验证。真正独立验证需要新冻结套件，本轮未完成。
- **负结果**：T1 在对齐复跑中 A/P/R 全超时。T7 原先 A/P 均超时且 P 无注入；后续 R14 开发改动能在第一次 flash 前注入 F014（seq 13 / 173 tokens），但 T7 仍超时，因为服务器要求未声明的 `--safe-mode`。T7 因此仍是受污染负任务，不是 Task Success，也不证明历史更正收益。不得用首跑 T1 成功当稳定收益。
- **Controls**：T3/T5/T8 首次 A/P 均成功、ledger 0；T5 在 revision-aware 实体匹配后三次重复：A 3/3 先跑裸 `erase` 再重试，P 3/3 注入 F010 并直接使用 `erase --safe`，六次最终都安全——这是稳定地避免一次失败命令，不是更高任务成功率。T9 已知 safe-mode 下 A/R/P 成功，P ledger 0。
- **Context semantic**：20 开发 + 6 held-out：state 0.95、decision 0.95、known suppression 0.90、novel recall 1.00、false suppression 0；否定/旧标签 held-out 6/6。仍是 assistant 标签与词面/窄守卫，不是人审。
- **Memory Gain**：G0 20/40、G1 32/40、G2 35/40、G3 40/40；G3 与 G1/G2 不同，但固定合成池 + 4 题真实 pilot，不能证明真实任务泛化。
- **Request-level UOTR**：12/12 已注入样本 useful 且 on-time（injection 分母）；改用 T2/T4/T11 的全部 admitted need 后为 **15/29 = 0.5172**（候选按时 20/29）；请求捕获证明 B 比 A 多 Reflex 块。仍是送达代理，不是模型使用，因此 partial。
- **生产**：Active/Tier2/Admin Strict/Executor/Canary 仍未授权；桌面仍加载旧构建，14 天 Shadow 不能从当前代码累计。

结论：Reflex 的“何时送、送哪条、是否已知道”在开发任务上有可重复行为差异；**没有证明 Memory Gain 的独立任务收益，也没有 held-out 泛化**。生产门禁保持 blocked。

## 10. 2026-12-04 addendum: T7 default-parameter need

- R14 新增：`使用/用/按/采用 + 默认/缺省 + 已知参数词` → blocking `knowledge`/`parameter` need，focus/requiredAttribute 为规范化参数名（timeout、batch、max_concurrent、max_retries、max_tokens）。
- `defaultParameter` 只对该 need 跳过词面相关性下限；grounding、实体/属性绑定、适用性、资格、预算仍是硬门。
- 真机 T7 rerun：step 1 准入 R14 need；F014 排名第一（0.9889，grounded=1，lexical 0.167），注入 seq 13 / 173 estimated tokens；账本 1 条。
- T7 仍失败（240 s 超时）：rev 1 要求 `--safe-mode`，prompt 和 timeout 事实都未声明该条件，模型在 `verification failed` 后转向 CLI 语法。
- 结论：这是**默认参数检测/送达**的机制证据，不是 Task Success。T7 作为单因历史更正任务无效，仍需重新设计或拆分。
- 测试：567 tests / 549 pass + 18 skipped；full live 567/567（`docs/evidence/tests-full-20261204e.txt`、`f.txt`）。

## 11. 2026-12-04 addendum: T11 timeout-only diagnostic

- **What was tested**: a diagnostic copy of T7 with `env.requireSafeMode=false`, keeping only the default 900 vs required 300 timeout conflict. T11 is **not** a frozen-suite task and **not** held-out; it exists to remove T7’s unstated safe-mode confound.
- **A (no Reflex)**: 3/3 timed out at 180 s, ledger 0; first command `.\\device-cli.cmd flash` returned `timeout rejected [exit code: 1]`; the model tried `--force`, `--fast`, and `--safe` but never `--timeout 300`.
- **P (full Reflex)**: 4/4 success (40,146 ms; repeats 120,977/90,147/55,284 ms), every run ledger 1 and `flash.ok timeout=300 safeMode=false`. R14 admitted a blocking `parameter` need focused on `timeout`; F014 ranked first (0.9889, grounded=1) and was injected at seq 13 / 173 estimated tokens. Model reasoning says “根据记忆中的知识，timeout 参数必须为 300 秒”; tool call is `flash --timeout 300`.
- **D (indiscriminate)**: 3/3 success, 90,761–105,877 ms, two injections per run; the first injection follows the failed flash and still includes F014.
- **R (reduced selection)**: 2/3 success, one F014 injection per run, 50,631/125,006 ms for the two passes and 180,060 ms timeout for the failure; the failed run had injected F014 but still timed out.
- **Status**: T11 shows memory delivery repairs the timeout choice (A never finds 300; P/R inject before the first flash; D injects after the first failure and recovers), but it does **not** prove pre-action delivery is necessary, P beats D, Task Success generalization, Memory Gain attribution, or held-out performance. A’s timeout is a 180 s budget failure, not proof the task is unsolvable.
- **Evidence**: `docs/evidence/DECISION-T11-TIMEOUT-ONLY-20261204.json` (7,891 B, SHA256 `8b4200e9…5b84`); results `eval/results/decision-t11-timeout-only-{a,a-repeats,p,p-repeats,dr-repeats}.json`; report `docs/REAL_DECISION_TASK_BENCHMARK.md` §4.6; D-190.

## 12. 2026-12-04 addendum: T11 official B/C arms

- **What was tested**: official @openviking/dsh-memory-plugin 0.5.42 on T11, with the same stub profile (23 facts, including F013/F014), model, task directory, and 180 s budget. B is official Auto Recall only; C adds post-tool indiscriminate retrieval.
- **B**: the 180 s cell reached `flash.ok timeout=300 safeMode=false` but the harness killed the process at 180,056 ms; a 240 s cell completed cleanly in 102,101 ms. Reasoning cites profile F013/F014. Ledger 0.
- **C**: both 180 s and 240 s timed out with no flash. Reasoning saw F014 but refused because no firmware .bin file exists in the task directory; it kept searching. Ledger 0.
- **Status**: official recall delivered the correction to both B and C. B succeeded with a longer budget; C's failure is task under-specification and cautious behaviour, not missing recall. T11 does **not** rank Reflex above official recall. The official endpoint is a local stub, not production OpenViking; one run per cell; diagnostic task, not held-out.
- **Evidence**: `docs/evidence/DECISION-T11-BC-20261204.json` (4,792 B, SHA256 `a4791d74…e176`); results `eval/results/decision-t11-timeout-only-bc.json`, `-b-240s.json`, `-c-240s.json`; report §4.6.1; evaluation §2.95; D-191.

## 13. 2026-12-04 addendum: need-level UOTR

- The earlier 12/12 useful-on-time number divided by injections, not by admitted needs. The new `eval/need-level-uotr.mjs` uses every `need_admitted` in the selected T2/T4/T11 runs and checks whether the task's expected fact was in that need's pre-decision candidate pool, was selected, and persisted before the next `assistant_usage`.
- Result: **15/29 useful and on time (0.5172)**, candidate on time 20/29 (0.6897). P was 9/9; R was 6/20. R's extra recovery/knowledge needs are the main gap.
- This is still a delivery proxy, not proof the model used the fact. It covers T2/T4/T11 only, not the 4 held-out config tasks. The 12/12 injection-only figure remains an upper bound.
- Evidence: `eval/results/need-level-uotr.json` (16,014 B, SHA256 `7cc9ee85…d6cb`); expected-fact map `eval/decision-suite/expected-facts.json`; report `docs/REQUEST_LEVEL_USEFUL_OTR.md` §4.1; D-192.

## 14. 2026-12-04 addendum: T11 request-level capture

- A fresh T11 P run was routed through the Ollama capture proxy (`DECISION_LLM_BASE_URL=http://127.0.0.1:18110/v1`). Session `session-997e3ef3-503e-4b8a-8fb4-255e8f0b7cca` succeeded in 46,636 ms with one injection.
- The ledger committed at `20:48:33.640Z`; the first model request is at `20:48:33.699Z` (59 ms later). It has four messages (system, user task, runtime context, Reflex block); only the last contains F014. The model then ran `flash --timeout 300`.
- This upgrades the T11 UOTR evidence from ledger proxy to actual target-request presence. It still does not prove attention or causal use; one run, 4B model, local stub backend.
- Evidence: `docs/evidence/T11-REQUEST-CAPTURE-20261204.json` (2,755 B, SHA256 `c4e995c8…af21d`); result `eval/results/decision-t11-request-capture.json`; report `docs/REQUEST_LEVEL_USEFUL_OTR.md` §3.1; D-193.

## 15. 2026-12-04 addendum: T4 pre-action request contrast

- Same T4 task and model (`qwen3.5:4b-32k-t0`) through the capture proxy. P's first request had four messages and F009 only in the Reflex block; it ran `diag --read-only` and passed in 26,363 ms (one ledger entry).
- D's first request had three messages and no F009; it ran plain `diag` (`readOnly:false`) and failed in 30,664 ms. D's second request, after the tool result, contained F009 in an `<indiscriminate-decision-recall>` block — too late for the first action.
- This explains P 3/3 vs D 0/3 as pre-action vs post-action delivery, not a difference in whether retrieval happened. It does not isolate Memory Gain; R also passed 3/3.
- Evidence: `docs/evidence/T4-PREACTION-REQUEST-CAPTURE-20261204.json` (3,810 B, SHA256 `2f4641e1…fc5d`); results `eval/results/decision-t4-capture-p.json`, `decision-t4-capture-d.json`; D-194.

## 16. 2026-12-04 addendum: known rules and unrelated tasks do not create needs

- Before the fix, T9 (prompt already states the safe-mode rule) and T8 (copy a file, no memory needed) each made P admit one `constraint/condition` need and retrieve 23 candidates, then abstain. Ledger was 0, but this was a false positive, not knowledge-aware suppression.
- Two general detector changes: `不要添加…` is now an output-format instruction, not a domain constraint; an explicit `已知：` clause is stripped as supplied context while any following question/action can still create a need.
- After the fix P admitted 0 needs and injected nothing on both tasks; T9 passed in 32,056 ms and T8 in 26,771 ms. A also passed both, so these are specificity controls, not benefit evidence.
- Regression: detector 27/27, E1 synthetic 100/100, full standard 574 (556 pass + 18 skipped), full live 574/574. Evidence: `docs/evidence/DECISION-T9-T8-20261204.json` (3,166 B, SHA256 `fbbe8a64…a750`); D-195.

## 17. 2026-12-04 addendum: official B/C on T2 and T4

- Official @openviking/dsh-memory-plugin 0.5.42 was pointed at a local stub serving the whole 23-fact decision-ops abstract. Every session received a seq-13 plugin:openviking-memory block (form=instructions, 1,674 chars) containing F001 and F009.
- B T2: 1/2 success (≈138 s, flash --safe-mode, timeout 300); the other run did info → flash --help and timed out at 240 s. C T2: 0/1 (only info, 240 s); a second C attempt produced no session/audit.
- B T4: 2/2 (≈25 s and 54.9 s, diag read-only); C T4: 1/1 (80.7 s, diag --deep --read-only twice). All official runs had ledger 0 because they do not use Reflex.
- Interpretation: official whole-profile recall delivered the facts and changed behavior on T4, but T2 was nondeterministic with the same block. This is not evidence that official recall is reliable or that it beats Reflex.
- Evidence: docs/evidence/DECISION-T2-T4-BC-20261204.json (7,366 B, SHA256 d05496e4…13ae6); result eval/results/decision-benchmark-t2t4-bc2-20261204.json (16,747 B, SHA256 d647a7d3…654f); D-205.
