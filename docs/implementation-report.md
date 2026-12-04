# Implementation Report

> 基线：`dsh-memory-reflex-dev-doc-v3.1.md`（SHA256 `c49dbee7…ca2e`）。状态以代码、测试与真机日志为准。
> **历史检查点（2026-11-30）**。当前状态（2026-12-04）：coverage-quality 已以 35/30 逐行 human_review 通过；release-check 只剩 shadow-window（0.01/14 天，当前指纹匹配）与 human-review（独立 100 条仍 0）两项 block；测试 605（标准 587 pass + 18 skipped，full live 605/605）。下文所有“当前”均指 2026-11-30。
>
> 本报告记录 2026-11-30 检查点：核心链路可运行；19 项能力机制全部实现；m11422 的运行时接线、任务框架、实体质量、补充召回去重、跨 need/版本去重与 Tier2 隔离评估已落地；GPT 复核驱动的实体属性绑定/时效优先修复已落地（D-099）；20 条复核为 external_llm_review（非人审，D-027），100 条复核包与 59 行真实工作负载标注模板待人工填写；发布检查仍 block shadow-window、human-review 与 coverage-quality（raw 重建后 4 条变更样本待增量复核）。

## 模块状态

| 模块组 | 状态 | 实现位置 | 测试/证据 |
|---|---|---|---|
| 运行时装配与事件 | **已实现** | `index.mjs`、`core/runtime/app.mjs` | 8 事件探针 `G01-G02-events.jsonl`；app 集成 37 用例 |
| 感知与刺激检测 | **已实现** | `core/need/detector.mjs`、`core/need/model.mjs`、`core/need/task-frame.mjs`、`core/need/signals.mjs` | `detector.test.mjs`、`task-frame.test.mjs` 4、`signals.test.mjs` 3；R5/R4/R11/R13/R9 事件→Need 集成用例；R13 的 generic binding（`serial_port=COM15`）取标识符值作 focus，`need.successObservationBlocking` 可让成功观察在模型请求前同步召回 |
| 认知状态与 Need | **已实现** | `core/need/context.mjs`、`core/need/detector.mjs`、`core/need/model.mjs`、`core/need/query.mjs` | 12 字段 CognitiveContext 投影、每步审计、快照恢复；五类 Need、去抖、maxOpen、R1–R12；`context.test.mjs` 4 |
| 检索适配器 A/B/C/D | **已实现（C 需显式授权）** | `core/retrieval/client.mjs`、`router.mjs` | live 4/4；项目限定 find+read；`retrieval.route='global'` + `allowGlobalOverfetch=true` 才走 C，且与 `isolation.strict` 冲突时 ConfigError；默认 D 弃权 |
| 事实解析/抽取/验证 | **已实现** | `core/facts/{identity,parser,verify,extract}.mjs` | parser 4、verify 6、extract 2；真实 104 事实解析 |
| 关联图 | **已实现（受控扩展）** | `core/graph/index.mjs`、`core/runtime/app.mjs` `expandGraphCandidates` | 解析依赖/版本/例外/矛盾、跨文档 nativeIndex；每需求 1 跳、最多 4 条新事实、只走允许边型；app 集成用例 |
| 选择流水线（必要性硬门） | **已实现（默认 inferred；strict/Tier2 可选）** | `core/select/{necessity,grounding,binding,dependency,applicability,conflict,value,pack,pipeline,semantic}.mjs`、`core/runtime/app.mjs#assessSemantics` | necessity 8、grounding 21、binding 7、dependency 4、app 集成；K=0 → Abstain；entity+scope+同子句属性/缺口硬门，否定句与显式命名属性不能绕过，Tier2 不能绕过 entity/scope；binding 负责实体限定词、原子性、直接绑定与 salience，不改阈值；strict 用同子句答案形状；D-019/D-021/D-022/D-025/D-099 |
| DecisionFrame | **已实现（参与算法）** | `core/need/decision-frame.mjs`、`core/need/detector.mjs`、`core/select/value.mjs`、`core/select/pipeline.mjs` | 目标/观察/pendingDecision/已知/缺失/实体/状态；参与 Need 的 decisionId、查询、排序 decision 分量、knownKnowledge、价值 15%；无 frame 时退化为旧行为；`decision-frame.test.mjs` 3、`value.test.mjs` 2、app 集成用例 |
| 事实级排序 | **已实现（规则分，含消融开关）** | `core/retrieval/rank.mjs`、`core/runtime/app.mjs` | 实体/属性/gap/词面/决策/证据/版本/条件 + related-gap + grounded；每 topic 先排序再取 60，全局排序后截 64；依赖闭包越种子补全；`retrieval.factRanking=false` 复现到达顺序；`rank.test.mjs` 6；D-055/D-059 |
| 机制消融回放 | **已实现（24 会话）** | `eval/replay-workload.mjs`、`eval/compare-replay-arms.mjs` | 固定 24 个 v9 session；A/B/C/D/F 与 F−Frame/F−Rank/F−Provisional 同条件；排序是唯一把 F064 带回 top64 的机制，frame 把 R13 5→1，Provisional 0 命中，Tier2 未运行；D-059 |
| Tier2 三任务评估 | **已实现（隔离 pilot，生产关闭）** | `eval/tier2-three-tasks.mjs`、`core/select/semantic.mjs` | qwen3.5:4b 5 任务：decisionUnderstanding 4/5、needRefinement gap/focus 各 1/5、factSet accuracy 0.40、选中期望 0.20、p95 8.4s；结论为不能承担选择裁决；`tier2.enabled=false` 不变；D-060 |
| Tier2 本地 20/50 任务 pilot | **已实现（隔离 pilot，生产关闭）** | `eval/tier2-real-eval.mjs`、`core/select/semantic.mjs` | qwen3.5:4b：20 任务 coverage 0.90、gap 0.95、p50/p95 3.7/5.4s；50 任务实评 44 条 coverage 0.6364、gap 0.9773、p50/p95 5.0/8.6s；6 条负例缺 sourceFact skipped；分母已修正；Tier2 不参与选择/coverage 对照，`tier2.enabled=false` 不变；D-096 |
| 引述问句防护 | **已修复（真机 Shadow 驱动）** | `core/select/grounding.mjs` | `stripQuotedSpans` 在 limitation 支持判断前剥离引述；只引述问题的 F001 由注入转为弃权；grounding 25 用例；D-061 |
| 工具触发与决策键 | **已修复（真机 Shadow 驱动）** | `core/need/decision-frame.mjs`、`core/need/subject.mjs`、`core/runtime/app.mjs` | 失败工具触发 R3 need；decisionKey 去掉 required/missing，Need.decisionId 与 frame 一致；错误类名（Write-Error/TypeError）与工具信封词（code/run/tool/eval 等）不再当 focus，改用 COM15/echo.get 等具体主体；隔离真机修复后注入 F006 seq=25/157 tokens；`decision-frame.test.mjs` 4、`tool-focus.test.mjs` 4、app 集成；D-062、D-077、D-128 |
| 数据集与审计 | **已实现（v2 锚定集）** | `eval/build-verified-dataset.mjs`、`eval/curated-v2.json`、`tools/audit-dataset.mjs` | 100 任务 = 20 external_llm_review + 40 curated + 20 硬负例 + 20 控制；审计 0 failures；结果见 `eval/results/dataset-audit-v2.*`、`selection-v2-*` |
| 端到端检索评测 | **已实现（真实只读）** | `eval/run-retrieval-eval.mjs` | 100 条 v2 问题逐条真实 `find` + `read_content`；候选池不回填 expected fact；top3/5/8/14 对照见 `eval/results/selection-v2-retrieval-top*`；5-topic retrieval recall 0.4146、expected-fact 0.70、precision 1.00 |
| 真实检索 A–F/G/H 消融 | **已实现（诊断）** | `eval/run-retrieval-arms.mjs` | 同一真实 top5 候选池；E 17 任务/18 事实、task 精确率 1.00、false 0、1,539 token；B/C/D false 54/54/59、15,551/43,083/3,254,571 token；F 去 K=0 门退化到 0.413/54；G seed4 expected 0.75、fact 精确率 0.5517、2,225 token；结果 `eval/results/arms-retrieval-top5.*` |
| 预算与租金 | **已实现（基础）** | `core/budget/controller.mjs`、`core/config/limits.mjs` | budget 7、contract 1；硬上限与 §4.4 对齐；`reserveSync` 落实“同步后端调用每回合 ≤1 次”，超限写 `sync_budget_exhausted`（D-030） |
| 注入事务与账本 | **已实现** | `core/inject/{transaction,ledger,controller,format}.mjs` | transaction 2、format 2、app 集成；三阶段 prepared→submitted→persisted |
| 工作记忆与压缩恢复 | **已实现** | `core/state/working-memory.mjs`、`core/runtime/app.mjs` `recoverAfterCompaction` | Need/Task 状态机、容量淘汰、replace 标记；§11.3 实体命中后仅补条件/证据（真机 seq=30，160 tokens，`G05-compaction-recovery.txt`） |
| 反馈与离线自适应 | **已实现（离线）** | `core/feedback/signals.mjs`、`core/policy/policy.mjs`、`eval/calibrate-policy.mjs` | 弱标签 1.0/0.7/0.5/0.3/-0.2；486 组网格、60/20/20 三分、只在验证集选型；产出 `eval/policy-v1.json`；标签仍为机器生成 |
| 状态所有权与持久化 | **已实现（快照）** | `core/state/persistence.mjs`、`InjectionLedger.hydrate` | persisted 后原子快照；同 session 新进程 `state_restored`，旧注入/账本恢复；`G10-persistence-restart.txt`。未做 SIGKILL 时点注入事务重放 |
| 安全与隔离 | **已实现（服务端 ACL 除外）** | `core/security/scope.mjs`、`core/retrieval/router.mjs`、`core/log/redact.mjs` | scope 4、security 3、redact 3；发现阶段过滤越界项、readTopic 越界拒读、global 显式授权且再过滤；子 Agent 默认禁用（见下一行）。服务端身份/ACL 不在插件内 |
| 多 Agent | **已实现** | `core/runtime/app.mjs` `childSessionInfo`、`multiAgent.childMode` | 子 Session 按 `origin:subagent`/`delegationDepth` 识别，默认 disabled；显式 inherit 才继承；真机 subagent 已验证（`G08-child-isolation.txt`） |
| Shadow | **已实现（含冻结轨迹回放）** | app shadow 分支、`shadowInjections`、`core/runtime/replay.mjs`、`tools/shadow-window.mjs` | app 集成 + 真机 shadow：只写决策，无真实账本/注入；同一冻结轨迹分别回放 shadow 与 active，比较每步 `pre_step_decision`，3/3 一致；观察窗统计 4 次决策 / 0.18 天；`test/contract/replay.test.mjs` 2、`test/unit/shadow-window.test.mjs` 2 |
| 可观测与审计 | **已实现（基础）** | `core/log/jsonl.mjs`、`core/observability/metrics.mjs`、`core/observability/shadow.mjs`、`core/runtime/app.mjs` | decisions/failures/injection-ledger/feedback；OTR/abstain/feedback 聚合 CLI；G06 真机读取 `assistant/message.data.usage` 并累计，估算与 provider 差值入审计 |
| Shadow 质量指标 | **已实现（真机首次）** | `core/observability/shadow.mjs`、`tools/shadow-metrics.mjs`、日志补 `need_admitted.stimulus/tool`、`tool_result_observed`、`async_recall_ready` | 按刺激源分组、注入 OTR 与 candidate OTR、延迟 p50/p95、租金估计、阶段分布；真机工具触发会话 candidate OTR 1/1、answered 1/1；`test/unit/shadow-metrics.test.mjs` 3；D-029 |
| 覆盖三模式对照 | **已实现（待增量人工复核）** | `eval/compare-coverage.mjs`、`eval/build-coverage-delta.mjs`、`eval/merge-coverage-answers.mjs` | 100 条真实 top5 候选池：2026-11-30 快照 inferred/strict 各 14 注入、0 分歧、0 检索错误；tier2 unavailable；40 条人审包已按 m20994/D-094 重做；绑定/时效修复后 4 条样本变更（P035/P036/P047/P055），旧 human 答案对应旧 raw，门禁回到 `pending-review`，并校验 `rawSha256`；delta 复核后再合并计分；D-031/D-094/D-099 |
| 官方插件共存 | **已实现（真机共跑，stub 服务端）** | `probe/coexist.patch.yml`、`probe/ov-stub.mjs`、`test/contract/official-compat.test.mjs` | 官方 0.5.42 与 Reflex 同一 headless 会话同时运行：官方 `/api/v1/sessions` + 5 次 capture + commit，Reflex 注入 seq=28；官方 capture 未包含任一方合成消息（`seq 13`、`seq 28`）。stub 隔离生产记忆；`docs/evidence/G03-coexistence.txt`；D-033 |
| Shadow 检测器与窗口修复 | **已实现（真机驱动）** | `core/util/text.mjs`、`core/runtime/app.mjs`、`tools/shadow-window.mjs` | 失败判定锚定行首（D-038）；窗口统计 shadow-mode pre-step（D-039）；真机 227 次决策显示为 0.02 天而不是 0 |
| Shadow 内覆盖对照 | **已实现（真机 0 分歧）** | `core/select/compare-coverage.mjs`、`tools/coverage-shadow.mjs`、`core/runtime/app.mjs` | 仅 shadow；同一候选池跑 inferred/strict，tier2 未接端点记 unavailable；日志 `coverage_comparison`（disagree/decision/facts/tokens），不注入不写账本；真机 3 次比较、0 分歧；D-037 |
| 桌面 profile 部署（shadow） | **已部署（仅 shadow）** | `C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml`、`core/runtime/app.mjs` | 用户批准；追加单条 insert，原有 17 条未改，官方插件与 OpenViking 未触碰；`mode: shadow`、`coverageMode: inferred`、`tier2: false`、凭据读 `~/.openviking/ovcli.conf`；等价 headless 验证无注入/无账本、真实检索无 401；修复 `shadow.logPath` 从不写入（D-036） |
| 真实工作负载回放 | **已实现（描述性）** | `eval/replay-workload.mjs`、`eval/lib/session-log.mjs` | 32 个历史真实会话、45 条用户消息、467 条工具结果：75 条 need、3 次注入（4.0%）、72 次弃权，检索 p50/p95 103/141ms；无标签、无注入、need 级口径；长 brief 的 160 字问题截断列为观察风险（D-041） |
| Fact API 双路召回 | **已实现（隔离环境验证，生产关闭）** | `core/retrieval/fact-api.mjs`、`core/runtime/app.mjs`、`core/runtime/recall.mjs` | 只读 Fact API 可选增强；v2 默认，scope/snapshot/generation 复核后与 Topic 候选 `mergeRanked`；失败只降级，401/403 不绕过；真机 Shadow `session-302255ea…` 由 v2 断言 `asrt-3be237853d0e0d3e1808` 补回 Topic Top-1 之外事实，173 tokens，conditional；D-069/D-102/D-104 |
| 多项目 Scope | **已实现（可选，默认 single）** | `core/security/scope-policy.mjs`、`core/retrieval/router.mjs`、`core/runtime/app.mjs`、`core/select/grounding.mjs` | 白名单 + 任务依据词 + 每 need cap；逐 scope 检索与 `effective_scopes` 审计；未知项目不扩全库；6 单测 + 1 集成 + 真机 2 scope 探针（176/62 facts，越界 0） |
| Fact API 双路召回 | **已实现（隔离环境验证，生产关闭）** | `core/retrieval/fact-api.mjs`、`core/runtime/app.mjs`、`core/runtime/recall.mjs` | 只读 Fact API 可选增强；scope/freshness/identity 复核后与 Topic 候选一起 `mergeRanked`；失败只降级；401/403 不绕过；真机 Shadow 补回 `F54971e3e0d`；D-069 |
| 服务生命周期 | **已核验（部分持久化）** | `D:/OpenVikingData/service_manager/ov-services.ps1` | 3 服务健康/依赖顺序/端口身份/事件；stop 路径新增 PID 复用防护；任务未安装、supervisor 未运行；见 `SERVICE_LIFECYCLE_REPORT.md` |
| 发布检查 | **已实现（BLOCKED）** | `tools/release-check.mjs`、`test/unit/release.test.mjs` | 校验文档哈希、测试计数、G01–G10、19 能力、Shadow ≥14 天、human_review 标签、覆盖判定质量（coverage-quality）；当前 3 项 block（shadow-window / human-review / coverage-quality），不代替人工裁决 |
| 联合栈状态检查 | **已实现（只读，真机通过）** | `tools/stack-status.mjs` | 校验 publisher 的 CURRENT/PUBLICATION 与逐文件 SHA256、Fact API pointer/counts/validated/read_only、proxy health/upstream、OpenViking health、worker state/backlog/staleness；generation mismatch 默认 warning，`--require-generation-match` 才失败；`test/unit/stack-status.test.mjs` 6/6；真机 publisher 10,144/367、proxy 仍 9,409/332 的“未切换”warning；D-084 |

## 核心链路

```text
agent/created        init state, audit dir
tools/pre-execute    predictive stimulus（不阻塞）
tools/result         observation -> Need / candidate
tools/post-execute   async prefetch（不注入）
agent/pre-step       唯一注入裁决点
                     Need -> sync/async recall -> K gate -> select -> budget
                     -> transaction prepared -> decision.messages
session/event        persisted -> ledger commit；replace -> epoch++
turn-stopping        反馈观测
agent/disposed       取消任务、释放预留
```

## 构建与测试

```bash
cd D:/OpenVikingData/dsh-memory-reflex
$env:OPENVIKING_LIVE="1"; node --test test/     # 353 tests, 353 pass, 0 skipped (live included)
node eval/replay-workload.mjs                  # current-memory counterfactual, v9
node eval/annotation/build-annotation-set.mjs  # 59 行未标注模板
node test/contract/replay.mjs test/fixtures/turns/basic.json
node tools/shadow-window.mjs D:/OpenVikingData/_work/reflex-shadow-window/audit --out eval/review/shadow-window.json
```

证据：`docs/evidence/tests-full-20261129r.txt`（含 live 296/296）、`docs/evidence/tests-full-20261129q.txt`（标准 288 pass + 8 skipped）；Tier2 三任务见 `eval/results/tier2-three-tasks-20261129.json`；v2 选择与审计见 `eval/results/selection-v2-*`、`dataset-audit-v2.*`；真实轨迹 pilot 见 `eval/results/selection-real-traces.*`；修复前后回放见 `eval/results/workload-replay-{pre-repair-6be7933,v9}.json`；Tier2 见 `eval/results/tier2-real-20261130-20.json` 与 `tier2-real-20261130-50.json`（D-049/D-096）。

## 真机运行结果

- Active：`session-67e93a15-d7be-47e1-9a82-d50a67ad4c90`，注入 `reflex-b2b15406-5028-4c4c-bea7-ff2e28293c8a`，seq=12，252 tokens，1 条事实；第二次 pre-step 因 `already_injected` 弃权。
- Shadow：同 prompt 下 step1 产生 `shadow_decision`，step2 `abstain`；审计目录无 `injection-ledger.jsonl`，证明没有真实账本/注入。
- 审计：`docs/evidence/active-decisions.jsonl`、`active-injection-ledger.jsonl`、`shadow-decisions.jsonl`。

## 已知偏差与未完成项

1. **没有 human_review 数据**：此前称为“人审”的 20 条实为外部模型复核（labelSource=external_llm_review，D-027），按 1/10 必要、7/10 不必要、2/10 不确定记录；40 条 curated、20 条硬负例与 20 条未知控制分别为 assistant 构造/合成控制。100 条复核包（8 维度）已生成待人工填写。机制算完整，但不能声称 100 条人审或生产验证。
2. **持久化不覆盖 SIGKILL 时点重放**：persisted 后原子快照、同 session 新进程恢复已真机；崩溃时未提交事务的重放未做（U8 partial）。
3. **A–F 的 B/C 是字面近似**：不是官方 0.5.42 插件整套 native baseline；D 臂无真实预算隔离；所有臂都不执行宿主任务，不是 Task Success。
3a. **真实检索候选池上的 A–F 仍是离线选择对照**：B/C 是字面 top1/top3，不是官方 0.5.42 插件真机；E/F/G/H 不执行宿主任务；100 条标签仍为机器/assistant 标签，不是人审或 Task Success。结果只用于臂间相对比较，不能据此放行 Active。
3b. **v2 的 1.00 是 oracle 候选池分数**：真实 `find` 在 5-topic 下只把 41 个正例中的 17 个期望事实带回候选池（retrieval recall 0.4146，端到端 expected-fact 0.70）；grounding 修复后四个档位 precision 均为 1.00，top14 的 expected-fact 0.88 但候选 824、tokens 4,453，传输成本高，不能直接作为默认。
4. **Shadow 仍不满足发布门槛**：有隔离 shadow 会话与冻结轨迹回放，但无 ≥2 周观察、无工具触发回忆的统计；受控 Active 仅限隔离 scope + mock LLM。`tools/release-check.mjs` 把 shadow-window、独立 100 条 human-review 与 coverage-quality（4 条变更样本待 delta 复核）判为 block；旧 LYM 39/40 复核属于旧 raw（D-097/D-099）。
5. **U2 已闭合为负结果，U6/U8 仍 partial**：pre-step 只接受 UserMessage[]，developer 通道不可用；会话多 frame zstd 可解但完整重放未做；崩溃时点事务重放未做。
6. **覆盖标签的语义质量仍不足**：外部模型复核仅 1/10 注入事实明确必要、7/10 不必要、2/10 不确定；grounding 修复后该子集 20/20 与机器期望一致，但 40 条 curated 是 assistant 构造，v2 的 1.00 不能当语义金标准；active 放行前必须补 human_review 覆盖标签或 Tier2 质量证据。
7. **服务端 ACL 不在插件内**：插件保证项目 URI 前缀、检索后复核与越界拒读，不冒充 OpenViking 的身份/ACL。
8. `contextPressure` 不是计费/gating 输入；预算 token 为估算，不承诺与模型分词一致。
9. **m11422 修复后的质量仍未标注**：修复前后同条件回放只证明 need 数从 56 降到 29、注入从 0 到 1、重复 rule+question 从 35 降到 8；必要性、漏召回、重复检索率、OTR、Task Success 仍需 59 行人工标注与 shadow 调度日志。Tier2 的 0.90/0.6364 coverage 是 20/50 条隔离实验，不是 gold；本地模型 p95 5.4/8.6s 超生产 1.5s cap，不能直接启用。
10. **回放不是时间正确的历史验证**：它用当前记忆库回答历史问题，只能标为 current-memory counterfactual；topic mtime 晚于会话结束不能证明每条事实都产生于会话之后。
11. **Recall 核心复核不是质量金标准**：F064 可重建但必要性未标注；5 个 R13 是错误 Need；五层召回 topic 0.439、Selection 0.293，主损失在 topic 召回，排序只把到达 top64 的 4 次注入提升到 20 次，不证明语义质量（§2.12/D-058）。
12. **机制消融只证明机制存在，不证明收益**：24 会话中排序把 F064 带回 top64，但只有 1 次注入、52 tokens；frame 只改变 Need 构成；Provisional 0 命中；Tier2 未运行。不得用这张表声称 Recall 改善或 Task Success（§2.13/D-059）。
13. **发布检查当前 BLOCKED**：`docs/evidence/release-check.md` 记录 shadow-window（0.18/14 天）、human-review（无 human_review 标签）与 coverage-quality（raw 重建后 4 条变更样本待 delta 复核）三项；旧 LYM 39/40 复核（27 yes / 12 uncertain / 0 no）属于旧 raw，不是当前 raw 的质量证明（D-097/D-099）；文档、测试、G01–G10 与 19 能力均已通过；其中任一项不消，生产 active 不得启用。

## 构建与运行

见 `docs/evidence/README.md` 与 `probe/reflex-*.patch.yml`。任何 active 运行必须限定在隔离 scope，且不得写入 OpenViking 生产记忆。

## m23354 KSC 与有效性门禁模块

| 模块 | 文件 | 状态 |
|---|---|---|
| KSC 契约 | `core/ksc/contract.mjs` | Implemented/Tested：必填六字段、别名、投影来源、KSC 校验 |
| Validity Gate | `core/select/validity.mjs` | Implemented/Tested：valid/conditional/historical/invalid；最终复核 |
| 选择器接线 | `core/select/pipeline.mjs` | Gate 在 necessity 前；依赖闭包事实再校验 |
| 运行时接线 | `core/runtime/app.mjs` | `applyKnowledgeValidity` 在 Tier2/Context 前；`revalidateGroups` 在注入前 |
| 注入标记 | `core/inject/format.mjs` | 条件化/历史/证据不足/高风险标记进入注入块 |
| Fact API v1 投影 | `core/retrieval/fact-api.mjs` | 保留 `semantics`/`ksc`，来源标记 `fact-api-projection` |
| Fact API v2 客户端 | `core/retrieval/fact-api.mjs` | 默认 `apiVersion:"v2"`；assertion/current/history/relations/risk/eligibility/health；scope/snapshot/generation 门禁；`successorFor` 返回 fact/null；v1 显式降级；11+7+5 测试 |
| v2 运行时接线 | `core/runtime/app.mjs` | 历史查询不带 status；记录 relationRevision/corpusCompleteness；successor 解析最多 2 个知识键 |
| 内联正文读取 | `core/retrieval/router.mjs`、`core/facts/parser.mjs` | `find(read_content:true)`；先解析内联正文，再回退单 topic read；3/3 测试 |
| 来源版本分域 | `core/runtime/app.mjs`、`core/select/validity.mjs` | `topic|uri` 与 `fact-api|uri` 分开比较，避免旧快照误杀 live topic；测试覆盖 |
| 反馈 handoff | `core/feedback/handoff.mjs` | 增补 KSC 身份/版本/lifecycle/risk 字段 |
| 文档 | `docs/KSC_CLIENT_ADAPTER.md` 等 5 份 | 契约、门禁、移交、依赖、基准 |

边界：Reflex 不建设第二套生产 Registry；FactIndex 仍是隔离实验缓存。v2 仅与 Memory Ops KSC 隔离服务联调，Memory Ops KSC 状态 IN_PROGRESS。

## 压缩后丢失（2026-12-01）

| 模块 | 文件 | 状态 |
|---|---|---|
| 表面恢复尊重压缩区间 | `core/state/recover.mjs` | 修复：先收集 `surfaceOp.replace` 的 [startSeq,endSeq]，跳过落在其中的插件块；新增单测 1 条 |
| visibility_unknown 注入注 | `core/inject/format.mjs` | 对 `visibility_unknown` 输出“仅在已压缩的上下文中出现过”的提示；format 测试 8/8 |
| 真实 active 证据 | `docs/evidence/CONTEXT-COMPACTION-VISIBILITY-20261201.json` | 首轮注入 seq 25 → compactRegion(11,30) → 恢复同一 session 后 turn 6 step 2 分类 visibility_unknown，注入 seq 111 / 180 tokens / txn-f8986d72... |

边界：stub 后端、mock 摘要与 mock LLM；follow-up 提问由本轮调查发起；第二次压缩立即覆盖新注入，证据是 step2 决策与账本行；不证明真实摘要器、真实模型或任务收益。

## 工具失败阻塞需求同步兜底（2026-12-01）

| 模块 | 文件 | 状态 |
|---|---|---|
| 同步兜底门 | `core/runtime/app.mjs` | 修复：删除 `anyCandidates` 全局门，只对自身无候选的 blocking need 执行 `reserveSync` + 同步 `recallFor` |
| 回归测试 | `test/integration/app.test.mjs` | 新增用例，app 集成 48/48 |
| 真机观测 | `_work/reflex-tool-real` | 首跑 recovery need 0 候选、`no_candidates`；修复后 `session-0c11b2cf` 异步先到、`gap_not_covered` 弃权 |

边界：同步分支目前只有集成测试证据；延迟后端 200/450/550 ms 仍未让异步迟到；mock LLM 与固定工具命令，不证明任务收益。

## 理想 vs 真实 KSC 后端归因（2026-12-01）

| 模块 | 文件 | 状态 |
|---|---|---|
| KSC 精确/检索/理想三路径归因 | `eval/run-ksc-attribution.mjs` | 100 任务：理想 41/41；精确 37/41 可解析、35/37 命中；真实检索 1/41 命中、40 后端漏召回 |
| 用途化资格矩阵 | `eval/run-purpose-eligibility.mjs` | 8 状态 × 4 用途 = 32/32 |
| 局部 fact 资格投影 | `core/ksc/contract.mjs` | 修复 `kscFromFact` 未传 `eligibilityStatus`，ineligible 曾被当 valid；validity 单测 22/22 |
| 报告 | `docs/KSC_IDEAL_VS_REAL_ATTRIBUTION.md` | 理想/精确/检索分开报告；52/59 负例空候选弃权不计为 Reflex 正确率 |

边界：assistant_curated 标签；KSC corpus partial；精确解析为 oracle 身份路径；词项检索；不是 Task Success。
| 演进四类语义分类 | `core/select/evolution.mjs` | `classifyEvolution`：失效/整合/证据升级/未决冲突/提案/替代不可读；只有显式权威 basis 判失效 |
| 演进处置接线 | `core/select/validity.mjs`、`core/inject/format.mjs` | 失效 fail-closed、提案与冲突 conditional+marker、整合/升级 valid+annotation |
| 替代断言缓存 | `core/runtime/app.mjs`、`core/state/store.mjs` | `state.successorsByKey` 按 knowledge key 保存，随 `runtimeFacts` 传入，generation 变化清空 |
| 演进语义评测 | `eval/run-evolution-semantics.mjs` | 受控矩阵 14/14；真实快照普查 valid 68/conditional 11,914/invalid 275；朴素策略多删 73 条 |
| 报告 | `docs/KNOWLEDGE_EVOLUTION_SEMANTICS.md` | 四类语义表、实现、矩阵、真实普查、两组对照、限制 |
