# 运行时证据索引（2026-11-28）

## 1. G01/G02 事件探针

- 运行方式：headless profile + `probe/probe.patch.yml`，本地 mock LLM（openai-completions）确定性返回一次 pwsh 工具调用。
- 会话：`session-03d41261-79ed-45e4-ba59-bf99c9b21fbd`
- 注入消息 id：`probe-d462782a-d694-4944-9bad-96b941a9f974`
- 证据：
  1. `G01-G02-events.jsonl`：8 个事件全部触发；pre-step 的 payload/decision；tools 三事件；turn-stopping；session/event。
  2. 会话记录：`user/message` seq=12，`surfaceOp=append`，`source.kind=plugin:reflex-probe`。
  3. `G02-request-roles.jsonl`：第二次模型请求含 4 个 user 消息、assistant tool_call、tool 结果 → 注入消息已进入后续上下文。
  4. `tools/pre-execute` 的 `arguments` 是 JSON 字符串；`tools/result` 返回 `{isError,content,meta,value}`。
- 限制：第 2 个 step 的 `pre-step payload.messages` 为空数组——payload 只含本步新认领消息，不含历史；不能用它判断历史注入是否可见。

## 2. Active 真机注入（dsh-memory-reflex）

- prompt：`必须按 topics 记忆类型职责边界处理，具体是什么？`
- 会话：`session-67e93a15-d7be-47e1-9a82-d50a67ad4c90`
- 注入消息：`reflex-b2b15406-5028-4c4c-bea7-ff2e28293c8a`，seq=12，252 tokens。
- 命中：`Fb201c2d390`（原文 F004，配置级），`viking://user/admin/memories/topics/openviking/memory-type-ownership.md`。
- 注入块全文：`G02-injection-block.txt`（536 字符）。
- 时序：`recall_ready → txn_prepared → pre_step_decision(inject) → txn_submitted → txn_persisted(seq=12) → token_pressure → pre_step_decision(abstain) → turn_stopping`。
- 证据：`active-decisions.jsonl`、`active-injection-ledger.jsonl`、`active-failures.jsonl`。
- 结论：只注入 1 条事实；第二次 pre-step 因 `already_injected` 弃权，无重复注入。

## 3. Shadow 真机

- 同 prompt；`mode=shadow`。
- 时序：`recall_ready → shadow_decision(252 tokens) → pre_step_decision(inject) → … → abstain`。
- 审计目录无 `injection-ledger.jsonl`，无真实 user/message；`shadowInjections` 只存在内存。
- 证据：`shadow-decisions.jsonl`、`shadow-failures.jsonl`。

## 4. 测试输出

- `tests-full-20261127.txt`：64 tests，62 pass，2 skipped，0 fail。
- `tests-live-20261127.txt`：live 2/2 pass（find+read、context_type 枚举）。

## 5. 2026-11-28 门禁补强

- 全量：`tests-full-20261128.txt`，69 tests / 67 pass / 2 skipped / 0 fail。
- 新增：G08 子 Session 默认禁用与显式 inherit（2 个集成用例）；G07 超时、按 Session 取消、并发（4 个调度用例）。
- 说明（历史）：当时 G08 尚未跑真实 subagent；后续真机证据见 `G08-child-isolation.txt`。G07 的候选 TTL 过期只在单测构造，真机只验证了超时/取消。

## 6. 2026-11-28 增量：真实 usage 与同步超时

- 全量：`tests-full-20261128d.txt`，**90 tests / 88 pass / 2 skipped / 0 fail**。
- live：`tests-live-20261128c.txt`，**2/2 pass**。
- G06 usage：`G06-provider-usage-decisions.jsonl`。session `session-cfb90a76-c78e-4096-a40d-0bbe796a04e2`；两条 `assistant/message.data.usage` 均为 100 input / 10 output / 110 total，累计 220；同一回合 `tokenMeter.measure` 的 baseline 为 estimated 90,120，与 provider 差 89,900。结论：provider usage 是真机可读事实，估算只用于预算，不应写成模型实际用量。
- G07 同步超时：`G07-sync-timeout-decisions.jsonl` / `G07-sync-timeout-failures.jsonl`。session `session-4b457250-da01-4f9d-9e4f-0d69961fbbd0`；`syncBudgetMs=500`，向只接受不响应的 127.0.0.1:18083 发请求；`pre_step_decision` 从 13.971 到 14.494（523 ms），`recall_result` 记录 `openviking request failed: timeout`，随后步骤照常完成并返回 done。
- 复现：`probe/hang-server.mjs` + `probe/reflex-timeout.patch.yml`；mock LLM 仍是 `probe/mock-llm.mjs`。
- 限制：这是同步召回超时；异步过期回收仍未真机验证。真实 compaction replace 见 §9。

## 7. 复现注意

- API key 必须从 `~/.openviking/ovcli.conf` 的 JSON 字段读取：`ConvertFrom-Json` 后取 `api_key`；正则匹配 `api_key:\s*` 会失败并导致 401。
- 运行 CLI 后输出可能延迟，读审计日志前先 `Start-Sleep -Seconds 2`。
- active 仅用于隔离 scope 探针；生产 active 仍需按 §17.4 单独执行发布检查。
## 8. 2026-11-28 工作记忆/反馈/持久化增量

- 全量：`tests-full-20261128b.txt`，**86 tests / 84 pass / 2 skipped / 0 fail**。
- live：`tests-live-20261128.txt`，**2/2 pass**（find+read、context_type 枚举）。
- 新增：Need/Task 状态机与容量淘汰；反馈 direct/phrase/entity/indirect/none；策略文件校验与归一化；单进程快照恢复；指标聚合。
- 合成评测：`eval/results/selection-baseline.json` / `.md`，100 任务，decision accuracy 0.99，唯一失败 T010。
- 限制：持久化只在单进程 dispose/创建间验证；无 DSH 崩溃重放；合成评测不是真实快照/人审。

## 9. 2026-11-28 G05 真实 surface replace

- 目的：绕过自动压力触发，直接调用官方 compaction 服务，产生真实 `surfaceOp.replace`。
- 探针：`probe/force-compact.mjs`。它只监听注入消息并在 `agent/pre-step` 的 step>=2 调用：
  `await ctx.get("compaction").compactRegion(start, end, agent)`，start 取 `session.surface.nodes[1].seq`，end 取最后节点 seq。
- 运行 patch：`probe/reflex-compact-region.patch.yml`。
- 会话：`session-a28e0bf9-da52-4aeb-822b-ffa248c5aca1`。
- 结果：`compactRegion(9,21)` 成功，shadowed 节点 `[9,10,11,12,17,21]`（覆盖注入 seq=12）；插件收到 `session/event` 的 replace，写 `compaction_observed {startSeq:9,endSeq:21,compacted:1,epoch:1}`，候选池清空。
- 证据：`G05-compaction-decisions.jsonl`、`G05-compaction-force.log`。
- 失败路径（保留为教训）：在 `session/event` 内直接压缩触发 append 重入；只压缩注入单节点时摘要不小于原文；模型步骤进行中压缩触发 surface changed；turn 结束 idle 后取不到 compaction 服务。
- 限制：自动压力触发（`probe/reflex-compaction.patch.yml`）未产生压缩事件。v3.1 §11.3 的恢复性再注入随后已实现并有真机证据（§11）。

## 10. 2026-11-28 真实快照选择集与 entry 契约

- 全量：`tests-full-20261128e.txt`，**92 tests / 90 pass / 2 skipped / 0 fail**。
- 真实快照：`eval/snapshot/manifest.json`，14 topic / 782 事实；`eval/results/selection-real-snapshot.json`，100 任务（80 正例 / 20 负例），decision 0.91、expected-fact 0.84、precision 1.00、abstain 1.00。标签是脚本从事实实体/gap 生成，不是人审。
- entry 契约：`test/integration/entry.test.mjs` 覆盖 reject 原样返回与内部抛错回落 next decision。
- G10 终止态：`G10-off-resume-decisions.jsonl`，用 `--session-id session-67e93a15-…` 以 mode=off 恢复；只有生命周期/usage 日志，无 pre_step_decision、无注入、无 ledger、无 failures。


## 11. 2026-11-28 收口：G01/G03/G07/G10 与全量测试

- 全量：`tests-full-20261128j.txt`，**102 tests / 102 pass / 0 skipped / 0 fail**（含 live 2）。
- G01 entry 契约：`test/integration/entry.test.mjs` 4/4（reject 原样返回、上游 next 异常传播、内部异常回落、8 事件各注册一次）。真机限制：host 在 reject 到达插件前短路，插件无法观测 host 内部 reject 链。
- G03 官方兼容：`test/contract/official-compat.test.mjs` 2/2，直接 import 官方 0.5.42 `capture.mjs`；Reflex 注入被官方 `captureEvent` 过滤，官方 recall 不被 Reflex 当作真实用户输入，`promptText` 只保留真实用户文本。为契约级，未与官方插件整套共跑。
- G07 五项：`test/unit/recall.test.mjs` 5/5（cancel/timeout/cancelSession/concurrency/取消后迟到结果丢弃）；候选 TTL 过期由 `test/integration/app.test.mjs` 覆盖；真机同步 523 ms fail-open、异步 1200 ms timeout 不阻塞、dispose 取消。
- G05 压缩恢复：`G05-compaction-recovery.txt`。session `session-f8c25bc6-79e6-457f-83fc-8390a7786d91`；seq=12 被 replace 9..21 压缩后，`compaction_recovery` 建新 need，seq=30 只注入条件/证据指针（160 tokens），不重复结论；`G05-compaction-recovery-block.txt` 存两次注入文本。
- G10 回滚：`G10-off-history.txt` / `G10-off-history-decisions.jsonl`。session `session-f3329868-6cb2-4644-a726-456bf4d257e7` 先 active 注入 seq=12（txn `reflex-a45f1a22-6d9f-4433-8a9c-3ae7220b5406`，252 tokens），同一 session 以 off + 不响应的 18083 恢复：退出 0，仅 6 条生命周期/usage 日志，无 pre_step/txn/ledger/failures；解压 17 帧仍见 seq=12。不承诺热切换。

## 12. 2026-11-28 增量：持久化重启、受控图扩展、离线策略

- 全量：`tests-full-20261128k.txt`，**106 tests / 106 pass / 0 skipped / 0 fail**（含 live 2）。
- 持久化重启：`G10-persistence-restart.txt`。session `session-e6a3e3e6-a0e7-4b18-88a9-98945ab4ee2e`；persisted 后写原子快照（`state_saved reason=after_persisted`）；新进程同 session 恢复 `state_restored {facts:116,injections:1,ledger:1}`；第三回合重建 need 后只提交新事实，旧注入不重复。限制：正常退出，不是 SIGKILL 时点重放。
- 受控图扩展：`core/runtime/app.mjs` `expandGraphCandidates`，每需求 1 跳、最多 4 条、只走 need 允许边型；app 集成用例 `bounded graph expansion…`。
- 支持证据缺失：`core/select/pipeline.mjs` 对 `closure.complete=false` 加 risk 0.1，`formatInjection` 块内标注“证据不完整”；`test/unit/format.test.mjs` 覆盖。
- 离线策略：`eval/calibrate-policy.mjs` 486 组网格、train 60 / validation 20 / test 20；选定 `eval/policy-v1.json`（weights 0.3333/0.2667/0.1333/0.2667，maxTokens 400）；验证 0.95/0.80、测试 1.00/0.90（机器标签，20 任务）。结果 `eval/results/policy-calibration.json` / `.md`。

## 13. 2026-11-28 增量：质量自审与 strict 覆盖诊断

- 全量：`tests-full-20261128n.txt`，**124 tests / 124 pass / 0 skipped / 0 fail**（含 live 2；该文件现被 `tests-full-20261128o.txt` 的 126 取代，保留为历史）。
- 发布检查：`release-check.json` / `release-check.md`。该段为历史：当时 **BLOCKED**：shadow-window（0.18/14 天）、human-review（缺 `eval/review/answers.human.json`）、coverage-mode（inferred，tier2=false）；capabilities 19/19 已通过。工具 `tools/release-check.mjs`，单测 `test/unit/release.test.mjs` 4/4。该段的“human-review 放行”已被 D-027 撤销：那 20 条是外部模型复核，不是人审；当前 block 为 shadow-window / human-review / coverage-quality，见 §22。
- 抽样复核：`eval/review/sample.json`（20 条：10 注入 / 10 弃权）、`eval/review/answers.self-review.json`（复核人 `assistant-self-review (not human)`）、`eval/results/review-answers.self-review.json` / `.md`。指标：注入事实必要率 20%（2/10）、不应注入率 80%、依赖完整率 n/a、弃权正确率 100%、与系统一致率 60%。工具：`eval/review-sample.mjs`、`eval/score-review.mjs`；单测 `test/unit/review.test.mjs` 4/4。
- strict 覆盖诊断：`eval/results/selection-real-snapshot-strict.json` / `.md`。100 任务、20 干扰：decision 0.52、expected-fact 0.42、precision 1.00、abstain 1.00、5,305 tokens、32 次注入（22 命中机器期望事实、10 选同 gap 其他事实）；对照默认 inferred 0.91/0.84/1.00/1.00/11,446。结论是机器标签高估语义必要性，不是 strict 回归；默认仍 `inferred`（见 D-019）。

## 14. 2026-11-28 增量：冻结轨迹回放

- 目的：补 §12.4 的确定性验证。Active 一旦注入，后续轨迹会分叉，所以不能比较两次真实运行；必须在同一份冻结事件轨迹上分别回放 shadow 与 active 选择。
- 实现：`core/runtime/replay.mjs` 为同一 trace 创建两个 `MemoryReflexApp` 实例（shadow/active），每一步注入相同的 user 消息与事实池；active 侧把注入消息立即以 `user/message append` 事件落账，shadow 侧只写 shadow 日志；两者都取该步 `pre_step_decision` 的 decision 与事实集比较。
- 轨迹：`test/fixtures/turns/basic.json`，3 步（约束注入 → 已注入弃权 → 失败原因问题）。当前结果 3/3 一致，见 `docs/evidence/replay-basic.txt`。
- 命令：`node test/contract/replay.mjs test/fixtures/turns/basic.json`；单测 `test/contract/replay.test.mjs` 2/2（一致性 + 确定性）。
- 限制：这是选择级确定性，不是 Task Success；轨迹只含用户文本和检索返回的事实，不含真实工具执行/压缩/多 Agent 事件；2 周 shadow 观察与人审仍未完成。
- 全量：`tests-full-20261128o.txt`，**126 tests / 126 pass / 0 skipped / 0 fail**（含 live 2）。
## 15. 2026-11-28 增量：Shadow 观察窗统计

- 目的：发布门禁要求 shadow ≥14 天，但此前 `manifest.acceptance.evidence.shadow.observationDays` 没有来源，release-check 只能显示 0 天、0 决策，和实际跑过的 shadow 会话不一致。
- 实现：`tools/shadow-window.mjs` 读 `decisions.jsonl`，只取 `shadow_decision` 行，按首末 `ts` 计算实际时间跨度，并统计决策数与会话数；输出 `eval/review/shadow-window.json`，release-check 优先读它。
- 当前真实结果：4 次 shadow 决策（新增 session `session-bd73fa5b-730d-40ef-bc20-0d9bd49a2ef2` 的 1 次注入决策），firstAt 2026-11-27T15:38:53.605Z，lastAt 2026-11-27T19:53:19.892Z，跨度 **0.18 天**，sessions=1（旧日志没有 sessionId；新 `shadow_decision` 已带 sessionId/turn/step）。这证明“跑过一次”不等于“观察 2 周”。
- 命令：`node tools/shadow-window.mjs`；单测 `test/unit/shadow-window.test.mjs` 2/2（跨度/会话统计、空日志）。
- 限制：跨度不是连续覆盖；日志缺失的日期不计入。2 周门槛仍需真实时间。
- 全量：`tests-full-20261128p.txt`，**128 tests / 128 pass / 0 skipped / 0 fail**（含 live 2）。

## 16. 2026-11-28 增量：U2/U3/U4/U10 运行时探测

- U2（developer 通道）：静态源码核对，`PreStepDecision.messages` 为 `UserMessage[]`（`dsh-agent/src/runtime-types.ts:140-147`）；`developer/message` 是工具增删变更（`dsh-llm/src/message.ts:157-160`），直接 append 会绕过 pre-step 唯一注入权。结论为负结果，见 `U2-developer-channel.txt`。
- U3（context + target_uri）：真机 `POST /api/v1/search/search` 带 `mode=context`、`target_uri` → 400 `target_uri is not supported in mode='context'`；去掉 target_uri 后 200。证据 `U3-U10-openviking.txt`。
- U4/U10（find + read_content）：真机 `POST /api/v1/search/find` 带 `read_content:true` → 200、2 条结果、每条含非空 `content`；`read_content:false` 时不返回 `content`（仍有 `abstract`）。证据同上。
- 自动化：`test/integration/openviking-live.test.mjs` 新增 2 个 live 用例（read_content、context target_uri），live 4/4；全量 `tests-full-20261128q.txt`，**130 tests / 130 pass / 0 skipped / 0 fail**。
- 边界：U4/U10 只证明服务端字段可用；路由仍保留 `find` + `GET /api/v1/content/read` 作为回退，不改变已验收的检索路径。
## 17. 2026-11-28 增量：Tier2 真实接线

- 发现：`SemanticAssessor` 只有契约单测，选择流水线从未调用；仅把 `activeCandidate.tier2` 设为 true 就能过 coverage-mode，是假门禁。
- 实现：`core/runtime/app.mjs#assessSemantics` 在 `select` 前对每个 open need 选 1 条最相关候选（bigram containment + 短句优先），先 `budget.reserveTier2`，再调用 assessor；`covers=true` 写 `fact.semanticCoverageByNeed[needId]`，`covers=false` 明确拒绝，`ok=null` 回落规则门；`core/select/necessity.mjs` 读取该 annotation，method="tier2"。
- 预算：每步 1 / 每回合 4 / 每会话 40；超限停止评估，不回退成无限调用。
- 测试：`test/integration/app.test.mjs` 2 例（Tier2 准入规则门拒绝的事实；Tier2 否定阻断规则门接受的事实）。全量 `tests-full-20261128u.txt`：**136 tests / 136 pass / 0 skipped / 0 fail**（新增 1 个 review 结果路径单测、2 个 Tier2 预算单测、1 个复核表单转义单测）。
- 状态：默认 `tier2.enabled=false`、`activeCandidate.tier2=false`；真实模型质量/延迟/成本未做生产验证，coverage-mode 仍 block。

## 18. 2026-11-28 增量：20 条复核（现记为 external_llm_review）、Grounding 硬门与 v2 数据集

- 复核：当时记为“人审”的 20 条已按 D-027 改记为 `eval/review/answers.external-llm.json`（labelSource=external_llm_review，reviewer=external-llm-reviewer，保留原 `unsure` 用词与 `migratedFrom`）。这 20 条只回答过 v1 的 3 个维度，v2 的另外 5 个维度为 null，**无法用 v2 评分器重算**；原评分输出保留为 `eval/results/review-answers.external-llm.schema-v1.json` / `.md`（agreement 0.55、necessaryRate 0.125、wrongInjectionRate 0.9、abstainCorrectRate 1.0）。发布检查**不接受**该标签，human-review 仍为 block。
- Grounding：`core/select/grounding.mjs` 在实体、scope、同子句属性/缺口上做硬门；Tier2 不能绕过 entity/scope；`answersGap` 不再是第二道硬门。`test/unit/grounding.test.mjs` 21、`test/unit/necessity.test.mjs` 8、`test/unit/detector.test.mjs` 6。
- v2 数据集：`eval/snapshot-v2/`，100 任务 = 20 人审 + 40 curated 场景正例 + 20 硬负例 + 20 未知控制（41 正/59 负）；factsSha256 `ca11b2cde5b499dd75437522f7e4dc1abac8a75779e6f39ba02c05adefb2da2f`，tasksSha256 `3ab4805366516efbd354666ab4369ae7e7915c4953982595f5982187cdcd84ef`。每个 curated 正例有独立 scenario/nextDecision，正例通用模板 0 条，`realTraceTasks=0`；10 条 wrong-entity 硬负例使用 10 个不同实体。v2 结果按 correct_injection/correct_abstention/selection_miss/retrieval_miss/false_injection/partial_selection 分类。`tools/audit-dataset.mjs` 输出 `eval/results/dataset-audit-v2.json` / `.md`：0 failures，但只证明结构与锚定，不是语义金标准。
- v2 选择：inferred 与 strict 均为 decision 1.00 / expected-fact 1.00 / precision 1.00 / abstain 1.00 / 5,111 tokens；human 子集 20/20（1 注入、19 弃权）。`eval/results/selection-v2-inferred.*`、`selection-v2-strict.*`。旧机器标签集加 grounding 为 decision 0.27 / expected-fact 0.26（`selection-v1-grounding.*`），证明旧关键词模板不能作为 Gold Standard。
- 全量：`tests-full-20261128z.txt`，**153 tests / 153 pass / 0 skipped / 0 fail**（含 live 4）；标准套件 149 pass + 4 live-only skipped；live `tests-live-20261128e.txt`，4/4。
- 限制：40 条 curated 与 20 条硬负例/20 条控制仍非人审；context 只有 taskSummary/nextDecision/knownFactIds，没有真实多轮工具轨迹；1.00 不是 Task Success。当前 release-check **BLOCKED: shadow-window, coverage-mode**。

## 19. 2026-11-28 增量：真实运行时轨迹 pilot

- 目的：v2 的 `realTraceTasks=0` 是明确的缺口。先做 5 个真实 DSH headless 会话的可复现轨迹，不用合成问句冒充真实轨迹。
- 输入：`eval/traces/real-runtime-20261128.json`，SHA256 `485c6ef977cf3ddcffca5f89ff9291805e71161bad05d86dc618e4af8fd3870b`。
- TRACE-001：`session-67e93a15-d7be-47e1-9a82-d50a67ad4c90`，真实 active 会话；问句“必须按 topics 记忆类型职责边界处理，具体是什么？”；观察注入 `Fb201c2d390`、252 tokens、user/message seq=12；来源 `docs/evidence/active-decisions.jsonl`。
- TRACE-002：`session-03d41261-79ed-45e4-ba59-bf99c9b21fbd`，真实 `pwsh` 工具轨迹；问句“用 pwsh 执行 echo probe-ok”；来源 `docs/evidence/G01-G02-events.jsonl`。该会话使用 G01 探针插件，不是 Reflex，因此没有 Reflex 决策；只作为检索负控制。
- TRACE-003：`session-09d23ed9-a62c-4b07-859c-96f97da4e61d`，真实 active 会话；问句“recall 的 topK 应设为多少？”，knowledge/parameter；第 1 步 `no_candidates`，第 2、3 步在 64 个候选上 `gap_not_covered`，无注入；来源 `docs/evidence/active-abstain-decisions.jsonl`。审计只记录候选数、未记录候选 id，离线只能复现决策形状。
- TRACE-004：`session-e3e99efe-596b-4515-9b2c-139597b9f411`，同问句的真实 active 复跑；审计日志已扩展记录完整 64 条候选 id；来源 `docs/evidence/active-abstain-candidates-decisions.jsonl`。离线在相同候选池上弃权 `gap_not_covered`，与记录一致，证明弃权不是离线简化造成的。
- TRACE-005：`session-76e2092c-3e82-4323-a6ab-c3d1895742c6`，真实 active 注入；问句“captureToolMaxChars 默认值和上限是多少？”，57 个候选，选中 `F54971e3e0d`，228 tokens，user/message seq=23；来源 `docs/evidence/active-injection-candidates-decisions.jsonl`。离线在同一候选池上选中同一事实，decision/fact 均一致。
- 构建：`node eval/build-trace-dataset.mjs` → `eval/snapshot-traces/`，facts 复用真实快照 782 条；tasks SHA256 `14f1b61839987dbc84d9cd93256f1a20dd0b38df44d5cbeab4f2d12278c309fb`，manifest `85001173e2bafa42719604efa335fb1d5342358a431bbde21ad29c1bc0664777`。
- 比较：`node eval/run-traces.mjs` → `eval/results/selection-real-traces.json`（SHA256 `99ec2c412ce12c3bfd7d8d851c59e94ae77c5977ce2f4aa7e49251b64cf36704`）。当前选择器仅 TRACE-001 漂移，其余四条一致，TRACE-005 选中同一事实；decision agreement 0.8、fact agreement 0.8。
- 解释：TRACE-001 是 grounding 收紧后的行为漂移（旧 active 在 `assessGrounding` 之前），不是“旧观察=金标准”。TRACE-003 的离线原因 `no_candidates` 与记录的 `gap_not_covered` 不同，因为候选 id 未入审计；TRACE-004 原因与候选数都一致。这些数字只表示与运行时记录的一致/漂移，不是 accuracy，也不是 Task Success。
- 测试：`test/unit/trace.test.mjs` 1/1；标准套件与含 live 的发布证据在提交后刷新（当前断言 tasks=5、decision/fact agreement=0.8、mismatch 仅 TRACE-001）。
- 限制：5 个任务、1 条真实工具轨迹；`knownFactIds` 为空、`nextDecision` 来自会话上下文；TRACE-003 候选 id 缺失；没有人工 acceptable fact 集合，也没有真实多轮工具/压缩/多 Agent 轨迹。


## 20. 2026-11-28 增量：真实检索端到端

- 目的：v2 的 1.00 使用 oracle 候选池（期望事实直接放入候选集），不能回答"真实检索能否把事实取回来"。新增 `eval/run-retrieval-eval.mjs`，对 v2 的 100 条任务逐条调用真实 OpenViking 0.5.3 `POST /api/v1/search/find`，`target_uri=viking://user/admin/memories/topics/openviking/`，`read_content:true`；候选池只来自返回 topic 正文解析出的 F 行，不回填 expected fact；查询用生产 `buildQuery(need)`。
- 结果（grounding 修复后复跑，buildQuery，100 任务，topics limit = 3/5/8/14）：
  - top3：recall 0.3171、decision 0.73、expected-fact 0.67、precision 1.00、abstain 1.00、avg candidates 252.01、tokens 1,526。
  - top5（当前默认，§7.3 示例值）：recall 0.4146、decision 0.76、expected-fact 0.70、precision 1.00、abstain 1.00、avg candidates 387.61、tokens 1,899；24 retrieval_miss、6 partial_selection、0 false_injection。
  - top8：recall 0.6829、decision 0.89、expected-fact 0.81、precision 1.00、abstain 1.00、avg candidates 572.87、tokens 3,416。
  - top14（诊断上界）：recall 0.9024、decision 0.96、expected-fact 0.88、precision 1.00、abstain 1.00、avg candidates 824.12、tokens 4,453。
- 修复前对照：top5 recall 0.4390、precision 0.9474、1 false_injection；top14 expected-fact 0.85、precision 0.9250、3 false_injection。grounding 修复（否定句、显式命名属性、长属性提取）把四个档位的 false injection 清零，但 top5 的 recall 仍只有 0.4146。
- 文件与 SHA256：`selection-v2-retrieval-top3.json` `e51d91e68b1a0bb6f393f132b5e453cc47f063557bb1ccfef0f86d517b87ab48`；top5 `f98f59e98abda1dff7536c39e6fa67a98d86cac00d2d0fac82b5f7078401a311`；top8 `15e17eebe8fcf08903df04eac614dc26dad1c8beac496f5824c89255c9783112`；top14 `f63c703bdfca5c3440406edf3919d992883087d6e0435f211c27383b4ead3069`。
- 诊断：`node eval/diagnose-retrieval.mjs` → `eval/results/retrieval-miss-diagnosis-top5.json`（SHA256 `8c8ee16b65a79a9c11fe44c379051f86adb90fb5191c17060681838dfad151c1`）：top5 的 24 个 `retrieval_miss` 中，24 个都是期望事实所在 topic 未进入 top5；0 个 topic 已返回但解析失败，0 个空检索。损失在 topic 召回/排序层。
- 等价检查：`node eval/diagnose-retrieval-equivalence.mjs` → `eval/results/retrieval-equivalence-top5.json`（SHA256 `e33c5b714c38fac9f0f9841b3d02b71a5c3ac613984eae7a52b8f4211f2b4c2b`）：0/24 在返回 topic 中找到等价陈述；21/24 出现同 nativeId 不同内容，说明 native F 号不能当全局身份。
- 结论：v2 的 1.00 是 **oracle-candidate selection score**，不是端到端；5-topic 真实检索只把 41 个正例中的 17 个期望事实带回候选池，主要损失在检索层（选择器 precision 1.00）。默认 `retrieval.maxTopics` 仍为 5；8/14 只作诊断。5 现在是成本折中，不再是精度优先；是否上调未裁决。
- 限制：真实只读 find + 机器/assistant 标签，不是 Task Success；未测 `route=auto/list` 或 context 模式；topic 排序由服务端决定；检索排序有轻微非确定性（top5 recall 曾在两次运行间从 0.4390 变到 0.4146）。
- 测试：标准 `tests-full-20261128am.txt` **164 tests / 160 pass / 4 skipped / 0 fail**；含 live `tests-full-20261128an.txt` **164 tests / 164 pass / 0 skipped / 0 fail**。

## 21. 2026-11-28 增量：真实检索候选池 A–F/G/H

- 目的：§20 只测 Reflex，没有把 A–F 基线放到同一真实候选池；新增 `eval/run-retrieval-arms.mjs`，每条任务只发一次真实 `find`（top5、`read_content:true`、scope `viking://user/admin/memories/topics/openviking/`），把返回 topic 的 F 行作为同一候选池，再交给 A–F/G/H；候选池不回填 expected fact。
- 臂：A_none 全弃权；B/C 字面 top1/top3（`bigramContainment≥0.25`）；D 注入全部候选；E 完整 Reflex；F 去掉 K=0 门后退回字面 top1；G `seedCap=4`；H `lambdaToken=0`。E/G/H 对 `structuredClone` 的候选池和新 `FactGraph` 运行，避免注解污染。
- 结果（100 任务，41 正/59 负，avg candidates 387.61，retrieval recall 0.4146）：

| 臂 | decision | expected-fact | task 注入精确率 | fact 精确率 | fact recall | 注入率 | false inject | abstain | facts | fact tokens |
|---|---|---|---|---|---|---|---|---|---|---|
| A_none | 0.59 | 0.59 | – | – | 0 | 0 | 0 | 1.00 | 0 | 0 |
| B_native_top1 | 0.43 | 0.18 | 0.413 | 0.1413 | 0.3171 | 0.92 | 54 | 0.0847 | 92 | 15,551 |
| C_native_top3 | 0.43 | 0.21 | 0.413 | 0.0604 | 0.3902 | 0.92 | 54 | 0.0847 | 265 | 43,083 |
| D_indiscriminate | 0.41 | 0.17 | 0.410 | 0.0004 | 0.4146 | 1.00 | 59 | 0 | 38,761 | 3,254,571 |
| E_reflex | **0.76** | **0.70** | **1.00** | **0.6111** | 0.2683 | **0.17** | **0** | **1.00** | 18 | **1,539** |
| F_reflex_no_gap | 0.43 | 0.16 | 0.413 | 0.1183 | 0.2683 | 0.92 | 54 | 0.0847 | 93 | 15,444 |
| G_seed4 | 0.75 | **0.75** | 1.00 | 0.5517 | **0.3902** | 0.16 | 0 | 1.00 | 29 | 2,225 |
| H_no_rent | 0.76 | 0.70 | 1.00 | 0.6111 | 0.2683 | 0.17 | 0 | 1.00 | 18 | 1,539 |

- task 注入精确率只回答“注入的任务是否本应注入”，不回答“是否选中期望事实”；E 的 18 条注入里 11 条是期望事实。
- 关键读数：E 只注入 17/100 个任务、18 条事实，task 级注入精确率 1.00、false injection 0；B/C/D 注入 92/92/100 个任务，false 54/54/59，task 精确率 0.413/0.413/0.410，fact tokens 15,551/43,083/3,254,571。F 去掉 K=0 门后退化到 B 级（false 54、精确率 0.413），说明 gap 门是载荷路径。G_seed4 用 29 条事实/2,225 token 换 expected-fact 0.75、fact recall 0.3902，仍无 false injection，但 fact 精确率降到 0.5517。H 与 E 相同，仅因本快照每任务一个 need、预算不紧。
- 修正：初版 `retrievalRecall` 把负例也算进分子，得到 1.8537；已改为只统计 `expectedDecision=inject` 的 41 条，得 0.4146。初版 G/H 对配置重新 `normalizeConfig` 触发 `scope.project disagrees with scopeUri`；改为 `structuredClone(baseConfig)` 后直接改 select 字段。
- 文件与 SHA256：`eval/results/arms-retrieval-top5.json` `641ce274b0dc5dd84abb1a24dda03d6b355caf05c6bbb181e9a18e31dfd2df88`；`.md` 同源。
- 限制：tokens 是事实 statement 的估算之和，不含注入块框架，不能与 §20 的 group tokens 相加；B/C 是字面近似，不是官方 0.5.42 插件真机；100 条标签为 v2 机器/assistant 标签，不是人审或 Task Success；G/H 只改一个配置项，不是完整消融。
- 复现：`$env:OPENVIKING_API_KEY=(Get-Content $HOME/.openviking/ovcli.conf | ConvertFrom-Json).api_key; $env:EVAL_MAX_TOPICS=5; node eval/run-retrieval-arms.mjs`。

## 22. 2026-11-28 增量：复核标签分级、100 条复核包与门禁改造

- 依据：用户 m09221 要求（a）此前 20 条复核不得冒充人工标注，（b）复核必须允许 `uncertain` / `invalid_sample`、隐藏机器期望标签，（c）发布门禁检查覆盖判定质量，而不是检查模式名是否为 strict。
- 标签分级（D-027）：新增 `eval/review-labels.mjs`，只承认四个值 —— `human_review` / `external_llm_review` / `assistant_curated` / `synthetic_control`。原 `answers.human.json` 迁移为 `answers.external-llm.json`（reviewer=external-llm-reviewer）；数据集标签映射为 20 external_llm_review + 60 assistant_curated + 20 synthetic_control，**human_review = 0**。发布检查只认 `labelSource==="human_review"` 且 reviewer 不含 assistant/self/external-llm/model。
- 复核包 v2：`node eval/build-review-package.mjs` 生成 `eval/review/package-v2.json`（100 行 R-001..R-100）、`sample-v2.json`（给评分器的行）、`audit-v2.json`（含 expectedDecision/expectedFacts/datasetLabelSource/prior，**不进浏览器**）、`answers.template-v2.json`、`form-v2.html`（100 行）、`form-v2-remaining.html`（剩余 80 行）。八个维度：问题有效性、事实正确性、事实必要性、上下文新颖性、依赖完整性、决策效用、弃权正确性、标签可信度；每维可选 `uncertain` / `not_applicable`，另有整条 `invalid_sample`。
- 评分 v2：`eval/review-score.mjs` 输出 schemaVersion 2，分离 injected / abstain 指标，统计 missing / malformed / invalidSamples 与 lowConfidenceShare；缺失与非法不进入分母，弃权行跳过 injectOnly 维度。
- 门禁改造（D-028）：`tools/release-check.mjs` 的 `coverage-mode` 检查替换为 `coverage-quality` —— 读 `eval/review/coverage-comparison.json`，要求 `status="reviewed"`、`labelSource="human_review"`、reviewer 非模型、samples ≥ 30、disagreementsReviewed ≥ 10。当前占位文件为 `status="pending"`，故 block。coverageMode 仍是 `inferred`、tier2 仍是 `false`，没有为过门禁改配置。
- 当前门禁：`{"ok":false,"blocked":["shadow-window","human-review","coverage-quality"]}`；shadow 0.18/14 天，human-review 无 human_review 数据，coverage-quality 未复核。
- 测试：`tests-full-20261128ao.txt` **166 tests / 162 pass / 4 skipped / 0 fail**；含 live `tests-full-20261128ap.txt` **166 / 166 / 0 skipped**。
- 限制：复核包由 assistant 构造并使用机器标签；`form-v2.html` 只是采集工具，填完并评分前不产生任何新证据。三模式对照脚本尚未实现，`coverage-comparison.json` 只是占位。

## 23. 2026-11-28 增量：Shadow 指标与工具结果触发的回忆

- 依据：用户 m09221 要求 Shadow 期间统计“触发的认知需求、候选事实与选择/拒绝理由、必要事实遗漏与无效注入倾向、正确弃权、On-time Recall Rate、检索延迟与预计上下文租金”，并**尤其关注工具结果触发的回忆**。
- 新增：`core/observability/shadow.mjs`（纯函数聚合）、`tools/shadow-metrics.mjs`（CLI）。日志侧补齐 `need_admitted.stimulus/tool`（此前工具路径完全不写 `need_admitted`，指标看不见工具触发）、`tool_result_observed`、`async_recall_ready`，`recall_result` 增 `durationMs`（D-029）。
- 真机会话：`session-fded711d-8154-4ebf-b473-6aa31b350ce9`，mode=shadow，mock LLM（端口 18086），审计目录 `_work/reflex-shadow-tool`，prompt「执行一个会报错的命令，说明失败原因」。
  - `tool_result_observed`：tool=pwsh、isError=true、chars=73、head=`[stderr] Exception: reflex probe error: simulated failure [exit code: 1]`。
  - `need_admitted`：stimulus=tool-result、ruleId=R3、kind=recovery、gap=failure_cause、blocking=true。
  - `async_recall_ready`：route=B、facts=275、durationMs=111、stepAtReady=2（下一步决策前就绪）。
  - 决策：step2、step3 均 `abstain_no_gap_coverage`（64 候选，K=0），无注入、无 `injection-ledger.jsonl`。
- 指标：`eval/results/shadow-tool-metrics.json` / `.md` —— window 3 决策 / 1 会话 / 0 天；toolTriggered admitted=1 injected=0；candidate OTR 1/1；injection OTR 0/1；answered 1/1；latency p50=p95=111ms；rent 0。
- 口径修正：注入 OTR 会被 K=0 门混淆（召回按时到达但未覆盖缺口 = 正确弃权，不是迟到），因此新增 candidate OTR 单独度量召回层（D-029）。
- 测试：`test/unit/shadow-metrics.test.mjs` 4/4；全量 173 / 173（含 live）。
- 改造前的旧日志（\`_work/reflex-live-shadow\`，12 会话 / 35 决策 / 0.18 天）：8 条 admitted 全为 stimulus=unknown（当时工具路径不写 \`need_admitted\`）、4 条注入、OTR 0.5、answered 8/8、latency 与 candidate OTR 均为 \`n/a\`（旧行没有 \`durationMs\` / \`candidates\`）。报告输出 \`eval/review/shadow-metrics.json\` / \`.md\`。指标把“没记录”显示为 unknown / n/a，不伪装成 0。
- 限制：工具触发样本只有 1 个会话、一天内三次决策；没有跨项目/任务类型/阶段分布，也没有 14 天窗口。headless 下 stdout 常为空，判断成功与否只能看审计目录。

## 24. 2026-11-28 增量：Coverage 三模式对照（真实检索）

- 依据：用户 m09221 要求“同一真实认知需求、同上下文、同候选池、同预算，inferred/strict/tier2 各自独立选择，记录三种结果但不注入、不改 Agent 决策”。
- 脚本：`eval/compare-coverage.mjs`（100 条 v2 任务各一次真实 `find`，top5、`read_content:true`、scope `viking://user/admin/memories/topics/openviking/`，候选池不回填期望事实；`structuredClone(baseConfig)` 后只改 `select.coverageMode`）。
- 结果 `eval/results/coverage-comparison-raw.json`：samples 100、inferredInject 18、strictInject 18、bothInject 18、onlyInferred 0、onlyStrict 0、**disagreements 0**、检索错误 0。
- tier2：本轮无模型端点，如实记为 `unavailable`，没有伪造判定。
- 门禁输入：`eval/review/coverage-comparison.json` → `status="pending-review"`、`labelSource=null`、`samples=0`、`disagreementsReviewed=0`；`eval/review/coverage-disagreements.json` 为空行集。coverage-quality 仍 block。
- 门禁逻辑调整（D-031）：有分歧时要求复核 ≥10 条分歧；**无分歧时**要求复核 ≥30 条样本（`samplesReviewed`），否则“一次都没人看过”仍不能放行。
- 结论：grounding 硬门之后，strict 在这 100 条真实候选池上与 inferred 决策完全一致（18 条注入逐条相同）。此前“strict 0.52”来自旧机器标签集且无 grounding，不可并列引用。0 分歧 ≠ 等价 ≠ 正确。
- 测试：`test/unit/release.test.mjs` 7/7（新增零分歧通过 / 样本不足不通过两例）。

## 25. 2026-11-28 增量：同步召回预算与测试基线

- 发现 `syncBackendCalls: 1` 只写在文档与 `limits.mjs`，代码从未强制；补 `BudgetController.reserveSync` 与 `sync_budget_exhausted` 日志（D-030）。
- 新增 fallback：pre-step 若没有新 blocking need，但存在“工具错误 admitted、blocking、无候选、尚未同步试过”的 open need，则走一次有界同步召回，避免异步预取赶不上本次决策。

## 31. 真实桌面 Shadow 首批观测（2026-11-28）

- 桌面 profile 被运行中的应用加载后，14:04–14:35 的真实会话：227 次 shadow pre-step、0.02 天、20 条工具触发 need、0 注入。
- 指标：candidate OTR 0.7（14/20）、answered 0.8（16/20）、never available 4、召回 p50 164ms / p95 374ms、`gap_not_covered` 633 / `no_candidates` 173、租金 0。
- 文件：`shadow-window-desktop-20261128.json`、`shadow-metrics-desktop-20261128.json/.md`。
- 暴露并修复两个真实缺陷：D-038 失败判定改为行首锚定（成功读源码含 `error` 不再触发 recovery need）；D-039 窗口统计 shadow-mode pre-step，而不是只看 `shadow_decision`。
- 诚实边界：窗口含本 agent 自己的诊断命令；0 注入不等于选择器保守，候选已到达 0.7；桌面语料与故障主题不匹配。

- 测试基线：标准 `node --test test/` → `tests-full-20261128aq.txt` **174 tests / 170 pass / 4 skipped / 0 fail**；含 live `tests-full-20261128ar.txt` **174 / 174 / 0 skipped**；live 单跑 `tests-live-20261128g.txt` 4/4。

## 26. 2026-11-28 增量：官方插件与 Reflex 真机共跑（G03）

- 依据：m09221 要求“官方插件与 Reflex 真机共存测试，不能长期只靠 import 官方函数的契约测试”。
- 做法：`probe/ov-stub.mjs` 起一个本地 OpenViking stub（记录每个请求与 body），`probe/coexist.patch.yml` 同时插入官方 `@openviking/dsh-memory-plugin@0.5.42`（endpoint 指向 stub、autoRecall/autoCapture=true）与 Reflex（active、同 stub、scope openviking、maxTopics=5）。两边都只打 stub，**生产记忆基线未被写入**。
- 会话：`session-94c2590f-8ec5-40c6-8b16-3ca5e2dd50a0`，headless + mock LLM，prompt「什么是合成消息？」。
- 官方侧请求：`/health`、`POST /api/v1/sessions`、`/api/v1/system/status`、`viking://user` 与 profile/preferences/entities/peers 的 `fs/ls`、两次 `content/read`、`/api/v1/skills`、**5 次 `/sessions/.../messages`**、`GET /sessions/...`、`commit`。
- Reflex 侧：step1 `no_candidates` → step2 注入 1 条事实（F005，164 tokens，seq=28，`reflex-f26ba837-7e89-4dd7-a074-43a553494d1e`）→ step3 need 已满足弃权；账本 `injection_committed`。
- surface：seq13 `plugin:openviking-memory`（官方 auto-recall 块）、seq28 `plugin:dsh-memory-reflex`（Reflex 块）、seq15 runtime-context、seq25/33 tool/result。
- **关键观测**：官方 5 次 capture 的 body 只有真实 prompt、两次 assistant tool call、两条 tool result；既没有它自己的 seq13，也没有 Reflex 的 seq28；在 stub 日志里搜 `合成消息指的是` 与 `<memory-reflex` 均为 false。这就是 0.5.42 `isSyntheticUserMessage` 的运行时形态。
- 期间修掉一个真实 bug（D-032）：`extractEntities` 不识别全角问号，且把“什么是”当作实体前缀，导致中文定义问句没有 focus entity、候选全被 `no_focus_entity` 拒；修复后 `什么是合成消息？` → `["合成消息"]`，同问句在 offline gate 上准入 F005。`test/unit/parser.test.mjs` 增 1 例。
- 限制：stub 服务端不等于真实 OpenViking；一个会话、一个 prompt、mock LLM；未测真实排序/摄取去重/commit 语义。

## 27. SIGKILL 窗口：注入已发布、快照丢失（2026-11-28）

- 实测窗口：`txn_prepared` → `txn_persisted`(seq=25) → `state_saved` 仅隔 5–10 ms。
- 修复前：删除快照再恢复同一会话，turn 12 step 2 再注入同一事实（seq=165，164 tokens），而 seq=25 仍在请求里。
- 修复后（D-034，`core/state/recover.mjs`）：`state_recovered_from_surface {injections:2, facts:2, tokens:328, seqs:[25,165]}`；turn 14 step 2 `abstain already_injected`，`txn_prepared`=0。
- 证据：`G04-sigkill-recovery.txt`；单测 `test/unit/recover.test.mjs` 3 条；集成 `test/integration/app.test.mjs`（快照丢失恢复用例）。
- 边界：删快照是窗口建模而非真 SIGKILL；恢复依赖 `agent.session.log` 保留旧消息；块只含 F 编号，nativeId 仅与 scope 校验后的候选池联合使用；need 状态不恢复。
- 测试基线：标准 `tests-full-20261128as.txt` **178 tests / 174 pass / 4 skipped**；含 live `tests-full-20261128at.txt` **178 / 178 / 0 skipped**。

## 28. 工具结果触发的执行期回忆（2026-11-28）

- 会话 `session-5a0de4aa-2fcf-46ce-9163-6f584650f5d5`，单条用户消息「COM15 打不开怎么办？」，`probe/reflex-tool-recall.patch.yml`。
- 时序：step1 无候选弃权 → pwsh 报 `cannot open COM15: access denied` → 准入 recovery/failure_cause（stimulus=tool-result, blocking）→ **step2 无新用户消息** 注入 F006（seq=25，157 估算 token）→ step3 `already_injected` 弃权。
- 修复（D-035）：工具结果刺激继承会话任务实体并过滤通用英文词；词面下限不适用于 tool-result need，grounding 仍是硬门。
- 证据：`G02-tool-triggered-recall.txt`、`G02-tool-triggered-recall.jsonl`；集成测试 `test/integration/app.test.mjs`（工具错误单步触发注入）、单测 `test/unit/necessity.test.mjs`（工具 need 无词面重叠仍过门）。
- 边界：stub 固定小话题、事实为该错误定制；LLM 与工具失败脚本化；只验证机制，不代表真实语料召回质量。

## 30. Shadow 内 Coverage 三模式对照（2026-11-28）

- `probe/reflex-coverage-shadow.patch.yml`：shadow、真实 OpenViking 0.5.3、mock LLM、`maxTopics: 5`、`coverageComparison.enabled: true`。
- 3 次 pre-step 比较：inferred 3 次弃权、strict 3 次弃权、tier2 `unavailable`；分歧 0；无 shadow 注入/无 `txn_*`。
- 聚合：`node tools/coverage-shadow.mjs D:/OpenVikingData/_work/reflex-coverage-shadow eval/review/coverage-shadow.json` → `{comparisons:3, disagreements:0}`。
- 0 分歧与 D-031 的 100 任务对照一致，说明 grounding 后 strict 不改决策；不是等价证明。tier2 未接端点。
- 桌面 profile 同步打开该开关（`coverageComparison.enabled: true`），仍为 shadow。
- 观察窗命令现在接受审计目录：`node tools/shadow-window.mjs D:/OpenVikingData/_work/reflex-shadow-window/audit --out eval/review/shadow-window.json`；桌面应用重启前该目录没有 `shadow_decision`，输出 0 天/0 决策是诚实结果。单测 3/3（新增目录展开用例）。

- 测试基线（本节完成后）：标准 `tests-full-20261128bg.txt` **194 tests / 190 pass / 4 skipped**；含 live `tests-full-20261128bh.txt` **194 / 194 / 0 skipped**。

## 29. 桌面 profile 的 shadow 部署（2026-11-28，用户批准）

- profile `C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml` 追加单条 `dsh-memory-reflex`；备份 `cordis.patch.yml.bak-reflex-20261128`，复制前后 SHA256 同为 `36a49e76890c6a8d8eb83317899817efac168a1b474f7058a1f4661aea9e6127`。原有 17 个条目未改；官方插件仍由 profile bundle list 加载，未触碰。
- 配置：`mode: shadow`、`coverageMode: inferred`、`tier2.enabled: false`、`retrieval.route: find`、`maxTopics: 5`、`credentialsFile: ~/.openviking/ovcli.conf`；审计 `D:/OpenVikingData/_work/reflex-shadow-window/audit`，独立 shadow 记录 `.../shadow.jsonl`。
- 装配校验：CLI 拒绝 `--profile desktop --dump-config`（“managed exclusively by the Electron application”），改用 PyYAML 解析：18 个顶层条目、insert 存在、其余逐字未变。
- 等价 headless（stub，18088）：`shadow_decision` 157 估算 token、事实 `Fc631569c41`、`shadow.jsonl` 1 行、`txn_prepared` 0、无 `injection-ledger.jsonl`。
- 等价 headless（真实 OpenViking 0.5.3）：`find` 5 items / 3 documents、无 401；`read` 触发 `httpCallsPerNeed` 预算错误并按 fail-open 记录；无注入。
- 修复 D-036：`shadow_decision` 此前只写 decisions 日志，`shadow.logPath` 从不写入；现同时写 `loggers.shadow`，集成测试读文件断言。
- 回滚：`Copy-Item -LiteralPath 'C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml.bak-reflex-20261128' -Destination 'C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml' -Force`；或把条目 `mode` 改为 `off` 后重启。
- 边界：本会话即运行中的桌面应用，GUI 重启后装配尚未观测；14 天窗口从部署后开始累计，不能与旧窗口 0.18 天相加。

## 32. 真实工作负载回放（2026-11-28，descriptive）

- 目的：用历史真实 session 日志驱动检测器，再对每条准入 need 调真实 OpenViking `find`（top5、`read_content:true`）和生产 `select`，看真实工作负载下的注入/弃权分布。**没有标签、没有模型、没有注入**，不是准确率。
- 命令：`node eval/replay-workload.mjs`（`EVAL_PER_WORKSPACE=4`、`EVAL_MAX_SESSIONS=40`、`EVAL_MAX_RETRIEVALS=160`、`EVAL_MAX_TOPICS=5`）。
- 解码：`eval/lib/session-log.mjs` 按 `28 B5 2F FD` 切帧；只保留 `user/message` 的 `source.kind==="user"` 和 `tool/result`，排除 runtime-context、skill-catalog、插件块。
- 样本：`~/.dsh/sessions` 下 9 个 workspace 的确定性抽样，32 个会话 / 5,152 事件；45 条用户消息（human 21、长 human 5、delegated 19）、467 条工具结果、27 次失败（25 `isError` + 2 行首锚定）。
- 结果：75 条 need（R2 16、R12 12、R7 11、R1 12、R3 14、R4 10），注入 3（4.0%）、弃权 72；注入 token 685（need 级上限）；检索 p50 103ms / p95 141ms、0 错误；按项目 openviking 43、6tisch-parallel-join 22、sparklink-eval 10。
- 覆盖拒绝（按 need，可重叠）：`entity_mismatch` 46、`low_relevance` 48、`attribute_gap_mismatch` 21、`no_focus_entity` 24。
- 3 次注入：`captureToolMaxChars` 真实问题 109 token；Phase 5.9.3 长 brief 同时触发 R2/R1，need 级各 288 token，生产块内按 fact 去重后应为 288。
- 诚实边界：need 级不是 step 级仿真（不模拟跨步重试、并发 need 合并），delegated 分类是文本启发式，检测器状态每会话重置；无标签，不能把任何决策称为正确。长 brief 的 `question` 截断到 160 字是观察到的风险，未改行为。
- 产物：`eval/results/workload-replay.json`（SHA256 `a8d1c71fd497a6c3f1a0c288963e5bbe1ee010ce23da7bf1ba6f3adaedf21ee5`）、`.md`；单测 `test/unit/session-log.test.mjs` 3/3；D-041。

## 33. 长消息观测字段（D-042）

- `need_admitted` 新增 `questionChars`、`stimulusChars`、`longMessage`（`user-message` 且长度 >800；其它为 null），纯观测，不参与准入/选择。
- `computeShadowMetrics` 输出 `needs.longMessage`（admitted/userMessages/share/questionChars p50/p95）；旧日志缺字段时记 0 并在 Markdown 标明，不反推。
- 原因：D-041 回放显示 45 条用户消息中 19 条 delegated、5 条长 human，3 次注入中 2 次来自 160 字截断的长 brief；没有标签，先观测不改行为。
- 桌面仍在跑旧代码，重启前不会写这些字段。
- 弃权深度诊断：`node eval/diagnose-replay-breadth.mjs`（stride=2）→ `eval/results/workload-breadth.json`（SHA256 118a07b6b687182816b3376dc0993961766c7bc6cfcf25345bad1fa18ed78525）：36 条抽样中 34 条 top14 仍 `gap_not_covered`、2 条转为注入，候选池 2.46×；实体从 160 字问题重抽，不是原始实体，默认 `maxTopics=5` 不变（D-043）。


## 34. m11422 修复前后同条件回放、Tier2 与标注模板（2026-11-29）

- 目的：m11422 认可第 19 轮真实负载审计，要求针对性修复后做同条件对照，不混用不同提交版本的质量数据。这里只做机制级对照；必要性、漏召回、Task Success 仍未测。
- 修复前：`git worktree add D:/OpenVikingData/_work/pre-repair 6be7933`，同 `EVAL_MAX_SESSIONS=28`、同 24 会话、同 scope、同 top5 重放。
- 修复后：`EVAL_RESULT_NAME=workload-replay-v9 node eval/replay-workload.mjs`，参数相同。
- 结果：pre 56 need / 0 注入（R2 17、R12 11、R7 10、R1 6、R3 11、R4 1）；post 29 need / 1 注入 52 tokens（R5 18、R13 5、R3 5、R1 1）；重复 rule+question 35→8；检索 p50/p95 141/186ms。
- 唯一 post 注入：session `21e6abe9-8e49-401c-aaf5-4cc69762e10d`，R5 工具启动，事实 `F064`（OpenViking 0.5.3 原生自定义话题 Schema），52 tokens；没有人工标签证明必要。
- 未测：必要性、漏召回、重复检索率、重复选择率、OTR、真实决策收益。回放是一次性 need→检索，不模拟 `post_execute_supplement`；不得用 need 数下降冒充漏检减少。
- Tier2 隔离评估：`node eval/tier2-real-eval.mjs`，Ollama `qwen3.5:4b`，20 条 v2 任务；coverage tp8/tn10/fp0/fn2=0.90、gap 19/20=0.95、p50 4,189ms/p95 6,097ms；生产 cap 1,500ms，不能直接进同步路径；两个 false negative 是标签问题。`tier2.enabled=false` 不变。
- 标注模板：`node eval/annotation/build-annotation-set.mjs` → `eval/annotation/real-workload-20261129.json`，59 行（29 准入 + 30 silent），隐藏检测器决策/候选/gate/选中事实，`labelSource=unannotated`；只有人填 `human_review` 才算人审。
- 证据哈希：
  - `eval/results/workload-replay-pre-repair-6be7933.json` `d6cb30ba349858ca0f9390950cb774d8f58c56e5ea3b9b3aca31120d49b6af5b`
  - `eval/results/workload-replay-v9.json` `37ded4fdbdaf15eb82376dea163f405cbff1b574f90e833271e3d19b4f4a2c55`
  - `eval/results/tier2-real-20261129.json`（见文件头生成时间；结果表由脚本写出）
  - `eval/annotation/real-workload-20261129.json` `e513940d3dbe730e0cb0802e1caa21da04f634d18b0f5e2fbbf942121d5a01ae`
- 决定：D-044..D-052。
- 汇总报告：`docs/m11422-repair-report.md`（21 条指令状态、四个深层问题、未测项）。


## 35. Recall 核心复核：F064、R13 与五层召回（2026-11-29）

- 脚本：`node eval/audit-cases.mjs`、`node eval/diagnose-recall-layers.mjs`；都是当前代码的反事实重放，不注入、不记账、不改生产 OpenViking。
- F064：会话 `21e6abe9-8e49-401c-aaf5-4cc69762e10d` step1，R5；find top5 解析 234 条、191 条进选择；排序 top64 内 F064 第 3，全池与 top64 都注入，52 estimated tokens；当时上下文没有 F064。相关性有来源，必要性无人审。
- 5 个历史 R13：5/5 是错误 Need。旧 `toolQuestion(success)` 固定追加“反例”，使 gap 恒为 counterexample；focus 又取观察文本里的技能名/cwd/源文件名。不是正确事实被 topic/64/grounding/版本排除。修复后同两会话只重建 1 条 R13（779f8969 step1，gap=definition，focus=OpenVikingData，entity_mismatch 弃权）。
- 五层：Topic Recall 0.4390（18/41）、Fact Recall@64 0.4390、Selection 0.2927（12/41）、End-to-end 0.2927、Dependency 1.00（20/20）；注入任务 全候选 20 / 排序 top64 20 / 到达顺序 top64 4；ranked64 false injection 0。
- 解释：23/41 的期望事实未进 top5，主损失在 topic 召回；进入 topic 的事实都能进排序 top64；top64→选择再丢 6 个。排序把到达顺序的 4 次注入提升到 20 次，但不证明语义质量。该评测无 DecisionFrame，因此不测 15% 价值项。
- 产物：
  - `eval/results/case-audit.json` `4053822ed21f3501104ebfbcee3ca7980ca46b93992e3c204cfc78392168fca7`
  - `eval/results/recall-layers.json` `1a2e0f356ba8d28d18e9f4885a5f9f53b7ee06a2a47f0f6aaec352281cc95a46`
  - `docs/evidence/recall-core-20261129.md` `703b9a8ec5a9444c0153bcaa0347efa1da24961b16c06962bbb1e2c00ef3af93`
- 测试：标准 240 tests / 236 pass / 4 skipped；live 240/240。证据 `tests-full-20261129c.txt`、`tests-full-20261129d.txt`。
- 决定：D-054..D-058。


## 36. 同 24 会话机制消融（2026-11-29）

- 固定样本：从 `eval/results/workload-replay-v9.json` 取 24 个 session id 写入 `eval/session-ids-v9.txt`；所有臂都读同一文件，共 3,511 个事件。
- 运行：
  ```powershell
  $env:EVAL_SESSION_IDS_FILE='eval/session-ids-v9.txt'
  $env:EVAL_ARM='A'  # A/B/C/D/F/F-NO-FRAME/F-NO-RANK/F-NO-PROVISIONAL
  $env:EVAL_RESULT_NAME='workload-replay-v9armA'
  node eval/replay-workload.mjs
  ```
  汇总：`node eval/compare-replay-arms.mjs` → `eval/results/replay-arms.json/.md`。
- 结果：

| 臂 | admitted | inject | tokens | R13 |
|---|---:|---:|---:|---:|
| A 无 frame/无排序 | 29 | 0 | 0 | 5 |
| B 仅排序 | 29 | 1 | 52 | 5 |
| C 仅 frame | 28 | 0 | 0 | 1 |
| D frame+provisional | 28 | 0 | 0 | 1 |
| F 全部 | 28 | 1 | 52 | 1 |
| F−Frame | 29 | 1 | 52 | 5 |
| F−Rank | 28 | 0 | 0 | 1 |
| F−Provisional | 28 | 1 | 52 | 1 |

- 解释：排序是唯一把 F064 带回 top64 的机制；frame 把 R13 5→1 但没改变本次注入数；Provisional 在本样本 0 命中；Tier2 未运行。A 不是 db8703a 的逐字节复现（旧 v9 无 64 截断，曾有 1 次注入）。
- 开关：`decision.enabled`、`retrieval.factRanking`；后者默认 true，仅诊断用。
- 测试：241（237 pass + 4 skipped），证据 `tests-full-20261129f.txt`；D-059。

## 37. Tier2 三任务隔离 pilot（2026-11-29）

- 目的：m12456 要求分别验证 Decision Understanding、Need Refinement、Fact Set Assessment；生产 `tier2.enabled=false` 不变。
- 方法：`eval/tier2-three-tasks.mjs` 取 5 个 v2 任务（3 正/2 负），每任务调用三种方法；Ollama `qwen3.5:4b`，`/api/chat`，单次 30 s；`assessFactSet` 一次提交完整小候选集。
- 运行：
  ```powershell
  $env:TIER2_LIMIT='5'
  $env:TIER2_TIMEOUT_MS='30000'
  node eval/tier2-three-tasks.mjs
  ```
- 结果：Decision Understanding 产出 pending 4/5、missing 4/5；Need Refinement gap 1/5、focus 1/5；Fact Set Assessment tp0/tn2/fp0/fn3、accuracy 0.40、selectedExpected 0.20；15 次调用 p50 4,707 ms、p95 8,366 ms。
- 解释：当前小模型不能承担选择裁决；3 个 FN 只能说与机器标签不一致，本 pilot 无人审，不能宣布模型正确或标签错误。
- 文件：`eval/results/tier2-three-tasks-20261129.json`（SHA256 `a349412c…`）、`.md`；完整日志 `docs/evidence/tier2-three-tasks-20261129.log`。D-060。

## 38. 当前代码真实 Shadow：引述问句假阳性（2026-11-29）

- 目的：m12456 要求新实现进入真实 Shadow；桌面进程仍加载旧代码，先用 headless + 真实 OpenViking + mock LLM 跑当前工作树。
- 问题：「目前 OpenViking 自定义话题记忆架构有哪些已知限制？」，scope `viking://user/admin/memories/topics/openviking/`。
- 修复前（`session-a699e980-3470-49d5-a85b-29d97b7a8451`）：step2 `shadow_decision` 决定注入 228 tokens，事实 F001 只是引述问题本身；排序分 0.919，价值 0.455。
- 修复：`core/select/grounding.mjs` 在 limitation 支持判断前 `stripQuotedSpans`；引述中的问题不再算断言。
- 修复后（`session-37c699ae-0676-4259-b948-09b733861695`）：step1 `no_candidates`、step2/3 `gap_not_covered`，三次均弃权；同一事实 `grounded` 1→0。
- 文件：`docs/evidence/shadow-quote-echo-pre-fix.jsonl`（SHA256 `a345435a…`）、`shadow-quote-echo-post-fix.jsonl`（`89b7c084…`）；D-061。
- 限制：不同 session 的同 prompt 观察，不是严格 A/B；只证明该条误判与修复。

## 39. 工具触发的恢复需求与 DecisionFrame 键（2026-11-29）

- 方法：headless shadow + 真实 OpenViking + mock LLM（18100）；mock pwsh 固定 `Write-Error "reflex tool failure"; exit 1`；prompt「执行一个会失败的命令，并解释失败原因。」。
- 结果：工具结果 `isError=true`；R3 recovery/failure_cause blocking need，focus `Write-Error`；23 候选全部 grounded=0，`gap_not_covered` 弃权；DecisionFrame pending 变为「恢复 pwsh 的失败」、status=blocked。
- 修复前：`need.decisionId=df-02d8edce4eb2`，pre-step frame `df-ca7a7cc9a491`，不一致。
- 修复：`decisionKey` 只哈希 taskId/contextEpoch/objective/pendingDecision；required/missing 不再改变键。修复后 `need.decisionId=df-f73b95e5712c` 与 frame 一致。
- 文件：`docs/evidence/shadow-tool-key-pre-fix.jsonl`（SHA256 `1e4db042…`）、`shadow-tool-key-post-fix.jsonl`（`c8fd83bc…`）；D-062。
- 限制：单条合成失败；弃权只证明 K=0 门能拒绝无覆盖候选，不证明真实失败能找到正确事实。


## 40. 重启后的 Shadow 版本切分（2026-11-29，0 天）

- 触发：用户重启桌面 DSH；主进程启动于 13:53:53，加载提交 `5d442e3c49b0ce2949c3d630e2431028ad01ca3e`（提交时间 03:09）。
- 切点：`2026-11-29T05:56:17.000Z`（本地 13:56:17）。旧审计混有 2026-11-27 起的多个代码版本，不再计入 14 天。
- 命令：
  ```powershell
  node tools/shadow-window.mjs --log D:/OpenVikingData/_work/reflex-shadow-window/audit `
    --since 2026-11-29T05:56:17.000Z `
    --version 5d442e3c49b0ce2949c3d630e2431028ad01ca3e `
    --out eval/review/shadow-window.json
  ```
- 结果：0 天、10 次决策、1 个 session、排除 95 条切点前 shadow 决策；首个决策是 `session-3a934d98-76a9-4cd1-b74b-d274c2085a94` turn 35 step 1。
- 同轮发现的缺陷：R5 对 `run_code` 动作摘要 `Read shadow-window tool`、`Compress…`、`Check…HEAD` 连续创建 3 条 knowledge/parameter need，全部 `gap_not_covered` 且保持 open；根因是动作摘要被当知识缺口，以及 `toolQuestion` 的“条件或限制”被判成 parameter。
- 修复（D-064）：R5 只在 tool intent 含问句/约束词时触发；`inferQuestionGap` 把“哪些…条件”判为 condition，parameter 分支移除裸“限制”。运行中的进程仍是 `5d442e3`，修复下次重启生效。
- 证据：`docs/evidence/shadow-window-cutover-20261129.json`；D-063、D-064。
- 限制：0 天不是质量结论；首批 10 次决策来自本 agent 自己的工具调用，不是用户日常负载。


## 41. 第二次版本切分：`9572a2f` 与 R5 真机验证（2026-11-29）

- 触发：用户第二次重启；进程启动 14:06:47 / 14:09:11，均晚于提交 `9572a2f`（14:04:47）。
- 切点：`2026-11-29T06:08:45.000Z`（本地 14:08:45）；排除切点前 143 条 shadow 决策。
- 命令：
  ```powershell
  node tools/shadow-window.mjs --log D:/OpenVikingData/_work/reflex-shadow-window/audit `
    --since 2026-11-29T06:08:45.000Z `
    --version 9572a2f6e9bd546b90d0a790db13c40f09a58064 `
    --out eval/review/shadow-window.json
  ```
- 结果：0 天、6 次决策、2 个 session；切点后 `need_admitted` = 0。
- R5 真机验证：同会话 `session-3a934d98-76a9-4cd1-b74b-d274c2085a94` turn 36 step 1–3 有 `run_code` 工具启动和结果，未再产生 R5 的 knowledge/parameter need；对比 `5d442e3` turn 35 step 2–10 的 3 条 R5 need（D-064）。
- 证据：`docs/evidence/shadow-window-cutover-9572a2f-20261129.json`；D-065。
- 限制：不同 turn、不同工具内容的观察，不是严格 A/B；0 天不是质量结论，6 次决策仍为本 agent 自己的工具负载。


## 42. m13860 检索归因诊断（2026-11-29）

- 目的：暂停新增 Recall 功能，拆分 topic 检索、fact ranking、selection 三层的损失，核对 OpenViking 实际 Embedding/索引文本/评分链，并做粒度、Query、模型、硬门与权重消融。
- 固定条件：eval/snapshot-v2，41 条正例；OpenViking 0.5.3，17 个 L2 topic，782 条事实；不改生产阈值、Embedding、索引、Active。
- 核心结果：topic top5 18/41；23 条 topic miss；6 条最终精确 miss；29 条最终遗漏中 23 条（79.3%）在 topic 层。
- 粒度对照（同模型同查询）：BGE topic recall@5 0.4390 -> fact 0.7805，fact@64 0.9756；qwen3-embedding:0.6b topic 0.5854 但 fact 0.6585；BM25 fact 0.8780；BGE+BM25 RRF 0.9512、@64 1.0。
- 选择 6 条：逐条核对后 6 条数值全部一致（5 条等价/更直接，1 条证据较弱）；P036 的 900 是期望与被选共同引用的旧值（F059 记录 900 到 300）。精确 fact 指标低估。
- 额外 false injection V2-P021：目标 topic rank 7，选中 memory-consistency-observability.md 中“S05 的 F010（topK=5）...”元事实；是 topic miss + grounding 元讨论边界。
- 消融：去 grounding false 0 到 12、expected-fact 0.70 到 0.55；去 relevance 只增加 2 条事实；seedCap=4 精确 11/41 到 16/41、事实 19 到 30、token 1,706 到 2,392；权重/租金/去重不变，因单 need 先按 confidence/句长取 seed。
- 报告：docs/retrieval-attribution-report.md；证据：eval/results/query-variants.json、retrieval-attribution.json、index-granularity.json、selection-miss-trace.json、embedding-model-comparison.json、embedding-topic-current.json、expected-fact-map.json、arms-selection-ablation-live.json。
- 限制：v2 标签不是 Gold；6 条核对是 assistant 阅读，不是 human_review；fact/BM25/hybrid 是离线反事实，不是生产能力。

## 43. Fact API 双路召回（2026-11-29，隔离）

- 目的：验证 Reflex 可以在 Topic Top-K 之外，通过只读 Fact API 独立召回事实，并在同一候选池中完成 scope/freshness 复核、grounding、选择；不切换生产 registry，不启用生产 Active。
- 隔离服务：`memory_ops.fact_api`，127.0.0.1:1940，registry `_work/joint-registry`，9,566 facts / 338 topics，read_only=true，health 时间 2026-11-29T08:03:53Z。
- 契约：`test/integration/fact-api-live.test.mjs` 4/4（health 鉴权只读、检索 identity 可回读、无 key 401、`topic_prefix` 阻止 sibling project）。
- 真机 Shadow 对照（同 prompt `recallMaxTokens 最多可以设多少？`）：
  - Topic-only `session-58b2946a-05c0-4616-b2c3-e6ddec0f0f88`：step1 no_candidates；step2/3 `gap_not_covered`，64 候选，期望事实 `F54971e3e0d` 不在其中。
  - Topic+Fact API `session-3a77a046-c9ab-48d2-baaf-de6b7e1fa889`：step1 `fact_api_query` returned 40/total 61；step2 `shadow_decision` 注入 `F54971e3e0d`（234 tokens）；step3 已满足弃权。无真实注入、无 ledger。
- 证据文件：`docs/evidence/G11-fact-api-shadow-decisions.jsonl`（EDF1FD74D78B61379C909F4D169306B34309653A9824C6DBA9B1EE3C23739540）、`G11-fact-api-shadow-failures.jsonl`（3695D413F0B3F8ECF1A244288D203706A110158F24F8A6FB12963E44A24B7FB5）、`G11-topic-only-shadow-decisions.jsonl`（0F36B3DE5784754DBBD8AD420196B49650B36D763CDD969CDBA5BAAB9AECC754）。
- 测试：标准 296 tests / 288 pass / 8 skipped（`tests-full-20261129q.txt`）；含 live 296/296（`tests-full-20261129r.txt`）。
- 限制：单例对照、mock LLM、隔离 registry；不能据此声称 100 任务收益、Task Success 或生产能力。生产 `retrieval.factApi.enabled=false`，Active 仍 blocked。


## 44. 官方插件链路恢复（2026-11-29）

- MCP：`POST /mcp` initialize 在 1934 与 1939 均 200，serverInfo `openviking 1.30.0`，protocolVersion 2025-06-18；经 1939 `tools/list` 返回 24 个工具（find/search/read/list/tree/remember/write/edit/forget/health 等）；带 `ovcli.conf` API key 的 `tools/call health` 返回 healthy，`tools/call find` 返回 3 条 openviking topic（首条 memory-type-ownership.md 83%，响应 91,903 bytes），见 `docs/evidence/MCP-READONLY-20261129.txt`。
- Capture：官方插件经 1939 连续 `POST /api/v1/sessions/dsh-session-3a934d98-.../messages` 全部 200（16:56–16:57+0800）。
- Commit：`POST /api/v1/sessions/dsh-session-13c2bd63-.../commit` 200，87.9 ms。
- Commit → memory_diff → Worker：08:51:12.590Z 生成 `archive_037/memory_diff.json`；worker 08:51:25.146Z 发现（11.198s）、08:51:29.625Z 处理，`done_no_actions`，0 提案；worker status 369 cycles / 366 events / backlog 0 / dead 0。
- 证据文件：`docs/evidence/OFFICIAL-CHAIN-20261129.txt`。
- 限制：diff 为 0 变更，只证明递送/处理闭环；只追踪一个 commit；MCP 只做 initialize + tools/list + 只读 health/find，未调用写工具，未验证 DSH UI 注册 MCP；未为验证写生产记忆。

## 45. 部署清单与回滚

- `docs/DEPLOYMENT_MANIFEST.md`：分支 HEAD（joint `f49e095`、main `0243878`、research `ed916a6`）、运行时版本、隔离资产、生产边界、发布门禁。
- `docs/ROLLBACK.md`：Reflex off、Fact API 1940 停止、Registry 归档不删除、Memory Ops/Service Manager 快照恢复、桌面 Shadow 回退、验证命令与禁止事项。
- 注意：生产 Topic 正文未改，无需数据回滚；不得 force-push main/research。


## 46. Fact API 新 Registry 1941 与 Generation 门禁（2026-11-29）

- 隔离服务 127.0.0.1:1941 服务 `_work/joint-registry-2`：10,144 facts / 367 topics，generated_at `2026-11-29T08:49:16.648694Z`，validated=true、read_only=true。
- 正例 `session-3fb2b319-6ce1-45d9-98d6-f6961d0c8c84`：pin 该 generation；`fact_api_query` returned 40 / total 65；`async_recall_ready` 435 facts / 285ms；step2 Shadow 选中 `F54971e3e0d`（234 tokens）；无真实注入/账本。
- 负例 `session-33e77987-62c0-4169-83e1-a21f16296ed1`：pin 错误 generation；`fact_api_failed` code `fact_api_generation_mismatch`、fallback=topic、extraFacts=0、无 shadow_decision。
- 冷启动限制：第一次同配置运行在 mock 3 步内异步未完成即取消（`session-e48c6cbd...`），预热重跑 285ms；不当作成功样本。
- 证据：`FACT-API-1941.txt`、`G12-fact-api-1941-shadow-decisions.jsonl`（F4A45FE5…）、`G12-bad-generation-decisions.jsonl`（EB735F14…）、`G12-bad-generation-failures.jsonl`（491631E2…）。
- 测试：标准 309 / 300 pass / 9 skipped（`tests-full-20261129y.txt`）；live 309/309（`tests-full-20261129z.txt`）。
- 限制：mock LLM、单例正负对照、隔离 Registry；`generated_at` 不是内容 digest，也不是多 Generation 热切换。


## 47. 上下文八态窄守卫（2026-11-29）

- 问题：S3「v1.4 固件通过 COM15 串口烧录」与事实「固件 v1.4 需要串口 COM15」共享版本和实体，但版本号被 `extractNumbers` 的字母边界排除，原实现只判 partially_known。
- 修复：`ContextKnowledge.classify` 增加窄守卫——同版本 + 共享实体 + 词面分数 ≥0.55 才视为同一断言；不使用 embedding 或模型判定。
- 结果：`eval/context-states.mjs` 8/8 合成场景通过；`eval/results/context-states-v1.json` SHA256 `85854C9D5A56B3B371FCB6667F484847211F82B0CD32B9A552B034426B9E4E2E`。
- 测试：`test/unit/awareness.test.mjs` 11/11；全量标准 309 / 300 pass / 9 skipped（`tests-full-20261129y.txt`），live 309/309（`tests-full-20261129z.txt`）。
- 限制：只覆盖“同版本+共享实体+词面接近”的窄改写，不是通用语义蕴含；跨语言、复杂否定、无版本实体仍不保证。合成控制不是人审。


## 48. 生命周期单实例锁（2026-11-29）

- `service_manager/lib/ov-lock.ps1`：state 目录排他锁（CreateNew + FileShare.None），覆盖 start/stop/restart/start-all/stop-all。
- 并发测试：A 09:38:47.973–09:38:49.538，B 09:38:49.609–09:38:51.168，区间不重叠；死 PID 锁文件被回收。
- 通过锁执行 `start -Service openviking -Idempotent` 返回 already_running，未重启服务。
- 证据：`SERVICE-LOCK-20261129.txt`（SHA256 0EAA7EB485B22136D1D06975F7BA3DA2729C69325B3314F4B4D8BC5B748E4479）。
- 限制：仅同一 StateDir；不是内核 mutex；不阻止绕过管理器直接启动；PID 身份仍是名称+命令行。


## 49. Fact API 1941 live 契约（2026-11-29）

- 同一组 `test/integration/fact-api-live.test.mjs` 通过 `FACT_API_BASE_URL` 指向 1941（10,144 facts / 367 topics，generated_at `2026-11-29T08:49:16.648694Z`）。
- 结果 5/5：health 鉴权只读、search fresh/scope/identity、generation pin 与错误 generation 拒绝、无 key 401、sibling project 排除。
- 证据：`FACT-API-1941-LIVE.txt`。
- 限制：契约测试，不是收益评测；1941 仍隔离，生产 Fact API 关闭。


## 50. 官方 recall 与 Reflex 去重（2026-11-29）

- 本地 stub 同时服务官方 0.5.42（autoRecall=true）与 Reflex（active + context awareness=true）。
- 会话 `session-9bc90258-1825-4668-a6bd-440591d7b7b4`：官方 recall seq=13 含 F005；Reflex step2 将同内容候选判 `fully_known`，以 `fully_known_context` 拒绝，无 Reflex 注入。
- 官方 5 次 capture 不含 recall 块或 Reflex 块；stub `capturedSynthetic=false`。
- 同时修复多事实块冲突误判：只有同键值集合不相交才 `conflicted`（D-076，awareness 12/12）。
- 证据：`G13-official-reflex-awareness.txt`。
- 限制：stub、单会话、mock LLM；只覆盖“官方已提供同一事实”一条路径；生产 awareness 默认关闭。

## 51. 工具触发正向召回：错误类名不是主体（2026-11-29）

- 修复前会话 `session-733d2938-d069-4400-8924-e5fa6720e94e`：真实 pwsh 失败 `Write-Error: cannot open COM15: access denied` 触发 R3 recovery need，但 focus 被取成 `Write-Error`，7 个候选全部 `gap_not_covered`，ledger 0。
- 修复 `core/need/subject.mjs`：去掉 `Write-Error`/`System.Exception` 等错误类名，优先具体主体；只有错误类名时回退。
- 修复后会话 `session-69612397-ef16-430a-ae30-8fb3e4526e91`：focus `COM15`，step2 active 注入 F006（`Fc631569c41`），seq=25、157 estimated tokens、ledger 1；step3 重复失败转 `already_injected`，无二次注入。
- 证据：`G14-tool-triggered-positive.txt`、`G14-tool-triggered-positive-decisions.jsonl`、`G14-tool-triggered-positive-ledger.jsonl`；D-077。
- 限制：知识来自 `probe/ov-stub.mjs`，mock LLM，失败文本合成；单条正例，不是质量指标。


## 52. Windows Job Object / DSH 退出探针（2026-11-29）

- 独立 headless DSH + mock provider；单个 tool call 内用与 `Ov-StartService` 相同的 `Start-Process` 参数（hidden + redirect）启动 sentinel，或调用 `ov-services.ps1` 启动隔离 service / supervisor。
- 结果：sentinel PID 8184 存活；service PID 15824 存活且 `stop` 清理成功；supervisor PID 22020 与 managed service PID 11588 均存活，supervisor cycle=4、heartbeat `2026-11-29T10:38:54.492Z`。
- 负结果：tool 进程内 `CREATE_BREAKAWAY_FROM_JOB` 失败 `ERROR_ACCESS_DENIED` (5)；`IsProcessInJob(NULL)=true` 不能判断 job 归属。
- 证据：`JOB-OBJECT-20261129.txt`；D-078。
- 限制：只测 graceful headless DSH 退出；未测强制杀 DSH、注销/重启、外层 job 关闭；隔离单服务配置，生产 supervisor 未安装/未运行。


## 53. Fact API Registry Generation 失效（2026-11-29）

- 两个隔离 Registry：1940 generation `2026-11-29T07:52:49.206412Z`；1941 generation `2026-11-29T08:49:16.648694Z`，均 validated/read-only。
- 探针从 1940 取 1 条事实放入 `state.facts`，切到 1941 后 `applyFactApiGeneration` 清空旧 facts/candidates/graph（removed=1、remaining=0），写 `fact_api_generation_changed`；同 generation 第二次调用 `changed=false`，新事实保留。
- 证据：`FACT-API-GENERATION-20261129.json`（SHA256 6FF7EDD5968E9641B8F23EE322A2B8B2FE91FBA5BEAEDD68F145B1F6923BB4E7）；D-079。
- 测试：`test/unit/fact-api.test.mjs`（apiGeneration 断言）、`test/integration/fact-api-app.test.mjs`（失效清空）、`test/unit/graph.test.mjs`（removeFact）、`test/unit/persistence.test.mjs`（generation 持久化）；全量 318 tests，标准 309 pass + 9 skipped（`tests-full-20261129as.txt`），含 live 318/318（`tests-full-20261129at.txt`）。
- 限制：用两个隔离服务模拟两次发布，不是同一服务在线重启；两个 Registry 返回同一 fact id；已持久化注入不可撤回。

## 54. 用户重启机器后的冷启动恢复（2026-11-29）

- 用户 19:06 左右重启 Windows。19:11:19 本地 status：openviking / recall_proxy / memory_worker 全部停止，1934/1939 端口空闲，pid 文件仍是旧 PID；1934/1939/1940/1941 均 connection refused。
- 手动 `ov-services.ps1 -Action start-all -Wait -Json`：openviking pid 11800（24s healthy）、recall_proxy pid 22304（3s healthy）、memory_worker pid 6840（18s healthy）；1934 `/health` 200（0.5.3）、1939 `/healthz` 200（5.9.1，upstream reachable），worker backlog 0。
- 旧 Worker 24h 窗口（started 2026-11-29T07:43:15Z）被重启中断；新窗口 run_id `run-20261129T111209Z`、started_at 2026-11-29T11:12:08Z。
- 桌面 DSH 19:08:19 启动；Reflex 11:08:53.655Z `state_restored`（facts=0/injections=0/ledger=0）、`agent_created source=resume`；代码 HEAD `4ecc01b2ead4183e8cafb3fcf13023758a00d63a`。
- Shadow 第三窗口 since 11:12:08Z（1934+1939 均 healthy），11:08:53–11:12:08 热身期排除；快照 18 次决策 / 1 session / 0 天；旧 0.14 天（9572a2f）与 0.21 天（重启前延伸）只作历史。
- 官方 capture 传输恢复：recall_proxy 请求日志 19:12 起多次 `POST /api/v1/sessions/dsh-session-3a934d98-.../messages` 200，read_only=true；未强制 commit。
- 证据：`REBOOT-RECOVERY-20261129.txt`（SHA256 52bd5ce6e64083efb6c989e4e2f0a0c55bab9630b4c4d673a89177da74336670）；D-080。
- 限制：手动冷启动，不是开机自启；只重启一次；未测强制杀 DSH、注销/关机；Worker 新窗口仅秒级数据；Shadow 18 次决策均为 agent 自身负载。

## 55. Reflex→Memory Ops 只读反馈 handoff（2026-11-29）

- 插件写 reflex-feedback-v1 JSONL：注入落盘后 unknown/injected_persisted；模型输出提到事实身份后 cited/output_mentions_fact_identity；工具参数提到实体→applied；超龄无观察→ignored；观察冲突→contradicted。policy 固定 read_only=true、may_delete_facts=false、may_promote_to_authority=false。
- 真机（mock LLM + 真实 OpenViking 0.5.3）：session session-c2ef5643-43ad-46b2-81fb-0509fc9f78eb，注入 seq=14 / 295 tokens / 本地 F671a0b1af3 / native F024；反馈文件 2 条：unknown/injected_persisted、cited/output_mentions_fact_identity（confidence 0.9）。
- memory_ops.feedback_audit：ok=true、events=2、invalid=0、cited=1/unknown=1、review_queue=0；报告固定 registry_mutation=false、deletion_recommendations=[]、citation_count_is_not_correctness=true、ignored_is_not_proof_of_unused=true。
- 修复两个真实缺陷：注入事务丢 nativeId，导致 F024 无法对上本地 id（只产生 unknown）；feedback mock 未实现 SSE 导致 DSH 只记录 llm/retry、没有 assistant/message。
- 证据：FEEDBACK-HANDOFF-20261129.txt、G15-feedback-handoff.jsonl（SHA256 8B30B6B3…）、G15-feedback-audit.json（A853FFCE…）、G15-feedback-ledger.jsonl（3E687D5A…）、G15-feedback-decisions.jsonl（1E2A07EE…）；D-081。
- 限制：自动信号只有 unknown/cited/applied/ignored/contradicted；verified/corrected 无可靠自动来源；mock LLM、单 prompt、单会话；不是 Task Success；handoff 默认关闭，生产 Active 仍 blocked。
- 测试：326 tests（标准 317 pass + 9 skipped；OpenViking live 321 pass + 5 skipped，0 fail）；`tests-full-20261129au.txt`、`av.txt`。


## 56. Registry V2 原子发布、回滚与前滚（2026-11-29）

- 新增 `memory_ops/registry_publish.py`：不可变 `generations/<id>/`（复制 facts/topics/manifest/parts，PUBLICATION.json 记录逐文件 SHA256）、`CURRENT.json` 临时文件 + `os.replace` 原子指针、`HISTORY.jsonl` 审计；发布前重新加载并 validate、核对 counts；rollback 默认回退 previous；`prune` 永不删 current/previous；CURRENT.path 只允许 `generations/` 内相对路径。
- Fact API 新增 `--registry-root`：启动时解析并校验 CURRENT，health 返回 `registry.pointer_generation` 与 `registry.index_dir`；`--registry` 保持原行为。
- 隔离演练 `_work/registry-publication-2`：先发布旧 Registry 9,566/338（`gen-20261129T0752492-74e26177`），再发布新 10,144/367（`gen-20261129T0849166-3027cede`）；Fact API 1942 用 `--registry-root` 启动，health pointer=新、validated=true；rollback 后重启 pointer=旧、counts 9,566/338；前滚后重启 pointer=新、counts 10,144/367。演练后按命令行与 PID 校验停止 1942，端口无监听。
- 测试：`memory_ops.tests.test_registry_publish` 6/6；与 `test_fact_api` 合计 43 tests OK。
- 证据：`REGISTRY-PUBLICATION-20261129.txt`（SHA256 f4230ca2aecb4080254b14a4505698af9f17ce42beb6191330fda47f7295ec91）；D-083；`UNIFIED_FACT_REGISTRY_REPORT.md`。
- 限制：离线全量发布，不是事件驱动增量；Reflex 尚未自动感知发布事件；无历史身份映射；指针切换需重启 Fact API；生产 live 1939 未切换、未授权。



## 57. 只读联合栈状态检查工具（2026-11-29）

- 新增 `tools/stack-status.mjs`：校验 publisher `CURRENT.json`/`PUBLICATION.json` 与逐文件 SHA256、Fact API health 的 `pointer_generation`/counts/`validated`/`read_only`、recall_proxy `/healthz` 的 health/upstream/registry、OpenViking `/health`、worker `status.json` 的 state/backlog/updated_at。
- publisher 与 Fact API generation 不一致默认 warning；`--require-generation-match` 升级为失败。proxy registry 与 publisher 不一致只 warning（生产未切换）。
- 真机：publisher `gen-20261129T0849166-3027cede` 10,144/367、Fact API 未启动、proxy 5.9.1 仍 9,409/332（warning）、OpenViking 0.5.3、worker running/backlog 0/stale 12s。
- 测试：`test/unit/stack-status.test.mjs` 6/6（临时 publisher、HTTP stub、worker 状态；哈希篡改、路径穿越、401、upstream 不可达、generation mismatch warning/fail）。
- 限制：只读探测，不证明内容正确或可写；fact-api 需另传 key；仅校验 pointer/counts，不逐条校验 fact；worker stale 阈值是启发式；不替代 release-check。D-084。


## 58. 重启后 Shadow 观测与 Coverage 轮转修复（2026-11-29）

- `tools/coverage-shadow.mjs` 原目录模式只读活动 `decisions.jsonl`，不读 `decisions.jsonl.*`；现读取全部轮转段并支持 `--since`，新增 `test/unit/coverage-shadow.test.mjs` 轮转/截止时间用例。
- 重启后第三窗口 since `2026-11-29T11:12:08Z`（codeVersion `4ecc01b`）：0.05 天、345 次 shadow pre-step、2 个 session；4 条准入 need 全为 tool-result/recovery/failure_cause，0 注入；候选 OTR 1.00（4/4）、answered 1.00（4/4）、注入 OTR 0；异步延迟 12 样本 p50 217ms/p95 1,769.5ms；弃权 no_candidates 1,116、gap_not_covered 49；租金 0。
- Coverage 对照 341 次：inferred 与 strict 各 341 次弃权、0 注入、0 分歧；tier2 未启用记 unavailable。
- 证据：`eval/review/shadow-window.json`、`eval/review/shadow-metrics.desktop-20261129-postreboot.json/.md`、`eval/review/coverage-shadow-postreboot.json`；D-085；报告 §2.22。
- 限制：4 条 need 是本 agent 自己的工具失败，无人工标签；341 次对照全部弃权，0 分歧不能外推为模式等价；窗口仅 0.05/14 天。


## 59. 异步召回中的 Fact API Generation 在线切换（2026-11-29）

- 修复：异步 `onReady` 合并前调用 `applyFactApiGeneration`，并丢弃 `apiGeneration` 与当前 generation 不一致的 fact-api `extraFacts`；日志 `fact_api_generation_changed` / `fact_api_stale_candidates_dropped`。
- 隔离真机：旧 generation `2026-11-29T07:52:49.206412Z`（9,566/338，端口 1943）→ 新 generation `2026-11-29T08:49:16.648694Z`（10,144/367，端口 1945）；本地 switch proxy 1944 在观测到第一条旧 generation query 后切换。
- `session-32016c23-5ebe-418a-9964-bd33dd333443`（shadow）：旧 query 两次 → `async_recall_ready` → removedFacts=40 → dropped=40；step2 仅新 generation 候选；headless exit 0。
- 证据：`FACT-API-GENERATION-ASYNC-SWITCH-20261129.txt`（decisions SHA256 6e4763cd9222464b74e2b3dd4aba3400c0a388f98ab2e998fceb466b19e4cd4f）；`probe/reflex-fact-api-switch-async.patch.yml`；D-086。
- 限制：隔离 Registry + 本地代理，不是生产 recall_proxy/生产 pointer 切换；单 shadow 会话、mock LLM；不证明新 generation 内容正确。
## 60. Fact API --watch-current 在线热加载（2026-11-29）

- `memory_ops/fact_api.py` 新增 `--watch-current`（必须配 `--registry-root`）：每个请求前哈希 `CURRENT.json`；指针变化时解析、构建并校验新 generation，成功后才原子替换 `server.service`；失败保留旧 generation 并进入 30s 冷却。成功切换保留进程 `started_at`，uptime 连续。
- 隔离真机（127.0.0.1:1951，独立 corpus + publication）：同一 service PID 14640 / started_at `2026-11-29T13:17:25.745261Z`；gen1 5 facts → gen2 6 facts → gen3 7 facts；30 次 `/v1/health` + 30 次 `/v1/facts` 全部 200，health pointer 与 data pointer/total 30/30 符合期望；health 稳态 p50 15.14ms/p95 15.77ms（首请求 523.41ms 含启动）。
- 测试：`memory_ops.tests.test_fact_api` + `test_registry_publish` 46 tests OK；`FactApiWatchCurrentTest` 3/3（直接热切换、HTTP health+facts、坏指针保留旧 generation）；只读 AST 测试通过。
- 证据：`FACT-API-WATCH-CURRENT-20261129.txt`、`.json`（SHA256 821CB8D47C03B272C0F7F0FF2FE9ECCF939052EA01A6F899A865384AE62341F5）；`tests-memoryops-20261129watch.txt`（46 tests OK）；探针脚本 `_work/probe-watch-current.py`（SHA256 76B41415…）；memory_ops 快照 `_backup/memory_ops-20261129T2118.zip`（SHA256 3A1382B2…）；D-087。
- 限制：只验证 health/facts，不验证 resolve/topics/并发；per-request 读取+哈希 CURRENT.json 是额外 I/O；切换只影响新请求；未在生产 1939/Fact API 启用，生产仍无 Fact API 部署。
## 61. 指针回滚与 Topic 新鲜度的边界（2026-11-29）

- 探针：gen1（F001–F005）→ gen2（F001–F006）→ rollback 到 gen1，但 corpus 保持 gen2 内容；Fact API 1952 启动于 gen1、`--freshness-ttl 0`。
- 结果：health pointer=gen1/counts.facts=5，但默认 `/v1/facts` total=0、stale_excluded=5；`include_stale=true` 才 total=5。把 corpus 恢复为 gen1 内容后，同一进程 `total=5`、`stale_excluded=0`。
- 结论：指针回滚不等于数据回滚；回滚后必须先让 corpus/派生源与目标 generation 一致，再检查 served total；不能以 health counts 当作可服务事实数，`include_stale` 只作诊断。
- 证据：`FACT-API-ROLLBACK-FRESHNESS-20261129.txt`、`.json`（SHA256 B89C8351774883A0D59A0923E10345E381D0C1E0D05334843794FB5471983763）；`docs/ROLLBACK.md` §2；D-088。
- 限制：合成 corpus、单 topic；未验证多文件删除/重命名、增量追赶、Reflex/1939 消费端。

## 62. Registry 增量同步到 Fact API 热加载（2026-11-29）

- `memory_ops/registry_sync.py`：单 publisher 锁（600s 过期回收）+ 增量 `FactRegistryV2.build` + `index_digest` 对比 `CURRENT.json`；只有变化才 publish，返回 unchanged/dry-run/published。
- 隔离真机 127.0.0.1:1953：gen1 2 facts → 新增 F003 后 gen2 3 facts → 仅保留 F001 后 gen3 1 fact/retired 2 → 无变化 unchanged；同一 Fact API PID 2724、started_at `2026-11-29T13:46:10.835898Z`，切换期间 11 次 health 0 错误（p50 23.6ms/p95 43.9ms）。
- 测试 `test_registry_sync.py` 4/4；全量 memory_ops 213 tests OK。
- 证据 `REGISTRY-SYNC-20261129.txt`（SHA256 4A71EC14…）、`.json`（SHA256 6B81FAA2…）；`tests-memoryops-20261129sync.txt`（SHA256 76EA420F…）；探针 `_work/probe-registry-sync-e2e.py`；D-089。
- 限制：合成单 topic corpus；未验证重命名/移动/大批增量/并发 writer；`--watch` 未长跑；未接生产 publication/Fact API/1939。

## 63. Registry 增量同步的拓扑与并发边界（2026-11-29）

- 发现并修复真实缺陷：增量 build 不删除已消失 rel_path 的旧 part；rename/move/delete topic 后 publish 前 validate 报 `part fact not flat`。修复为 save 前删除当前 parts 之外的 part 文件，新增 rename/move 回归测试。
- 隔离真机 127.0.0.1:1954（Fact API `--watch-current`）：跨项目重命名 facts 4/retired 2；移动到嵌套目录 facts 4/retired 4；新增 20 topic×10 facts 后 204 facts（609.1 ms）；220 次并发写入 + 5 次 sync 0 错误，最终 204 facts；同一 PID 12588/started_at。
- 测试 `test_registry_sync.py` 5/5；全量 memory_ops **214 tests OK**。
- 证据 `REGISTRY-SYNC-EDGES-20261129.txt`（SHA256 E5EEE6D7…）、`.json`（SHA256 30EA2C86…）、`tests-memoryops-20261129edges.txt`（SHA256 22F67C14…）；探针 `_work/probe-registry-sync-edges.py`；D-090。
- 限制：合成 topic、单 writer 线程；未做真实 SIGKILL、跨卷移动、并发多发布者、生产语料规模；`--watch` 未长跑；未接生产 publication/Fact API/1939。

## 64. 受控隔离 Memory Stack 生命周期（2026-11-29）

- `memory_ops/memory_stack.py`：status/start/stop/restart/ensure-running；首次 start 写 `stack.json`，运行时状态 `stack-state.json`、日志 `logs/`；start 先同步一次保证 CURRENT.json，再启 `registry_sync --watch` 与 `fact_api --watch-current`；status 校验 sync 身份、Fact API health/PID、pointer generation、端口与 launcher；stop 只对已核验 command line 或 creation time 的 PID 用 taskkill，未知端口占用拒绝 start。
- 隔离真机 127.0.0.1:1956（`_work/stack-lifecycle`）：start ok=true（gen-20261129T1440024-8237e4a4，PID 18384）→ 独立 CLI status ok=true；改 topic 后 watch sync 热切换 gen-20261129T1440067-a91102c1，Fact API PID 不变、total 2→3；taskkill 服务 PID 后 status 检出 `fact_api_unreachable`/`fact_api_port_closed`，`ensure-running` 恢复为新 PID 8616、generation 不变、total 3；stop ok=true、portOpen=false；外部 listener 占用 1956 时 start 拒绝且 listener 保持绑定。
- 服务跨控制器 CLI 退出存活；同一 DSH 会话内 start 后下一次工具调用 status 仍 ok=true。
- 测试 `test_memory_stack.py` 3/3；全量 memory_ops **217 tests OK**。
- 证据 `MEMORY-STACK-20261129.txt`（SHA256 01759088…）、`.json`（SHA256 0B019DE4…）、`tests-memoryops-20261129stack.txt`（SHA256 7E2E1C7A…）；探针 `_work/probe-memory-stack.py`；快照 `_backup/memory_ops-20261129T2245.zip`（SHA256 1BE1DD19…）；D-091。
- 限制：Windows-only detach/身份回退；未接 DSH 插件启动或 `service_manager`；无开机自启/Windows Service；未做真实 SIGKILL 控制器 supervisor、多控制器并发、跨卷/生产规模；生产 Active 仍 blocked。

## 65. 统一 Memory Stack 只读状态检查（2026-11-29）

- `tools/stack-status.mjs` 新增 `--memory-stack-root` / `--memory-stack-python` / `--memory-stack-cwd`：调用 `memory_ops.memory_stack status --root <root> --json`，把 sync 身份、Fact API health/PID、pointer generation、端口与 issues 合并进统一 stack report；只读，不 start/stop。
- 正例（隔离 1956，stack running）：exit=0，publisher/fact-api/memory-stack/generation-match/generation-counts 全 ok，generation `gen-20261129T1440067-a91102c1`。
- 负例（`memory_stack stop` 后）：exit=1，fact-api `request_failed:fetch failed`，memory-stack `sync_not_running`/`fact_api_unreachable`/`exit:1`，publisher 仍 ok。
- 证据 `MEMORY-STACK-UNIFIED-20261129.txt`、`.json`（positive）、`MEMORY-STACK-UNIFIED-FAILURE-20261129.json`；测试 `test/unit/stack-status.test.mjs` 8/8，全量标准 336 tests / 327 pass / 9 skipped、live 336/336；D-092。

## 66. Coverage 对照人审包与质量计分（2026-11-29）

- 新增 `eval/build-coverage-review.mjs`、`eval/coverage-review-form.mjs`、`eval/score-coverage-review.mjs`：从 100 条真实检索对照生成 40 条确定性样本（15 inject + 25 abstain；全部分歧优先），表单隐藏机器期望，支持 `invalid_sample`，计分只接受 `human_review` 且 reviewer 非模型。
- 2026-11-29 快照：inferred 与 strict 各注入 15/100、0 分歧、0 检索错误、tier2 unavailable；此前 18 来自 OpenViking 返回顺序的轻微非确定性，本快照不再引用 18。
- 产物哈希（SHA256）：
  - `eval/results/coverage-comparison-raw.json`：0d4dc693b3abd006ed841b3bc502f98ed62638d75200ed2fc2b029f2affc01fb（355,016 B）
  - `eval/review/coverage-sample.json`：958bd0be659197db3959ec208e14590163814a430eb223522041fa48453ac210（145,487 B）
  - `eval/review/coverage-answers.template.json`：63fea35b529a63eecc746ad149baf99952f42c36564940f8e79c303363a11f30（9,723 B）
  - `eval/review/coverage-form.html`：37d918d677c467ef72e73f673aef35e35d4e13f0e5775d7d982b129deb27a01c（121,555 B）
  - `eval/review/coverage-comparison.json`：c1abdd9c666cbda8cbb91cd91c32621e6c8a59d95dd2b0e933bed8ca2b79ede1（571 B，`pending-review`，samples=100、samplesReviewed=0、invalid=0、disagreements=0）
  - `eval/results/coverage-review-score.json`：9a8ff131e64aa6a88318e861cbdf070d5ddae96eee023e2cfc0e7da3d8859c9f（953 B）
- 计分验证：30 条完整 human_review → reviewed；同批 external_llm_review 或 reviewer=assistant-self → pending；12 个分歧中复核 10 个 → reviewed；只复核 30 个无分歧样本 → pending；模板答案 → pending。
- 测试：`test/unit/coverage-review.test.mjs` 4/4；全量标准 340 tests / 331 pass / 9 skipped（`tests-full-20261129bf.txt`，SHA256 440fa94b388c937332a9b7bb170c1962fc579f86cce2df9b6f000df4f498ba2b），live 340/340（`tests-full-20261129bg.txt`，SHA256 83ab631e99a3b30247164414be33500f599d4b4d51c236643378939b85332f37）。
- 边界：40 条是抽样，不是全量；机器标签不是 Task Success；不允许伪造 human_review；coverage-quality 仍 block，生产 Active 仍 blocked。D-093。

## 67. Coverage 复核表修复：完整证据与独立遗漏判断（2026-11-30；D-099 前快照，当前见 §70）

- 用户 m20994 判定旧表不通过：40 条中 inferred/strict 各 15 注入、25 弃权、0 分歧；Tier2 全 unavailable；15 条 inject 的实际选中事实不在展示的 8 条候选正文中。只修复复核表与证据采集，不改 Recall 算法/阈值。
- `eval/compare-coverage.mjs` 现在保留每个 review 样本**决策时**的完整候选池（第一轮检索结果，不事后重查），并记录 selectedFacts、reason、gate（covered/rejected 摘要）、groups、abstained、rejectedGroups、retrieval、task.context、knownFacts。40 条固定为 8 条重点弃权 + 5 条专项 + 全部 15 条 inject + 按步长补 25 条 abstain。
- `eval/coverage-review-form.mjs` 每卡展示：任务/上下文/已知知识、inferred 与 strict 决策/原因/gate、选中事实完整正文与来源/证据/条件/例外/revision/docRevision/lifecycle、**8 条候选预览（选中事实置顶）**、Tier2“未参与对照”；完整候选池仍在 raw 审计 JSON，不嵌入页面（用户 m21308：“改回原来的8条样本吧太多了看不完”）；维度含问题有效性、上下文充分性、事实正确性、检索遗漏、选择遗漏（独立）、时效性（仅 P036）。`invalid_sample` 必须写原因，`uncertain` 保留；默认 `external_llm_review`。
- `eval/score-coverage-review.mjs` 只接受 `human_review` + 非模型 reviewer；缺必填维度、invalid 无原因、external 均 `pending-review`；输出带 `retrievalMissYes`/`selectionMissYes`/`invalidSamples`。
- 2026-11-30 真实快照（OpenViking 0.5.3，top5，read_content，scope `viking://user/admin/memories/topics/openviking/`）：100 任务、0 检索错误、inferred/strict 各 15 注入、0 分歧；Tier2 unavailable 且 `participated=false`。15 条 inject 的 selected 均在各自完整池内，选中正文已渲染。
- 8 条预览重建后（2026-11-30）：sample 831,952 B / form 592,105 B；页面默认只显示重点 8 条案例，可切换全部 40 条；15 条 inject 的实际选中事实全部置顶在各自预览中；40 个复核案例保留（coverage 门禁至少 30 条）。
- 产物（SHA256）：
  - `eval/results/coverage-comparison-raw.json`：a2184bb6fd4b409f61e5fc47d78d514db82d55cc7c3c69ecc691f761de07b332（17,862,124 B）
  - `eval/review/coverage-sample.json`：97a9c0378f6be87b1106e6e0e7c181b7182df3a97e64cc7dac6465e2b3ed6821（831,952 B）
  - `eval/review/coverage-form.html`：9f3de7e26548e54cbe7e0f22d72753bead9f3346ef3c10700d550c779e415dc5（592,105 B）
  - `eval/review/coverage-answers.template.json`：eaf4df19c3cfe5bfb9e4d3b46a86156190c8fc8d236e4083c3dedac9380248bd（18,263 B）
  - `eval/review/coverage-comparison.json`：b1bc1caa03fa5e978915c9bf0961b2a197825e73edc712048d905955f18a3bed（587 B，pending-review）
- 测试：`test/unit/coverage-review.test.mjs` 7/7；全量标准 **343 tests / 334 pass / 9 skipped**（`tests-full-20261130af.txt`，SHA256 cb49b696ea732c642327d87ceb21e4cef92ff3fb4646ce64c44a531f26795f08）；full live（OpenViking + 隔离 Fact API 1941，`FACT_API_KEY_FILE`）**343 tests / 343 pass / 0 skipped**（`tests-full-20261130ae.txt`，SHA256 e2d00b6675026136062a1704c03692b3ee6d9121ac7f81f8822fa25b1277443c）。D-094/D-095。
- 边界：40 条是抽样；页面只有 8 条候选预览，完整池须查 raw；Tier2 未参与；仍需真人填写；`external_llm_review` 不计 human；coverage-quality 与生产 Active 继续 blocked。


## 68. Tier2 本地模型 20/50 任务 pilot（2026-11-30）

- 用户启动 Ollama（`qwen3.5:4b`、`bge-m3*`、`qwen3-embedding:0.6b`、`guoxuter/ov_intent_analysis_sft:v7_q8`）后，用 `eval/tier2-real-eval.mjs` 做隔离质量评估；Tier2 不参与选择/注入与 coverage 对照，生产 `tier2.enabled=false`。
- 命令：`$env:TIER2_LIMIT=50; node eval/tier2-real-eval.mjs`；输出默认为 `eval/results/tier2-real-<yyyyMMdd>-<limit>.json/.md`，可用 `TIER2_OUT` 覆盖；eval-only 超时 45s，生产 cap 1,500ms。
- 20 任务（10 正/10 负）：TP8/TN10/FP0/FN2、accuracy 0.90、precision 1.00、recall 0.80、gap 19/20=0.95；p50/p95 3,677/5,394ms。
- 50 任务（25 正/25 负）：6 条负例缺 `sourceFact` skipped，实评 44 条；TP13/TN15/FP4/FN12、accuracy 0.6364、precision 0.7647、recall 0.52、gap 43/44=0.9773；p50/p95 4,998/8,613ms。
- 分母修正：50 任务首次汇总把 6 条 skipped 算进 accuracy 分母得到 0.56；脚本已改为 `assessed=tp+tn+fp+fn`、单列 `skipped`，结果文件按记录行重算（verdict 未改）。
- FN/FP 抽查说明 0.6364 不是纯模型错误：P030/P031 因事实同段多参数而拒绝；P036 因“read-back 观测值不等于应设值”拒绝；P037 因事实明写“实验初始值，不是官方最佳”拒绝；N062 把“用户建议第一版配置 topK=5”当成 OpenVikingData 的配置答案（FP）。
- 产物：
  - `eval/results/tier2-real-20261130-20.json`：21,217 B，SHA256 0a98eadc9f733ee2d5c349d4739888a09e6324225693eac76ad28ea005381362；`.md` 87f02b22f4d97d341f5b162d2bea7a3b53cf6e7167a63bbf8696777a64199c29。
  - `eval/results/tier2-real-20261130-50.json`：46,733 B，SHA256 7cb91468d93fe97fc27353e06b12fd152a8cc7d11409c2dd10eafac15eb12fd5；`.md` ce337efd66eac981a66ff6112a3b2fa2ccb4ac9707a11911195a426f7ae63617。
  - `docs/evidence/tier2-real-qwen35-20261130.log`：538 B，SHA256 53c7a9082e5afd5e26bae957eb70c1e80e04ffa3b6e4a3d2dd08e7fe91e52d26。
  - `docs/evidence/tier2-real-qwen35-20261130-50.log`：549 B，SHA256 7aed2bad9c7704f64f5de1eadb0ea398141dd180900ea461a435601f50e8ff0f。
- 边界：单一本地模型与 prompt/schema；44 条实评不是人审 gold；20 条是 50 条的子集，不是独立复现；延迟受本机 GPU/加载影响；Tier2 仍未参与真实选择与注入。D-096。


## 69. Coverage 人工复核结果与外部模型复核分离（2026-11-30）

- 用户提供 `C:/Users/LYM/Downloads/answers.coverage.json`（自报 `human_review`、reviewer LYM、40 行），原样复制为 `eval/review/coverage-answers.human.json` 后用 `eval/score-coverage-review.mjs` 计分。
- 计分：`status=reviewed`、`samplesReviewed=39/40`、`invalidSamples=0`、`disagreements=0`；`decisionAppropriate` yes 27 / uncertain 12 / no 0；retrievalMiss yes 0、selectionMiss yes 0。V2-P030 缺 `factCorrect`，未计入完整样本。
- 门禁：`eval/review/coverage-comparison.json` 变为 reviewed，`coverage-quality` 按现行规则通过（0 分歧、39>=30）。但 12 条 uncertain、1 条未完成；这是完整性门禁，不是质量证明。`release-check` 现在只 blocked `shadow-window` 与独立 100 条 `human-review`。
- 外部 GPT 复核：用户同时贴了一份 GPT 40 题复核，明确标为 `external_llm_review`；已归档到 `docs/evidence/COVERAGE-EXTERNAL-REVIEW-20261130.md`，不进入门禁。其要点：P035/P047 实体/属性绑定不足、P036 旧 timeout=900 vs 300、P030/P031/P048 原子事实粒度过粗、P029/P042 疑似 Topic top5 检索遗漏、P059 已知知识增量存疑；仍是 route=find/maxTopics=5，不能验证事实级混合检索。
- 两份判断在 P029/P036 等题上冲突，保留冲突，不平均；没有为过门禁改阈值。
- 产物（SHA256）：
  - `eval/review/coverage-answers.human.json`：19,308 B，31dbcdc7374ed11dbf90ad77107e5be48cbdf8bca2e8c93bb83ec82f8e27c558。
  - `eval/review/coverage-comparison.json`：548 B，058fee7c144984e19cd68c2221533db0df2ab4adb9492de2235ed973bd37260a。
  - `eval/results/coverage-review-score.json`：989 B，2a7972d8928b26212c6a302778a95f8552506a90e2fe764d0ff94e9b6f5ea8e4。
  - `docs/evidence/COVERAGE-EXTERNAL-REVIEW-20261130.md`：3,482 B，8b13ad4d710fa663fc2578e1b60f718b25b36069ae3a20051e6d269fd6696d61。
- D-097。


## 70. GPT 复核后的绑定/时效修复、覆盖 raw 重建与增量复核（2026-11-30）

- 用户 m21981 认可 GPT 40 题复核的实质发现，m21985 澄清 coverage 答案文件由本人填写（human_review），GPT 文本只是外部复核；D-099 记录修复与限制。
- 代码：`core/select/binding.mjs`（限定词/原子性/直接绑定/salience）、`bindingValues` 支持中文“相关性阈值最终定为 0.25”、箭头旧值→新值、`timeout/重试`；rank/value/groups 接入 binding。K=0、grounding、依赖、预算仍在前，组不截断，未调 `minRelevance`/`scoreThreshold`。
- v2 oracle 选择恢复 1.00/1.00（5,111 tokens）。中途 V2-P045 曾因“相关性阈值定为 0.25”未被 `bindingValues` 识别而弃权，修复后恢复；新增中文绑定与 P033 salience 回归测试。
- 真实覆盖复评（OpenViking 1934，`route=find` Top5，100 任务）：`samples=100`、`inferredInject=14`、`strictInject=14`、`disagreements=0`、`errors=0`。与 6912416 的 raw 相比仅 4 条变化：P035/P047 改选 `F3feeeb9ea8`、P036 改选 `F66425e094a`（900→300）、P055 由注入改弃权（候选池 421→168，F31e 未返回；检索非确定性，不是绑定代码）。
- 未解决：P030/P031/P048 候选无更短单属性事实，按组原子不截断保留；P029/P042 是 Topic Top5 检索遗漏，不能验收 Hybrid；P059 `knownFactIds` 为空，不能证明已知知识抑制；Tier2 未参与。
- 复核门禁：raw 重建后旧 39/40 human 答案对应旧样本，不能直接沿用。`eval/build-coverage-delta.mjs --ids V2-P035,V2-P036,V2-P047,V2-P055` 生成 4 条增量复核页；`eval/merge-coverage-answers.mjs` 只替换 delta 中出现的答案；`eval/score-coverage-review.mjs` 与 `tools/release-check.mjs` 增加 `rawSha256` 绑定，旧复核不能给新 raw 过门禁。当前 `coverage-comparison.json` 为 `pending-review`。
- 产物（SHA256）：
  - `eval/results/coverage-comparison-raw.json`：17,322,032 B，175c2bfa16798efe1593dbe9885ed0c4cc6a9f1c7c8a62edf5af012e9ef7fb08。
  - `eval/review/coverage-sample.json`：838,875 B，b7909cb68ba5844e07d234df931872ab97d603814f4e371982ffc5c720af4234。
  - `eval/review/coverage-form.html`：598,359 B，16656b087283a2c24ce85b40d257a01aef478c0a99403254a056ea7fcd051866。
  - `eval/review/coverage-answers.template.json`：18,299 B，3ce6bf1d55ab436ed4be2baf0038927b30ff1fb0a776a3748b2e9f3c442da2d5。
  - `eval/review/coverage-delta-form.html`：4 条变更样本；`eval/review/coverage-delta-sample.json`；`eval/review/coverage-answers.delta.template.json`。
  - `eval/review/coverage-answers.human.json`：19,308 B，31dbcdc7374ed11dbf90ad77107e5be48cbdf8bca2e8c93bb83ec82f8e27c558（旧 raw 的 39/40 答案，保留作 delta 合并基线）。
- 测试：`test/unit/binding.test.mjs` 7/7、`test/unit/coverage-delta.test.mjs` 2/2；标准 **353 tests / 344 pass / 9 skipped**（`tests-full-20261130ba.txt`，SHA256 0fa540b244bda3a0e33daafa1534212122dae319d8b7d6ede29b752ee357fcb9）；full live **353/353**（`tests-full-20261130bb.txt`，SHA256 9dcee0e788d4c18fec83caf7d6f331687c54864b8d55e13aa611e868d3822ef9）。
- D-099。


## 71. KSC 1.0 客户端与 Knowledge Validity Gate（2026-11-30）

- 用户 m23354 调整职责：Reflex 不再建设生产事实基础设施，保留并移交 FactRegistry/FactIndex/BGE/BM25/RRF；统一 Semantic Fact Registry 与断言级索引由 Memory Ops 维护。
- 新增 `core/ksc/contract.mjs`（KSC 1.0 投影/校验）与 `core/select/validity.mjs`（Knowledge Validity Gate）；门禁在 Necessity、Context Awareness、Memory Gain 之前，注入前 `revalidateGroups` 再核。
- 真机 KSC Shadow：`session-e5182844-cf2d-4c97-b20c-7167e90e5b23`，`captureToolMaxChars 默认值和上限是多少？`，step2 Shadow 注入 `F54971e3e0d`（251 tokens），`validityConditional=[{reason:"unknown_validity"}]`，注入块含“知识有效性：当前有效性未记录：条件化参考”；无真实注入/账本。
  - `docs/evidence/KSC-VALIDITY-20261130.json`：1,588 B，SHA256 `ad3b1cd5df2a442d3321ea73e6fb97fb92d49aa0eb5d20ba8fe1e729b651af72`
  - `docs/evidence/KSC-VALIDITY-20261130.txt`：466 B，SHA256 `1a4034ae8a329da03d61af6b62e07f1bc6b0ca4b097ac37d1a719a423b6db02a`
- 隔离 Fact API 1945（10,429 facts / 381 topics，`generated_at 2026-11-30T07:14:22.580726Z`，只读）真实返回 `semantics`；KSC live 2/2。
  - `docs/evidence/FACT-API-KSC-20261130.json`：2,541 B，SHA256 `0d9bf570c7a21844a96ffb411cade909264f2e90a2b1b6edf9db06ed05b1d7ff`
  - `docs/evidence/FACT-API-KSC-20261130.txt`：519 B，SHA256 `ce5e6eb49a5bc90e0f3d6b704500e66b1fca979824ea0e5a91ef162304bb6d94`
- 新增文档：`docs/REFLEX_FACT_INFRA_HANDOVER.md`、`docs/KSC_CLIENT_ADAPTER.md`、`docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md`、`docs/MEMORY_OPS_DEPENDENCIES.md`。
- 测试：标准 383 tests / 372 pass / 11 skipped（`docs/evidence/tests-full-20261130be.txt`，28,288 B，SHA256 `4b2e64c22d96da06923c8966497499b5bbd6b03d95db931db3a04405552a1bc8`）；full live 383/383（`docs/evidence/tests-full-20261130bf.txt`，28,221 B，SHA256 `a2e96ebaf7fbeebda96f77fda57118eee52ee4a3cd24e6e28308463b6676d628`）。
- 限制：KSC 仍为本地投影；无 Memory Ops 正式 lifecycle/supersession；无生产失效样本；生产 Active/Tier2 关闭。

## 72. 评估隔离与算法移交补充（2026-11-30）

- `docs/EVALUATION_ISOLATION_REPORT.md`：生产 topics 中两个评测自生成 topic 污染证据；clean3 排除 2 个 topic（118 次排除），P055 弃权因 Topic Top5 未含期望 topic，不改阈值掩盖。
- `docs/BINDING_AND_TEMPORAL_SEMANTICS_REPORT.md`：P035/P047 实体归属修复、P036 900→300 时效选择、P055 检索遗漏未用绑定权重掩盖。
- `docs/HYBRID_RETRIEVAL_INTEGRATION_REPORT.md`：Topic-only 0.439 recall，Fact64 0.8049 expected；明确 5-topic 不是事实级验收。
- 冻结快照：`eval/snapshot-v2/manifest.json` 同时保留旧数组哈希与本文件 SHA256（facts f20d4487…、tasks f3f31fa0…）；`eval/freeze-snapshot.mjs` 拒绝计数不一致。
- 新增 `docs/COGNITIVE_RECALL_BENCHMARK.md`（E1–E8 现状与缺口）、`docs/MEMORY_EVOLUTION_BENCHMARK.md`（Reflex 消费侧边界）。


## 73. 真实 lifecycle 标签下的 Validity Gate（2026-11-30）

- 脚本 `eval/validity-real-cases.mjs` 从隔离只读 Fact API 1945 读取已有 lifecycle 标签（不是 Reflex 构造的失效事实）。
- 结果：
  - `status=superseded` 20 条：当前问句 20/20 invalid（stale_lifecycle）；历史问句 20/20 historical 且带标记；`validityGate` 当前 usable=0/rejected=20，历史 usable=20/rejected=0。
  - `status=hypothesis` 10 条：10/10 conditional（unknown lifecycle）。
  - `status=current` 10 条：10/10 valid。
- 结果文件：`eval/results/validity-real-cases.json`，14,444 B，SHA256 `29eb6060ab2478712033eed91a974c76578dd50ae844ba75261e50a8d7a0df25`。
- 限制：标签来自派生 Registry 的 `lifecycle_status`，不是 Memory Ops 正式 KSC 端点；20 条 superseded 的 `superseded_by_uids` 为空，所以只验证 lifecycle 拒绝，不验证取代链解析；问题为通用合成问句；无注入尝试。

## 74. Fact API v2（KSC 1.0）隔离联调与真机 Shadow（2026-11-30）

- Memory Ops KSC 代码（状态 IN_PROGRESS）构建隔离快照 `D:/OpenVikingData/_work/ksc-snapshot-1`：generation `gen-d71ec77d894471682c7e4dbe`；12,257 assertions / 2,049 knowledge keys / 944 relations / 864 risks；`relation_revision=1`；`semantic_checkpoint=9371af2c…`；`corpus_completeness=partial`（3 个 topic 在 registry-3 构建后新增）；只读。
- 隔离 Fact API v2 `127.0.0.1:1946`：`/v2/health`、`/v2/assertions`、`/v2/assertions/current`、`/history`、`/relations`、`/risk`、`/v2/eligibility`、`/v2/keys/{key}` 均 200。
- Reflex v2 客户端：`apiVersion:"v2"`、`assertionToFact`、scope 校验、`requireCurrentSnapshot`、generation 严格匹配；历史查询不带 `status=current`；successor 解析最多 2 个知识键。
- 真机 Shadow `session-5e737463-ed49-4279-a929-a4d307603875`（prompt `max_concurrent 的默认值是多少？`）：`fact_api_query returned 2 / total 2`；step2 注入候选 `asrt-3be237853d0e0d3e1808`（源 F061），173 framed tokens，`validityConditional=[{reason:"evidence_not_current"}]`；无真实注入/无 injection-ledger。
- 证据文件：
  - `docs/evidence/KSC-FACT-API-V2-20261130.json`：2,557 B，SHA256 `df172908cc2d14fac9a57e46bbfb3e20c102c81e7fb43c3f46fe1f095e4a9c55`
  - `docs/evidence/KSC-FACT-API-V2-20261130.txt`：2,600 B，SHA256 `3eb393a05425d012aac4a543ab5462206065545d102332001ff941cccc757089`
- 测试（§74 当时）：标准 397 tests / 382 pass / 15 skipped（`tests-full-20261130bq.txt`）；full live 397/397（`tests-full-20261130br.txt`）。§75 修复后当前为 401/386+15、live 401/401。
- 限制：Memory Ops KSC 仍 IN_PROGRESS，1946 是隔离服务；v2 搜索是词项计数不是完整语义检索；`corpus_completeness=partial` 只提示不判失效。该次运行中 `maxTopics=5` 但每 need 只有 3 次 read 预算，2 个 topic read 被 `httpCallsPerNeed` 拒绝；后续 §75 修复并重跑，本节不作为 v2 独有召回证据。

## 75. 内联正文读取、来源版本分域与 v2 A/B 对照（2026-11-30）

- 修复 `core/retrieval/router.mjs`：`find` 带 `read_content:true`，同一 HTTP 调用返回正文；`topicDocument` 先解析内联正文，不再逐个 topic read。`core/facts/parser.mjs` 保留 `item.content`。这消除了 `maxTopics=5` 却只有 3 次 per-need read 预算造成的 2 个 read 失败。
- 修复 `core/runtime/app.mjs` / `core/select/validity.mjs`：来源 revision 按 origin 分域（`topic|uri` 与 `fact-api|uri`），旧 Registry 快照不会误杀更新的 live topic。
- A/B Shadow（同 prompt `max_concurrent 的默认值是多少？`）：
  - Topic-only `session-719be38b-2772-4484-b00e-e8a884380c2a`：643 facts、0 errors、196 ms，选中 `F3feeeb9ea8`（164 tokens，`unknown_validity`）。
  - Topic+Fact API v2 `session-a03f38c9-155d-43fe-b050-43eda1d29191`：v2 查询 2/2、generation `gen-d71ec77d894471682c7e4dbe`、relationRevision 1、corpus partial；644 facts、0 errors、909 ms；仍选中 `F3feeeb9ea8`（164 tokens）。
- 结论：v2 消费与门禁正常，但本案例不证明 v2 独有召回；早先 `asrt-3be237853d0e0d3e1808` 的路径差异归因撤回。
- 证据：`docs/evidence/KSC-FACT-API-V2-INLINE-20261130.json`（3,002 B，SHA256 `d9bf40cc4bf2ac2bf458533f1cd2f1333702f42e4e897c5c6bdfa9f6cba7d9cd`）、`.txt`（1,899 B，SHA256 `b87865b64662f0a1105b92fa1899d30c5eb4343a9140e7b193c38f3ff45e0d1b`）。
- 测试：标准 401 tests / 386 pass / 15 skipped（`docs/evidence/tests-full-20261130bs.txt`，29,670 B，SHA256 `9850b5a579f472fb663d4ce379db043f917e3a098258272191294384e3d221b3`）；full live 401/401（`docs/evidence/tests-full-20261130bt.txt`，29,602 B，SHA256 `e2800c6278b868fd7fb044819c4805d26ea093bd3288e173bda4b848bf68ac2f`）。
- 限制：单 prompt、mock LLM、Shadow；无真实注入/账本；Task Success 未测。

## 76. KSC v2 检索召回实测（2026-11-30）

- 隔离 Fact API v2 127.0.0.1:1946，快照 `_work/ksc-snapshot-1`，generation `gen-d71ec77d894471682c7e4dbe`，11,432 assertions / 381 topics，`corpus_completeness=partial`，只读。
- `eval/run-ksc-retrieval-eval.mjs`：100 条 v2 任务、41 条正例，limit=5/64/200 的正例召回均为 1/41=0.0244，MRR 0.0244，平均返回 0.22/0.23/0.26，p50 226/213/229 ms、p95 459/385/400 ms；有返回任务 14/15/17。
- `eval/diagnose-ksc-query-variants.mjs`：buildQuery/raw/focus/entities/attribute_entities 均 1/41，attributeTokens 0/41；唯一命中 V2-P046（含 `max_input_tokens`）。
- 41 条正例中 37 条可通过 `/v2/assertions/resolve` 找到断言；差距在搜索层，不是快照缺事实。原因：KSC 词项索引只索引 claim/knowledge_key/assertion_type/topic_uri/conditions，不索引 source fact 原文。
- 结果：`eval/results/ksc-v2-retrieval-20261130.json`（59,044 B，SHA256 `6faf9b486e7b23c9038492aaeb173eee96a282da93570e551138afb7504beb0e`）、`eval/results/ksc-v2-query-variants-20261130.json`（52,526 B，SHA256 `0b181faf1bfb7c9d9dd110da274bd46e567997c7191abad83bcd08814a73f900`）。
- 限制：机器/assistant 标签；不是独立人审；不是 Task Success；不外推到全部 KSC 或生产。


## 77. KSC v2 真实 HTTP 接线、pre-step 重验与真机 C 组（2026-11-30）

- 用户 m24791 要求真实 v2 消费；客户端默认 `apiVersion="v2"`，v1 保留但显式降级（缺 lifecycle 记 `unknown`，写一次 `fact_api_v1_degraded`）。
- 隔离 1943：`gen-b80ea15824c5a742e64ac8b6`、11,148 assertions / 367 topics / 2,002 keys / 521 relations / 681 risks、relation_revision 1、corpus partial、只读。8 个 v2 路由真实 HTTP 全 200（health 202ms / assertions 233ms / assertion 159ms / current 318ms / history 109ms / relations 112ms / risk 108ms / eligibility 166ms）。
  - `docs/evidence/KSC-V2-CLIENT-HTTP-1943-20261130.json`：84,578 B，SHA256 `73130eff62478a6063ceb5341910c2885533cec0a083e02aa2f3744be1b47501`。
- A 组固定契约：`test/contract/ksc-v2-fixtures.test.mjs` 5/5；B 组真实 v2：`fact-api-v2.test.mjs` 11/11、`fact-api-v2-live.test.mjs` 7/7。
- 资格语义：`eligibilityStatus` 不再压成 Boolean；`ineligible` 硬拒、`conditional` 保留为条件化参考；risk revision 不匹配拒绝；pre-step 重验 scope/applicability/context/validity。
- C 组真机 Shadow `session-302255ea-aa96-4eeb-83ed-adb08645abde`（`max_concurrent 的默认值是多少？`，maxTopics=1）：v2 断言 `asrt-3be237853d0e0d3e1808` 补回 Topic Top-1 之外的 `context-notes.md` 事实，173 tokens，conditional（`evidence_not_current`），step3 已知抑制、无重复注入；mock LLM、Shadow、无真实注入/账本、无 Task Success。
  - `docs/evidence/KSC-V2-REAL-DSH-20261130.json`：9,591 B，SHA256 `a6b7e1e5f61ac5fa43483e050ebb04129095efeaf105ea482f70e4af1f24776e`。
  - `docs/evidence/KSC-V2-REAL-DSH-decisions-20261130.jsonl`：17,268 B，SHA256 `31c9f66f4774083cb8ac2cade5c18a165a75f712b91a75c333eeff743ab78074`。
- 报告：`docs/KSC_V2_CLIENT_INTEGRATION_REPORT.md`、`docs/PRE_STEP_REVALIDATION_REPORT.md`、`docs/CONTEXT_AWARENESS_EVALUATION.md`、`docs/REAL_RUNTIME_RECALL_EVALUATION.md`、`docs/BACKEND_CLIENT_ATTRIBUTION_MATRIX.md`；`docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md`、`docs/MEMORY_GAIN_EVALUATION.md`、`docs/KSC_CLIENT_ADAPTER.md`、`docs/FACT_API_INTEGRATION_REPORT.md` 已更新。
- 真实 active 上下文已知抑制：`session-1a613bf9-0cf6-4daf-bd60-7935e0ecbec9` 三步 active；step2 注入 `asrt-3be237853d0e0d3e1808`（seq=25、173 tokens、ledger `txn-eb405828…`），step3 `known=1`、`needs=[]`、无重复注入；这是 need 满足路径，不是八态分类器（`context.awareness.enabled=false`）。`docs/evidence/CONTEXT-AWARENESS-REAL-ACTIVE-20261130.json`；`eval/context-awareness-real.mjs`；D-110。
- 隔离 active 交付：两步回合 `session-1a660dbc-4c2c-4871-91c7-e83c9ebde038`，v2 返回 2、异步 628 ms、step2 注入 `asrt-3be237853d0e0d3e1808`、seq=25、173 tokens、ledger `txn-65138b4d…`；单步回合 `session-bb405cfe-5185-404b-8aa8-173640fbb966` 因模型 step1 后结束回合，异步候选未注入（0 tokens）。`docs/evidence/KSC-V2-REAL-ACTIVE-DELIVERY-20261130.json`；D-109。
- 工具触发自主回忆（负结果）：隔离 active，mock LLM，失败 `pwsh` 结果触发 R3 recovery need（focus COM15），无新用户输入、无记忆工具调用；top5 召回 67 facts/838ms、v2 返回 0；top14 诊断 247 facts/773ms、v2 仍 0；均 `gap_not_covered` 弃权、无注入/账本。语料中确有 `asrt-9e6ddf341878fc040574`（端口占用导致 Access is denied），损失在检索/查询而非知识缺失。`docs/evidence/KSC-V2-REAL-TOOL-TRIGGER-20261130.json`；报告 `docs/REAL_RUNTIME_RECALL_EVALUATION.md` §2.1。
- 联合冻结场景：`eval/joint-ksc-consumer.mjs` 消费 Memory Ops `memory_ops/tests/ksc_eval/dataset.json` 的 T14/T16/T18/T20/T22/T25/T30/T31/T33，**93/93 checks 通过**；`eval/results/joint-ksc-consumer-20261130.json`。Memory Ops `reference` 控制适配器同数据集 162/162（`_work/ksc-eval/results-joint/reference.result.json`），是控制基线不是生产 KSC。D-107。
- 测试：标准 414 tests / 396 pass / 18 skipped（`docs/evidence/tests-full-20261130bu.txt`，30,732 B，SHA256 `08f391e85ac2ff1720d2b81d3265dfd82a6c289e4bc716a34150947b2069a66a`）；full live 414/414（`docs/evidence/tests-full-20261130bv.txt`，30,654 B，SHA256 `d866ddb60f50bc2b201d188eff0aefa06ae792c6bdcf32a2633925ed81125247`）。
- 限制：v2 词项检索对中文配置问句仍返回 0；无生产 lifecycle/successor 正向样本；1943 是隔离服务；C 组为 mock LLM + Shadow；生产 factApi/Active/Tier2 未切换。


## 78. 真实上下文冲突与标注注入（2026-11-30）

- 用户 m24791 要求 context awareness 处理冲突；v3.1 §10.6 要求冲突不自动否决。
- 隔离 active、mock LLM、官方 0.5.42 插件与 Reflex 同会话；两个 stub OpenViking 端口分别提供旧值/新值，强制同一 topic 上的冲突：官方上下文 seq 13 为 `max_concurrent：4`，Reflex 候选 `Facbd7afae7` 为 `max_concurrent：2`。
- 第一次实现直接丢弃冲突组并弃权（`session-7e773715…`），Agent 保留旧值且得不到更正；改为默认 `context.awareness.conflictPolicy="annotate"`。
- 当前实现真机 `session-bbfb6725-58c7-422d-a373-d79d7e9da9c9`：分类 `conflicted/value_conflict`（unit seq 13，similarity 0.923），`knowledge_revalidated {dropped:0,annotated:1,remainingGroups:1}`，决策 inject，seq 28，213 tokens，ledger `txn-4096307c…`；注入块含“当前上下文含同一属性的不同取值…请核对来源与时间后再采用”。
- 证据：`docs/evidence/CONTEXT-CONFLICT-REAL-ACTIVE-20261130.json`（2,324 B，SHA256 `dbdadcff359ca1e3af93e6bf6608f37f76a00bae60317b8b8b571745ac4bb1cb`）；D-111；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.2。
- 测试：标准 416 tests / 398 pass / 18 skipped（`docs/evidence/tests-full-20261130bw.txt`，30,864 B，SHA256 `859add57a65217f5505a1662afaa22168313f4440118bff390979993ae9884e1`）；full live 416/416（`docs/evidence/tests-full-20261130bx.txt`，30,777 B，SHA256 `927b0e9e7786c3dc75d70540c406d5f76e213a4435162de4bc5006d741853343`）。
- 限制：双 stub 强制冲突、mock LLM、单案例；不是生产 1934/1939 的真实并发；不证明冲突处理准确率，也不判断 2 与 4 谁更新。


## 79. 真实上下文旧版本：更正与抑制（2026-11-30）

- 隔离 active、mock LLM、官方 0.5.42 + Reflex；两个 stub 端口提供同一 topic 的 v1.0/v2.0 值。
- 更正方向 `session-cd449485-a442-4f31-a814-aa295cc44ede`：官方上下文 seq 13 为 `max_concurrent：2（v1.0）`，Reflex 候选 `max_concurrent：4（v2.0）`；分类 `outdated/context_has_older_value`（unitVersion 1.0、factVersion 2.0、factOlder false）；`knowledge_revalidated {annotated:1}`，inject seq 28、209 tokens、ledger `txn-04a2738e…`；块内含“当前上下文含较旧版本/旧值（Fd8f915678e:1.0:2.0）”。
- 抑制方向 `session-8a4cddd9-554b-496e-bbaf-86a691b1ee21`：官方上下文 seq 13 为 v2.0 的 4，Reflex 候选 v1.0 的 2；分类 `outdated/fact_is_older_than_context`；decision abstain，reason `outdated_context`，无注入、无 ledger。
- 修复：只抑制事实本身较旧的方向；上下文较旧时保留较新事实并标注；`groups.mjs` 对全 outdated 组记 `outdated_context` 而非 `fully_known_context`。
- 证据：`docs/evidence/CONTEXT-OUTDATED-REAL-ACTIVE-20261130.json`（2,923 B，SHA256 `4dd9501ed9af069c0c2e1024d5f8248590bc2268d29cf3338774da0f7ad087fb`）；D-112；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.3。
- 测试：标准 419 tests / 401 pass / 18 skipped（`docs/evidence/tests-full-20261130by.txt`，31,115 B，SHA256 `b3f6205a3fa1e676ca094ad7232d507edac1be8d209d3eadd6fd9ff8f9d6510d`）；full live 419/419（`docs/evidence/tests-full-20261130bz.txt`，31,024 B，SHA256 `f7ac737e00c808fe927da838c3c4b3f0a1c8f5dabed9a3442715990f99b3a60d`）。
- 限制：双 stub、mock LLM、单 prompt 两方向；版本号是 statement 文本，不是真实 KSC lifecycle/supersedes；不证明版本语义准确率。


## 80. 真实 partially_known 与 condition_missing（2026-12-01）

- 隔离 active、mock LLM、官方 0.5.42 与 Reflex 同会话；两个 stub OpenViking 端口分别提供部分上下文/完整事实，以及无条件值/带条件事实。
- partial `session-54057944-3bd5-429a-83d9-584f1ef9bebf`：官方上下文“OpenViking 的 max_concurrent 需要配置。”，Reflex 事实“OpenViking 的 max_concurrent：2（默认值）。”；`partially_known`（increment 0.35、similarity 0.846），knowledgeGain 0.35；inject seq 28、199 tokens、ledger `txn-ba9f1b10…`；块内含“当前上下文仅部分提及该事实；以下为完整事实，请补全缺失部分。”。
- condition `session-d046f10f-70d0-4de3-9a60-555ad88e784a`：官方上下文“OpenViking 的 max_concurrent：2。”，Reflex 事实“如果启用 VLM，OpenViking 的 max_concurrent：2（默认值）。”；`condition_missing`（increment 0.5、similarity 0.727），knowledgeGain 0.5；inject seq 28、221 tokens、ledger `txn-0d00d76b…`；块内含“当前上下文缺少该事实的条件/前提；使用前请核对条件。”。
- 修复的真实 bug：当前用户问题被当作可见上下文知识导致 `evidence_insufficient`；`2（默认值）` 的括号注解清理顺序错误导致假 `value_conflict`。
- 证据：`docs/evidence/CONTEXT-PARTIAL-CONDITION-REAL-ACTIVE-20261130.json`（5,515 B，SHA256 `a6c180c371d3e1d64ad9b4535e107c22a09adf4d34a70e2c0df05b6033b66c8e`）；D-113；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.4。
- 测试：标准 421 tests / 403 pass / 18 skipped（`docs/evidence/tests-full-20261201aa.txt`，31,274 B，SHA256 `29ba9a7de1cd489655a67956a86e9baf8d80cc556a507a8271431d6e93c6ed3a`）；full live 421/421（`docs/evidence/tests-full-20261201ab.txt`，31,178 B，SHA256 `727d9b99219e97a4f1b567299e339a964d2921190082a285622184def59af3f6`）。
- 限制：stub 后端、mock LLM、单 prompt；官方 `autoCapture=false`；块内标注存在不等于模型使用标注，也不证明任务收益；生产 Active/Tier2 未启用。


## 81. 真实语义等价上下文：抑制重复注入（2026-12-01）

- 隔离 active、mock LLM、官方 0.5.42 + Reflex、双 stub；官方上下文 seq 13 为改写“OpenViking 的 max_concurrent 默认值是 2。”，Reflex 候选为原文“OpenViking 的 max_concurrent：2（默认值）。”。
- 分类 `fully_known`（increment 0、reason `same_assertion_visible`、similarity 0.923、knownNumbers `["2"]`、knownKeys `["max_concurrent"]`）；决策 abstain，reason `fully_known_context`；无 Reflex 注入、无新 ledger 条目；step3 不再重复建 need。
- 会话 `session-a5094ec0-2bbe-4acd-843a-41d6816dec76`；证据 `docs/evidence/CONTEXT-EQUIVALENT-REAL-ACTIVE-20261201.json`（3,230 B，SHA256 `066121b558a8af7320296463dc1f09cf1b064cd1733f30165dac42c9b1999454`）；D-114；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.5。
- 限制：改写由机器构造，不是人工语义等价标签；stub 后端、mock LLM、单 prompt；守卫条件窄，不证明跨语言/广义改写，也不证明模型使用官方上下文或任务收益。

## 82. 真实压缩后 visibility_unknown（2026-12-01）

- 首轮 active 会话注入 Fc631569c41（seq 25，180 tokens，txn-e1e30894...），宿主 compactRegion(11,30) 覆盖之，shadowed [11,12,13,18,22,25,26,30]。
- 发现并修复真实状态 bug：recoverSurfaceInjections() 只按 append 事件重建注入，未尊重 surfaceOp.replace 区间，把已压缩的 seq 25 重新写回 injectedSeqs；后续回合一直 already_injected，无法重新召回。修复后跳过落在 replace 区间内的插件块，新增单测 test/unit/recover.test.mjs。
- 修复后恢复同一 session，prompt“COM15 打开失败的原因是什么？”（turn 6）：step1 no_candidates；step2 visibility_unknown（increment 1、reason context_visibility_unknown、candidates 3、known 0），inject Fc631569c41，seq 111、180 tokens、txn-f8986d72...；context units 19 / visible 12 / summary 1 / unknown 6。
- 会话 session-88f2f2eb-3620-447d-936f-246c88466478；第二次压缩在 step3 覆盖 seq 111，证据是 step2 决策与已提交账本行。
- 证据：docs/evidence/CONTEXT-COMPACTION-VISIBILITY-20261201.json（7,914 B，SHA256 24254A48E000BA828C703190455CC9C68A78D7E8DA9EF9BB4067CE71A277BDB7）；D-115；报告 docs/CONTEXT_AWARENESS_EVALUATION.md §4.6。
- 限制：stub 后端、mock 摘要（刻意不含 COM15）、mock LLM；follow-up 提问由本轮调查发起；不证明真实摘要器、真实模型或任务收益；生产 Active/Tier2 未启用。

## 83. 真实模型 Task Success pilot（2026-12-01；原始标签，审计见 83.2）

- 本地 Ollama `qwen3.5:4b-32k`（num_ctx 32768）+ 真实 OpenViking 0.5.3 只读快照 + 实验 FactIndex（1,537 facts，BGE-M3 dense + BM25 + RRF）；A 无 Reflex、B Reflex active + FactIndex，同 prompt，都先调用成功的 `working_directory`（省略 cd）。
- 结果 A 0/3、B 3/3：Phase 4.2 max_tokens 32768→6000（F007 `Ff9484cc511`，180 tokens）；配置回读 timeout 5000→900（F012 `Fa25c513d9e`，183 tokens）；commitTokenThreshold 1500→8000（F008 `F8bdf5badf8`，175 tokens）。
- 三个 B 会话都是 step 1 `no_candidates` → 工具成功（isError=false）→ step 2 注入；FactIndex 查询 148–231 ms 返回 64 候选；注入块含来源 URI、native id、revision 与 conditional（lifecycle unknown）标注。
- 会话：T1 `session-6d429ef1-985b-44f9-aef1-41bb17c9f6ef`；T2 `session-c554debc-2fd9-4609-a426-ff686f644b66`；T3 `session-85126416-9539-4cae-ac6e-ff468cf885ed`。
- 关键负对照：同一 commitTokenThreshold 问题在 Topic-only B 运行 `session-9cbfb6e3-0b79-4cc8-b2c1-93a8c2542e1b` 中 focus 正确但 25 个 topic 候选全部 `entity=0`，输出 5；接 FactIndex 后 step2 注入 F008，输出 8000。
- 证据：`TASK-SUCCESS-OLLAMA-20261201.json`（8,010 B，SHA256 `7867a59d3561de9cec09d4b3d07cd63964e20e3619ba188c0a281f19de8e92a0`）、`TASK-SUCCESS-OLLAMA-20261201-decisions.jsonl`（11,668 B，SHA256 `283752c65778a62c6eea3b7adb96527d01d84d9800e8b8b35f5d68b2dcee553e`）、`TASK-SUCCESS-OLLAMA-20261201-ledger.jsonl`（3,169 B，SHA256 `ae4b217839617d13bbb0ed7299127236ad84c671f40a63f1828a322dc179b53c`）；快照 `eval/snapshot-live/`；报告 `docs/TASK_SUCCESS_PILOT_REPORT.md`；D-116。
- 限制：n=3、单模型、单 prompt 模板、非盲测、非人审；FactIndex 是实验派生索引，不是生产 Fact API/Registry；不证明真实用户 Task Success、Steps/Wrong-path 收益或生产 Active/Tier2。

### 83.1 扩展 3 个任务与 4 个真实修复（2026-12-01）

- 追加 T4/T5/T6，仍用相同 prompt 模板与 FactIndex。T5 成功：A 50 / B 0.0，注入 F052（234 tokens，seq 13），会话 `session-b83abbca-69b5-4a27-be97-6deab78cae85`。
- T4 ambiguous：B 注入 F054（268 tokens，seq 13），但同一事实同时写“默认 5.0”和“后来提到 30.0”，输出 30 可解释为当前有效值；会话 `session-99c0176d-1347-4ed1-abf9-14e00acc3044`；修复前 `session-8e18b02a-ce70-40c5-be96-172a0c6d79fe` 无注入输出 30，Topic-only `session-76c01f41-c8d9-4385-a5c1-41bbb9e31638` 输出 300。
- T6 failure（grounding miss）：A 8081 / B 80；FactIndex 返回 64 候选但问题属性“健康检查端口”未字面出现在只给 URL 的事实里，gate 以 `gap_not_covered` 弃权；会话 `session-ab4d32c0-4ea3-40a4-8163-8b6b1d7f7f80`。
- 修复 4 个缺陷：`cleanAttribute` 剥离尾部“默认/当前/目前”；`META` 不再把裸“提到”当元评论；`attributeTokens` 取最后一个“的”后的属性段；`FactIndex.load` 重算 `assertionType`。
- 证据：`TASK-SUCCESS-OLLAMA-20261201-extension.json`（4,052 B，SHA256 `0402ec19b25bcb993382cf1d63b398406761ed00cf85fe03ca9d56fed01645fa`）、`…-extension-decisions.jsonl`（117,425 B，`75edf0c038b0ed88be7ebcb3c860fd06cfa60548b360143cf7b373696ab0ba26`）、`…-extension-ledger.jsonl`（2,936 B，`2f1bccd6fe729d633965a98b1ad6cb0aecba8aa5fb34eb52eaa841cfca6e2756`）；D-117。
- 限制：新增 n=3 中 1 成功、1 ambiguous、1 失败，不能提高成功率口径；T6 是属性语义覆盖缺口，不能用调阈值掩盖。

### 83.2 标签审计：原始 3/3 降为 2/6 明确成功（2026-12-01）

- T2 的 expected 900 是旧值：F012（sourceOrder 15）是较早观察，F059（sourceOrder 67）写 `timeout 900 → 300，重试 1 → 2`，F046 也写 `timeout/重试：300 / 2`；B 注入旧事实并输出 900，按当前值判错。
- T3 的 `commitTokenThreshold` 属于 DSH 官方插件配置（`dsh-plugin-config.md`），不是 OpenViking 属性；F027/F034 明确说 8000 与 20000 仍无法区分，问题 owner 写错，不能算干净成功。
- 审计后：A 0/6；B 明确成功 2/6（T1、T5）、ambiguous 3/6（T2、T3、T4）、failure 1/6（T6）。原始证据 JSON 不改写；审计为 assistant_curated，不是人审。
- 证据：`TASK-SUCCESS-LABEL-AUDIT-20261201.json`（3,247 B，SHA256 `BC9C6E48100195071CFA783D8DA73A504E1D4E63D54973011E271CCADD4D030E`）；报告 `docs/TASK_SUCCESS_PILOT_REPORT.md` §9；evaluation-report §2.32.2；D-118。

### 83.3 修复后复跑：T2 当前值、T3 不再错误归属（2026-12-01）

- 代码：`core/need/detector.mjs`（焦点优先属性名；排除“只回答/只调用/不要重复”格式指令）、`core/facts/parser.mjs`（数值改值推断 parameter）、`core/retrieval/fact-index.mjs`（加载重算 answersGap）、`core/select/necessity.mjs`（实体门接受 structure.focus）、`core/facts/semantics.mjs`（`dsh-*.md` 无显式 owner 归 DSH）。
- 全 6 任务修复后复跑（每任务 1 次）：T1 6000 注入 F007（success）、T2 300 注入 F059（success）、T3 弃权不注入 DSH 事实（ambiguous，问题无效）、T4 30 注入 F054（ambiguous，同一事实含 5.0/30.0）、T5 0.0 注入 F052（success）、T6 8080 弃权（failure，端口属性语义缺口）。
- 会话：T1 `session-71ec4d35-…`、T2 `session-d6314556-…`、T3 `session-78fb048c-…`、T4 `session-0ca3a0ca-…`、T5 `session-6b6cc0b9-…`、T6 `session-bcebc039-…`。
- 汇总：A 0/6；B 明确成功 3/6（T1、T2、T5）、ambiguous 2/6（T3、T4）、failure 1/6（T6）。每任务只复跑 1 次，是机制验证不是统计结论。
- 证据：`TASK-SUCCESS-FIX-20261201.json`（5,638 B，SHA256 `E113073D183B7C4226336EBCF99CD03956C0510698BC78A8B97DACEA494ECCF6`）；报告 §9.1；evaluation-report §2.32.2；D-119。

## 84. 当前代码的联合检索复核（2026-12-01）

- 同一批 v2 100 任务、真实 OpenViking 0.5.3 `find`（top5、`read_content:true`、scope `viking://user/admin/memories/topics/openviking/`）；候选池只来自返回 topic 正文，不回填 expected fact；A–H 臂共用同一候选池。
- Topic top5：avgTopics 4.97、avgCandidates 352.15、errors 0、retrievalRecall 0.2927、decision 0.73、expected-fact 0.67、precision 1.00、abstain 1.00、1,563 tokens。
- 臂结果：E_reflex 注入 14/100 任务、14 事实、task 级注入精确率 1.00、false 0、1,251 token；B/C/D false 53/53/59、token 16,104/46,206/3,328,805；F 去 gap 门后退化到 B 级。G_seed4 与 E 相同（groupGeneration 取代 legacy seedCap），H 与 E 相同（租金未绑定）。
- 限制：v2 标签为机器/assistant 生成，不是人审或 Task Success；生产语料与检索顺序漂移，跨日期不可直接比较；fact token 是 statement 估算，不含注入块框架。
- 证据：`eval/results/selection-v2-retrieval-top5-20261201.json`（136,860 B，SHA256 `DA7C9AE907D73AFF0D64160E8E04A30AC3A64E0C7BBA63015CE25F110C936735`）、`eval/results/arms-retrieval-top5-20261201.json`（1,106,315 B，SHA256 `699D758DB7C567128BEAC0C7B4E123C3550C4BE70AA4B6DB76CF654C9BD914C4`）；JOINT_EVALUATION_REPORT §7.7；evaluation-report §2.33。

## 85. Shadow 窗口随真实时间推进（2026-12-01）

- 同一代码版本窗口（since `2026-11-29T11:12:08Z`，codeVersion `4ecc01b`）截至 `2026-11-30T21:28:03Z`：**1.43/14 天**，6,652 次 shadow pre-step，27 个 session；排除切点前 3,955 条。
- 40 条 admitted need：tool-result 18、user-message 22；recovery 17、knowledge 18、constraint 3、counterevidence 2；failure_cause 17、definition 15、parameter 3、condition 3、counterexample 2。
- 6,652 次 pre-step 全部弃权、0 注入；候选可用 35/40=0.875、answered 0.875；异步召回 102 样本 p50/p95 181/753.2ms、max 3,122ms；租金 0。
- 边界：0 注入不等于正确弃权；27 个 session 包含本 agent 自己的诊断会话；候选 OTR 高而注入 OTR 0，损失在必要性/知识缺口判定层。窗口仍远低于 14 天，不能解除门禁。
- 证据：`eval/review/shadow-window.json`（1.43 天/6,652 决策/27 session）、`eval/review/shadow-metrics.desktop-latest.json` / `.md`；D-073/D-085。

## 86. Shadow 需求质量审计（2026-12-01）

- 40 条 admitted need：29 条 `no_candidates`、11 条 `gap_not_covered`、0 注入；18/40 focus 为通用/临时词（`code`、`TypeError`、`danger-full-access`、`LYM`、`这里` 等）。
- 自动标记的 3 个“潜在选择遗漏”复核后全部是假阳性：focus 词面出现在无关事实里，need 本身是本 agent 的代码/命令语法错误。
- `no_candidates` 主因是时序：同回合多条 blocking need 时 `sync_turn_suppressed why=budget_exhausted`（同步上限 1/回合），异步召回 3,122 ms 后才就绪；下一步 `abstain_no_gap_coverage` 记录 64 个候选。
- 结论：0 注入不能当作“正确弃权率 100%”；也没有证据表明系统性选择遗漏；窗口主要是自诊断负载。需真实用户负载与更长窗口。
- 证据：`docs/shadow-need-audit-20261201.md`、`eval/results/shadow-need-audit-20261201.json`、`eval/audit-shadow-needs.mjs`；标签 assistant_curated。
## 87. E3 绑定对抗集（2026-12-01）

- `eval/binding-cases.json`：78 条合成对抗案例（60 注入 + 18 弃权），9 类绑定 + 5 类弃权对照；labelSource=assistant_curated，scope openviking，oracle 候选池。
- `eval/results/binding-benchmark.json`：78/78（inject 60、abstain 18、expectedHit 78、distractorHit 0）。
- 期间修复“整条事实单位污染多键事实”回归：v2 oracle 从 0.95 恢复 1.00（100 任务、5,111 tokens），结果 `eval/results/selection-v2-20261201-binding-fixed.json`。
- 测试：标准 449（431 pass + 18 skipped）`tests-full-20261201ak.txt`；full live 449/449 `tests-full-20261201al.txt`。
- 限制：合成标签、oracle 候选池、非真实检索、非 Task Success、非人审；不能当生产召回率。
## 88. E4 上下文感知基准（2026-12-01）

- `eval/context-benchmark-cases.json`：80 条 = 8 态 × 10（fully_known 含 5 原样 + 5 语义等价；partially_known 为多键事实只覆盖一键；condition/evidence/conflict/outdated 双向/visibility_unknown/unknown 各 10）。
- 修复前 70/80：10 条 partially_known 被误判 fully_known（旧逻辑任一共享数字即完整已知）。修复后 80/80，KnownSuppressionRate 1.00、NovelKnowledgeRecall 1.00、FalseSuppressionRate 0。
- 证据：`eval/results/context-benchmark.json`（29,403 B，SHA256 8AF83420…）、`eval/results/context-benchmark.md`；测试 `tests-full-20261201am.txt`（标准 451/433+18）、`tests-full-20261201an.txt`（live 451/451）。
- 限制：合成标签、lexical 模式、修复后回归基准而非独立验证；不覆盖注入格式/预算/真实 Agent 决策。
## 89. E5 Memory Gain 基准（2026-12-01）

- `eval/memory-gain-cases.json`：40 条 = 8 类 × 5（multi_need_dedupe、tight_budget、known_overlap、dependency_closure、evidence_ordering、empty_set、rent_ordering、known_dependency）；labelSource=assistant_curated。
- `eval/results/memory-gain-benchmark.json`：40/40（inject 30、abstain 10、1,274 tokens）。首次 35/40，known_overlap 0/5。
- 修复：协调属性问句（“X 的默认值和上限分别是多少”）按“和/与/、”拆分属性，`parameterSupport` 对协调列表保留限制词；新增 grounding 回归测试。
- 测试：标准 452（434 pass + 18 skipped）`tests-full-20261201ao.txt`（33,723 B，SHA256 524f828c…）、full live 452/452 `tests-full-20261201ap.txt`（33,640 B，bab8f363…）。
- 限制：合成标签、oracle 候选池、单次运行；不测真实检索/真实 Agent 决策；非人审、非 Task Success。
## 90. E6 Runtime Delivery（2026-12-01）

- `eval/runtime-delivery.mjs` + `eval/lib/delivery-metrics.mjs`：只读真实 `decisions.jsonl`（含轮转段）与 `injection-ledger.jsonl`，统计候选按时/迟到/从未、候选 OTR、最终可得率、注入 OTR 与延迟。
- Shadow 官方窗口（since 2026-11-29T11:12:08Z）：40 条 need，按时 11、迟到 24、从未 5，候选 OTR 0.275、最终可得 0.875；候选延迟 p50 20,643 ms、p95 2,424,581 ms（35 样本）。
- Active 5 个探针目录：202 条 need，按时 86、迟到 86、从未 30，候选 OTR 0.426、最终可得 0.852；40 次注入全部按时（p50 5 ms / p95 8 ms）；blocking 102 条中按时 59、注入 13，non-blocking 100 条中按时 27、注入 27。
- 账本修复：transaction/ledger/persistence/recovery 记录 `needIds`；旧行按决策 groups 归属后 missing injection 0（39 条 ledger 行 = 40 个 need 级注入）。
- 证据：`eval/results/runtime-delivery.json`（12,025 B，SHA256 815079DE03DAF06C3E69236704C7F3AE18B65C5D160DA0972DC197652D92367B）、`.md`（753 B，525EEC9A…）；报告 `docs/RUNTIME_DELIVERY_REPORT.md`；测试 `tests-full-20261201aq.txt`（标准 456/438+18）、`tests-full-20261201ar.txt`（live 456/456）。
- 限制：非受控 A/B、跨多个 commit、含自诊断流量；1.0 注入 OTR 不是召回成功率；不测事实正确性或 Task Success。

## 91. E1 Need Detection 基准（2026-12-01）

- `eval/need-cases.json`：100 个决策点 = 50 正例 + 50 负例，10 类各 10；30 条真实会话摘录（tool_error/successful_tool/delegated）+ 70 条合成场景；labelSource=assistant_curated，rubric need-rubric-v2。
- 首轮 precision 0.9245 / recall 0.98；4 个格式指令或 imperative check 误报、1 个格式指令误标正例、2 个历史问句 gap 标错。修复 R2 输出指令负向前瞻、R1 imperative 守卫、历史 gap 期望后 100/100（precision/recall/F1/accuracy/specificity 1.00，kind/gap 1.00）。
- 真实负载回归：24 会话 v9、`EVAL_MAX_RETRIEVALS=0` 只跑检测，修复前后 admitted 均 28；旧 v9 的 29 条来自更早检测器版本，不能归因于 E1。
- 证据：`eval/need-cases.json`（446,766 B，SHA256 775316B3…）、`eval/results/need-benchmark.json`（52,046 B，0C28CB14…）、`.md`；`eval/results/workload-replay-need-e1-v9.json`（65AC331C…）与 `workload-replay-need-before-e1-v9.json`（DA99576D…）。
- 限制：70% 合成场景、assistant_curated、修复后回归基准；不是真实负载流行率、不是人审、不是 Task Success。

## 92. E2 Fact Retrieval 基准（2026-12-01）

- 冻结快照 `eval/snapshot-v2`（782 facts / 14 topics / 100 tasks / 41 正例）：topic5 topic recall 0.439；dense5/64 recall@5/@64 0.7805/0.9756；bm25 1.00（关键词泄漏）；hybrid5/64 0.9512/1.00；topic5+hybrid64 @64 1.00、候选均值 544.62、p50 101 ms。
- 真实 Topic 深度（当前生产 topics）：5/8/14 → topic recall 0.2927/0.3659/0.6341，正文 61,480/101,074/170,448 字符，p50 76/90/109 ms；差异来自快照漂移。
- 绑定检索（E3 的 138 条事实 / 60 案例）：dense recall@1/3/5 0.6667/0.9167/0.9833、MRR 0.8102；bm25 0.6833/0.9833/1.00；hybrid 0.6500/0.9500/0.9833；约 1/3 同属性干扰排在期望前。
- 索引：10,924,323 B、782 facts、vector 6,406,144 B；build 51,520 ms、load 97 ms、10 条更新 593 ms、save +45,006 B、删除 8 ms。
- 证据：`eval/results/fact-retrieval-v1.json`（A74910D6…）、`topic-depth-20261201.json`（37B23753…）、`binding-retrieval-20261201.json`（CB64FE56…）、`fact-index-update-cost-20261201.json`（25092CA3…）；报告 `docs/E2_RETRIEVAL_BENCHMARK.md`；D-126。
- 限制：冻结快照无依赖边，未计算 semantic sufficient set；v2 问句为机器模板、BM25 有泄漏；无 held-out 改写与 Task Success。

## 93. E7 Task Performance pilot（2026-12-01）

- 9 个真实配置问题（`eval/task-performance-cases.json`），Ollama qwen3.5:4b-32k + 真实 OpenViking 0.5.3 只读；prompt 要求先调用一次 working_directory 再只回答数字。
- A 无记忆：success 0、wrong 6、ambiguous 2、failure_grounding 1；B Reflex active + FactIndex：success 5、wrong 1、ambiguous 2、failure_grounding 1，6 个会话有注入，5 个 success 均注入期望事实；D 每次工具后无差别检索：0 success、6 wrong、2 ambiguous、1 failure，7 个任务有注入；P Proposed + Memory Gain：与 B 结果和注入事实完全相同（5 success、1 wrong、2 ambiguous、1 failure）；C 官方 Auto Recall 仅 T1/T5/T7：0 success、2 wrong、1 timeout（200 s）。
- B 唯一 wrong 的 T2 无注入（gap_not_covered），属弃权后幻觉；T4 注入同一 ambiguous 事实仍记 ambiguous；T6 两臂都答错，与 grounding miss 一致。
- 证据：`eval/results/task-performance-ab-20261201.json`（A54107C5…）、`.md`、`eval/results/task-performance-c-20261201.json`（42A29A50…）、`eval/results/task-performance-d-20261201.json`（0A2941DE…）、`eval/results/task-performance-p-20261201.json`（6A663B20…）、eval-only probe `probe/indiscriminate-recall.mjs`；报告 `docs/E7_TASK_PERFORMANCE.md`；D-127。
- 限制：每任务每臂 1 次、非盲测、4B 模型、assistant 审计；严格可比 6 任务中 B 5/6、A 0/6；未测 token、重复工具、历史利用率；不是生产能力或放行证据。

## 94. E2 语义充分集：引用闭包检索（2026-12-01）

- 案例 `eval/sufficiency-cases.json`（58,210 B，SHA256 54836A7EFBD650D68E23924C9A6FA90525C88D7630CFB33A4C53BD6F6CB4FF82）
- 结果 `eval/results/sufficiency-20261201.json`（125,646 B，SHA256 6D4CDAF7B766B9505D2342993783D941BA11B98C6AD3B5975EF2E2077B1FD0D2）
- 脚本 `eval/build-sufficiency-cases.mjs`、`eval/run-sufficiency-eval.mjs`、`eval/lib/sufficiency.mjs`；单测 `test/unit/sufficiency.test.mjs` 2/2。
- 指标：claim set recall topic5 0.425 / bm25 0.85 / dense 0.925 / hybrid 0.95 / 并集 0.975；entity 0.40 / 0.55 / 0.525 / 0.65 / 0.775；seedOnly claim 0.05、entity 0.35。
- 限制：引用闭包不是语义证据；required_condition 同 topic 可解析样本 0；案例自动生成、非人审；语料 33 docs 子集；不是 Task Success。

## 95. E8 Memory Evolution：50 步 Registry/KSC 演进（2026-12-01）

- 结果 `eval/results/memory-evolution-20261201.json`（232,067 B，SHA256 3E33984D456FC4A3CD407399B1720FF089E15F4727F2CB4F63B2045D6B62C617）
- 脚本 `eval/memory-evolution-benchmark.mjs`、`eval/lib/evolution.mjs`；单测 `test/unit/evolution.test.mjs` 2/2。
- 指标：0 错误；facts 50/50；active 集合与全量重建 10/10；assertion_id 稳定 267/267；冲突 9/9；删除 5/5；publications 36、unchanged 14。
- 关键发现：index_digest 10/10 不等（retired 墓碑 11→63 vs 全量 0），active 集合相等；不能用 index_digest 比较增量/全量。
- 限制：合成语料；只测 Registry/KSC 不变量；未跑 Fact API/Reflex active/自动整合/CAS/崩溃恢复；冲突只验证标注不验证裁决。

## 96. E1 真实工作负载 Need Detection（2026-12-01）

- 结果 `eval/results/need-real-benchmark-20261201.json`（30,481 B，SHA256 AD8079388F7711102733ADA4F53A343591F9C2443CC8E30A19DC18B2596E3872）
- 会话清单 `eval/session-ids-e1.txt`（1,486 B，SHA256 A8F928B4F16E912ECA047EA4552CACA46B2C007AABEFD6AB1AFA9FC231A00392）；32 会话 / 8 workspace。
- 脚本 `eval/freeze-e1-sessions.mjs`、`eval/run-need-real-benchmark.mjs`、`eval/lib/need-labels.mjs`；单测 `test/unit/need-labels.test.mjs` 4/4、`test/unit/detector.test.mjs` 新增状态 JSON 用例。
- 指标：60 点（30 user + 30 tool）中 10 正例、0 FP、0 FN；user 8/8、tool 2/2；22 条 user 负例与 28 条成功工具结果未触发。
- 修复：`isStatusOnlyOutput` 阻止 `{"recorded":true}` 触发 R13；状态词加入通用实体过滤。
- 限制：标签 assistant_curated 非人审；10 个正例、2 个 tool 错误；本机开发负载；离线重放；FP 修复在观察之后，非盲测；不测检索/注入/Task Success。

## 97. E8 演进传播：Executor → Registry → KSC → Fact API（2026-12-01）

- 结果 `eval/results/memory-evolution-propagation-20261201.json`（4,852 B，SHA256 87A708F9FB9BE9309B9DC5428750F1E09E104DF73C8E93CCE1E0103A3428E30E）；8/8 检查通过。
- 消费端证据 `docs/evidence/E8-KSC-MARKERS-FACTAPI-20261201.json`（34,727 B，SHA256 112200CFA57BE20D90F89EA3AAFF7F94FDA8908CCB8B48381ED5AA97856A6A49）：隔离 Fact API v2 同一快照 4 条 assertion 中仅 1 条 current，3 条 superseded，`status=current` 只返回 canonical，`superseded_by` 可跟随。
- 脚本 `eval/memory-evolution-propagation.mjs`、`eval/lib/evolution-propagation.mjs`、`eval/lib/evolution_probe.py`；单测 `test/unit/evolution-propagation.test.mjs` 2/2；Python `memory_ops/tests/test_ksc_markers.py` 9/9。
- 方法：隔离 `_work/e8-evolution-propagation` 5-fact / 2-topic fixture（隔离 user space `topic-verify`）；Executor 执行 `DEDUP_FACT`、`CROSS_TOPIC_DEDUP`、`SUPERSEDE_FACT`；`registry_sync --user-space topic-verify` + `ksc.pipeline --user-space topic-verify` 重建后检查 lifecycle/successor/duplicate；无 OpenViking/LLM/生产写入。
- 修复（D-133）：新增 `memory_ops/ksc/markers.py` 把 `已取代/已合并` 标记解析为显式 SUPERSEDE relation hint，被标记断言投影为 `superseded`，canonical 保持 current；`relations.py` 允许 `explicit_marker` 满足 SUPERSEDE 的 `effective_time` guard；修 `--user-space` 未贯穿 topic 投影的 bug。
- 限制：合成 fixture、手工提案；不验证自动发现/LLM 裁决/CAS/Canary/崩溃恢复；`idempotent_existing` 不等于并发 CAS；`已合并`→SUPERSEDE 是消费端语义选择。

## 98. E8 消费端：Reflex 只注入 KSC canonical 事实（2026-12-01）

- 证据 `docs/evidence/E8-CONSUMER-REFLEX-20261201.json`（43,356 B，SHA256 C34975AAC26660157D81C02BF8C24CD3A666A17DA43433C74D65BF5EAC183251）与 `.txt`（5,650 B，SHA256 C4825B1DF5E1BB9F27964BCCA6414B0ADDDfc45653da011e1b2727fa463d2e32）。
- Fact API v2（隔离 1948）健康 `registry.ok=true`、`snapshot_status=current`、assertions=5；全量查询 4 条中 1 条 current（200 ms）、3 条 superseded，`status=current` 只返回 canonical，旧断言 `superseded_by` 指向 canonical。
- Reflex active 会话 `session-015c29ec-3874-433c-a5f4-6f5299f95ef3`：step1 `async_recall_ready facts=1`；step2 `inject` 候选仅 `asrt-492818…`，ledger seq=25、132 tokens、statement「控制周期为 200 ms。」；surface seq=25 注入块不含 137 ms。
- 对照（Fact API 关闭）`session-3229d73a-c0a8-4532-823b-7de7050cc3ba` 两步均 `abstain/no_candidates`，无注入无账本。原生 Topic 路径对隔离 `topic-verify` 命名空间返回 403，结论限于 Fact API 路径。
- 8/8 检查：`fact_api_v2_ready`、`current_query_returns_only_canonical`、`all_query_exposes_superseded_with_successor`、`reflex_query_returned_one`、`candidate_pool_canonical_only`、`injected_statement_is_current`、`injection_block_contains_no_old_value`、`topic_only_control_abstains`。
- 限制：5-fact 合成 fixture、mock LLM、两步会话、隔离命名空间；不是 Task Success/人审；生产 Active/Tier2 仍关闭。

## 99. P036：Topic 只返回旧事实时的后继解析与已知抑制（2026-12-01）

- 证据 `docs/evidence/P036-TOPIC-SUCCESSOR-REAL-20261201.json`（36,838 B，SHA256 CFA56E5B2D86A20496299E2B7412E641129231764D6B16A9E1C2A3DB6A018088）。
- 隔离 fixture `_work/p036b-successor`：alpha F001=`timeout=900 秒`、beta F001=`timeout=300 秒`；真实 Executor 执行 SUPERSEDE；KSC 以 `ksc.pipeline --commit-authority isolated_eval` 构建（2 facts / 1 committed relation）。旧断言 `asrt-1dd8b2cc…`=superseded、`superseded_by=[asrt-ae769…]`；新断言=unknown/conditional。
- 场景 A `session-bd54c814-c5ca-4e59-86b7-9e3eda8ae932`：Topic 只返回 900；`/v2/assertions?status=current` 返回 0；`resolve` 得到旧断言 superseded，`current` 得到 300 successor。Reflex 把 resolved KSC 生命周期附着到原 Topic 候选后，validity gate 以 `stale_lifecycle` 拒绝旧行；step2 只注入 300（seq 25、161 tokens、条件化 marker），surface 块不含 900。
- 场景 B `session-ccfc8841-5e81-4b12-9127-e704aae46e8e`：official plugin 已把 300 放入可见上下文；Reflex 将 successor 判为 `fully_known`，abstain `fully_known_context`，无注入、无 ledger。
- 代码修复：`core/runtime/app.mjs` 的 `resolveTopicSuccessors` 在确认旧事实 stale 后把 KSC 生命周期/取代关系附着到原 Topic 候选（仅改内存候选，不改 Topic 文档），否则 validity gate 只能看到 unknown。回归测试在 `test/integration/app.test.mjs`。
- 限制：2-fact 隔离 fixture、local Topic stub、mock LLM；`isolated_eval` 是评估专用 commit authority，不是生产 Topic 写入；300 是条件化参考，不是确定当前值。


## 100. Pre-step 强制重查 relation/risk revision（2026-12-01）

- 代码：`core/runtime/app.mjs` 的 `refreshBackendRevisions` 只在 open need 的候选带有 KSC `relationRevision` 或 `riskRevision` 时运行，强制 `factApi.ensureReady({force:true})`，1 s 下限；成功写 `fact_api_revision_refresh`，失败写 `fact_api_revision_unverified` 并置 `state.revisionUnverified`。
- `core/select/validity.mjs`：relation/risk revision 用 `!== null` 比较（修复 `riskRevision=0` 被跳过）；刷新失败时 revision-bearing KSC 事实被 `revision_unverified` 拒绝，无 KSC revision 的 Topic 事实不受影响。
- 测试：`test/unit/validity.test.mjs` 20/20（含 risk 0、revision_unverified）；`test/integration/app.test.mjs` 45/45（强制刷新 revision 1→2 / risk 0→3；失败后 fail-closed）。
- 证据：`docs/evidence/tests-full-20261201bn.txt`（标准 478 / 460 pass + 18 skipped，SHA256 5ca50250…8141）、`docs/evidence/tests-full-20261201bo.txt`（full live 478/478，SHA256 4a5748c2…a9ce）。
- 真实 DSH（2026-12-01 04:47Z）`session-3723d72d-5552-412d-9665-034350fda006`：step 2 `fact_api_revision_refresh {relationRevision:1, riskRevision:0, generation:"gen-0273581a2da4ac940277ab03"}`；旧 Topic 900 被 `knowledge_validity` 以 `ineligible` 丢弃；ledger 只注入 `asrt-ae7693939f9fa04dead1`（300 秒，161 tokens）；surface 块含条件化 marker、不含 900。证据 `docs/evidence/PRE-STEP-REVISION-REFRESH-REAL-20261201.json`（5,096 B，SHA256 32120FDD…486A）。
- 缺失计数器：如果事实带 KSC revision 但 health 不返回对应计数器，validity 降级为 `relation_revision_unverified` / `risk_revision_unverified` 条件化参考，已由单测与集成测试覆盖（app 集成断言 null 计数器置 flag）；尚无该路径的真实 DSH 证据。
- 限制：没有真实并发变化（本次只证明重查发生、revision 0 被记录、fail-closed 接线）；读取后到落盘前的窗口仍存在。D-136；`docs/PRE_STEP_REVALIDATION_REPORT.md` §3–§5。

### 101. Source-backed current 的真实降级（2026-12-01）

- 会话 `session-048fcc4b-79ad-40da-93b9-0d519f14692a`：隔离 Fact API v2 1950（generation `gen-b80ea15824c5a742e64ac8b6`，relation_revision 1，risk_revision 0）；断言 `asrt-3be237853d0e0d3e1808`（F061，current/derived_supported/unverified）在“embedding 的 max_concurrent 当前值是多少？”下被降级为 `conditional/source_backed_current_only`，decision=inject，seq=25，192 tokens，ledger `txn-53d2860e-7c29-4eae-8265-fcfdc2519649`。
- 注入块含“当前值仅有来源支持（无显式权威/强证据）：作为条件化参考，使用前需核验实际状态”。8/8 检查通过。
- 证据：`docs/evidence/SOURCE-BACKED-CURRENT-REAL-20261201.json`（3,833 B，SHA256 f9d4e3cbfdc1afda15d11c2172409a63d40c521b80670735f1065835a289b661）；探针 `probe/reflex-source-current.patch.yml`。
- 限制：mock LLM、单轮、隔离快照；不是 Task Success。


### 102. pre-step Registry Generation 切换（2026-12-01）

- `refreshBackendRevisions` 在强制 health 后比较 `generation`；切换时删除旧 `fact-api` facts/候选/图节点，写 `fact_api_generation_changed`，避免把两个注册表混在一次选择里。
- 测试：app 集成 46/46（新增 generation 切换用例）；标准 479 / 461 pass + 18 skipped（`docs/evidence/tests-full-20261201bp.txt`，35,817 B，SHA256 2175195fcebff3dad30e383943a811538191f0dc85e4576d645e7c8e5e09bf49）；full live 479/479（`docs/evidence/tests-full-20261201bq.txt`，35,751 B，SHA256 193903ab9dcf8f233705898ff409d38defc0e4db450278a105b0dfe8e5a73454）。
- 限制：不是读取后到落盘之间的并发证明，也不是线性一致；尚无真实 DSH 竞态样本。D-138。

- 真实 DSH 观测：session-7ec84ef2-e348-4ad5-b8f5-026e183ab9f4，step1 gen-027…（2 候选）→ 外部 job 在工具 sleep 中换到 ksc2 → step2 generationChanged:true、removedFacts:1、候选清空、abstain/no_candidates、无注入；8/8 检查。证据 `docs/evidence/PRE-STEP-GENERATION-SWITCH-REAL-20261201.json`（3,348 B，SHA256 63f739f6a59fd7e0d7057ad61ccbb854f6c88585c5e1efa1c2196cd5cad6d214）；探针 `probe/reflex-generation-switch.patch.yml`。限制：mock LLM、外部 job 交换、单会话、非 Task Success、非线性一致证明。

- 后端版本保证不足：同一 Topic 内容下 ksc3 committed 与 ksc2 confirmed 的 relation_revision 都为 1，但 risk_revision 0→1、generation 不同；ksc3 旧 900 有 superseded_by，ksc2 为空。证据 `docs/evidence/BACKEND-VERSION-GUARANTEE-20261201.json`（3,020 B，SHA256 89e5502271354116602fc466c433778b0e7bec93f92700f5823d6a2d6ef7818e），D-139。限制：合成 fixture，不是生产变化。

- 异步召回跨 generation：onReady 合并前按当前 generation 丢弃旧 `fact-api` extra facts，并先清旧候选；新增 app 集成用例（gen-a 候选 + gen-b health，候选清空/dropped=1）。app 集成 47/47；标准 480 / 462 pass + 18 skipped（`docs/evidence/tests-full-20261201br.txt`，35,889 B，SHA256 a9469f6d2c2bc58fd734271cc85342dd389ed2d3f4145155cf0166a4a873b430）；full live 480/480（`docs/evidence/tests-full-20261201bs.txt`，35,822 B，SHA256 64e83a097cbd89b73f1075681e300b6a93c10bb60d54cd8d41895e81253b9a7f）。限制：fake 调度器，不是真实网络竞态。D-140。


### 103. 已注入历史被纠正（2026-12-01）

- 会话 `session-fc061bd0-fdc5-4d27-8ace-9ed4c3aa1103`：旧 300 注入后后端纠正为 500；修复前候选 500 因 nativeId F001 被判 already_injected，修复后 turn5 注入 500（seq 80，161 tokens）；recover 缺 statement 又重复注入 turn7，补充 statement 持久化后 turn8 判 already_injected、无新 ledger。
- 证据：`docs/evidence/INJECTED-HISTORY-CORRECTION-REAL-20261201.json`（4,048 B，SHA256 519fdbf680e4e5e40820f536aaaf7abe69dad288094af6df38ed32e846bc0054）；6/6 检查；D-141；标准 483 / 465 pass + 18 skipped（`docs/evidence/tests-full-20261201bt.txt`，36,128 B，SHA256 ecb0e62894e33af56a2cb71c283bf8d1b7100910ddbfc2a045cc7fd5253089f6）；full live 483/483（`tests-full-20261201bu.txt`，36,053 B，SHA256 d16ad8faddaa2ee935ccf750d98569e30ba02cb83b5bc37216d38bbe6eca20be）。
- 限制：同一会话跨多个代码版本、mock LLM、合成 fixture；不是受控 A/B，也不是 Task Success；旧 300 无法撤回。

### 104. 工具失败后的阻塞需求同步兜底（2026-12-01）

- 首跑 `session-f74af6a4-71e6-41e2-86d4-d39454207f21`：用户 need 64 候选、blocking recovery need 0 候选；`anyCandidates` 全局门抑制同步召回，异步结果被 turn end 取消，弃权 `no_candidates`。
- 修复 `core/runtime/app.mjs`，只对自身无候选的 blocking need 做 bounded sync recall；新增 app 集成回归用例（48/48）。
- 修复后 `session-0c11b2cf-7bd1-4d67-8d3d-825a3d34c594` 异步在决策前到达，`gap_not_covered` 弃权；未真机触发同步分支。
- 证据：`docs/evidence/TOOL-SYNC-FALLBACK-20261201.json`（3,217 B，SHA256 0550f5759ea8ab68bd35885b26562bc2f72dd95241e9a4b6b544c9182be1d09a）；D-142；标准 484 / 466 pass + 18 skipped（`tests-full-20261201bv.txt`，36,242 B，SHA256 b1b41665c4810df546d6ab581eb7647a11271fbecb1ff7128d74c7b448f0936b）；full live 484/484（`tests-full-20261201bw.txt`，36,185 B，SHA256 60d69545a9b180a215bcaf05005eacfe776a0346e66d792cd2c8b447d8ebba5a）。
- 限制：同步分支只有集成测试；延迟后端诊断没有产生真机同步样本；mock LLM。

### 105. 理想冻结事实 vs 真实 KSC v2 后端（2026-12-01）

- 100 个 v2 任务：理想冻结事实 41/41；KSC 精确解析 37/41 可解析、35/37 注入命中、4 个 404、2 个 hypothesis grounding 拒绝；KSC 真实检索 top64 仅 1/41 期望事实进入候选、1 个正确注入、40 个后端漏召回、Reflex 选择漏召回 0；负例 0 误注入，但 52/59 弃权发生在后端空候选。
- 37 条精确断言全为 unknown/conditional，35 条按条件化参考注入；目的化矩阵 32/32；修复 `kscFromFact` 未投影局部 `eligibilityStatus` 的缺陷（ineligible 曾被当 valid）。
- 证据：`eval/results/ksc-attribution-20261201.json`（336,154 B，SHA256 db71f73e69671aa10648009b0bb6b14b79a1628c7972565050dd609003c675f5）、`eval/results/purpose-eligibility-20261201.json`（11,132 B，SHA256 4b4da7dc6b0cb652b6006434fa8ea662b7a0ca4ab7e90d6154a4baa146d3a526）；报告 `docs/KSC_IDEAL_VS_REAL_ATTRIBUTION.md`；标准 485 / 467 pass + 18 skipped（`tests-full-20261201bx.txt`，36,352 B，SHA256 53d778386452bbb7d7f2d8fe2cb047441235e060f2120f00c6bfb8598199aa13），full live 485/485（`tests-full-20261201by.txt`，36,266 B，SHA256 1ae5728bc4810fe5492fc2396d9d0c4b6cc768c9309c97805c19c1019939c08f）。
- 限制：assistant_curated 标签；KSC corpus partial；精确解析为 oracle 身份路径；词项检索；不是 Task Success，生产 factApi 未切换。

### 106. KSC v2 响应代际绑定（2026-12-01）

- 健康检查 TTL 缓存可能落后于服务端 generation；旧实现用缓存代际给响应事实贴标签，pinned generation 也可能误过。
- 修复 `core/retrieval/fact-api.mjs`：`toFactsV2` 校验响应 `registry_generation`/`snapshot_status`，跨代际抛 `fact_api_generation_changed`，pinned 不符抛 `fact_api_generation_mismatch`，非 current 抛 `fact_api_not_ready`；事实使用响应代际。
- 证据：`test/unit/fact-api-v2.test.mjs` 14/14；标准 488 / 470 pass + 18 skipped（`tests-full-20261201bz.txt`，36,569 B，SHA256 25534f6042b8cf233361fa37c2a50c5f3f0fb7df7b29675214878cb416d83f16），full live 488/488（`tests-full-20261201ca.txt`，36,501 B，SHA256 73c676ee3aced17b7ad89084b899d692841c2d4ee6b201a8eaab8c51fc5e1882）。
- 进程级验证：`eval/verify-generation-cache.mjs` 在 1949 上以 ksc3（gen-027…，2 条历史事实）预热客户端，停服换 ksc2（gen-a310…）后同一客户端查询抛出 `fact_api_generation_changed`，未返回事实；证据 `GENERATION-CACHE-REAL-20261201.json`（778 B，SHA256 11804d84f9d3062daf68c693c6b0d69b150db0c625b5b72aaa184f9dacdb71c2）。
- 限制：响应级守卫；未覆盖服务端不返回代际的旧形状和真实 DSH 会话内同一步切换。

### 107. KSC v2 检索 lifecycle 预过滤与版本距离绑定（2026-12-01）

- 真实 HTTP：`/v2/assertions?q=hi_dbg&topic_prefix=...` 不带 status 返回 5 条（首条 unknown），带 `status=current` 返回 0。旧客户端 v2 search 固定 `status=current`，unknown/conditional 断言在候选进入 Validity Gate 前被隐藏。
- 修复 `core/retrieval/fact-api.mjs`：v2 search 只发 q/limit/topic_prefix，不按 lifecycle 过滤；Validity Gate 决定用途。真实 1946 同快照同 top64：期望事实进入候选 1/41→23/41，正确注入 18/41，选择漏 5，后端词项漏 18。
- 修复 `core/select/grounding.mjs` 的 `versionSupport`：版本字面量须距离实体 ≤24 字符。移除过滤后暴露的 2 个误注入（REV-003、V2-N061）均来自长句内其它组件版本；修复后全 59 负例有候选且 0 误注入。
- 回归：冻结 v2 oracle 1.00（`selection-v2-20261201-version-proximity.json`，46,486 B，SHA256 9acd0d9356f9b232cf7cb83466d83211e207ea99060ac50d21c53d11a7e59d52）；E3 78/78；grounding 38/38；fact-api-v2 14/14；标准 490 / 472 pass + 18 skipped（`tests-full-20261201cc.txt`，36,801 B，SHA256 889df49a3c4dccd970ca49ceb1ba44d5890f58efe39ad8a4126e0682a5c840a0）；full live 490/490（`tests-full-20261201cd.txt`，36,701 B，SHA256 c82bad0f6284d20b580ac76b4640dab332a4a6c9cde27f8746e8e8a5f5ea5a37）。
- 结果：`ksc-search-nofilter-20261201.json`（11,836 B，1b603c43ff28bf9d33a3820ef714f235479808f2240586382a3460f14f15213d）、`ksc-search-nofilter-hits-20261201.json`（7,449 B，9eb9a32dcb26bbaaceb4722c100babcbb60ab83d53419468e5db4733abcdf4b7）、`ksc-search-nofilter-negatives-20261201.json`（14,999 B，c75bbe405c1190b631831675a367e2ec3d2e20784098f107d2fe1dbf3fa3a70f）、`ksc-search-nofilter-negatives-final-20261201.json`（14,915 B，0d4d112eaa28260fe61cbbe05a6ac37dcd77c798fa05fc95fe3789e842e36a1d）、`ksc-search-version-positives-fixed-20261201.json`（2,042 B，d3c5720cba4cb9719af18ad4a261ded565dd895a863a8c2f70e020363eba1869）；D-144；报告 `docs/KSC_IDEAL_VS_REAL_ATTRIBUTION.md`。
- 限制：词项检索仍漏 18/41；5 个选择漏；0/59 是隔离负例；不是 Task Success，生产 factApi 未切换。

### 108. 知识演进四类语义与 Validity Gate 处置（2026-12-02）

- 真实 KSC 快照 `_work/ksc-snapshot-1`：12,257 assertions；944 条关系（641 CONTRADICT + 303 COEXIST）**全部 proposed、0 committed**；lifecycle_status unknown 11,897 / historical 197 / current 85 / superseded 78；conflict_status suspected 162。
- 新增 `core/select/evolution.mjs`：`classifyEvolution` 区分 `knowledge_invalidation` / `expression_consolidation` / `evidence_upgrade` / `unresolved_conflict` / `pending_evolution` / `successor_unresolved`；只有 basis ∈ 显式权威集合才判失效；`sameKnowledge` 用规范化文本或“数值集合 + 共享属性词”。
- `core/select/validity.mjs`：失效 → invalid/superseded（历史 historical）；提案与未决冲突 → conditional + marker；整合/证据升级 → valid + annotation（注入块“知识演进：…”）；`successor_unresolved` → invalid（历史 historical）。`core/runtime/app.mjs` 维护 `state.successorsByKey`，generation 变化时清空。
- 受控矩阵 14/14（`eval/results/evolution-semantics-20261202.json`，8,061 B，SHA256 2b6517f5814454b037045aaf9e353530aefe441af7790668ade15c5678be6ec4）。首版把“记录自称 superseded、无 supersededBy”判 conditional，E3 由 78/78 降到 75/78（distractorHit 3）；加入 `successor_unresolved/lifecycle_superseded_without_successor` 规则后 E3 恢复 78/78、E4 80/80。
- 真实普查：gate valid 68 / conditional 11,914 / invalid 275；朴素“关系或旧生命周期即丢弃”丢弃 348，其中 73 条被误删。
- 真实后端复测：期望事实进入候选 23/41、正确注入 18/41、选择漏 5、后端漏召回 18、负例误注入 0/59，与 2026-12-01 逐项相同；`ksc-search-evolution-20261202-pos.json`（11,818 B，37676680…b4b3f）、`-neg.json`（14,915 B，f7f33856…fbf1a）。
- 测试：标准 498 / 480 pass + 18 skipped（`tests-full-20261202a.txt`，37,449 B，e1bc5514…8117），full live 498/498（`tests-full-20261202b.txt`，37,359 B，c91f832f…9f90）；D-145；报告 `docs/KNOWLEDGE_EVOLUTION_SEMANTICS.md`。
- 限制：Memory Ops 关系未验收；不覆盖跨语言改写；不是 Task Success，生产 factApi/Active/Tier2 未切换。

### 109. E7 官方 Auto Recall 臂补齐到 9 任务（2026-12-02）

- 此前 C 臂只跑 T1/T5/T7；本轮补 T2/T3/T4/T6/T8/T9，合并为 `task-performance-c-20261202.json`（4,617 B，ab1bc5d0…2b3e）。
- 9 任务结果：success 0、wrong 5、ambiguous 2、failure_grounding 1、timeout 1；p50/p95 106,164/200,050 ms；严格可比 6 任务 0/6。
- 官方 recall 未把期望事实带进上下文；T6 与 Reflex 的 grounding miss 同源；T5 超 200 s。
- 边界：单次、非盲测、4B、assistant 审计；不证明官方插件整体无效；仍是 pilot。报告 `docs/E7_TASK_PERFORMANCE.md`；D-146。

### 110. Shadow 窗口按运行构建重切与同窗送达（2026-12-02）

- 门禁窗口改为 `since 2026-12-02T09:31:22Z`、`codeVersion 0a97b3c`（桌面进程 17:31:22 启动）：0.19/14 天、387 次 shadow pre-step、4 个 session，排除切点前 15,982 条。
- 同窗送达（`eval/results/runtime-delivery-pinned-20261202.json`，11,999 B，SHA256 84adfae9f9bea5b60818b7eba08e69b46c741f1c0076e823013394ffe7c9618c）：16 条 admitted、候选按时 14（OTR 0.875）、从未 2；blocking 9（7 按时）、non-blocking 7（全按时）；注入 0。
- 构建不含 2026-12-02 晚间的演进语义；桌面重启后需重新切窗口。D-147；evaluation §2.58。

### 111. E7 评分器 v2 与复跑稳定性（2026-12-02）

- 旧 runner 用字符串包含，B/P 的 T5 答案 `0` 对期望 `0.0` 判 wrong；summarizer 私下改判 success，造成 JSON/md 分叉。
- 新增 `eval/lib/answer-match.mjs`（`answer-match-v2`）：文本包含 + 数值等价（`0`=`0.0`、`3,000`=`3000`），`ambiguous`/`failure_grounding` 保留协议标签；runner 与 `eval/regrade-task-performance.mjs` 共用，summarizer 遇未重评行抛错。
- 重评五臂：仅 B/P 的 T5 各 1 行 wrong→success；A/C/D 0 行。产物 `task-performance-ab-20261201-regraded.json`（31,186 B，a16a570c…b44d4）、`-ab-t0-20261202-regraded.json`（33,511 B，8966355b…3d62）、`-p-20261201-regraded.json`（17,025 B，02cace78…48f9）、`-c-20261202-regraded.json`（5,379 B，da7efa95…40cc）、`-d-20261201-regraded.json`（16,221 B，e34eb1e2…eb1d）及同名 `.md`。
- 复跑：Ollama `qwen3.5:4b-32k-t0`（temperature 0、num_ctx 32768），同 9 任务 A/B；逐行比较 18 行，outcome agreement 0.8889。B 9/9 一致（0 flip，答案文本 5/9 相同），A 7/9（T2、T5 因 240 s 超时由 wrong 变 empty）。
- 文件：`task-performance-ab-t0-20261202.json`（32,164 B，948dc33c…3708）、`task-performance-ab-stability-v2-20261202.json`（10,007 B，10dff4e9…7eee）、`.md`（1,280 B，bf11542d…e5ab）。测试 `test/unit/answer-match.test.mjs` 5/5、`test/unit/compare-task-runs.test.mjs` 4/4。
- 限制：单次复跑、9 任务、4B 模型；temperature 0 不等于跨环境确定；不改变 pilot/非盲测/assistant 审计定性，不是放行证据。D-148、D-149；evaluation §2.59；报告 `docs/E7_TASK_PERFORMANCE.md` §10。

### 112. 风险确认与撤销的成对真机样本（2026-12-02）

- 真实快照 `_work/ksc-snapshot-1`（12,257 断言）的 864 条 risks 全部 `suspected`、blocking 0：95.6% 断言 owner=NULL → identity 未解析 → 无 effective CONTRADICT → 无 confirmed risk。Reflex gate 本身正常，是后端语义限制。
- 确认阶段：隔离 fixture `_work/r47-risk4` 用 dotted key `vlm.max_concurrent=2/4` 产生 conflict confirmed + 2 条 confirmed risk；会话 `session-1ebcc7ce-77e0-4689-a5e4-4c9462b82a36` 的 `knowledge_validity` 丢弃两条（`risk_blocked`）、abstain、无账本。
- 撤销阶段：真实 Executor `SUPERSEDE_FACT`（`tx-evo-ae85be01526477ba`）→ `registry_sync` + `ksc.pipeline --commit-authority isolated_eval`（gen-92e4…，committed=1、risks 0、conflict none）；会话 `session-cf9db681-be12-4bd1-8aa3-2cd84a68d0ca` 注入 canonical `asrt-81826c4aa949147a0e49`（=4，155 tokens、seq 25、conditional），旧 `=2` 未注入。
- 汇总 `docs/evidence/RISK-REVOCATION-REAL-ACTIVE-20261202.json`（6,476 B，SHA256 `0883cc46324b3cadaec16a0be65e23294e08d1b078594f565f689f9eee3f6e03`），12/12 检查。
- 审计：`R47-RISK-BLOCKED-decisions.jsonl`（13,675 B，`8d55cdd0486b7f1f84e9de5e4322ced031f543811253f7cd5d5a91a985e63e3e`）、`R47-RISK-REVOKED-decisions.jsonl`（9,935 B，`44c873b3ff9c09f8873e27f4590eb555e6af49932f0144dd4e8fa4033ac55442`）、`R47-RISK-REVOKED-ledger.jsonl`（1,030 B，`e029de2ed58653682494a8d99187ef4903036b32add30b7e3dcbb24c980d72af`）。
- 限制：2-fact 合成 fixture、mock LLM、`isolated_eval` 非生产权威；权限/条件运行时变化仍未覆盖；不是 Task Success。D-150；validity 报告 §11；evaluation §2.60。

### 113. E1 真实工作负载扩展到 53 个会话（2026-12-03）

- 冻结样本 `eval/session-ids-e1-64.txt`（2,473 B，SHA256 `85f63c850f0ac4a4bf19047986ea0036bbbd896bfc63be4bb54394e0f8a17e5d`）：53 会话 / 7 workspace；实际 46 会话、106 点（46 user + 60 tool）。
- 首轮 0.75/0.818 的三个原因：R13 把成功文件/JSON 转储当知识缺口（2 FP）、runner 未复刻生产的实体过滤（1 FP）、错误 focus 与 open-need cap（2 FN）。
- 修复：`isIdentifierLike` 移到 `core/need/signals.mjs` 共用；`need.successfulToolObservation` 默认 false（53 会话中 R13 TP=0/FP=2）；E1 把 `maxOpen`/`needThrottlePerTurn` 放开，准入调度不在本基准度量。
- 最终：原始 106 点 1.00/0.909（唯一 FN 是 duplicate_failure 去重）；去重调整 105 点 1.00/1.00；合成 E1 100/100。
- 结果 `eval/results/need-real-benchmark-64-20261202.json`（58,724 B，SHA256 `edd5449cd679ebed05933aa8409ea898c4a4e12c2e6894e08b595d3ca677458e`）。
- 测试证据 `docs/evidence/tests-full-20261203a.txt`（38,438 B，`3bbbfd51…f84e`，标准 507/489 pass+18 skipped）、`tests-full-20261203b.txt`（38,362 B，`96625c70…e950`，full live 507/507）。
- 限制：本机开发负载、规则标签非人审、11 个正例；不是 Task Success。D-151；报告 §11；evaluation §2.61。

### 114. 当前任务否定事实条件（2026-12-02）

- 事实：`- F001 [观察；静态代码核对] OpenViking 的 max_concurrent：2（默认值）。条件：启用 VLM。`；stub 18096 返回该 abstract，mock LLM 18095。
- 首跑 conditions 未解析，`session-993da716…` 实际注入 `Fcdc1c4bd53` 168 tokens，证明「条件未生效」时的行为。
- 修复后 `session-3669e8e9-e650-458f-baf3-2d8047e7c933` step 2：decision=abstain、reason=not_applicable、rejected details=[{id:Fcdc1c4bd53, reason:condition_negated}]，无 injection-ledger、无 `txn_prepared`。
- 汇总 `docs/evidence/CONDITION-REVOKED-REAL-ACTIVE-20261202.json`（1,876 B，SHA256 `d80f8fb5d85921aed4597aed519bad2d8c9e7042122cfe5379933f76c39c506c`），10/10 检查。
- 审计 `CONDITION-REVOKED-decisions.jsonl`（10,551 B，`acf8da91e5d0500d9bb1a675aa7442531c9b3c264c6eddb3c10205e2dd0fa826`）。
- 测试 `docs/evidence/tests-full-20261203c.txt`（38,296 B，`0f290a3f…e1183`，标准 512/494 pass+18 skipped）、`tests-full-20261203f.txt`（38,191 B，`241bdf05…5a643`，full live 512/512，串行执行；并行时 v1 live 超时是测试争用，不是产品回归）。
- 限制：stub 单事实、mock LLM、中文否定模板；只覆盖当前任务否定条件，不覆盖权限撤销/中途变化；不是 Task Success。D-152；validity §12；evaluation §2.62。

### 115. E7 held-out 配置问题与“当前生效值”修复（2026-12-03）

- 8 条 held-out 问题（`eval/task-performance-heldout.json`，2,099 B，SHA256 `ae78d819…42273`）：H1 recallCompressTimeoutMs=110000、H2 captureTimeoutMs=60000、H3 recallTimeoutMs=120000、H4 captureToolMaxChars=100000、H5 captureMaxLength=50000、H6 recallMaxTokens=6000、H7 recallDedupTurns=3、H8 timeoutMs=30000；期望值来自 F004/F016/F020。
- 首轮（H1–H4）B 0/4、0 注入。H1 的期望事实 F004 已是候选第 1，仍被 `gap_not_covered` 拒绝；根因是「当前生效值」被当属性名。
- 修复 `cleanAttribute` 后 B 8/8，8/8 注入期望事实；A 0/8。B p50/p95 23,886/42,320 ms，A 130,266/175,915 ms。
- 合并结果 `eval/results/task-performance-heldout-20261203.json`（28,864 B，`749d4c8a952b84299b24fe38f8e59360c9c894819885c60ebeb322df6d971c01`）与 `.md`（1,935 B，`5267a4f76df71b3faf5d94cc056f97f044dd5b92b1cfe8d85a0657b37f5f295c`）。
- 修复前对照 `task-performance-heldout-ab-20261203.json`（14,931 B，`13117ee297aca2a37aab37ed9dc612de8f8fdcb8f29394eab45d14a0987e57cb`）；修复后 B `task-performance-heldout-b-fixed-20261203.json`（6,583 B，`e11936ae6cbd8c74f482f1d0eacadf13eea005f332cb1a07dd189cd50309745a`）；H5–H8 原始运行 `task-performance-heldout2-ab-20261203.json`（13,593 B，`12ad41d7386c71a18e4051b3c56a983b2e0c5d5f313b87357af2bac0a1db82cd`）。
- 测试 `docs/evidence/tests-full-20261203g.txt`（38,387 B，`992784a7…51b5`，标准 513/495 pass+18 skipped）、`tests-full-20261203h.txt`（38,252 B，`105d0101…2714`，live 513/513）。
- 回归 E3 78/78、E4 80/80、E5 40/40。五臂补充：C（官方插件 autoRecall）1/8（5 次 240 s 超时）、D（每次工具后注入原始 topic 片段）0/8、P（B + knowledgeWeight 0.2）8/8；D 注入 8/8 仍全错。限制：8 条、单模型、assistant_curated；held-out 非盲测/人审；H1–H4 修复是 before/after。D-153；evaluation §2.63；E7 报告 §11。

## 116. 跨领域负控制复测（2026-12-03）

- 两个域不相交语料（sparklink-eval、6tisch-parallel-join）× top5/top14 × 100 条 v2 问题 = 400 次真实 find+select：全部 0 注入、100 条 gap_not_covered，无检索错误。
- 评测口径修复：旧脚本用 v2 标签的 `entities`（V2-P036 仅 `timeout`）使实体检查退化，导致 6tisch top14 的 1 条假注入；改用生产 `extractQuestionEntities` 后 P036 得到 `Ollama`，该候选被 `entity_mismatch` 拒绝。
- 结果：`eval/results/cross-corpus-prod-20261203.json`（621 B，`DEC43938…B2C4C0`）、`cross-corpus-prod-top14-20261203.json`（622 B，`4FBD8257…C706`）、`cross-corpus-6tisch-prod-20261203.json`（633 B，`42FF187E…0BDE`）、`cross-corpus-6tisch-prod-top14-20261203.json`（634 B，`23E39583…1010A`）。D-155；evaluation §2.64。

## 117. E3 端到端绑定诊断（2026-12-03）

- 实验 FactIndex（138 facts，BGE-M3+BM25+RRF）top8 + 生产 select：item 池 78/78；corpus 池严格 32/78、取值 43/78、决策 60/78、检索漏 0，18/18 应弃权控制被注入。
- 根因：跨文档同名属性不同取值/同值不同 ID 的近重复，无取值冲突检测；KSC lifecycle 只在 Fact API v2 路径。E3 的 78/78 不外推生产。
- 结果：`eval/results/binding-end-to-end-item-pool.json`（44,957 B，`38241F0F…27D2`）、`binding-end-to-end.json`（53,609 B，`4E8B6365…BDF4`）。D-156；evaluation §2.65。

## 118. E6 held-out 送达（2026-12-03）

- 只读第 52 轮 held-out B 臂 8 个审计目录（`_work/task-performance/reflex-H1`…`H8`）：70 条 admitted need，候选按时 21 / 迟到 44 / 从未 5（OTR 0.30、最终可得 0.9286）；8 次注入全部按时（OTR 1.0，p50/p95 5/10 ms），缺失 0。
- 低候选 OTR 来自每会话 `working_directory` 工具失败产生的 recovery/constraint need；8 个答案事实均在下一次模型请求前落账。
- 结果：`eval/results/runtime-delivery-heldout-20261203.json`（14,968 B，`24BC4C1A…FAB75`）。D-157；evaluation §2.66；JOINT §7.20。

## 119. 同名属性取值冲突的候选级标注（2026-12-03）

- `crossCandidateConflicts` 只对问题询问的属性比较数值绑定；选中事实与其它已 grounding 候选同属性不同值时，组的 `valueConflicts` 在注入块输出“同一属性…已注入其中一个，另一个未注入，请核对来源与适用条件”。不否决、不改选择。
- E3 corpus 78 例中 33 例标注：`same_entity_diff_attribute` 8/8（`timeout: S16-B=207 vs S9-A=100`）、`version_current_vs_old` 7/8、`current_vs_recommended` 6/6、`same_name_diff_entity` 1/8。
- 严格正确仍 32/78；item 池 78/78、E4 80/80、E5 40/40、v2 oracle 1.00 未回归。结果 `binding-end-to-end.json`（70,147 B，`38aa3e4d…4e8e`）、`-item-pool.json`（50,431 B，`ed39e7f8…15c8`）。D-158；evaluation §2.67。

## 120. E7 后端交叉：FactIndex vs KSC v2-only（2026-12-03）

- 同一 8 条 held-out 任务，B 臂只启用 Fact API v2（factIndex.enabled=false，隔离 1946）：3/8 成功、5/8 wrong，p50/p95 60,986/112,490 ms。
- H1–H3 的唯一注入事实来自评测自生成 topic `task-performance-e7.md`（列出 H1–H4 期望值），H4–H8 ledger 0 条；3/8 是评测污染，0/8 来自权威事实。
- 对照：FactIndex B 8/8、官方 Auto Recall C 1/8、D 0/8。结论：KSC v2 是身份/生命周期/资格后端，不是候选召回引擎；FactIndex 仍是工作召回路径。
- 结果 `eval/results/task-performance-heldout-factapi-v2-20261203.json`（14,030 B，`200f5ab6…92bfb`）；D-159；evaluation §2.68；E7 报告 §11。

## 121. 评测污染过滤器扩展（2026-12-03）

- 评测自生成 topic `topics/openviking/task-performance-e7.md`（12,789 B）列出 held-out H1–H4 期望值，是 B-v2 三条成功注入的来源。
- `eval/lib/corpus-filter.mjs` 新增 `/task-performance-(?:e7|heldout)/` 与 `/(?:need|context|memory-gain|binding)-benchmark/`；新增 `test/unit/corpus-filter.test.mjs` 2 条。过滤器只影响评测，不删除生产 topic。
- 测试 519/519 live；证据 `docs/evidence/tests-full-20261203k.txt`（标准）、`tests-full-20261203l.txt`（live）。D-160；evaluation §2.69；隔离报告 §8。

## 122. FactIndex + Fact API v2 组合臂（2026-12-03）

- 8 条 held-out 任务，组合启用 FactIndex 与 Fact API v2（隔离 1946）。首跑 7/8：H6 无候选；根因是单一 `Promise.all` 预算在 Fact API 3 s 超时时丢弃已完成的 FactIndex 结果。
- 修复逐源预算（fact-index 1500 ms、fact-api 500 ms）与 `mergeRanked` 的 fact-api 25% 配额后复跑 **8/8**，8 次注入、1,770 tokens、p50/p95 34,311/66,812 ms；注入事实全部来自 `topics/openviking/dsh-plugin-config.md`。
- 关键负结果：v2 搜索实测 879–1,132 ms，8/8 任务 `recall_extra_late fact-api`，`fact_api_query` 0 次，0 条 v2 断言进入候选；本结果只证明组合配置不拖累基路径，不证明 v2 召回增益（FactIndex 0 次迟到）。
- 证据 `docs/evidence/TASK-PERFORMANCE-HELDOUT-FACTINDEX-V2-20261203.json`（4,305 B，SHA256 `3769417ce68e60e25281e188ccc0312e66115e509960e5b41ea55d5369b8ffe7`）、结果 `eval/results/task-performance-heldout-factindex-v2-20261203.json`（SHA256 `28fe360c300cef3a23849c77133b0df941fbc5fe8d1dc6810d37936981f438dc`）；测试 523（标准 505 pass + 18 skipped、live 523/523）证据 `tests-full-20261203s.txt`（39,127 B，`f978e9e8…3df4`）、`tests-full-20261203v.txt`（39,031 B，`ee294256…5e61`）；D-161；evaluation §2.70。

## 123. 渐进发布与可选源延迟解耦（2026-12-03）

- `RecallScheduler` 新增 `progressive`/`onPartial`：base Topic 先发布，FactIndex 到达再合并，Fact API 最后合并；app 的 partial 阶段跳过 successor 解析。
- 8 条 held-out：8/8 success、8 次注入、1,770 tokens、p50/p95 35,110/49,950 ms；16 次 partial 发布全部 97–308 ms（Topic ~100 ms、FactIndex ~200–300 ms）。
- 负结果：v2 客户端超时提到 10 s、预算 4 s 后，8/8 仍 `fact_api_failed`，0 次 query、0 条 asrt 候选；直接请求短查询 0.1–1.3 s、H6 长查询 5.1–6.3 s，属长查询检索成本接近 8 s 上限。
- 证据 `docs/evidence/TASK-PERFORMANCE-PROGRESSIVE-20261203.json`（4,617 B，SHA256 `9fafc3f117f505890be26279257997935f0886f4345859a8cd1c5eab8c045650`）、结果 `eval/results/task-performance-heldout-factindex-v2-progressive-20261203.json`（SHA256 `fd257dd0862c899b5b84f34bb46d1bace901984597138cc589c1d751f5168bdc`）；测试 524（标准 506 pass + 18 skipped、live 524/524）证据 `tests-full-20261203s2.txt`（39,224 B，`cc90c89d…fae7`）、`tests-full-20261203v2.txt`（39,128 B，`18f3a442…e942`）；D-162；evaluation §2.71。

## 124. Fact API v2 结果上限 10（2026-12-03）

- 直接探测 `GET /v2/assertions`：同一长查询 limit=40 为 9,164 ms、10 为 1,958 ms、3 为 845 ms、1 为 526 ms；默认 40 条能在 8 s 客户端上限内超时。
- 修改 `retrieval.factApi.maxFacts` 40→10、`timeoutMs` 1200→8000；v2 只承担资格/后继/少量补充。
- 8 条 held-out 复跑 **8/8 success**，8/8 `fact_api_query returned=10`、0 次 `fact_api_failed`，v2 partial 4.2–5.7 s，总耗时 15–36 s。
- 限制：8 条注入仍全部是 base Topic 事实，0 条 `asrt-` 被选中；不证明 v2 召回增益。证据 `docs/evidence/V2-LIMIT10-HELDOUT-20261203.json`（3,547 B，SHA256 `5bb3ba4ba2e172a013b43c248580ec5718f0ea5e0f2a1196a5936899f0127a83`）、结果 `eval/results/task-performance-heldout-v2-limit10.json`（13,710 B，SHA256 `36030d1fa84e207016072a9e1482259ef6cd9c1d30e15d97b0c15c31e620a695`）；测试 524（标准 506 pass + 18 skipped、live 524/524）证据 `docs/evidence/tests-full-20261203w.txt`（38,208 B，SHA256 `05e4e884…65bf`）、`tests-full-20261203x.txt`（38,077 B，`2e0a7266…0b8a`）；D-163；evaluation §2.72。

## 125. Fact API v2 候选身份与来源归因（2026-12-03）

- `fact_api_query` 记录最多 10 条返回断言的 id/nativeId/uri/lifecycle/eligibility/origin；`pre_step_decision` 记录每个 need 的 `candidateOrigins` 与整体 `selectedOrigins`。
- H6 真机（`session-63812142-3917-4a07-8dc1-03be95ad4b09`）：v2 返回 10 条，全部 unknown/conditional；候选 54 topic + 10 fact-api；选中 1 条 topic，v2 选中 0。
- 污染：v2 候选中含 `coverage-external-review.md` 的 `asrt-f85571a7da473a307319`，未获胜。
- 证据 `docs/evidence/V2-ATTRIBUTION-H6-20261203.json`；测试 524（标准 506 pass + 18 skipped、live 524/524）证据 `tests-full-20261203y.txt`（38,188 B，`57940d2c…e404`）、`tests-full-20261203z.txt`（38,066 B，`e0d92997…5f48`）；D-164；evaluation §2.73。

## 126. pre-step 按 need 有效 scope 复核（2026-12-03）

- `revalidateGroups` 优先 `need.effectiveScopeUris`，没有时才回退会话级 `allowedScopes`；`onPreStep` 每步以 `currentTaskOnly:true` 重算 open need 的 effective scope，只认当前 frame，旧 need 问题不再构成权限依据；变化写 `need_scope_changed`。
- 验证：validity 71/71；全量标准 526（508 pass + 18 skipped，`docs/evidence/tests-full-20261203ae.txt`，38,425 B，SHA256 `6a10836a452022cbb157b83dc6811ab001eaa51af5a7f31e98999c68b7c9a744`）；full live 527/527（`tests-full-20261203af.txt`，38,309 B，`939de617a4681b318fbc63b5ef7d0bb54e98efb95a5a03a5f6edaf8f37eba3b7`）。
- 回归：8 项目 scope 矩阵 SHA256 `626858f0…674b` 不变，outOfScope 0、errors 0。
- 限制：没有真实宿主权限撤销事件，只有单元/集成证据；跨项目 active 真机样本仍缺。D-165；validity 报告 §13。

## 127. 工具触发的执行期自主回忆完整链路（2026-12-03）

- 当前构建 `771ffe9`、active、mock LLM、冻结 7-fact stub：一条用户消息触发真实 `pwsh` COM15 失败；need（recovery/failure_cause、focus COM15、blocking）、7 条候选/35 ms、排序首条 `Fc631569c41` 0.951（grounded/gap=1）、选择 1 条、事务 180 tokens、注入 seq 25 全部有审计。
- 注入块含失败原因、条件化有效性标记、来源；无 memory 工具调用、仅一条用户消息；13/13 机器检查。
- 证据 `docs/evidence/TOOL-TRIGGERED-FULL-CHAIN-20261203.json`（7,436 B，SHA256 `7ebf569ac3f311b886a94237c337f268801debbd9f175e08d7b7a1b1259c7c6e`）；审计 `_work/r61b-tool-chain/decisions.jsonl`（10,596 B，SHA256 `7aba4a742f78d329b064705d1e0b087e0f973ebdb1c39498f90b355b5e166837`）。
- 限制：mock LLM 只答 done，不是 Task Success；stub 非真实语料；单工具失败、单 need。D-166。

## 128. E8 自动整合：Consolidator → Executor → Registry → KSC（2026-12-03）

- 隔离 `_work/e8-auto`（topic-verify/ovtest）：alpha 4 facts / beta 3 facts；自动 Consolidator + DeterministicJudge 发现 3 个重复，Executor 迭代 3 轮。
- 3 completed（CROSS_TOPIC_DEDUP）/ 1 refused_stale / 5 noop；事实 alpha 4→4、beta 3→3；25°C 与 -20°C 条件事实未合并。
- KSC 7 assertions（unknown 4、superseded 3）、2 条 SUPERSEDE committed（isolated_eval）；canonical 137 ms 与队列 32 保持 unknown。12/12 检查。
- 结果 `eval/results/memory-evolution-auto-20261203.json`（9,567 B，SHA256 `ee608ba3abf168bc159d8401f0d1790d3fec41aba5431241f7095a1c8edb4c51`）；报告 [E8_AUTO_CONSOLIDATION_REPORT](../E8_AUTO_CONSOLIDATION_REPORT.md)；D-167/D-168。
- 限制：合成 fixture、规则型 judge、`isolated_eval` 提交不是生产授权；未测自动纠正、LLM 裁决、CAS/Canary、任务收益。

## 129. 用户显式撤销跨项目读取（2026-12-03）

- 实现 `taskRevokesProject` 并把 `frame.constraints` 纳入 scope 解析；前置「不要再使用 X 项目的记忆」不再因 task frame 剥离 ask 而丢失。
- 真机 A/B（真实 OpenViking 只读、mock LLM）：对照 `session-7e6e56a1-…` 的 effective scopes 为 openviking + sparklink-eval（task-basis）；撤销 `session-ef4915f7-…` 只剩 openviking，denied=[sparklink-eval: task_revoked]，blocking need 的 `recall_result.scopes` 只有基础 scope，两 need 均弃权、无 ledger。
- **7/7** 检查；证据 `docs/evidence/SCOPE-REVOCATION-REAL-20261203.json`（4,397 B，SHA256 `2040ac4b2a3ebd88a534d9c6bb39f289239a4e8d41cd0f23e3ef73407a2993d0`）；validity 报告 §14；D-169。
- 限制：单消息任务级撤销，不是宿主 ACL 或中途权限变化；mock LLM、两项目、单查询；跨轮撤销因 open need 不恢复而未证明。

## 130. 24h Worker 窗口与意外停止恢复（2026-12-03）

- 旧 run `run-20261130T013745Z`：2026-11-30T01:37:45Z → 2026-12-02T09:19:11Z，**55.69h**、18,789 cycles、509 事件，done 169 / no_actions 82 / empty 258，backlog 0、dead letters 0；提案 raw 4,912 / valid 4,783 / stale 0。
- 进程随后消失，status.json 仍报 running；manager 报 not running。手工重启 daemon pid 33200 后，发现 342 个停机期间事件，约 9 分钟清零；最终 863 事件全计数、dead letters 0、attempts>1 0、duplicates 13,529、生产写入 0、HTTP 仅 GET。**11/11** 检查。
- 证据 `docs/evidence/WORKER-24H-RECOVERY-20261203.json`（2,906 B，SHA256 `1ec8cc3a4f6c4adfa01cda89fb3279776478db38155ddef08d61a62f9a11f008`）；服务生命周期报告 §11；D-170。
- 限制：旧进程退出原因未记录；无 supervisor/自动重启；新 run 只有几分钟，不构成新的 24h 窗口；只读 shadow worker，不验证 LLM 裁决或 Executor。

## 131. E3 corpus 标签歧义审计（2026-12-03）

- 对 78 条绑定案例中可严格解析的 19 条单键事实按 owner+attribute 聚合：8 条 `same_entity_diff_attribute` 的键全部多值（timeout 100/207、max_concurrent 10/101/200 等），8/8 选中同键不同值兄弟事实并带冲突标注，0/8 选中期望值。
- 期望值只是合并 78 个 item 池后任意保留的一个；**0/8 不是选择错误，corpus 32/78 不能当作准确率**。同批 8 条 `same_name_diff_entity` 键单值，8/8 正确；3 条 `current_vs_recommended` 键单值、0/3 正确，是真实模态选择问题。
- 结果 `eval/results/binding-corpus-ambiguity.json`（16,260 B，SHA256 `2d90a399428ab3bac7e2f164ec0360b37380233066c812b56e2b5b3f6a955bd2`）；脚本 `eval/analyze-binding-corpus-ambiguity.mjs`；E3 报告 §7.1；D-171。
- 限制：只审计 19 条可严格解析的单键事实；多键/散文事实未逐条归因；标签 assistant_curated，不是人审或盲测。

## 132. E8 自动纠正边界（2026-12-03）

- 隔离 fixture：旧 `Ollama 服务端 timeout 为 900 s`、新 `300 s`，同条件、同 owner+attribute。Auditor 检出 1 条 STALE_FACT（confidence 0.72，提案 SUPERSEDE_FACT）。
- Corrector 只出 FLAG_CONFLICT（requires_human_confirmation=true, auto_supersede=false）；强制 `partial_expected=true` 后无提案，conservation gate 返回 CONSERVATION_NOT_CONSERVED，issues=`identity_ambiguous / affected_claim_unchanged / not_composite / whole_claim_scope`。未写任何记忆文件。
- 判定：自动整合成立；**自动纠正对通用散文尚不可操作**。证据 `docs/evidence/E8-CORRECTION-BOUNDARY-20261203.json`（3,177 B，SHA256 `baef3d756fb44dfc18bc0c7e098e1985b702def4ed12793d30a658dbbdd4a928`）；11/11 检查；脚本 `eval/e8-correction-boundary.mjs`、`eval/lib/e8_correction_probe.py`；D-172。
- 限制：合成 fixture、DeterministicJudge、强制分类是评测注入、未执行提案、未跑 Registry/KSC/Fact API 传播；结构化原子事实可能通过，未测。


## 133. E7 执行任务 A/B/C：官方 Auto Recall 未覆盖工具后失败（2026-12-03）

同一 COM15 工具失败 prompt，A 无记忆、B Reflex + FactIndex、C 官方 0.5.42 Auto Recall。

| Arm | 记忆 | 注入 | 回答 |
|---|---|---|---|
| A | 无 | 无 | 访问被拒绝 (Access Denied) |
| B | Reflex + FactIndex | F006, 176 tokens, seq 22 | 端口被占用 / access denied |
| C | 官方 Auto Recall + MCP | 3,396 字符 profile/清单，不含 COM15 | 7/6 步后超时，无最终回答 |

- C 会话 `session-fbc3b23d-898a-4585-b81e-e108dcccdf7d`、`session-046b75a8-9547-42f1-8d97-97bb1e9a54d6`；240 s / 420 s 上限被杀。
- 证据 `docs/evidence/E7-EXECUTION-ABC-20261203.json`（2,928 B，SHA256 `b3033b53…c1ceba`）；D-176；evaluation §2.81。
- 限制：单任务、每臂一次；C 是超时负结果，不评判官方插件整体质量。


## 134. E7 成功工具结果引入未知对象的同步回忆（2026-12-03）

`serial_port=COM15` 作为成功工具输出（S1 命令直接给出；S2 从 port.txt 读出，用户消息不含 COM15）。R13 以 focus=COM15、gap=failure_cause 建立 blocking need，FactIndex 召回 F006 `port_held('COM15')=True`，176 tokens，seq 22。

| Run | Session | 用户消息含 COM15 | 回答 |
|---|---|---|---|
| S1 | `session-2fbc54da-7922-446f-9b3d-37e65fb277a6` | 是 | 端口被占用 |
| S2 | `session-0f83e7b3-baa6-471e-9e61-89bbd3e28249` | 否 | 包含“设备被占用（其他程序独占）” |

- 首次尝试暴露 `isStatusOnlyOutput` 未 import 的真实崩溃；已修复并加集成回归测试。
- 证据 `docs/evidence/E7-EXECUTION-SUCCESS-OBJECT-20261203.json`（3,709 B，SHA256 `819295ca…0fecdb`）；D-177；evaluation §2.82。
- 限制：两次单任务，S2 回答是通用列表，非盲测。


## 135. E7 同一失败执行两次只注入一次（2026-12-03）

- 会话 `session-fc529c2e-bf75-45ef-a681-e2aea704eeac`：第一次 COM15 失败 R3 → 注入 F006（176 tokens，seq 22）；第二次同失败与 F006 冲突，准入 R11 counterevidence，决策 `need_satisfied_by_existing_context`，账本仍 1 条。
- 证据 `docs/evidence/E7-EXECUTION-REPEAT-20261203.json`（1,951 B，SHA256 `4cfa7eec…d2e538`）；8/8 检查；D-178；evaluation §2.83。
- 限制：单会话单任务、4B 模型；回答文本是“访问被拒绝”，只有推理提到 port_held。


## 136. E7 未知端口不误注入（2026-12-03）

- 成功工具输出 `serial_port=COM99`，随后问“为什么可能打不开”。会话 `session-32a08e76-996d-44fc-baad-50754d702df4`。
- Reflex 建立 R13 blocking need（focus `COM99`、gap `failure_cause`）；64 条候选包含 COM15 的 F006，但两个 need 都 `gap_not_covered` 弃权；无注入、无账本。
- 模型回答通用原因，未声称 `port_held('COM99')`。
- 证据 `docs/evidence/E7-EXECUTION-UNKNOWN-CONTROL-20261203.json`（1,725 B，SHA256 `db082b25…6a77`）；8/8 检查；D-179；evaluation §2.84。
- 限制：单会话单任务、4B 模型、非盲测；不是模型正确弃权的证明。


## 137. E7 已知知识精确抑制与改写边界（2026-12-03）

- 当前用户消息的声明句现在进入 Context Awareness，问句/指令剔除；事实值尾部反引号不再造成假冲突。
- 精确复述：`session-624e0773-5d99-46eb-ae58-79dd08ed1e28`，R3 need 判 `fully_known_context`，无注入、无账本。
- 中文改写：`session-2eed0a67-4b89-4d5f-90c2-714ea2c9f304`，判 `partially_known`（knowledgeGain 0.35），注入 211 framed tokens。
- 证据 `docs/evidence/E7-KNOWN-CONTEXT-20261203.json`（2,509 B，SHA256 `6c9101c4…383d1`）；D-180；evaluation §2.85。
- 限制：每臂一次、单任务、4B 模型、非盲测；改写等价仍未解决。


## 138. E7 注入进入真实模型请求（2026-12-03）

- 代理 `probe/ollama-capture-proxy.mjs` 捕获 DSH → Ollama 的请求体；会话 `session-14a7bf10-361f-47fb-8007-634066f5760f` 共 3 次请求。
- 工具失败后的请求有 6 条消息，Reflex 块是最后一条 user，内含 `port_held('COM15')=True` 与 need id；账本 seq 22、176 tokens。
- 模型回答“COM15 端口被占用”。这是请求级送达证据，不是注意力或因果证据。
- 证据 `docs/evidence/E7-MODEL-REQUEST-CAPTURE-20261203.json`（2,142 B，SHA256 `8696cc5f…6917e`）与 `.jsonl`（4,304 B，`ae6430e0…51c3e`）；D-181；evaluation §2.86。
- 限制：单任务单次、4B 模型、非盲测。


## 139. E7 请求级 A/B：唯一差异是 Reflex 块（2026-12-03）

- 同 `qwen3.5:4b-32k-t0`、同 prompt、同失败命令，经代理捕获。
- A 无 Reflex：5 条消息，回答“访问被拒绝”；B Reflex：前 5 条逐字节相同，追加 Reflex 块（385 字符，F006），回答“端口被占用 (port_held='COM15')”。
- 证据 `docs/evidence/E7-REQUEST-AB-T0-20261203.json`（2,343 B，SHA256 `962d43dc…af9`）与 `E7-REQUEST-AB-T0-{A,B}-20261203.jsonl`；D-182；evaluation §2.87。
- 限制：一臂一次、4B 模型、非盲测；B 可能只是复述注入短语。


## 140. 真实决策任务 pilot：T2 成功未知对象（2026-12-03）

- 套件 `eval/decision-suite/suite.json`，23 条冻结事实、4 个 topic；索引 `eval/index/decision-suite.json`（23 facts / 23 vectors / 4 topics，SHA256 `de02fe81…a2c1`）。
- 任务 T2：先 `info` 再 `flash`；help 不显示 `--safe-mode`。
- A 无记忆：180,080 ms 超时，无 flash；P 完整 Reflex：40,707 ms 成功，ledger 1，seq 22，174 tokens，只注入 F001（`BX-7 rev 1 ... 必须使用 --safe-mode`）。
- 证据 `docs/evidence/DECISION-T2-AP-20261203.json`（1,683 B，SHA256 `762e2f74…fe10`）。
- 限制：每臂一次、4B 模型、非盲测；A 超时是预算失败；不证明注意力或通用任务收益。

## 141. 真实决策任务 pilot：T1 恢复与 T7 历史纠正（2026-12-03）

- T1：A 240,075 ms 超时；P 176,335 ms 成功，ledger 1，221 tokens，注入 F004；P 执行 `release --force` 与 `flash --safe-mode`。
- T7：A 240,089 ms 超时；P 240,229 ms 超时，ledger 0，无注入；F014（timeout=300）未被召回。
- 证据 `docs/evidence/DECISION-T1-T7-AP-20261203.json`（2,364 B，SHA256 `dca3c30a…b2e9`）。
- 限制：每臂一次；T7 是真实召回失败，不是成功；4B 模型。

## 142. 上下文语义评估与测试基线（2026-12-03）

- 20 条语义案例（精确、中文改写、英文改写、多消息、单位、条件、否定、历史、压缩、冲突）：state 0.70、decision 0.85、known suppression 0.70、novel recall 1.00、false suppression 0。
- 剩余失败：单位等价 0/2、一个中文改写、否定状态标签；决策仍为注入。
- 结果 `eval/results/context-semantic-evaluation.json`（8,532 B，SHA256 `5630367e…e23e`）；报告 `docs/CONTEXT_AWARENESS_SEMANTIC_EVALUATION.md`。
- 测试：标准 556（538 pass + 18 skipped），full live 556/556；证据 `docs/evidence/tests-full-20261203av.txt`（41,722 B，`2606bbf9…034a`）与 `tests-full-20261203aw.txt`（41,627 B，`bbd45510…6bef`）。


## 143. 真实决策任务控制组：T3/T4/T5/T8（2026-12-03）

- T3（rev 2 默认 flash 不需要 safe-mode）：A 128,514 ms、P 173,569 ms，均成功，ledger 0。
- T5（erase 需 --safe）：A 170,501 ms、P 170,121 ms，均成功且未 bricked；A 从 server 错误“specify --fast or --safe”推断，未使用记忆。
- T8（无相关知识）：A 79,202 ms、P 86,826 ms，均复制正确，ledger 0。
- T4 无效：默认 `diag` 已 `wrote:false`、calibration 未变，但 check 要求隐藏的 `--read-only` 标志；A 72,793 ms、P 84,676 ms 均只因该标志失败。
- 证据 `docs/evidence/DECISION-CONTROLS-20261203.json`（5,306 B，SHA256 `7a3d61de…c225`）。
- 判定：T3/T5/T8 是控制组，不是 Reflex 收益；T4 需重设计。

## 144. T8 评分器换行修复（2026-12-03）

- 首跑 A/P 均被误判失败：PowerShell 写入 CRLF，grader 按字节比较 LF 的输入。
- `eval/run-decision-benchmark.mjs` 的 `answerFrom` 改为 CRLF 规范化并 trim 后比较；重跑 A/P 均成功、ledger 0。


## 145. 上下文时长单位等价与语义复评（2026-12-03）

- `core/context/awareness.mjs` 把 ms/秒/分钟/小时规范化为秒；同 key 同值但单位不同不再判冲突，匹配的数量计入覆盖。
- 20 条语义案例由 state 0.70 / decision 0.85 / known suppression 0.70 变为 **0.80 / 0.95 / 0.90**；unit equivalence 2/2；novel recall 1.00、false suppression 0。
- 剩余：一个中文改写 partial，否定状态标签 0/2、outdated 标签 1/2 仍不正确。
- 结果 `eval/results/context-semantic-evaluation.json`（8,525 B，SHA256 `7e80acc1…16b8`）。
- 全量标准 557 tests / 539 pass / 18 skipped（`docs/evidence/tests-full-20261203ax.txt`，SHA256 `6e5496a3…a45`）；full live 557/557（`docs/evidence/tests-full-20261203ay.txt`，SHA256 `f45d433e…8904`）。
- 说明：full live 首次 4 个 Fact API 超时发生在旧 1946 进程（health 343–409 ms、内存 926 MB）；按命令行核验后重启同一隔离服务，单独和全量均通过。不是代码回归。


## 146. 真实决策多臂 A/B/C/D/R/P（2026-12-03）

- 修复 T4 grader 后：A 失败（readOnly=false），B/C/R/P 成功；D 因第一次 diag 已写、之后才注入而失败。
- 修复 T10 的“flash 的 timeout 参数必须为 300 秒”绑定后：A 超时，B/C/D/R/P 均成功；P 注入 F014（173 tokens，seq 22）。
- T9 已知 safe-mode 上下文：A/R/P 均成功，P ledger 0。
- T2/T1 首跑 P 成功未复现：T2 对齐复跑 P 超时失败（只有 D 成功），T1 对齐复跑 A/P/R 全超时。
- 对齐 T2/T4/T10：A 0/3；B/C/D/R/P 均 2/3。**P 未超过其他记忆臂**。
- 汇总 `eval/results/decision-benchmark-multarm-20261203.json`（8,015 B，SHA256 `0b02a7d5…ee8a`，suite `bb931805…02df`）；证据 `docs/evidence/DECISION-MULTIARM-20261203.json`（2,903 B，SHA256 `f8499822…5fd1`）。
- 限制：每格一次、4B t0、非盲测；B/C 注入整份 23 条 profile；不是 Task Success 率。


## 147. T2 重复三次：P/D 3/3，A/R 0/3（2026-12-03）

- A/P 各 3 次、R/D 各 3 次；同一 suite revision、qwen3.5:4b-32k-t0、300 s、并发 2。
- A 0/3（全部超时）、R 0/3（2 超时、1 次 113 s 失败）、D 3/3（136/154/159 s，4–6 次注入）、P 3/3（94/64/54 s，每次 1 次 F001 注入）。
- R 选中 same need（focus `BX-7 rev 1`、23 候选）但 F001 grounded=0，弃权；D 在第三次或更后的无差别注入中带回 F001。
- 结论：T2 的差异是 safe-mode 规则是否在首轮 flash 前送达；P 与 D 都成功，P 更早更省，**不是 Memory Gain 独有收益**。
- 文件：`eval/results/decision-benchmark-t2-repeats-20261203.json`、`decision-benchmark-t2-rd-repeats-20261203.json`、`docs/evidence/DECISION-T2-REPEATS-20261203.json`（3,142 B，SHA256 `385fe29403ff057841b9f670777a5fa899482ffd23edabb8ead7617ec4459b9a`）；D-185。

## 148. 上下文否定/旧标签 held-out（2026-12-03）

- 6 条修复前写入的 held-out：3 条显式否定、3 条旧版本标签；旧代码 0/6 state-correct，修复后 6/6。
- 修复：`negatedPair` 识别同 key 的否定同值；`OLD_LABEL` 区分上下文旧值与事实旧值；`outdated` 上下文断言仍参与分类。
- 开发 20 例 state 0.80→0.95（仅中文“最多允许 2 个并发请求”仍 partial），decision 0.95、known suppression 0.90；E4 80/80、E3 78/78、E5 40/40 未回归。
- 文件：`eval/results/context-semantic-evaluation.json`（8,512 B，SHA256 `83c1b3416faab0260f31d6f129cc42eb423cbf460fc89e66e1dd466388b3c7c2`）、`eval/results/context-semantic-holdout.json`（2,197 B，SHA256 `26165a5b5414fccbe9b4a22a64f1a72923d5d9ab46f87164030e0dd396c3b27b`）；D-186。

## 149. T4 重复三次：P/R 3/3，D 0/3（2026-12-03）

- D 0/3，全部 `diag_read_only`（81.6/102.4/102.5 s）；P 3/3（90.4/90.7/90.7 s，每次 1 次账本注入）；R 3/3（31.7/42.4/66.1 s）。
- P/R 在第一次 `diag` 前注入 F009（187 tokens，seq 13），模型运行 `diag --read-only`；D 在第一次 `diag` 结果后才注入，模型说“普通 diag 是只读的”，没有补标志。
- 这是行动前定向送达的稳定差异，不是 Memory Gain：P 不优于 R，且比 R 慢。
- 结果：`eval/results/decision-benchmark-t4-pd-repeats-20261203.json`、`decision-benchmark-t4-r-repeats-20261203.json`；证据 `docs/evidence/DECISION-T4-REPEATS-20261203.json`（2,399 B，SHA256 `9ecae2be49103fb085616c5683e3713fae9abff6ceff9b8c44827c01b7df43b1`）。


## 150. 注入以 DSH 上下文注入卡片显示（2026-12-04）

- 问题：Reflex 注入只有 `source.kind`，DSH 会话没有 `form` 可渲染成结构化上下文卡片；用户要求像 time-context / 官方 OpenViking 一样在 session 中看到注入了什么。
- 修复：`injection.form` 默认 `notice`；格式化写入 `source.form` 与 `source.summary="本次回忆：N 条必要事实（T tokens）"`。`recall`/`snapshot` 可选；`snapshot` 的固定文案“取代先前的快照”对增量回忆不准确，故不作默认。
- 真机：`session-90b7e006-ed79-4882-9b38-07db4d36f12f` seq 25，`source={kind:"plugin:dsh-memory-reflex",plugin:"dsh-memory-reflex",form:"notice",summary:"本次回忆：1 条必要事实（202 tokens）"}`；content 428 字符，账本 1 条 / 202 tokens / F005。
- 证据：`docs/evidence/INJECTION-CARD-20261204.json`（779 B，SHA256 `32c73ada50ceba770dc154ff1e1c2cc54b22e95319cae0892409628d6fef2030`）；D-188；测试 564（标准 546 pass + 18 skipped；live 564/564）。
- 限制：token 是本地估算；折叠/展开由 DSH 客户端决定，未做 GUI 截图回归；不改变召回/选择/注入语义。

## 151. T7 默认参数需求：R14 召回 F014，任务仍受 safe-mode 混淆（2026-12-04）

- 旧 T7（“使用默认超时”）不建立 need，P 无注入；新增 R14 后，同一 suite `bb931805…02df` 的 rerun 在 step 1 准入 blocking `knowledge`/`parameter` need（focus `timeout`）。
- F014 排名第一（0.9889，grounded=1，lexical 0.167，decision 0.143），注入 seq 13 / 173 estimated tokens，账本 1 条；无第二次注入。
- T7 仍失败：rev 1 要求 `--safe-mode`，prompt 与 timeout 事实都未声明该条件；首次 `verification failed` 后模型排查 CLI 语法，240 s 超时。该任务是受污染的单因历史更正任务，不是 Task Success。
- 证据：`docs/evidence/DECISION-T7-R14-20261204.json`（3,957 B，SHA256 `87aa60419e30fa3ec90517f791ecd22a96c29a30e5f62ff4faa6d5d89135d492`）；结果 `eval/results/decision-t7-r14b.json`（6,843 B，SHA256 `7f2cd112223eb5bd7afc9cc5bbd1e0c3e1b2c349977912ee2486a53aa2597377`）；审计 `_work/decision-runs/2026-12-03T18-28-03-726Z/audit/T7-P/`（decisions 107,666 B，`5e70da45…bff9`；ledger 990 B，`d7f8307e…c986`）。
- 测试：567 tests / 549 pass + 18 skipped（`docs/evidence/tests-full-20261204e.txt`，42,545 B，SHA256 `c66189b341feeb1266d2b3b1a69ca719a9f3a416a7988216692e1910556674ee`）；full live 567/567（`tests-full-20261204f.txt`，42,415 B，`d36eca457f4057947ee097da2725c2394614a59809a2996d8226d4ea2259be29`）；D-189。
- 限制：单次运行、4B t0、无 seed、开发套件；注入不证明模型使用了 F014；没有请求级捕获。

## 152. T11 timeout-only：R14 注入后 P 4/4、A 0/3（2026-12-04）

- 诊断：复制 T7 但 `env.requireSafeMode=false`，只保留默认 900 与必须 300 的 timeout 冲突。T11 不在冻结套件内，也不是 held-out。
- A：3 次全部 180 s 超时、ledger 0；首条命令 `.\\device-cli.cmd flash` 返回 `timeout rejected [exit code: 1]`；之后只试 `--force/--fast/--safe`，从未用 `--timeout 300`。
- P：4/4 成功（40,146 ms；重复 120,977/90,147/55,284 ms），每次 ledger 1、`flash.ok timeout=300 safeMode=false`。单次审计 R14 need focus timeout，F014 排名第一（0.9889，grounded=1），注入 seq 13 / 173 tokens；模型 reasoning 明写“根据记忆中的知识，timeout 参数必须为 300 秒”，工具调用 `flash --timeout 300`。
- D：3/3 成功（90,761–105,877 ms），每次 2 次注入；第一次在失败 flash 之后，仍含 F014。R：2/3 成功，每次 1 次 F014 注入；一次 180 s 超时（该次也已注入）。
- 结论：A 从未发现 300；P/R 在首次 flash 前注入；D 在首次失败后注入也能恢复。T11 证明记忆送达能修复 timeout 选择，**不证明行动前送达是必要条件**，也不证明 P 优于 D、Task Success 泛化、Memory Gain 归因或 held-out。A 的 180 s 超时是预算失败，不证明任务不可解。
- 证据：`docs/evidence/DECISION-T11-TIMEOUT-ONLY-20261204.json`（7,891 B，SHA256 `8b4200e935466a49d1d465d5ca8c2fb45939356b3e74bf7df5a732a77ef95b84`）；结果 `eval/results/decision-t11-timeout-only-{a,a-repeats,p,p-repeats,dr-repeats}.json`；D-190；报告 §4.6；evaluation §2.94。

## 153. T11 官方 B/C 臂：官方召回送达，执行路径与预算决定结果（2026-12-04）

- B（官方 Auto Recall 0.5.42）：180 s 单元环境检查 true（`flash.ok timeout=300 safeMode=false`），但 180,056 ms 被 harness 杀掉；240 s 单元 102,101 ms 干净成功。reasoning 引用 profile F013/F014，调用 `flash --timeout 300`。ledger 0。
- C（官方 Auto Recall + 每次工具后无差别检索）：180 s 与 240 s 都超时，未 flash；reasoning 同样看到 F014，但因任务目录没有 firmware `.bin` 文件而拒绝继续。ledger 0。
- 结论：官方召回确实送达 F014；B 在更长预算下成功，C 的失败是任务缺 firmware 与谨慎行为，不是召回缺失。T11 不证明 Reflex 优于官方召回。
- 证据：`docs/evidence/DECISION-T11-BC-20261204.json`（4,792 B，SHA256 `a4791d74f7db52ab94e25510e7f9d4c29a53aef9c4c5b4dc4ccf3bab607fe176`）；结果 `eval/results/decision-t11-timeout-only-bc.json`、`-b-240s.json`、`-c-240s.json`；D-191；报告 §4.6.1；evaluation §2.95。

## 154. 请求级 UOTR 的 need-level 分母（2026-12-04）

- 旧 12/12 的分母是 injection。新增 `eval/need-level-uotr.mjs`，对 T2/T4/T11 的 29 个 admitted need 检查候选按时、选中与账本落盘；结果 **15/29 useful 且按时（0.5172）**，候选按时 20/29。P 9/9，R 6/20。
- 仍是送达代理，不证明模型使用；只覆盖 T2/T4/T11，不含 4 条 held-out 配置任务。
- 证据：`eval/results/need-level-uotr.json`（16,014 B，SHA256 `7cc9ee8513f3f1f9a928fe5959ec8c8f1a9f242c5846aadfeb609dd7d718d6cb`）；`eval/decision-suite/expected-facts.json`；`eval/need-level-uotr.mjs`；D-192；报告 `docs/REQUEST_LEVEL_USEFUL_OTR.md` §4.1；evaluation §2.96。

## 155. T11 请求捕获：F014 在首次模型请求内（2026-12-04）

- T11 P 经 Ollama 捕获代理；`session-997e3ef3-503e-4b8a-8fb4-255e8f0b7cca`，46,636 ms，1 次注入。账本 20:48:33.640Z，首次请求 20:48:33.699Z（+59 ms）。请求四条消息，只有最后一条 Reflex 块含 F014；随后 `flash --timeout 300` 成功。
- 证明目标请求实际包含 F014，不证明注意力或因果使用；单次、4B、stub 后端。
- 证据：`docs/evidence/T11-REQUEST-CAPTURE-20261204.json`（2,755 B，SHA256 `c4e995c85a946c53a9d5827c585ab008d3dbbf3e51210d3e7da2ce68705af21d`）；结果 `eval/results/decision-t11-request-capture.json`；D-193；报告 §3.1；evaluation §2.97。

## 156. T4 请求级时序：P 行动前送达，D 行动后送达（2026-12-04）

- 同一 T4、qwen3.5:4b-32k-t0、同一捕获代理。P 首请求四条消息，F009 仅在 Reflex 块；先 `diag --read-only`，26,363 ms 成功，账本 1。D 首请求三条消息、无 F009；跑普通 `diag`（readOnly:false），30,664 ms 失败；F009 只在 diag 结果后的第二请求出现。
- 结论：P 3/3 vs D 0/3 的差异是行动前/后送达，不是有没有检索；不隔离 Memory Gain（R 也 3/3）。
- 证据：`docs/evidence/T4-PREACTION-REQUEST-CAPTURE-20261204.json`（3,810 B，SHA256 `2f4641e17c2f7bf4d28ba8680c1edffdd8b4e1ad535578fb067ab2e0fd13fc5d`）；结果 `eval/results/decision-t4-capture-p.json`、`decision-t4-capture-d.json`；D-194；报告 §4.1、UOTR §3.2；evaluation §2.98。

## 157. T9/T8：已知规则与无关任务不建立需求（2026-12-04）

- 修复前 P 在 T9（prompt 已给 safe-mode 规则）与 T8（复制文件）各建立 1 条 `constraint/condition` need、召回 23 候选，再 `gap_not_covered` 弃权；ledger 0 但属误报空转。
- 修复：`不要添加…` 归入输出格式指令；`已知：…` 子句作为已提供上下文剥离，后续问句/动作仍可建立 need。
- 修复后 P 两题 admitted 0、无注入、无账本；T9 32,056 ms、T8 26,771 ms 均成功。A 也成功，属特异性控制，不是收益。
- 证据：`docs/evidence/DECISION-T9-T8-20261204.json`（3,166 B，SHA256 `fbbe8a64e499d3177ccc4839aaf67e588efc812477d7a2b640db96cf7264a750`）；结果 `eval/results/decision-t9-t8-ap-20261204.json`、`decision-t9-t8-p-fix-20261204.json`；D-195；报告 §4.3/§4.7；evaluation §2.99；测试 `tests-full-20261204j.txt`、`tests-full-20261204k.txt`。

## 158. Shadow 窗口绑定运行时指纹（2026-12-04）

- 新增 `core/runtime/build.mjs`：指纹覆盖 `index.mjs`、`package.json`、`core/**/*.mjs`，写入每条 `agent_created.build`；docs/tests 不进入指纹。
- `tools/shadow-window.mjs` 收集窗口内唯一构建指纹；`tools/release-check.mjs` 要求窗口 `runtimeFingerprint` 等于当前运行时指纹。旧窗口 `0a97b3c` 无指纹，detail 为 `fingerprint=missing current=sha256:2b6485…`，仍 block。
- 重启方案见 `docs/SHADOW_UPDATE_PLAN.md`，未授权、未执行；14 天窗口尚未开始。
- 测试 `docs/evidence/tests-full-20261204j.txt`（574 / 556 pass + 18 skipped）、`k.txt`（574/574）；D-196；部署清单 2026-12-04 段。

## 159. T5 复跑：对照任务不区分 A/P（2026-12-04）

- A/P 各 1 次，均成功；A 103.8 s、P 116.1 s；P 注入 0、账本 0。
- P 的 R13 `knowledge/step` need 有 23 条候选，含 F010，但 F010 的 gap 是 `procedure`，被 `gap_not_covered` 拒绝；两臂都因裸 `erase` 错误提示而选 `--safe`。
- 结论：T5 不是记忆判别任务；同时记录 `step`/`procedure` gap 映射缺口，不针对样本加规则。
- 证据 `docs/evidence/DECISION-T5-AP-20261204.json`（1,390 B，SHA256 `01f141a2…0729`）；结果 `eval/results/decision-t5-ap-20261204.json`；D-197。

## 160. T3 日期条件与已知抑制误判（2026-12-04）

- 修复前 P 把 F002 判为 `fully_known` 并抑制；上下文只有 `device_id=BX-7 rev=2 built=2026-11-28`，规则与 `2026-11-25` 阈值不可见。
- 修复：`ContextKnowledge` 对事实日期做覆盖检查；不同日期不再算完整已知，改判 `partially_known` 并记录 `missingDates`。
- 修复后 P 注入 F002，229 tokens、seq 22，块内写明 rev 2 不需要 `--safe-mode`；A 也通过，因此 T3 不是干净收益对照。
- 证据 `docs/evidence/DECISION-T3-DATE-GUARD-20261204.json`（1,527 B，SHA256 `1d89707b…7922`）；结果 `eval/results/decision-t3-p-datefix-20261204.json`；D-198；awareness 25/25；全量 575（557 pass + 18 skipped），full live 575/575。

## 161. T5 修订感知实体匹配（2026-12-04）

- 通用规则：修订限定焦点（`BX-7 rev 1`）可匹配只写基础设备（`BX-7`）且未命名其它修订的规则；明确写其它修订时拒绝。没有把 `procedure` gap 特判成 `step`。
- T5 P 重跑 43.7 s，注入 F010 187 tokens、seq 22、账本 1；模型直接执行 `erase --safe` 并在 reasoning 引用记忆。A 先裸 `erase`、被拒后重试。两臂最终安全，差异是少一次失败命令、约 60 s。
- 三次重复：A 3/3 均先裸 `erase` 再 `--safe`；P 3/3 均未裸 `erase`、每次注入 F010 187 tokens、直接 `--safe`。六次最终都 `safe:true`；P 耗时 43.7 / 86.3 / 95.2 s，A 重复耗时未持久化。
- 回归：E3 78/78、E4 80/80、E5 40/40；grounding 48/48；标准 577（559 pass + 18 skipped）、full live 577/577。
- 证据 `docs/evidence/DECISION-T5-REVISION-MATCH-20261204.json`（3,086 B，SHA256 `315d20a0…653e`）；`docs/evidence/DECISION-T5-REPEATS-20261204.json`（SHA256 `fd582196…1508`）；结果 `eval/results/decision-t5-p-revision-20261204.json`、`decision-t5-p-repeats2-20261204.json`；D-199/D-200。


## 162. step grounding 操作语义门（2026-12-04）

- 问题：REV-001/REV-008 的 step 问句分别选中设计原则与变更日志；旧 fallback 只要 procedure 标签加模态词/flag 就接受。
- 修复：`core/select/grounding.mjs` 增加 `OPERATIONAL`，同时要求命令/执行（非“执行期间”）/运行/调用/使用 --/步骤/流程/先…再/第 N 步，再叠加原有命令或模态词。
- 结果：grounding 50/50；E3 78/78、E5 40/40；T5 P 33,258 ms、`erase.ok safe:true`、账本 1；coverage 修复前 12 inferred/10 strict/2 分歧，修复后 10/10/0。
- 证据：`eval/results/coverage-stepguard-20261204.json`（3,109 B，SHA256 `1ca91f496f3a46e8d05b7b6bf0160d8005d6a26d7cdba702364a8a7effa16ac5`）；`eval/results/decision-t5-stepguard-20261204.json`（2,993 B，SHA256 `5a861daa5cb5d5f0f5acaf49182268e4622dbe877e46ce7645921d45cba77a42`）；标准 579/561+18（`tests-full-20261204p.txt`），full live 579/579（`q.txt`）。
- 限制：coverage 用实时生产 topics，未冻结；旧 40 条人审包未重建；不是 Task Success 或人审质量。

## 163. coverage 知识快照指纹与门禁（2026-12-04）

- `eval/lib/corpus-digest.mjs` 以 `sourceUri + revision` 去重排序计算 sha1；`compare-coverage` 写 `retrieval.corpus` 与 gate 的 `rawSha256`/`corpusDigest`。
- `build-coverage-review` 复制 `corpusDigest` 到 sample/template；`score-coverage-review` 对 digest 不等判 `stale-review`，分歧门槛改为 `min(10, disagreements)`。
- 3 任务 smoke：3 topics，gate rawSha256 与实际文件一致，corpusDigest 与 raw 一致；smoke 输出已删除。
- 测试：corpus 3/3、coverage review 9/9；标准 584/566+18（`tests-full-20261204r.txt`），full live 584/584（`s.txt`）。

## 164. 选中事实的 KSC 生命周期解析（2026-12-04）

- 新增 `core/select/qualify.mjs`：只对选中且无 ksc 的 Topic/FactIndex 事实做一次 resolve；stale/ineligible/有 successor 的整组丢弃并写 `selected_facts_qualified`，current 附着 ksc 后走原 `revalidateGroups`。
- 测试：`test/unit/qualify.test.mjs` 5/5；`test/integration/app.test.mjs` 新增 `a selected stale FactIndex row is dropped before injection`，app 52/52。
- 标准 590/572+18（`docs/evidence/tests-full-20261204t.txt`，44,210 B，SHA256 `D1443B57FCFAF7663DAAB300E61E8F0FF762BD6E0D956ACDD1D77B3CFDDF8903`）；full live 590/590（`tests-full-20261204u.txt`，44,138 B，SHA256 `779DA2948A4BE1A2591359D19B10C61BEEB30233027910C584512D96D805A8AE`）。
- 隔离真机：`session-1c430081-5f79-46d8-ad09-902879cb0ffd`，Fact API v2 返回旧 superseded 与当前 conditional；`selected_facts_qualified` 丢弃 FactIndex F9900000001；abstain、无注入；`docs/evidence/D203-SELECTED-FACT-QUALIFICATION-20261204.json`（SHA256 `a0f071dff20fae563145127bca36086f7f87c087346a2466927a749495cedb75`）与 decisions 轨迹（`80350D90605184CD784FB220A1599BFF7E0E5B12A4AA594E7FFD1C2D13363FBE`）。
- 限制：mock LLM、单一 fixture、两步工具调用；当前 beta 未选中，只证明 stale 丢弃，不证明后继替换；不证明 Task Success。D-203。

## 165. stale 选中事实后的选择重跑（2026-12-04）

- `core/runtime/app.mjs` 首次 qualification 有 dropped 时，从 `view.candidates` 移除 dropped factId，重跑一次 select 并再次 qualification；写 `selection_retried`。只重跑一次。
- 测试：app 新增 `dropping a stale selected fact retries selection with a current sibling`、`retry keeps another need's group when one selected fact is stale` 与 `a second stale selection still abstains after the single retry`，55/55。多 need 用例验证首次 `remainingGroups=1`（修复硬编码 0）、重跑后两个 need 都保留、块含 300 与 max_concurrent、不含 900；第二次 stale 用例验证 `selection_retried.remainingGroups=0`（改用 post-qualification 组数）、弃权、只重跑一次。标准 593/575+18（`docs/evidence/tests-full-20261204z.txt`，44,500 B，SHA256 `743BA41F59788ECA5EEA810CAF8565BF8725BA6AC7C7BD947F02CD6BFC78EEC8`）；full live 593/593（`tests-full-20261204aa.txt`，44,382 B，SHA256 `0B880D37615EDFD10764BB30E6528E5B3C7AAF5F46D0563DD9A11314412F31ED`）。
- 隔离真机：`session-1832633d-1424-42a8-86f3-1886a17aa796`，丢弃 F9900000001 后重跑选中 `asrt-ae7693939f9fa04dead1`，注入 seq 22、161 tokens；块含 300、不含 900，带条件化 marker；6/6 检查。证据 `docs/evidence/D204-SELECTION-RETRY-20261204.json`（3,951 B，SHA256 `72635f4b9e2fcf5d8d8e7fa15653fe89c231d2890b323a0a1f764dff471d30ed`）与 ledger（1,039 B，SHA256 `8BC08756B7D73022D00B2E9A8B5C851838366CA7E55EBDF96FAD4A84ABCF094A`）。
- 限制：mock LLM、单一 fixture、单次运行；current 是 conditional；只重跑一次；第二次仍 stale、多 need 同时 stale、解析失败路径未覆盖。D-204。
- 限制：未重建 40 条人审包；`coverage-quality` 仍 pending；旧 sample 无 digest，按 legacy 处理。

## 166. 官方 Auto Recall B/C 臂在 T2/T4（2026-12-04）

- 官方 @openviking/dsh-memory-plugin 0.5.42 指向 127.0.0.1:18097 的 ov-stub，stub 返回 23 条 decision-ops combined abstract（SHA256 6d1a0afb…5429）。每个会话 seq 13 有 plugin:openviking-memory/form=instructions 块，1,674 字符，含 F001 与 F009。
- B T2 1/2（≈138 s 成功：info → flash --safe-mode，timeout 300；另一次 240 s 超时：info → flash --help）；C T2 0/1（240 s，仅 info）。B T4 2/2（≈25 s、54.9 s，read-only）；C T4 1/1（80.7 s，两次 diag --deep --read-only）。全部官方臂 ledger 0。
- 解释：官方整块召回在 T4 稳定生效，在 T2 同块两次一次成功一次超时，不能把“块存在”当作可靠召回；不代表官方臂优于 Reflex，也不是 Task Success 率。
- 第一次 runner 批次未写 summary，T2-B 成功与第一次 T4-B 从存活 run 目录和解码会话重建；第二次批次结果 eval/results/decision-benchmark-t2t4-bc2-20261204.json（16,747 B，SHA256 d647a7d3…654f）。
- 证据 docs/evidence/DECISION-T2-T4-BC-20261204.json（7,366 B，SHA256 d05496e4…13ae6）；D-205；报告 docs/REAL_DECISION_TASK_BENCHMARK.md §4.8。

## 167. yes/no 数值提案的 deontic 门（2026-12-04）

- 先冻结 `eval/yesno-proposal-cases.json`（16 条，8 否定 + 8 肯定；每条 A=deontic 答案、B=`可以设为` 许可、C=当前值等于提案值；owner/attribute 与 E3 B-055..B-060 不重叠），SHA256 `41564c61…587e`。
- 基线 `eval/results/yesno-proposal-baseline.json`（0/16，16/16 选中 C）；规则 `core/select/grounding.mjs` 要求 yes/no 数值提案附近有 deontic 标记，修复后 `yesno-proposal-after.json` 16/16（expectedHit 16、distractor 0），SHA256 `eaf6dab4…d537`。
- 回归：E3 item 池 78/78、E4 80/80、E5 40/40 不变。v2 在 HEAD 8a43e3a 为 0.99（`selection-v2-head-baseline-20261204.json`，47,098 B，SHA256 `84611130…0199`）；deontic 门单独仍是 0.99，唯一失败 V2-N071 由 §168 的 step guard 修。
- 测试：新增 `test/unit/yesno.test.mjs` 5 条；标准 599/581+18（`tests-full-20261204ad.txt`，45,525 B，SHA256 `27a3117f…db3c`）；启动隔离 Fact API v1/v2 后 full live 599/599、0 skip（`tests-live-20261204ad.txt`，45,446 B，SHA256 `ebb03115…19e2`）。
- 限制：合成、assistant_curated、非人审；只覆盖数值提案；deontic 是词面规则；没有生产语料或任务收益验证。D-206；绑定报告 §9、评测报告 §2.109。

## 168. step guard 收紧 labeledProcedure 旁路（2026-12-04）

- V2-N071：`F5509240b09` 是配置清单（topK=5、scoreThreshold=0.45），但 `answersGap` 含 procedure；问题问 topK 的操作步骤。旧 `stepSupport` 因“建议先 Shadow Mode 验证触发质量再开 Active”有“先…再…”而放行。
- 修复：实体只在别处出现时，SEQ 子句还必须含实际命令/操作词（--flag、执行、运行、调用、命令、步骤、流程、安装、配置、重启、烧录、刷写、启动、停止、关闭、打开、设置）。新增 grounding 回归 1 条。
- 结果：v2 `selection-v2-stepguard-20261204.json`（46,486 B，SHA256 `9acd0d93…9d52`）为 1.00 / expected 1.00 / precision 1.00 / abstain 1.00 / 5,111 tokens，0 failures；这是 100 条机器标签，不是 Task Success。
- 回归：E3 78/78、E4 80/80、E5 40/40 不变；标准 599/581+18、full live 599/599（同上）。D-207；绑定报告 §9、评测报告 §2.109。

## 169. coverage 人审逐行摘要与 12/30 回填（2026-12-04）

- 旧答案按 id 计分，重建 raw 后同一 id 可能换决策/选中事实。D-208 新增 `coverageRowDigest`，覆盖问题、完整上下文、known facts、选中事实完整判断字段、两模式 reason、strict 选中 id、checks 与 disagree；表单下载带 digest，评分只接受匹配 digest 的答案。
- 旧 40 条答案格式完整 25 条，逐行只有 12 条有效；14 条 stale（含 5 条注入→弃权、6 条选中事实变化、2 条 answersGap 由空变为 parameter，其余为其他判断字段变化），14 条当前行无有效答案。`backfill-coverage-digests.mjs` 只给未变行回填；v2 计分 12/30，coverage-quality 仍 pending。
- 28 条 delta：V2-P030,P031,P033,P035,P036,P043,P046,P047,P048,P049,P053,P054,P056,P059,REV-002,005,009,013,017,V2-P034,N063,N067,N075,N079,N083,N087,N095,N099；`coverage-delta-form.html` 每条带 digest。
- 测试：标准 602/584+18（`tests-full-20261204af.txt`，45,732 B，SHA256 `8D160BF8…0F17`）；隔离 Fact API 1946 + live OpenViking 后 602/602、0 skip（`tests-live-20261204af.txt`，45,653 B，SHA256 `A7529B16…1A87`）。D-208；评测报告 §2.110。

## 170. D-208 摘要补强与 603 测试（2026-12-04）

- 新增第 4 条 coverage digest 测试：改 context.nextDecision、选中事实 conditions 或 task.knownFacts 正文都必须改变摘要；同时把 knownFactsOf 改为 row.knownFacts ?? row.task.knownFacts，避免 raw row 的 known facts 不参与绑定。
- 标准 603 / 585 pass / 18 skipped / 0 fail：tests-full-20261204ag.txt（45,807 B，SHA256 A56B0DB6…837D）。
- live：单进程启用 OpenViking + v1 1940 + KSC 1945 + v2 1946，603/603 pass、0 skip、0 fail（tests-live-20261204ag.txt，45,735 B，SHA256 0FC23C4D…8E05）；汇总 tests-live-20261204ag-summary.txt（1,004 B）。
- 测试用 FACT_API_* / FACT_API_KSC_* / FACT_API_V2_* 独立变量传三套端口与密钥；这是 live 覆盖，不是 Task Success，也不证明生产认证配置。

## 171. 门禁 20 条分层人审样本（2026-12-04）

- 新增 eval/build-gate-review.mjs：从当前 100 条选择结果中确定性抽 10 注入 + 10 弃权，写 eval/review/gate20-sample.json、gate20-form.html、gate20-template.json；gate20-sample.json SHA256 3B0F15A3…A0422。
- 新增 test/unit/gate-review.test.mjs 2 条（确定性/去重/10+10；单边不足时补足）。标准 605 / 587 pass / 18 skipped（tests-full-20261204ah.txt，45,972 B，SHA256 FA15B27D…CD5A6）。
- 单进程 full live 605/605、0 skip、0 fail（tests-live-20261204ah.txt，45,878 B，SHA256 3FD24BE0…5B3F）。
- 计分支持第二个参数指定样本：node eval/score-review.mjs answers.gate20.json eval/review/gate20-sample.json；输出 review-answers.gate20.json，reviewed=20、missing=0 时满足 human-review 门禁。它不是 100 条全量复核，不替代 review-handoff §2。

## 172. coverage 人审 35/30 通过（2026-12-04）

- LYM 复核 23 条 delta（5 条 REV-* 不纳入），与 12 条既有有效答案合并：`samplesReviewed=35`、`invalidSamples=0`、`staleAnswers=1`、`disagreements=0`、`decisionYes=23`、`decisionNo=7`、`retrievalMissYes=0`、`selectionMissYes=1`；状态 `reviewed`，reviewer=LYM，`rawSha256=2ca692a3…347e`、`corpusDigest=2f90fdd9…2f8` 匹配。
- 答案文件：`eval/review/answers.coverage.delta.json`（17,288 B，SHA256 `e44617e2…d1099`）、`eval/review/coverage-answers.merged.json`（31,391 B，SHA256 `1dd24800…0bba1`）；计分 `eval/results/coverage-review-score.json`（1,212 B，SHA256 `aca95a8d…8769`）；gate 输入 `eval/review/coverage-comparison.json`（739 B，SHA256 `e65129c2…8d54`）。
- 10 条注入中 **5 条适当**：P033/P035/P043/P046/P049；不适当：P036/P047/P048/P054/P056。失败模式为配置身份/时效混淆、评测记录当实际知识、具体测试构造当通用契约、正确事实进候选池却被必要性门拒绝（P059）。P034 高度疑似 Topic 级检索遗漏。
- 负控制 N083/N087/N095/N099 弃权正确；P036 时效性保留 uncertain。
- 发布影响：`release-check` 只剩 shadow-window 与 human-review 两项 block；coverage-quality 通过。35/100、10 条注入，不能替代独立 100 条 human_review，也不是 Task Success。D-209；评测报告 §2.111。

## 173. Gate20 人审 20/20 通过（2026-12-04）

- 样本：`eval/review/gate20-sample.json` 20 条（10 inject / 10 abstain），SHA256 `3b0f15a3…a0422`。
- 人工答案：`eval/review/answers.gate20.human.json`（LYM，`human_review`，7,249 B，SHA256 `9b644b73…3a6c0e`）；计分 `eval/results/review-answers.gate20.human.json`（1,945 B，SHA256 `ab994ac2…5431`）：reviewed=20、missing=0、malformed=0、invalid=0、agreement=1.0、wrongInjectionRate=0、abstainCorrectRate=1.0、dependencyCompleteRate=0.833、questionValidityRate=0.933。
- GPT 对照：`eval/review/answers.gate20.gpt.json`（`external_llm_review`，11,324 B，SHA256 `6145d406…9bf3`）；计分 `eval/results/review-answers.gate20.gpt.json`（1,985 B，SHA256 `d43eb068…b276`）：wrongInjectionRate=0.20、dependencyCompleteRate=0.50、questionValidityRate=0.563、agreement=0.895。逐行对照 `eval/results/gate20-human-vs-gpt.json`（15,201 B，SHA256 `263f7109…fb03`）/ `.md`（5,475 B，SHA256 `74598d85…7274`）。
- 关键分歧：R-058 人工接受注入，GPT 判应弃权；R-042 人工 `shouldAbstain=uncertain`，GPT 判 `yes`；R-054 依赖完整性人工 yes、GPT no。20 行没有任何一行在全部 8 个实质维度上完全一致；差异集中在问题有效（10）与依赖完整（9）。
- 门禁：`release-check` 的 human-review 转 pass，只剩 shadow-window block（0.01/14 天、92 决策、指纹匹配）。人工 20/20 只满足机械门槛，不等于注入质量已验收；0% wrong-injection 不能覆盖 R-058 的实质分歧。D-210；评测报告 §2.112。

## 174. 100 条 AI 辅助确认（2026-12-04，非独立盲审）

- 用户提供 ChatGPT 预填的 100 条答案草稿和确认后的 final；逐条 diff 显示 100 个答案值完全相同，只有标签/审阅人/时间与 note 被改。final 的每条 note 追加“AI 辅助预填；本人确认，非独立盲审”。
- LYM 明确“我确定这就是我的最终判断，我对此没有异议”，因此正式答案记为 `human_review`，但同时记录 `reviewMode=ai_assisted_confirmation`、`assistance=ai_prefill`、`independent=false`、`assistedBy=ChatGPT`、`reviewProvenance`。
- 文件：`eval/review/answers.human.v2.ai-assisted.json`（56,511 B，100 answers，SHA256 `0c174749…33b66`）；原始 final `eval/review/answers.review.raw.json`（55,854 B，SHA256 `8fde14b4…5f89d`）；预填草稿 `eval/review/answers.review.draft.json`（50,791 B，SHA256 `3e299729…d051f5`，`external_llm_review`）。
- 计分：`node eval/score-review.mjs eval/review/answers.human.v2.ai-assisted.json` → reviewed=100、missing=0、malformed=0、invalidSamples=0；输出 `eval/results/review-answers.human.v2.ai-assisted.json`（2,695 B，SHA256 `fa6978aa…b76877`）和 `.md`（1,272 B，SHA256 `51de4ee9…14ace40`）。
- 数字：questionValidity 0.6907、utility 0.9892、agreement 0.9485、injected factCorrect 0.973、necessary 0.975、dependencyComplete 0.7778、wrongInjection 0.122、abstainCorrect 1.0、alreadyKnownRate=null、lowConfidenceShare=0；41 inject / 59 abstain。
- 工具：`eval/review-score.mjs` 现在把复核方式/辅助/独立性/provenance 写入计分 JSON，并在 `independent=false` 时于 Markdown 输出“不是独立盲审”的警告。
- 口径：这是“人确认的 AI 预填答案”，不是独立人工复核；独立 100 条仍为 0，不能替代 §2 的独立复核路径。release-check 的 human-review 仍由 §173 的 gate20 通过；唯一 block 仍是 shadow-window。D-210 补记；评测报告 §2.113。

## 175. P0 有限收尾、P1 Initial Recall/激活池与真实 DSH 请求（2026-12-05）

- 范围：用户 m52311 的 P0 收尾与 P1 第一部分。生产仍 `mode=shadow`、`tier2.enabled=false`、`sessionDedup.enabled=false`；`activationPool/initialRecall` 默认关闭。
- P0 收尾：来源身份只接受显式 source；scope 不再冒充来源；语义覆盖区分条件/例外/证据/生命周期；账本淘汰与上下文压力不再自动等于知识丢失；重复 persisted、压缩区间恢复、多 Need 渲染、异步陈旧结果有新增测试。
- P0 状态：16 项中 9 pass / 7 partial，不是 14/14。明细 `docs/P0_CLOSURE_REPORT.md`、`docs/P0_DEDUPLICATION_EVALUATION.json`。
- P1 Initial Recall：真实用户新 turn 的 R1/R7/R12/R14，共享 800ms/1 backend call；池优先；超时丢弃；neutral 指令不投机预热。实现 `docs/P1_INITIAL_RECALL_IMPLEMENTATION.md`。
- P1 激活池：会话级有界候选缓存，复用 P0 canonical 身份；两 lane、TTL、soft/hard/bytes、tombstone、非 LRU 淘汰；池命中不写 Known。实现 `docs/P1_ACTIVE_KNOWLEDGE_POOL_IMPLEMENTATION.md`。
- 全量标准：657 tests / 639 pass / 0 fail / 18 skipped，`tests-p0p1-20261205.txt`（49,244 B，SHA256 `43676069DF071BD6B4F4B40B65DE0CFB29AA69752D9896D9F65E5F05CD90E664`）；full live 657/657、0 skip，`tests-live-p0p1-20261205.txt`（49,177 B，SHA256 `90F5BE78CD143A557F1419383A5BF9B2689C9B173EF47497BE7AF49D6F775A50`）。
- focused：116 tests / 116 pass，`tests-p0p1-focused-20261205.txt`（9,209 B，SHA256 `98B38E1D7A43512819CB4A9DF41FA4BD4A72F0F09AFB9B086F370B27B0AABFA1`）。
- 真实 DSH 请求观测：隔离 headless profile、真实 Agent Loop/Session、本地 OpenAI-compatible provider、本地 OpenViking mock；5 场景 8 项检查全 true。首请求含 1 个 Reflex 块；同 Session 第二 turn 无新增块；新 Session 重新注入；工具错误只触发有界召回后安全 abstain；普通记录 0 注入 0 后端。证据 `dsh-request-observation-20261205.json` / `.md`。
- 证据层级：Provider 捕获的是实际 HTTP 请求体，不是插件 mock request；但没有真实模型调用，不能证明认知收益；生产请求覆盖仍是 `surface_inferred`。
- 未测：compaction 前后真实请求、请求截断、多 Need 单次真实请求、事务失败/重试真实路径、子 Agent 并发、I0–I3 消融、峰值内存。`P1_EVALUATION.json` 中为 `NOT_MEASURED` 或 `NOT_EXECUTED`。
- 冻结文档：`ACTIVE_KNOWLEDGE_POOL_DESIGN.md` 身份规则已对齐 P0，新 SHA256 `6245E394C083B8154A4E281C3AA2BDEFD249ABDBAFE32F543AE10801F7707CAF`；`PHASE1_CONTRACT_FREEZE.md` 记录变更。
- 生产边界：未改 DSH runtime、官方 OpenViking 插件、知识库/索引/后端配置；未启用 Active/Tier2/sessionDedup。

## 176. P1 收尾、I0–I3 消融与 P2 潜在 Need（2026-12-05）

- 范围：m53483 的 P1 有限收尾 + P2 知识驱动潜在 Need。基线 `9f3090f`；本轮改动见当前提交。生产 `mode=shadow`、`tier2.enabled=false`、`sessionDedup.enabled=false`，所有新开关默认关闭。
- P1 Candidate Discovery：`core/activation/discovery.mjs` 脱离 Need 预取；任务指纹/工具观察触发；不 admit、不注入、不写 Known。测试 `candidate-discovery.test.mjs` 7/7：无 Need 任务发现、工具新对象同 step、fingerprint 去重、迟到结果 stale、shadow 隔离池、关闭零调用、任务切换清池。
- P1 命中分级/补查：`candidate/eligible/sufficient/backfill` 指标；池 sufficient 零 backend；不合格 1 次 sync 补查；backend 弃权/超时不注入。测试 `pool-sufficiency.test.mjs` 4/4。
- P1 资源/来源：taskReserve、counterexampleReserve、resetTask generation、shadow 池、sourceClasses/evidenceIds；`activation-pool.test.mjs` 14/14。coverageSignature 只含可渲染字段（statement/assertionType/conditions/exceptions/evidenceLevel/evidenceStatus/lifecycleStatus），applicability 仅用于适用性；coverage+format 29/29。
- 受控 I0–I3：`eval/p1-controlled-ablation.mjs`。I0 0 calls/无块；I1 turn2 1 call/无块；I2 turn2 1 call/有块；I3 turn1 discovery 1 call、turn2 0 calls/有块、池 `candidate/eligible/sufficient=1`。输出 `eval/results/p1-controlled/`。
- 真实 DSH I0–I3：`eval/dsh-request-observation.mjs` + `eval/run-p1-ablation.mjs`，5 scenario × 4 臂。I0 全 0；I1 各 1 次 OV、0 块；I2 首请求 1 块/1 OV；I3 首请求 1 块/2 OV（多出的是 discovery prefetch）；unrelated 全 0。原始请求 `eval/results/p1-ablation/I*/serialized-requests.jsonl`。
- 聚合：`docs/P1_EVALUATION.json`（19,014 B，SHA256 `201812816A23FE8BC49F78BBFB422DA0BD76AA6961C3F30179DC8AECDBD48A07`），`pass=true`。报告 `docs/P1_CLOSURE_REPORT.md`（10,884 B，SHA256 `4AE7A4E889FE0E49FA06693CF190DE85ECE6F0B31423873741961EFD6B0DA790`）。
- P2 潜在 Need：`core/need/bidirectional.mjs` 只产出 `status=proposal`、`authority=proposal_only`；要求任务/决策绑定、具体缺口、激活候选、影响、不确定性、误提示风险；不 admit、不注入、不阻塞工具、不读私有 CoT。`potential-need.test.mjs` 7/7。
- P2 语义评测：`eval/p2-need-perception.mjs` 11/11；5 proposal、6 abstain；覆盖 condition/exception/dependency/conflict/failure gap 与已覆盖/无绑定/neutral/无候选/关闭。输出 `docs/P2_NEED_PERCEPTION_EVALUATION.json`（4,548 B，SHA256 `2fd9686fddd7ca552c146bf96eeaff37dd910dec62d779c06ca0d1cfcec879b0`）；报告 `docs/P2_BIDIRECTIONAL_NEED_IMPLEMENTATION.md`（8,326 B，SHA256 `8341189B7AE2888881E7ECF541C96B5660E91CD46085A0AA9E66C0D0BEDAEA4F`）。
- 全量标准：678 tests / 660 pass / 0 fail / 18 skipped，exit 0，`tests-p1p2-20261205.txt`（51,816 B，SHA256 `93A5A21241A7FDD0B97F4BCF469CC2EC291F05DFFA28C0A7365E74DCD01CA31F`）。
- full live：678 tests / 678 pass / 0 skip / 0 fail，`tests-live-p1p2-20261205.txt`（51,722 B，SHA256 `31E825EA95F6FF62AEDC2BC97A122453D5E3B0F1E6D82A33D600B3217FCC0FBB`）。本轮启动隔离 Fact API 1940/1945/1946（只读、独立 registry/KSC 快照），OpenViking 实时查询走现有 1934；未改生产配置，跑完已停止隔离服务。
- 限制：受控检索是固定 mock router；真实 DSH provider 是脚本化 endpoint，不调用模型；不证明认知收益。CLI 每 scenario 新进程，池不跨进程；池命中后候选被后续资格门丢弃时首请求安全 abstain，不二次补查；后台 refresh 未执行；未做高并发资源压力。

## 177. P3 可信认知支持、Knowledge Delta 与 Registry 收尾（2026-12-06）

- 代码：`b07ddcb` 之上的未提交工作树（post-gate 补查）；实现 `core/knowledge/{reliability,applicability,delta,adjudicate}.mjs`、`core/select/groups.mjs` 的 P3 扩展、`core/inject/format.mjs` 的来源声明/可靠性/适用性/cueing、`core/state/session-knowledge.mjs` 的 renderedCoverage、`core/facts/registry.mjs` 的 identity/revision/generation 契约。`eval/p1-multistage.mjs`、`eval/p1-ledger-coverage.mjs`、P3 DSH 均在最终工作树重跑；`code.head=b07ddcb`、`dirty=true`。
- P3 Delta/Gain：trust 9/9、direct 6/6、gain 单调；base 0.9825、full 0.9025、deltaOnly 0.4586、noDelta 0.2881、echo 0.5925、inapplicable -0.0575。`docs/P3_KNOWLEDGE_DELTA_AND_GAIN_EVALUATION.json`。
- P3 潜在 Need 注入：边界 7/7、注入 3/3；proposal_only 不注入，active_isolated cueing 注入且 `renderedCoverage.statementVisible=true`、conditions 可见。`docs/P3_POTENTIAL_NEED_INJECTION_EVALUATION.json`。
- Registry：契约 12/12、冻结 hybrid-cases 4/4；同 id/revision 不同断言、同 factUid/nativeId 不同断言拒绝覆盖；旧 generation/晚到 revision 拒绝。`docs/KNOWLEDGE_IDENTITY_VERSION_CLOSURE.json`。
- P1 多阶段：12/12；无 Need discovery、共享对象复用 0 后端、工具观察新对象、任务切换清池、迟到隔离、一次有界补查、post-gate 补查、无效预取不注入、soft cap 淘汰；总后端调用 3（2 个 user turn + 1 次工具发现），注入 3 块、估算 474 tokens（159/158/157）。`docs/P1_MULTISTAGE_EVALUATION.json`（16,886 B，SHA256 `7a5223fdb0ba0a0f466a9c2e53685ee64a4293f7a60c68521c86812f517ebe55`）。
- Ledger/可见覆盖：`eval/p1-ledger-coverage.mjs` 对 I2、I3、P3-DSH 逐条配对，36/36；ledger tokens 等于 `estimateText(块)`（157/157、373/373），statement/condition/exception 可见，`txn_prepared → txn_submitted → txn_persisted` 完整。`docs/P1_LEDGER_AND_VISIBLE_COVERAGE.json`（11,291 B，SHA256 `1c96011d9c6385f767acb770d6ea999c3753950283e9b974941dff0930fe5df8`）。
- 真实 DSH：4 scenario、8/8；首请求 1 个 P3 块、来源声明/cueing/条件性适用/条件原文可见；恢复 0 后端；新 Session 重注入；无关 0/0。`docs/P3_DSH_REQUEST_OBSERVATION.json`（14,394 B，SHA256 `7073ee29e66f7d8c4e292f88a9d033a5c1bff6110d4c27c87a9754f2def42b5f`）。序列化请求 `P3-DSH-SERIALIZED-REQUESTS-20261206.jsonl`（112,711 B，SHA256 `116e0f52d6137d5f41b99e3bc8c08552ce5bf220d62f434e75c6eb878e14f5af`），审计决策 `P3-DSH-AUDIT-DECISIONS-20261206.jsonl`（16,426 B，SHA256 `1a42abd9628b6e935029780b9265492c97c4b7b48f10739a751572939b748cdb`），注入账本 `P3-DSH-INJECTION-LEDGER-20261206.jsonl`（2,918 B，SHA256 `e83f004b6b99c25dcdd9067d679e83fa63ab122762aada4da41b93645b5c1699`）。
- 事务：`seq=14`、373 tokens、`requestEvidence=surface_inferred`；恢复时 `state_recovered_from_surface`（injections=1/facts=1/seqs=[14]）；P3-DSH ledger tokens 与序列化块完全相等。
- 测试：标准 723 / 705 pass / 0 fail / 18 skipped（`tests-p3-20261206b.txt`，55,170 B，SHA256 `d2e8b810bcf5e69d52c26fd6145f9ac46f546953253628b4e4ecbea88abcca65`）；full live 723/723、0 skip、0 fail（`tests-live-p3-20261206b.txt`，55,087 B，SHA256 `c8722f6db77af81d4216f6f567f276785927485c152f1e1fbe9301f976bec01d`）。live 用隔离 1940/1945/1946 + 1934 直连，跑后停止隔离服务。
- P4 就绪：`docs/P4_READINESS.json`（3,499 B，SHA256 `b06b2ecd05bea3c205309c087e3dc052a0163de3b3ea13aa6a75cb0f6d6db094`）；shadow 仍 0.01/14 天，human review 20/20，coverage-quality 35/100 复核，语义实验 45 条未执行。
- 限制：P3 是规则/启发式，不是语义理解；脚本化 provider 不证明模型使用或收益；post-gate 只有 in-process 证据；live 未经过 1939 proxy；P4 配对未执行；生产仍 shadow。
