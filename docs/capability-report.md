# Capability Report（运行时能力门禁）

> 对应 v3.1 §17.2。优先记录**真机证据**；契约测试标注为 contract-level，静态源码核对标注 `[S]`，都不得伪装成完整插件真机运行。
> 本报告始于 2026-11-29；当前发布状态以“发布检查”行为准。G01–G10 均有通过证据；grounding 硬门与 verified-anchored-v2 数据集已补；m11422 的运行时接线/调度去重/实体与任务框架修复已落地，并完成修复前后同条件回放；Recall 核心复核（DecisionFrame 权重、事实级排序、R13 锚定、五层召回）已完成；生产 active 仍需按 §17.4 的发布检查单独放行。
> 标签口径（D-027）：此前称为“人审”的 20 条由外部模型按用户提供的原则逐条判定，现统一记为 `external_llm_review`；coverage-quality 的 35 条 coverage 行已有 LYM 的 `human_review`（2026-12-04，35/30 通过）；gate20 的 20 条门禁样本也由 LYM 完成 `human_review`（20/20、missing 0、wrong-injection 0），human-review 门禁转 pass。另有 100 条 v2 全量已由 LYM 在 ChatGPT 预填基础上逐条确认（`reviewMode=ai_assisted_confirmation`、`assistance=ai_prefill`、`independent=false`），只能算 AI 辅助确认，不是独立盲审；独立 100 条仍为 0。GPT 对 gate20 的 `external_llm_review` 只作对照，不进入门禁，也不能替代人工。

## 环境

| 项 | 值 |
|---|---|
| 采集时间 | 2026-11-28T00:30:00+08:00 |
| DSH | 0.2.2-rc.3 |
| Cordis | 4.1.0 |
| Node | v26.13.0 |
| OpenViking | 0.5.3 |
| 官方插件 | 0.5.42（未安装进 headless profile） |
| headless 模式 | `--permission-mode workspace-write --approval-policy never` |
| 记忆 scope | `viking://user/admin/memories/topics/openviking/` |

## G01–G10

| 门 | 验证内容 | 状态 | 证据 | 结论 |
|---|---|---|---|---|
| G01 | 8 个事件 payload/next/返回结构 | **pass** | `docs/evidence/G01-G02-events.jsonl`；`test/integration/entry.test.mjs` 4/4；D-009 | 8 个事件全部注册且只注册一次；payload 与返回结构已在真机探针核对；entry 单测覆盖 reject 原样返回、上游 `next()` 异常传播、本插件内部异常回落 next decision。限制：真机 host 在 reject 到达本插件前短路，插件只能验证自身边界，不能观测 host 内部 reject 链 |
| G02 | 注入进入目标请求并出现 user/message + append | **pass** | session `session-67e93a15-d7be-47e1-9a82-d50a67ad4c90`，seq=12，message `reflex-b2b15406-5028-4c4c-bea7-ff2e28293c8a`；`docs/evidence/G02-injection-block.txt`、`active-decisions.jsonl`、`active-injection-ledger.jsonl` | 注入块 536 字符 / 252 tokens，1 条事实；persisted 后 ledger 记账；下一次 pre-step 不重复注入 |
| G03 | 来源兼容：契约 + 真机共跑 | **pass** | `test/contract/official-compat.test.mjs` 2/2；真机会话 `session-94c2590f-8ec5-40c6-8b16-3ca5e2dd50a0`；`docs/evidence/G03-coexistence.txt`；D-033 | 契约：`isRealUserMessage` 拒绝 `plugin:dsh-memory-reflex` 与 `plugin:openviking-memory`、`captureEvent` 对 Reflex 注入返回 null、`promptText` 只保留真实用户文本。真机：官方 0.5.42 与 Reflex 在同一 headless 会话内同时加载运行，官方走 `/api/v1/sessions`+5 次 capture+commit，Reflex step2 注入 seq=28（`plugin:dsh-memory-reflex`），官方 capture 的 5 条消息里既无自己的 seq=13 块也无 Reflex 的 seq=28 块。限制：服务端是本地 stub（隔离生产记忆基线），不是真实 OpenViking 的排序/摄取质量 |
| G04 | 项目限定检索 A 或 B 可用 | **pass** | `test/integration/openviking-live.test.mjs` 2/2；`docs/evidence/tests-live-20261127.txt`；SIGKILL 窗口恢复 `docs/evidence/G04-sigkill-recovery.txt` | 真实 find+target_uri、read、scope 前缀校验通过；list 端点不存在（U1 负结果）。注入已发布但快照丢失时从会话日志重建 2 条注入、恢复回合 `already_injected` 弃权（D-034） |
| G05 | surface replace / 注入 seq / 压缩恢复可观测 | **pass** | `docs/evidence/G05-compaction-decisions.jsonl`、`G05-compaction-force.log`；session `session-a28e0bf9-da52-4aeb-822b-ffa248c5aca1` | 真机通过官方 `ctx.compaction.compactRegion(9,21)` 压缩 6 个 surface 节点，覆盖注入 seq=12；插件 `session/event` 观测 `surfaceOp.replace`，`compaction_observed` 记 `compacted=1, epoch=1`，候选池清空；自动压力触发未命中；§11.3 恢复性再注入已补真机：session `session-f8c25bc6-…` 压缩后 `compaction_recovery` 建新 need，seq=30 仅注入条件/证据指针（160 tokens），不重复结论，见 `G05-compaction-recovery.txt` |
| G06 | tokenMeter 或字符估算 + usage 可读 | **pass** | `docs/evidence/G06-provider-usage-decisions.jsonl`；session `session-cfb90a76-c78e-4096-a40d-0bbe796a04e2` | `assistant/message.data.usage` 真机可读并逐条累计：两次 100/10，累计 220；`tokenMeter.measure` 同期给 baseline=estimated 90,120，provider-vs-estimate 差 89,900；说明 usage 是计费事实、estimate 只作预算 |
| G07 | 异步调度五项行为 | **pass** | `test/unit/recall.test.mjs` 5 用例；`docs/evidence/G07-sync-timeout-decisions.jsonl`、`G07-async-timeout-decisions.jsonl`、`G07-async-timeout.txt` | 真机同步 500 ms 预算在 523 ms fail-open；真机异步 1200 ms 预算在 1.2 s 记 `recall_timeout`，step 1 已先返回、step 2 继续；dispose 时 `recall_cancelled`；无注入/无账本。取消、按 Session 取消、并发、候选 TTL 过期、取消后迟到结果丢弃由单测覆盖 |
| G08 | 父子 Session 关联与授权继承 | **pass** | `docs/evidence/G08-child-isolation.txt`、`G08-child-default-decisions.jsonl`、`G08-child-inherit-decisions.jsonl`；`test/integration/app.test.mjs` 2 用例 | 真机 subagent 产生 child session（`origin:subagent`、`delegationDepth:1`）；默认 disabled 时 child 立即写入 `agent_disabled`，无 pre-step/注入/召回；显式 inherit 时 child 被识别为 `child:true` 并独立执行 pre-step，无 `agent_disabled` |
| G09 | 语义模型适配器契约或明确关闭 | **pass** | `core/select/semantic.mjs`；`test/unit/semantic.test.mjs` 3/3；默认 `tier2.enabled=false` | 未启用时不发请求；启用时超时/畸形 JSON fail-open unknown |
| G10 | 安全与回滚 | **pass** | `test/integration/app.test.mjs` off/dispose/active→off；`test/unit/scope.test.mjs` 4/4；redact 测试；`docs/evidence/G10-off-history.txt`、`G10-off-history-decisions.jsonl` | 真机 active 注入 seq=12 后，同一 session 以 `mode=off` 恢复：只写 `agent_created/token_pressure/assistant_usage/token_usage/turn_stopping`，无 `pre_step_decision`、无 `txn_*`、无 `injection-ledger.jsonl`、无 `failures.jsonl`，OpenViking 指向不响应的 18083 也未发请求；解压 17 个 zstd frame 仍见 seq=12 注入消息，历史保留；在飞取消见 G07。不承诺热切换 |

## U1–U10

| 项 | 问题 | 状态 | 证据 |
|---|---|---|---|
| U1 | list + target_uri 是否返回 topics | **resolved-negative** | `GET /api/v1/content/list` → 404 NOT_FOUND；改用 `find` + `target_uri`，无 query 时用 `context_type:'memory'` 枚举 |
| U2 | developer 能否写入（仅探测） | **resolved-negative** | `PreStepDecision.messages` 只接受 `UserMessage[]`（`dsh-agent/src/runtime-types.ts:140-147`）；`developer/message` 是工具增删变更（`dsh-llm/src/message.ts:157-160`），直接 append 会绕过 pre-step 唯一注入权；见 `docs/evidence/U2-developer-channel.txt` |
| U3 | context 模式是否拒绝 target_uri | **resolved** | 真机 `mode=context` + `target_uri` → 400 `target_uri is not supported in mode='context'`；无 target_uri 的 context 请求 200；`docs/evidence/U3-U10-openviking.txt` |
| U4 | read_content 行为 | **resolved** | 真机 `find` + `read_content:true` 返回 `content` 字段；`false` 时无该字段（仍可用 `abstract`）；`docs/evidence/U3-U10-openviking.txt` |
| U5 | 压缩事件可观测性 | **resolved** | 真实 `compactRegion` replace 已观测：`docs/evidence/G05-compaction-decisions.jsonl`、`G05-compaction-force.log` |
| U6 | 会话事件重放 | **partial** | 多 frame zstd 可解（D-009）；完整重放未做 |
| U7 | embedding 端点 | **not-applicable** | Tier2 只用 chat-completions JSON verdict（`core/select/semantic.mjs:26-38`），Tier1 用规则/结构信号；插件不依赖 embedding 端点 |
| U8 | 崩溃恢复/重放 | **partial** | persisted 后写原子快照；新进程同 session 可恢复（`G10-persistence-restart.txt`）；未做 SIGKILL 时点事务重放 |
| U9 | 宿主模型服务 | **not-applicable** | 宿主选择模型；插件只在显式启用 Tier2 时调用配置的 chat endpoint，默认关闭，不直接依赖宿主模型服务 |
| U10 | find + read_content | **resolved** | 真机 200、2 条结果、每条含 `content`；路径仍保留 `find` + `content/read` 作为回退，不依赖内联内容 |

## 2026-11-28 增量

| 项 | 结果 | 证据 |
|---|---|---|
| 工作记忆状态机 | Need/Task 合法迁移、容量淘汰、compacted 标记 | `test/unit/working-memory.test.mjs` 4；D-012 |
| 反馈弱标签 | direct/phrase/entity/indirect/none；真实注入才写 | `test/unit/feedback.test.mjs` 4；D-013 |
| 离线策略 | 有界旋钮、硬上限校验、权重归一化 | `test/unit/policy.test.mjs` 3；D-013 |
| 持久化 | 单进程快照、账本去重、TTL/损坏 fail-open | `test/unit/persistence.test.mjs` 2；app 恢复用例；D-014 |
| 指标聚合 | OTR/abstain/feedback/tokens | `core/observability/metrics.mjs`、`tools/metrics.mjs`；`test/unit/metrics.test.mjs` |
| 合成选择集 | 100 任务，decision accuracy 0.99，1 失败 | `eval/results/selection-baseline.json`；`docs/evaluation-report.md` |
| 真实快照选择集 | 14 topic / 782 事实 / 100 任务；decision 0.91、expected-fact 0.84、precision 1.00、abstain 1.00；机器标签 | `eval/snapshot/manifest.json`、`eval/results/selection-real-snapshot.json` |
| A–F 离线对照 | E_reflex 0.91/0.84、precision 0.9014、abstain 1.00、71 facts/9,874 tokens；B/C 的 abstain 只有 0.65，D 为 2,080 facts/202,534 tokens | `eval/results/arms-real-snapshot.json`、`.md` |
| 机制消融 | seedCap=4：expected-fact 0.89、precision 0.7188、13,760 tokens；无 gap 门：0.84/0.65；rent=0 无变化（单 need，预算不紧） | `eval/results/arms-real-snapshot.json` |
| 受控图扩展 | 每需求 1 跳、最多 4 条新事实、只走 need 允许边型；app 集成用例 | `test/integration/app.test.mjs`；`core/runtime/app.mjs` `expandGraphCandidates` |
| 支持证据缺失 | 保留组、risk +0.1、块内标注“证据不完整” | `test/unit/format.test.mjs`、`core/select/pipeline.mjs` |
| 持久化重启 | persisted 后原子快照；新进程 `state_restored`，116 facts/1 injection/1 ledger | `docs/evidence/G10-persistence-restart.txt`；session `session-e6a3e3e6-a0e7-4b18-88a9-98945ab4ee2e` |
| 离线策略校准 | 486 组网格、60/20/20 三分；验证 0.95/0.80，测试 1.00/0.90（20 任务，机器标签） | `eval/policy-v1.json`、`eval/results/policy-calibration.*`、`test/unit/policy.test.mjs` |
| 认知上下文投影 | 12 字段全部来自事件/工具/tokenMeter/自身状态；每步审计摘要；快照恢复 | `core/need/context.mjs`、`test/unit/context.test.mjs` 4、D-018 |
| 检索后路径复核 | 发现阶段丢弃越界项；readTopic 对越界 URI 拒绝读取；global 需显式授权且结果再过滤 | `core/retrieval/router.mjs`、`test/unit/security.test.mjs` 3 |
| 覆盖质量自审 | 旧 20 条抽样：必要率 20%、不应注入率 80%、弃权正确率 100%、与系统一致 60%；assistant 自审非人审 | `eval/review/*`、`eval/results/review-answers.self-review.*`；D-019 |
| **外部模型复核（2026-11-28，labelSource=external_llm_review）** | 20 条：注入样本仅 1/10 明确必要、7/10 不必要、2/10 不确定；弃权 10/10 合理；必要精确率 10%（30% 上限）；agreement 0.55。**不是人审**，发布门禁不再接受它 | `eval/review/answers.external-llm.json`、`eval/results/review-answers.external-llm.json` / `.md`；D-027 |
| **Gate20 人审（2026-12-04，labelSource=human_review）** | LYM 对固定 20 条（10 inject / 10 abstain）全部作答：reviewed=20、missing=0、malformed=0、agreement=1.0、wrongInjectionRate=0、abstainCorrectRate=1.0、factCorrect/Necessary 10/10 yes；但 dependencyComplete 仅 5 yes / 1 no / 4 uncertain（0.833），questionValidity 14/1/5（0.933），alreadyKnown 10/10 uncertain。GPT 对照（external_llm_review）判 wrongInjectionRate=0.20（R-042/R-058 应弃权）、dependency 0.50、agreement 0.895；20 行无一行在全部 8 个实质维度完全一致。门禁 pass ≠ 注入质量验收 | `eval/review/answers.gate20.human.json`、`eval/results/review-answers.gate20.human.json`、`eval/results/gate20-human-vs-gpt.md`；D-210 |
| **Grounding 硬门** | entity + scope + 同子句属性/缺口；否定句（无操作步骤/未说明版本）不当作满足；显式命名属性禁止换 gap 家族；Tier2 不能绕过 entity/scope；`answersGap` 不再是第二道硬门 | `core/select/grounding.mjs`、`core/select/necessity.mjs`；`test/unit/grounding.test.mjs` 21、`test/unit/necessity.test.mjs` 8 |
| **verified-anchored-v2** | 100 任务 = 20 external_llm_review + 40 curated 场景正例 + 20 硬负例 + 20 未知控制；41 正/59 负；40 正例有独立 scenario/nextDecision；正例通用模板 0 条；审计 0 failures；realTraceTasks=0 | `eval/snapshot-v2/*`、`eval/build-verified-dataset.mjs`、`tools/audit-dataset.mjs`、`eval/results/dataset-audit-v2.*` |
| **v2 选择结果** | HEAD 8a43e3a 为 0.99 / 5,282 tokens；D-206 deontic 门 + D-207 step guard 后 **1.00 / expected 1.00 / precision 1.00 / abstain 1.00 / 5,111 tokens**（100 任务，机器标签）；V2-N071 的配置推荐不再当作 topK 步骤 | `eval/results/selection-v2-inferred.*`、`selection-v2-strict.*`、`selection-v2-head-baseline-20261204.json`、`selection-v2-stepguard-20261204.json` |
| **v2 端到端真实检索** | 100 条 v2 问题逐条真实 `find` + `read_content`；候选池不回填 expected fact；grounding 修复后 5-topic recall 0.4146、decision 0.76、expected-fact 0.70、precision 1.00；3-topic 0.3171/0.73/0.67；14-topic 诊断上界 0.9024/0.96/0.88、precision 1.00 | `eval/run-retrieval-eval.mjs`、`eval/results/selection-v2-retrieval-top{3,5,8,14}.*`；`docs/evaluation-report.md` §2.3 |
| **真实检索候选池 A–F/G/H** | 同一真实 top5 候选池（平均 387.61，recall 0.4146）；E 注入 17/100 任务、18 事实，task 精确率 1.00、false injection 0、1,539 token；B/C/D 注入 92/92/100，false 54/54/59，task 精确率 0.413/0.413/0.410，15,551/43,083/3,254,571 token；F 去 K=0 门退化到 0.413/54；G seed4 29 事实/2,225 token、expected 0.75、fact 精确率 0.5517；H 与 E 同 | `eval/run-retrieval-arms.mjs`、`eval/results/arms-retrieval-top5.*`；`docs/evaluation-report.md` §2.4 |
| **旧机器标签负结果** | 同一 grounding 实现跑旧 100 任务：decision 0.27 / expected-fact 0.26；证明旧关键词模板不可作为 Gold Standard | `eval/results/selection-v1-grounding.*` |
| 复核包 v2 | 100 行（R-001..R-100）+ 剩余 80 行两份自包含 HTML；8 维度、uncertain/invalid_sample、可填 labelSource；行数据不含 expectedDecision/expectedFacts，审计文件单独保存 | `eval/review/{package-v2,sample-v2,audit-v2,form-v2,form-v2-remaining}.json`、`eval/build-review-package.mjs`、`test/unit/review-form.test.mjs` |
| strict 覆盖诊断 | 同快照 100 任务：decision 0.52、expected-fact 0.42、precision 1.00、abstain 1.00；暴露机器标签高估语义必要性 | `eval/results/selection-real-snapshot-strict.json`；D-019 |
| U2/U3/U4/U10 闭合 | U2 负结果（pre-step 只收 user 消息）；U3 真机 400 拒绝 context+target_uri；U4/U10 真机 `read_content:true` 返回 `content` | `docs/evidence/U2-developer-channel.txt`、`U3-U10-openviking.txt`；live 测试 4/4 |
| Tier2 接线 | 默认关闭；启用后每个 open need 评估 1 条候选，预算预留，true 准入 / false 拒绝 / unknown 回落；按 need 隔离 | `core/runtime/app.mjs#assessSemantics`、`core/select/necessity.mjs`；`test/integration/app.test.mjs` 2 |
| 冻结轨迹回放 | 同一份 3 步轨迹在 shadow 与 active 两个实例上重放，事实池与用户消息逐字相同；比较每步 `pre_step_decision` 的 decision/事实集，当前 3/3 一致 | `core/runtime/replay.mjs`、`test/contract/replay.mjs`、`test/fixtures/turns/basic.json`、`test/contract/replay.test.mjs` 2 |
| Shadow 观察窗统计 | `tools/shadow-window.mjs` 从 `shadow_decision` 计算首末时间跨度和会话数，拒绝把“跑过一次”当成 14 天；当前窗口 92 次决策 / 3 会话 / 0.01 天（since 2026-12-04T08:29:46Z，截至 08:50:16Z，codeVersion ca38c5b，运行时指纹 sha256:66988c…cb66）；旧第三窗口 1.43 天属旧构建，已归档 | `eval/review/shadow-window.json`；`test/unit/shadow-window.test.mjs` 2 |
| 发布检查 | `tools/release-check.mjs` 校验文档哈希、测试、G01–G10、19 能力、Shadow 天数、**human_review 标签**、**覆盖判定质量（coverage-quality）**；当前 **1 项 block**：shadow-window 0.01/14 天（当前运行时指纹匹配）。human-review 已于 2026-12-04 由 LYM 的 gate20 20/20 `human_review` 通过（missing 0、wrong-injection 0；GPT 对照仍判 R-042/R-058 应弃权）；coverage-quality 已于同日以 35/30 条逐行 human_review 通过（10 条注入中 5 条适当；P036/P047/P048/P054/P056 不适当） | `docs/evidence/release-check.json` / `.md`；`test/unit/release.test.mjs`；D-028/D-210 |
| **真实运行时轨迹 pilot** | 5 个真实 headless 会话；2 条 active 注入（252 tokens seq=12；228 tokens seq=23）、1 条真实 pwsh 工具轨迹、2 条 active 弃权（64 候选，`gap_not_covered`；TRACE-004 带完整候选 id 可重放）；当前选择器仅 TRACE-001 漂移，TRACE-005 在同一 57 候选池上注入同一事实；decision/fact agreement 0.8/0.8，仅表示漂移 | `eval/traces/real-runtime-20261128.json`、`eval/snapshot-traces/*`、`eval/results/selection-real-traces.*`、`test/unit/trace.test.mjs` |
| **Shadow 指标与工具触发回忆** | 新增 `core/observability/shadow.mjs` + `tools/shadow-metrics.mjs`（stimulus 分组、注入/候选两种 OTR、延迟、租金、阶段统计）。改造前旧窗口（12 会话 / 35 决策 / 0.18 天）：8 条 admitted 全为 stimulus=unknown、4 注入、OTR 0.5、answered 8/8、latency 与 candidate OTR=n/a，正好证明必须补日志。改造后真机 1 会话 3 决策：`pwsh` 报错触发 `need_admitted`（stimulus=tool-result、R3、recovery/failure_cause），异步召回 route B 275 条、111ms，step2 决策前就绪；K=0 → 两次 `gap_not_covered` 弃权（64 候选），无注入、无账本；candidate OTR 1/1、injection OTR 0/1、answered 1/1、rent 0 | `core/observability/shadow.mjs`、`tools/shadow-metrics.mjs`、`eval/results/shadow-tool-metrics.json` / `.md`、`eval/review/shadow-metrics.json` / `.md`、`test/unit/shadow-metrics.test.mjs` 4；D-029 |
| **同步召回预算强制** | `reserveSync` 每回合 1 次；超限写 `sync_budget_exhausted`、其它失败写 `sync_recall_failed`；pre-step 对“工具错误已 admitted、尚未同步试过”的 blocking need 走一次有界同步召回 | `core/budget/controller.mjs`、`core/runtime/app.mjs`；`test/integration/app.test.mjs` 新增用例、`test/unit/budget.test.mjs` 2；D-030 |
| **Coverage 三模式对照（真实检索）** | 100 条 v2 任务各发一次真实 `find`（top5、read_content），同一候选池/预算分别跑 inferred 与 strict：2026-11-29 快照各注入 15 次、决策不一致 **0** 条、检索错误 0；tier2 记为 unavailable（未接模型端点，不伪造）；40 条人审包已按 m20994/D-094 重做（完整选中事实正文/来源/证据/条件/revision/lifecycle、8 条候选预览且选中置顶、注入或弃权原因、检索遗漏/选择遗漏独立维度、Tier2 明确未参与），计分只认 human_review；2026-11-30 LYM 旧复核 39/40 对应旧 raw（D-097）；绑定/时效修复后 raw 与 40 条样本重建，P035/P036/P047/P055 变更，门禁输入回到 `pending-review`（D-208）。2026-12-04 LYM 复核 23 条 delta（去掉 5 条 REV-*），与既有 12 条有效答案合并为 **35/30 逐行 human_review**；10 条注入中 5 条适当，P059 为选择遗漏（正确事实进候选池却被必要性门拒绝），P034 高度疑似 Topic 级检索遗漏；GPT 的 external_llm_review 不计入 | `eval/compare-coverage.mjs`、`eval/results/coverage-comparison-raw.json`、`eval/review/coverage-comparison.json`、`eval/review/coverage-disagreements.json`、`test/unit/release.test.mjs`；D-031 |
| **桌面 Shadow 部署（用户批准）** | 桌面 profile 追加单条 `dsh-memory-reflex` 条目（`mode: shadow`、`coverageMode: inferred`、`tier2=false`），原有 17 个条目逐字未改；官方插件仍由 bundle list 加载、未触碰；凭据仅请求时读 `~/.openviking/ovcli.conf`。等价 headless 验证：stub 下 `shadow_decision` 157 token / 事实 `Fc631569c41`、`shadow.jsonl` 有记录、`txn_prepared` 0、无注入账本；指向真实 OpenViking 时 `find` 5 items/3 documents、无 401、无注入，`read` 超 `httpCallsPerNeed` 按 fail-open 记录。修复 `shadow_decision` 只写 decisions 日志、`shadow.logPath` 从不写入的问题（D-036） | `C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml`（备份 `.bak-reflex-20261128`）、`core/runtime/app.mjs`、`test/integration/app.test.mjs`、`docs/evidence/shadow-window-deploy.txt`；D-036 |
| **真实桌面 Shadow 首批观测** | 桌面 profile 被运行中应用加载后 0.02 天（227 次 shadow pre-step、2–5 session）：20 条工具触发 need、0 注入、candidate OTR 0.7、answered 0.8、never available 4、召回 p50/p95 164/374ms、租金 0；暴露并修复 D-038（成功结果含 `error` 伪造 recovery need）、D-040（重复失败重复建 need）与 D-039（窗口漏计正确弃权） | `docs/evidence/shadow-window-desktop-20261128.json`、`shadow-metrics-desktop-20261128.json/.md`、`core/util/text.mjs`、`tools/shadow-window.mjs`、`test/unit/detector.test.mjs`、`test/unit/shadow-window.test.mjs`；D-038/D-039 |
| **Shadow 内 Coverage 三模式对照** | `coverageComparison.enabled` 仅 shadow 可用（其它模式 `ConfigError`）；同一 need/候选/预算分别跑 inferred/strict，tier2 未接端点记 `unavailable`；写 `coverage_comparison` 行，不注入/不迁移 need/不写账本；真机 3 次比较全部弃权、分歧 0（`eval/review/coverage-shadow.json`）；聚合工具 `tools/coverage-shadow.mjs` 输出分歧率与最多 50 条分歧样本 | `core/select/compare-coverage.mjs`、`core/runtime/app.mjs`、`core/config/schema.mjs`、`tools/coverage-shadow.mjs`、`test/unit/compare-coverage.test.mjs`、`test/unit/coverage-shadow.test.mjs`、`test/integration/app.test.mjs`；D-037 |
| **真实工作负载回放** | 32 个历史真实会话（45 条用户消息、467 条工具结果、27 次失败）重放检测器 + 真实 OpenViking top5：75 条 need，注入 3（4.0%）、弃权 72，检索 p50 103ms/p95 141ms、0 错误；工具失败触发的 14 条 recovery need 全部 K=0 弃权；长任务 brief 的 160 字问题截断列为观察风险（未改行为）；对 72 条弃权抽样 36 条把 top5 提到 top14，34 条仍 K=0、2 条翻转，候选 2.46×，默认 maxTopics 保持 5（D-043） | `eval/replay-workload.mjs`、`eval/lib/session-log.mjs`、`eval/results/workload-replay.json/.md`、`test/unit/session-log.test.mjs`、`docs/evidence/workload-replay.txt`；D-041 |
| **GPT 复核后的绑定/时效修复** | 新增 `core/select/binding.mjs`（限定词/原子性/直接绑定/salience）；`bindingValues` 支持中文“相关性阈值最终定为 0.25”、旧值→新值、`timeout/重试`；rank/value/groups 接入。真实覆盖复评仅 4 条变化：P035/P047 改选 embedding 单属性 `F3feeeb9ea8`、P036 改选 900→300 `F66425e094a`、P055 因候选池 421→168 改弃权（检索非确定性）；v2 oracle 恢复 1.00/1.00。P030/P031/P048 原子粒度、P029/P042 Topic 检索遗漏、P059 已知知识仍未解决 | `core/select/binding.mjs`、`core/select/grounding.mjs`、`core/retrieval/rank.mjs`、`test/unit/binding.test.mjs` 7/7、`test/unit/coverage-delta.test.mjs` 2/2；D-099 |
| 测试总数 | 353 tests / 344 pass / 9 skipped（标准套件）；含 live **353 pass / 0 skip / 0 fail** | `docs/evidence/tests-full-20261130ba.txt`、`docs/evidence/tests-full-20261130bb.txt` |

这些增量不放宽任何门禁：G01 补 entry 契约、G03 补官方 0.5.42 契约测试、G07 补 TTL 与迟到结果、G08 补真机父子 Session、G10 补真机 off+历史保留。当前 G01–G10 均有通过证据；19 项能力按产出物口径为 **19/19 full**（反馈的弱标签、离线校准与复核工具均已实现；coverage 已有 LYM 35 条逐行 `human_review`，gate20 已有 20/20 `human_review`，human-review 项转 pass；独立 100 条全量复核仍未完成），0 项未实现。安全隔离的“逻辑/URI 隔离、检索后复核、越界拒读”已完成；服务端身份与 ACL 仍由 OpenViking 负责，插件不冒充。必要性判定的机制已完成，但 20 条外部模型复核显示旧实现仅 1/10 注入事实明确必要；strict 模式在旧机器标签集上把 decision 降到 0.52，证明机器标签高估了必要性。v2 的 1.00 是 **oracle 候选池**上的选择分数，不是端到端：真实 5-topic 检索只把 41 个正例中的 17 个期望事实带回候选池（recall 0.4146），端到端 expected-fact 降至 0.70；grounding 修复后选择器 precision 为 1.00，损失主要在检索层（24/24 top5 miss 都是期望 topic 未进入前五）。同一真实候选池上的 A–F 对照进一步把 B/C/D 的 false injection 定为 54/54/59、task 精确率 0.413/0.413/0.410、token 15,551/43,083/3,254,571，而 E 为 1.00/0/1,539；去掉 K=0 门的 F 退化到 0.413/54，说明门是载荷路径。真实工作负载回放（§2.10）把 32 个历史会话重放给检测器：75 条 need、3 次注入（4.0%）、72 次弃权，工具失败触发的 recovery need 全部 K=0 弃权，检索 p50/p95 103/141ms；这是描述性运行数据，不是准确率。发布检查 `tools/release-check.mjs` 当前输出 **BLOCKED**（唯一 block 是 shadow-window 0.01/14 天且指纹匹配；human-review 已由 gate20 20/20 `human_review` 通过；coverage-quality 已通过；文档、测试、G01–G10、19 能力均通过）；这份阻塞是预期结果，不是脚本失败。外部模型复核显示旧实现仅 1/10 注入明确必要、7/10 不必要，grounding 修复后该子集 20/20 与机器期望一致，但 40 条 curated 场景与 40 条硬负例/控制仍为 assistant 构造或合成控制；v2 的 realTraceTasks=0，另有 5 条真实 runtime trace pilot（1 条真实 pwsh 工具轨迹、2 条真实 active 弃权、2 条 active 注入），但仍无人审轨迹。冻结轨迹回放已补 §12.4 的确定性验证，但 2 周观察窗仍不能由代码替代。生产 active 仍须单独执行发布检查，不由本报告自动放行。

## 2026-11-29 m11422 修复增量

| 项 | 结果 | 证据 |
|---|---|---|
| 四条规则真实接线 | R5 只读工具意图；R4 结果路径也写 execHistory；R11 从可见注入取冲突；R9 从 surface replace 建条件 need；每条都有事件→Need 集成测试 | `test/integration/app.test.mjs` 36；D-046 |
| 成功工具观察 | R13 只在调查型、非 delegated、非重复且有新标识符实体时触发；回放 v9 准入 5 条、全部弃权；复盘为错误 focus（技能名/cwd/文件名），不是正确事实被排除 | `core/need/signals.mjs`；D-045/D-056 |
| 任务框架 | `extractTaskFrame` 取代 160 字唯一依据；delegated/checkpoint 抑制用户 need；18/24 条真实用户消息被抑制 | `core/need/task-frame.mjs`；`test/unit/task-frame.test.mjs` 4；D-044 |
| 实体质量 | Phase 5.9.3 整体保留；动作词/疑问词/参数名过滤；`COM15 打不开怎么办` → [COM15] | `core/facts/parser.mjs`；`test/unit/parser.test.mjs` 6 |
| 补充召回去重 | 证据版本未变时 `no_new_evidence`；同步预算耗尽后每回合只记一次 `sync_turn_suppressed` | app 集成用例；D-047 |
| 跨 need/版本去重 | `id:revision`；同 id 不同 revision 可重选；`claimed` 防同 step 重复；`already_selected` | `test/unit/selection-dedupe.test.mjs` 3；D-048 |
| 修复前后同条件回放 | 24 会话/3,511 事件：need 56→29，注入 0→1（52 tokens），R5 18/R13 5；重复 rule+question 35→8 | `eval/results/workload-replay-pre-repair-6be7933.json`、`workload-replay-v9.json`；§2.11；D-050 |
| Tier2 真实模型隔离评估 | qwen3.5:4b：20 任务 coverage 0.90（tp8/tn10/fp0/fn2）、gap 0.95；50 任务实评 44 条 coverage 0.6364（tp13/tn15/fp4/fn12）、gap 0.9773；p95 5,394/8,613ms，超生产 cap 1,500ms；仅离线，不参与选择 | `eval/results/tier2-real-20261130-{20,50}.json`；D-049/D-096 |
| 独立标注模板 | 从 v9 的 29 准入 + 527 silent 分层抽 59 行；隐藏检测器决策、候选、gate、事实；`labelSource=unannotated` | `eval/annotation/real-workload-20261129.json`、`eval/annotation/README.md` |
| 认知上下文审计 | 12 字段此前只写日志；现在只有 taskFrame 进入 question/entities/工具问题，其余字段仍审计；不声称能预测 nextDecision | D-051 |
| CASE-C 限制类问题 | “已知限制/职责边界”归 condition；限制事实须同子句含实体+限制标记；关闭 parameter→version 的 RELATED 回退；新增 2 条 grounding 回归 | `core/select/grounding.mjs`、`core/need/detector.mjs`；D-053 |

**仍未证明**：必要性、漏召回、Task Success、真实决策收益都需要 59 行人工标注与模型执行；回放是 current-memory counterfactual，不是时间正确的历史验证；Tier2 的 0.90/0.6364 都不是 gold，且延迟不适合同步路径，生产 `tier2.enabled=false` 不变。

## 判定规则

G01/G02/G03/G05/G10 任一未通过 → 阻塞 active；其余失败只允许声明的降级模式并记录。
当前：G01–G10 全部通过。**生产 active 仍需发布检查**；本轮真机 active 仅用于隔离探针。

## 运行时修正

事件 payload、session/event 形状、pre-step 消息语义等实测修正见 `IMPLEMENTATION-DECISIONS.md` **D-009**；实现以 D-009 为准。
## 2026-11-29 Recall 核心增量

| 项 | 结果 | 证据 |
|---|---|---|
| DecisionFrame 进入价值函数 | `decisionUtility` 从 3% tie-breaker 提升为 `0.85+0.15×utility`，只乘价值 B；K=0/grounding/依赖/预算仍在前；无 frame 时行为不变 | `core/select/value.mjs`；`test/unit/value.test.mjs` 2；D-054 |
| 事实级排序 | 先全局排序再截 64；每 topic 先排序再取 60；related-gap +0.06、hard-gate grounded +0.12；依赖闭包仍可越种子补全 | `core/retrieval/rank.mjs`；`test/unit/rank.test.mjs` 5；D-055 |
| R13 锚定任务目标 | gap 从 decision frame objective 推断，focus 优先 frame 实体；成功观察问句不再硬编码“反例” | `core/need/detector.mjs`、`core/need/task-frame.mjs`；D-056 |
| F064 复核 | 会话 `21e6abe9…` step1：5 topic/234 事实/191 候选；F064 排序 top64 第 3，全池与 top64 都注入，52 tokens；当时不在上下文，但必要性未证明 | `eval/audit-cases.mjs`、`eval/results/case-audit.json`（4053822e…）；D-057 |
| 5 个 R13 案例 | 5/5 是错误 Need（focus 为技能名/cwd/源文件名，gap 被“反例”模板固定），不是 topic/64/grounding/版本排除；修复后同会话只重建 1 条 R13 并因 entity_mismatch 弃权 | `docs/evidence/recall-core-20261129.md`；D-056 |
| 五层召回 | Topic 0.4390、Fact@64 0.4390、Selection 0.2927、End-to-end 0.2927、Dependency 1.00（20/20）；全候选/排序 top64/到达 top64 注入 20/20/4，ranked64 false 0 | `eval/diagnose-recall-layers.mjs`、`eval/results/recall-layers.json`（1a2e0f35…）；D-058 |
| 真实案例回归 | S03/S08 接受 F051；CASE-C 拒绝版本事实 F021；CASE-B 拒绝旧语义 F143 | `test/unit/real-cases.test.mjs` 4/4 |
| 同 24 会话机制消融 | 同一 3,511 事件：A 29/0、B 29/1（52 tokens）、C 28/0、D 28/0、F 28/1；F−Frame 29/1、F−Rank 28/0、F−Provisional 28/1。排序是唯一把 F064 带回 top64 的机制；frame 把 R13 5→1；Provisional 0 命中；Tier2 未运行 | `eval/results/replay-arms.json`、`eval/results/workload-replay-v9arm*.json`；D-059 |
| Tier2 三任务隔离 pilot | qwen3.5:4b，5 任务：decisionUnderstanding 产出 4/5、needRefinement gap/focus 各 1/5、factSet accuracy 0.40（tp0/tn2/fp0/fn3）、选中期望事实 0.20；p50 4,707ms/p95 8,366ms。不能承担选择裁决，生产 `tier2.enabled=false` 不变；3 个 FN 不得归因为标签错误 | `eval/tier2-three-tasks.mjs`、`eval/results/tier2-three-tasks-20261129.json`（a349412c…）；D-060 |
| 当前代码真实 Shadow：引述问句假阳性 | 修复前 session `session-a699e980…` step2 决定注入 228 tokens 的 F001（只引述问题）；修复 `stripQuotedSpans` 后 session `session-37c699ae…` step2/3 `gap_not_covered` 弃权，同一事实 grounded 1→0 | `docs/evidence/shadow-quote-echo-pre-fix.jsonl`、`shadow-quote-echo-post-fix.jsonl`、`core/select/grounding.mjs`、`test/unit/grounding.test.mjs` 25；D-061 |
| 工具触发恢复与决策键 | 真机失败工具触发 R3 recovery/failure_cause blocking need，23 候选全部 grounded=0 后弃权；修复 `decisionKey` 只哈希 task/epoch/objective/pending，Need.decisionId 与当前 frame 一致 | `docs/evidence/shadow-tool-key-pre-fix.jsonl`、`shadow-tool-key-post-fix.jsonl`、`core/need/decision-frame.mjs`、`test/unit/decision-frame.test.mjs` 4、`test/integration/app.test.mjs`；D-062 |

## 2026-11-29 m14964 Fact API 双路召回（隔离验证）

| 项 | 结果 | 证据 |
|---|---|---|
| Fact API 只读客户端 | scope/freshness/identity 复核；401/403/超时/非 JSON 不伪造成功；默认 `retrieval.factApi.enabled=false`；baseUrl 非 loopback 需显式 `allowRemote` | `core/retrieval/fact-api.mjs`、`test/unit/fact-api.test.mjs` 12/12；D-069 |
| 双路候选融合 | 同步路径 Topic 后合并；异步路径 `extraSources` 与 Topic 并行，`onReady` 合并后统一 `mergeRanked`；Fact API 失败只降级 | `core/runtime/app.mjs`、`core/runtime/recall.mjs`、`test/integration/fact-api-app.test.mjs` 3/3 |
| 隔离 Fact API 契约 | 127.0.0.1:1940，9566 facts/338 topics，只读；health、带 key、401、topic_prefix scope 隔离、真实 generation pin 6/6 | `test/integration/fact-api-live.test.mjs`（FACT_API_LIVE=1） |
| 真机双路 Shadow 对照 | 同问题「recallMaxTokens 最多可以设多少？」：Topic-only 三步弃权且期望事实不在 64 候选；Topic+Fact API 在 step2 Shadow 决定注入 `F54971e3e0d`（234 tokens），无真实注入/账本 | `docs/evidence/G11-fact-api-shadow-decisions.jsonl`（EDF1FD74…）、`G11-topic-only-shadow-decisions.jsonl`（0F36B3DE…） |
| Generation 门禁 | `expectedGeneration` pin `registry.generated_at`；未 validated/非只读/不匹配都拒绝并降级 Topic；health 按 TTL 缓存 | `core/retrieval/fact-api.mjs`、`test/unit/fact-api.test.mjs` 12/12、`test/integration/fact-api-live.test.mjs` 6/6 |
| 新 Registry 1941 | 10,144 facts/367 topics；pin 后 `fact_api_query` 40/65，异步 435 facts/285ms，step2 Shadow 选中 `F54971e3e0d`；错误 generation 降级且 extraFacts=0 | `docs/evidence/FACT-API-1941.txt`、`G12-*.jsonl`、`probe/reflex-fact-api-1941-shadow.patch.yml`；D-072 |
| 异步召回 Generation 在线切换 | 修复前异步 `onReady` 不检查 generation；修复后合并前清旧 fact-api facts/候选并丢弃不匹配 extraFacts。隔离切换 9,566/338 旧 → 10,144/367 新：removedFacts=40、dropped=40，step2 只用新 generation 候选，headless exit 0 | `core/runtime/app.mjs`、`test/integration/fact-api-app.test.mjs` 5/5（含异步失效用例）、`docs/evidence/FACT-API-GENERATION-ASYNC-SWITCH-20261129.txt`、`probe/reflex-fact-api-switch-async.patch.yml`；D-086 |
| 工具触发正向召回 | 修复工具失败 focus：`Write-Error` 错误类名改为设备 `COM15`；修复前 abstain/gap_not_covered；修复后 active 注入 F006，seq=25、157 tokens、ledger 1；step3 重复失败 `already_injected` | `docs/evidence/G14-tool-triggered-positive.txt`、`G14-*.jsonl`；D-077 |

**仍未证明**：这只是隔离环境单例候选补回；Fact API 不是生产服务、未切换 1939 live registry，也没有 100 任务收益、延迟分布或 Task Success。Generation 门禁与异步失效已在隔离 Registry + 本地 switch proxy 上验证；不是生产 recall_proxy/生产 pointer 的真实热切换，也未证明切换后的内容正确。Topic-only 路径完整保留，生产 Active 仍 blocked。

## 2026-11-29 m14964 Reflex→Memory Ops 只读反馈（隔离验证）

| 项 | 结果 | 证据 |
|---|---|---|
| 反馈事件 | reflex-feedback-v1：cited/applied/verified/corrected/contradicted/ignored/unknown；含事实身份/版本/条件、任务/决策/Need、注入 seq/租金；policy 只读 | core/feedback/handoff.mjs、core/config/schema.mjs、test/unit/feedback-handoff.test.mjs 5/5；D-081 |
| 运行时接线 | 只在真实注入落盘后写 unknown；assistant/tool 输出写 cited/applied；超龄写 ignored；冲突写 contradicted；handoff 默认关闭 | core/runtime/app.mjs、test/integration/app.test.mjs |
| 只读审计 | memory_ops/feedback_audit.py 校验 schema/identity/policy/session；输出 by_signal/by_session/by_fact/review_queue；固定 registry_mutation=false、deletion_recommendations=[]、citation_count_is_not_correctness=true | memory_ops/feedback_audit.py、memory_ops/tests/test_feedback_audit.py 5/5 |
| 真机机制 | session session-c2ef5643-...：注入 seq=14 / 295 tokens / native F024；反馈 unknown→cited；审计 events=2、invalid=0、review_queue=0 | docs/evidence/FEEDBACK-HANDOFF-20261129.txt、G15 文件 |

**仍未证明**：mock LLM、单 prompt、单会话；不是 Task Success。自动信号只有 unknown/cited/applied/ignored/contradicted，verified/corrected 无可靠自动来源；handoff 默认关闭，生产 Active 仍 blocked。

## 2026-11-29 m14964 多项目 Scope 与统一 Registry（隔离验证）

| 项 | 结果 | 证据 |
|---|---|---|
| 多项目 Scope | 默认 single；multi-project 需 `allowCrossProject` + 白名单 + 任务依据词；每 need 最多 1–3 个额外 scope；未知项目不扩全库 | `core/security/scope-policy.mjs`、`test/unit/scope-policy.test.mjs` 8/8（含 ASCII 边界与 8 条上限）、`test/integration/app.test.mjs` 1 条；D-070 |
| 8 项目真实矩阵 | 生产 topics 下 8 个项目各一次只读 find：11–243 facts/项目，outOfScope 0，errors 0；跨项目问题解析 2 scope（125/62 facts）；sibling 前缀、未知项目、跨 space、路径穿越均未扩全库 | `eval/run-multi-project-matrix.mjs`、`eval/results/multi-project-matrix.json`（SHA256 626858f0…） |
| 真机双 scope 检索 | 问题同时解析 openviking + 6tisch-parallel-join；分别召回 176 / 62 facts，outOfScope 0，errors 0；不注入、不记账 | `eval/run-multi-project-probe.mjs`、`eval/results/multi-project-scope.json` |
| 统一 Registry | 生产 topics 全量重建 367 topics / 10,144 facts；内容 md 367/367；`fact_api --check validated=true`；live 1939 未切换 | `docs/UNIFIED_FACT_REGISTRY_REPORT.md` |
| 原子发布/回滚 | 不可变 generation + `CURRENT.json` 原子指针 + HISTORY；旧/新两个真实 Registry 发布、回滚、前滚；Fact API `--registry-root` 每次解析到对应 generation；隔离 1942 演练后停止 | `memory_ops/registry_publish.py`、`test_registry_publish.py` 6/6、`docs/evidence/REGISTRY-PUBLICATION-20261129.txt`；D-083 |
| 服务生命周期 | 3 服务 healthy、依赖顺序、端口 owner 已实测；stop 增加 PID 复用防护；未安装任务/supervisor，Windows Service 不可行 | `docs/SERVICE_LIFECYCLE_REPORT.md` |

**仍未证明**：跨项目授权语义、多 scope 延迟预算、Reflex 自动感知发布事件、历史身份映射、服务持久化（开机自启）与生产切换授权。


## KSC 1.0 适配与 Knowledge Validity Gate（2026-11-30，m23354）

| 能力 | 状态 | 证据 |
|---|---|---|
| KSC 1.0 客户端投影/校验 | Implemented / Tested / Isolated-Validated | `core/ksc/contract.mjs`、`test/unit/ksc-contract.test.mjs` 5/5、`docs/KSC_CLIENT_ADAPTER.md` |
| Knowledge Validity Gate | Implemented / Tested / Shadow-Observed | `core/select/validity.mjs`、`test/unit/validity.test.mjs` 10/10、真机 Shadow `session-e5182844...`、`docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md` |
| Fact API v1 KSC/语义投影 | Isolated live | 1945 10,429 facts / 381 topics；`FACT-API-KSC-20261130.json`；`fact-api-ksc-live.test.mjs` 2/2 |
| Fact API v2（KSC 1.0）客户端 | Implemented / Tested / Isolated-Validated | 1943 `fact-api-v2`；11,148 assertions / 367 topics / 2,002 keys / 521 relations / 681 risks；默认 `apiVersion=v2`；`fact-api-v2.test.mjs` 11/11、`fact-api-v2-live.test.mjs` 7/7、fixture 5/5；真机 Shadow `session-302255ea…` 由 v2 断言 `asrt-3be237853d0e0d3e1808` 补回 Topic Top-1 之外的 `context-notes.md` 事实，173 tokens，conditional；`KSC-V2-REAL-DSH-20261130.json` |
| 内联正文与来源版本分域 | Implemented / Tested / Shadow-Observed | `find(read_content:true)` 内联解析消除 2/5 read 预算失败；`topic|uri` / `fact-api|uri` 分域 revision，避免误杀新 topic；`router-inline.test.mjs` 3/3、`validity.test.mjs` 11/11 |
| 事实基础设施移交 | 文档完成，代码保留 | `docs/REFLEX_FACT_INFRA_HANDOVER.md`；未升级为生产 Registry |
| Memory Ops 依赖清单 | Partial | `docs/MEMORY_OPS_DEPENDENCIES.md`；KSC 代码隔离可用但状态 IN_PROGRESS；生产部署/反馈写回未交付 |

**边界**：v2 已通过 1943 真实 HTTP 消费 Memory Ops KSC 隔离快照，并有一次 v2 独有补回；但 Memory Ops KSC 仍 IN_PROGRESS，不是正式生产交付；v2 词项检索对中文配置问句仍为 0，无生产 lifecycle/跨 Topic 取代样本，`corpus_completeness=partial`；生产 Active/Tier2 保持关闭。

## 上下文知识八态（2026-12-01）

| 能力 | 状态 | 证据 |
|---|---|---|
| 完全未知 / 完全已知 | Implemented / Tested / Shadow-Observed | awareness 单测；真机 semantic-equivalent 会话 |
| 语义等价 | Implemented / Tested / Real-Active | `session-a5094ec0...`；fully_known、相似度 0.923、无重复注入；D-114 |
| 部分已知 / 缺条件 | Implemented / Tested / Real-Active | `session-54057944...`、`session-d046f10f...`；D-113 |
| 冲突 / 旧版本 | Implemented / Tested / Real-Active | 冲突标注注入与旧版本双向处理；D-111/D-112 |
| 压缩后丢失 visibility_unknown | Implemented / Tested / Real-Active | 修复表面恢复重复把已压缩注入当已知；`session-88f2f2eb...` turn 6 step 2 分类 visibility_unknown，注入 seq 111/180 tokens；D-115 |
| 官方 Auto Recall 已提供 | Implemented / Tested / Real-Active | 官方 seq 13 与 Reflex 候选同键去重；G13；D-076 |

边界：八态的真实 active 证据分别来自隔离 stub + mock LLM 的受控会话，不是生产语料上的独立八态数据集；compaction 的摘要由 mock 生成，且 follow-up 提问由本轮调查发起；不证明真实摘要器、真实模型或任务收益。


## 工具失败后的阻塞需求调度（2026-12-01）

| 能力 | 状态 | 证据 |
|---|---|---|
| 阻塞工具需求不被其他需求候选抑制 | Implemented / Tested | `core/runtime/app.mjs` 删除全局 `anyCandidates` 门；app 集成 48/48；真实首跑暴露缺陷，修复后 `session-0c11b2cf` 异步先到 |

边界：同步分支尚无真机慢后端样本；真机复跑因异步先到未触发同步路径；不构成 Task Success 证据。


## 理想事实 vs 真实 KSC v2 后端（2026-12-01）

| 能力 | 状态 | 证据 |
|---|---|---|
| 理想冻结事实上的 Reflex 选择 | Tested / Isolated | 41/41 注入且命中；既有 E1–E7 报告 |
| KSC 精确解析上的资格与选择 | Tested / Isolated | 37/41 可解析、35/37 命中；4 个 404、2 个 hypothesis 拒绝 |
| KSC 真实检索 | Tested / Isolated（negative） | top64 1/41 命中；40 个后端漏召回、0 个 Reflex 选择漏召回 |
| 目的化知识资格 | Tested | 32/32 矩阵；修复局部 `eligibilityStatus` 投影缺陷 |

边界：真实 KSC 检索仍是词项检索、corpus partial；精确解析是 oracle 身份路径；标签 assistant_curated，不是人审或 Task Success；生产 factApi 未切换。

## 知识演进四类语义（2026-12-02）

| 能力 | 状态 | 证据 |
|---|---|---|
| 失效 / 整合 / 证据升级 / 未决冲突的分类 | Implemented / Tested / Isolated | `core/select/evolution.mjs`；受控矩阵 14/14 |
| 不信任未提交关系提案 | Implemented / Tested | 真实快照 944 条关系全 proposed、0 committed；朴素策略会多删 73 条 |
| 真实后端未回归 | Tested / Isolated | top64 候选 23/41、注入 18/41、误注入 0/59，与 D-144 逐项相同 |

边界：Memory Ops 关系裁决仍未独立验收；等价判断不覆盖跨语言改写；真实快照的 78 条 superseded 只有标记型证据且替代未解析；不是 Task Success，生产 Active/Tier2/factApi 未切换。
