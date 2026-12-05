# IMPLEMENTATION-DECISIONS

> 本文件记录 v3.1 冻结后的实施期裁决。权威顺序：**运行时源码事实 > v3.1 §4.4 硬上限 > 本文件 > v3.1 其他叙述**。
> 总体架构、核心原则、接口契约与交付范围不再重开审查；只有"真实运行时能力推翻核心架构前提"或"不可接受的安全风险"才升级为设计裁决。
> 基线文档：`dsh-memory-reflex-dev-doc-v3.1.md`（SHA256 见 `manifest.json`）。
> 创建时间：2026-11-27T22:46:36+08:00

## D-001 知识缺口覆盖是注入的必要条件

- **背景**：v3.1 §10.7 把 `gapCoverage` 当作 `B̂_decision` 的加权项，高证据/高新颖/blocking 的事实即使不覆盖任何缺口也可能净收益为正。
- **裁决**：`K(S,q) = 0 ⇒ Abstain`。K 是硬准入，不是加权项；不因 `need.blocking`、证据等级或相关性放宽。
- **K 的估计**：只用结构化信号，禁止把词面重叠直接当作"缺口已解决"：
  1. Need 携带显式 `gap`（缺什么：参数/条件/版本/步骤/反例/失败原因/实体定义）；
  2. 事实必须声明 `answersGap`（结构化枚举）或经受限语义判定映射到该 gap；
  3. 映射置信度低于阈值 → 视为未覆盖；
  4. 覆盖判定记录 `gapId + method + confidence`，进入账本与审计。
- **实现落点**：`core/select/necessity.mjs`（硬门），在依赖闭包与适用性之后、净收益之前执行。
- **验收**：单测 `necessity.test.mjs`：证据=高、新颖=高、blocking=true、K=0 → 必须 abstain；K>0 但 V≤0 → 仍 abstain。评测集统计 False Injection 必须下降。
- **状态**：accepted / 待实现。

## D-002 Shadow 允许独立运行完整算法

- **背景**：v3.1 §12.4 原文"Shadow 不得写候选池"，会使异步预取与下一步选择无法测试。
- **裁决**：

| 状态 | Shadow | Active |
|---|---|---|
| 独立候选池 | 允许 | 允许 |
| 独立 Need 状态 | 允许 | 允许 |
| 模拟预算账本 | 允许 | 可选 |
| 实际注入账本 | 禁止 | 允许 |
| 修改 DSH decision | 禁止 | 允许 |
| 修改官方插件召回状态 | 禁止 | 禁止 |

- Shadow 完整执行"观察→Need→检索→事实→选择→格式化→预算预留"，在**产生外部副作用之前**停止；预留必须在 shadow 结束时释放，模拟账本单独落盘。
- **实现落点**：`core/runtime/shadow.mjs`；真实注入路径只在 `injectionController` 中。
- **验收**：shadow 运行后真实 session 事件数不变、真实账本 0 条、官方插件状态文件哈希不变；shadow 日志含完整候选与拒绝原因。
- **状态**：accepted / 待实现。

## D-003 事实抽取的完整性验证（Span 只是必要条件）

- **背景**：Span 匹配只能证明原文含该文字，不能证明抽取结论正确；否定、条件、例外、不确定性都会丢失。
- **裁决**：抽取事实进入候选前必须通过五项检查，任一失败即丢弃（宁弃权）：
  1. **支持关系**：claim 的谓词/极性由原文句子蕴含，而非仅词面重合；
  2. **否定与不确定**：检测否定词、双重否定、"尚未/未能/未证实/可能/据称"等；极性不符即丢弃；
  3. **条件**：原文的条件/前提必须进入 `conditions`，不得只留结论；
  4. **例外**：原文的 except/unless/仅/除…外 必须保留为 `exceptions`；
  5. **证据状态**：观察/结论/假设/未验证/静态核对等状态必须随事实携带，不得升级。
- **稳定身份**（无原生 F001 的抽取事实）：`id = "X" + sha1(scopeUri + "|" + docRevision + "|" + spanStart + "|" + spanEnd + "|" + normalize(statement)).slice(0,12)`；`revision = sha1(docRevision + "|" + extractionVersion + "|" + normalize(statement))`。同一原文重复抽取必须得到同一 id。
- **实现落点**：`core/facts/extract-verify.mjs`、`core/facts/identity.mjs`。
- **验收**：注入"尚未证实 urgent 能够改变排期"必须**不得**产出"urgent 能够改变排期"；否定/条件/例外/传闻四组反例测试；重复抽取 id 稳定。
- **状态**：accepted / 待实现。

## D-004 BudgetController 是唯一资源权威

- **背景**：v3.1 仍有章节残留更宽的可调值，人工跨章保持一致不可靠。
- **裁决**：
  - 全部运行参数只从 `core/budget/limits.mjs` 读取；`§4.4` 硬上限为不可越过的 ceiling，策略文件只能在其中收窄。
  - token 上限是**估算器上限**（`estimateTokens`），不承诺与模型分词一致；账单同时记录 `estimated:true`。
  - 任何模块不得再定义并行常量；CI 测试解析 v3.1 §4.4 表格与 `limits.mjs` 对比，漂移即失败。
- **已修正的 v3.1 数值**（冻结前完成）：
  | 位置 | 原值 | 改为 |
  |---|---|---|
  | §3.5 同步召回 | ≤2 次后端调用 | ≤1 次 |
  | §12.3 maxTokensPerInjection | 400–800 | 400–600 |
  | §12.3 syncBudgetMs | 0–1200 | 0–800 |
  | §12.3 反例通道配额 | 0–2 组 | 0–1 组 |
  | §12.3 needOpenCap | 2–6 | 2–4 |
- **验收**：`budget-authority.test.mjs` 解析文档表格；所有 reserve 调用在超限时抛 `BudgetExceeded`；预算遵守率 100%。
- **状态**：accepted / 待实现。

## D-005 预测预取的作用边界

- **背景**：`tools/pre-execute` 触发时，当前工具参数已由模型决定，预取不可能改善这次调用。
- **裁决**：
  - 预取候选只对**后续模型决策**可见；不得声称对正在执行的工具提供操作前安全保护。
  - Memory Reflex 不替代宿主的工具审批、权限检查与执行前安全检查。
  - 候选携带 `availableFromStep`；pre-step 只消费 `availableFromStep ≤ 当前 step` 的候选。
- **实现落点**：`core/recall/prefetch.mjs` 与 `core/select/pipeline.mjs` 的时间门。
- **验收**：时间线测试证明 pre-execute 发起的任务在工具结束后才 ready，且未改变该工具的参数/结果/审批；报告与 UI 文案不得出现"烧录前保护"类表述。
- **状态**：accepted / 待实现。

## D-006 注入三阶段事务记账

- **背景**：pre-step 返回 decision 不等于消息落盘；中途取消/拒绝会造成"未注入却已去重"。
- **裁决**：状态机 `prepared → submitted → persisted`：
  - `prepared`：已选择、已预留预算、写 pending 事务（含 needId/epoch/facts/tokens/messageDraft）。
  - `submitted`：pre-step 已把消息放进返回的 decision。
  - `persisted`：`session/event` 观察到对应 `user/message` + `append`（messageId 与 seq 匹配）。
  - 只有 `persisted` 写入正式注入账本与去重集合；失败/取消/卸载/被下游拒绝 → `release()` 释放预留并删除 pending，不写账本、不去重。
  - 超时未确认（默认 2 个 step 或会话结束）→ 标 `unconfirmed` 并释放预算，不当作已注入。
- **实现落点**：`core/inject/transaction.mjs`、`core/inject/ledger.mjs`。
- **验收**：注入后立即取消 → 账本 0、去重 0、预算回到注入前；正常落盘 → 恰好 1 条且只记一次；重复 pre-step 重试不得二次记账。
- **状态**：implemented（`core/inject/transaction.mjs`、`controller.mjs`；`test/unit/transaction.test.mjs`、`test/integration/app.test.mjs`）。

## D-007 版本与文档策略

- 保留 v2、v3、v3.1 三份历史文档，不覆盖；v3.1 为开发基线。
- 允许对 v3.1 做**数值/笔误级**修订（如 D-004 表），每次修订更新 `manifest.json` 的 SHA256 并在本文件追加记录。
- 不因实现细节重写架构章节；实施裁决只进本文件。

## D-008 证据政策

- 文档完成、语法检查、单测通过都不等于功能验收。
- 每项能力必须绑定：通道、契约、时序、算法、预算、失效条件、验收用例；运行时能力以 G01–G10 的真机证据为准。
- 报告必须区分：已验证 / 推断 / 未验证 / 失败；不得用"预期通过"代替运行结果。
- 不改 OpenViking 生产记忆基线与官方 `@openviking/dsh-memory-plugin`。


## D-009 运行时契约实测修正（探针证据）

> 证据：`docs/evidence/G01-G02-events.jsonl`、`G02-request-roles.jsonl`；会话 `session-03d41261-79ed-45e4-ba59-bf99c9b21fbd`。
> 这些是**运行时事实**，优先级高于 v3.1 中基于源码阅读的推断；实现以本文件为准。

1. **pre-step payload.messages 的语义**：它只含**本步新认领**的消息。step 1 是用户消息；step 2 为空数组，历史注入不在其中。禁止用 `payload.messages` 判断"历史注入是否可见"；可见性只能靠 `session/event` 的 seq/append/replace 追踪。
2. **decision.messages 含终端合成消息**：终端 next 会追加 `runtime-context` 与 `skill-catalog`（source.kind 均非 user/tool）。我们只能在其后追加，不能替换或重排。
3. **session/event 形状**：事件为 `{type, seq, surfaceOp?, data}`；`user/message` 的 `data` 就是 message 本体（id/role/content/source），`surfaceOp` 与 `seq` 在**事件顶层**，不在 data 内；`system/message`、`assistant/message` 的 data 为 `{turn,step,message}`。v3.1 §3/§13 中 `data.surfaceOp` 的写法按此修正。
4. **tools/pre-execute 的 exec.arguments 是 JSON 字符串**，不是对象；解析失败按"无参数"处理，不得因此拒绝工具。
5. **tools/result 的 result** 为 `{isError, content, meta, value}`；content 是数组（元素含 type/text）。
6. **tools/post-execute 的 decision 仅见 `{kind}`**；本次运行未出现 `additionalContexts`。实现不得依赖该字段注入；注入仍只走 pre-step。
7. **agent/session-start 在 0.2.2 未触发**；初始化只能挂在 `agent/created`。
8. **会话文件是多 zstd frame 拼接**（本次 5 帧）；Node `zstdDecompressSync` 只解第一帧。重放需按 magic `28 B5 2F FD` 切帧逐帧解压。
9. **注入落盘实证**：`user/message` seq=12、`surfaceOp=append`、`source.kind=plugin:reflex-probe`；下一次模型请求包含该 user 消息、assistant tool_call 与 tool 结果。D-006 的 `persisted` 判定以该形状为准。
10. **合成消息过滤**：`runtime-context`、`skill-catalog`、`plugin:reflex-probe` 均不是 user/tool kind，符合官方 0.5.42 的合成消息排除规则；本插件注入必须使用 `plugin:dsh-memory-reflex`。

- **状态**：observed（真机）；实现与测试按此执行。

## D-010 子 Agent 隔离策略（2026-11-28）

- **识别**：`agent.session.header.origin === 'subagent'` 或 `delegationDepth > 0` 视为子 Agent。
- **默认**：`multiAgent.childMode = 'disabled'`。子 Agent 的 `agent/created` 或首个 `agent/pre-step` 命中即置 `state.disabled`，此后所有注入、预取、Need 检测、session 事件处理直接返回；显式 `inherit` 才允许继续。
- **真机探针（2026-11-28 复测）**：headless + mock LLM 调 `subagent` 产生真实 child session。默认模式下 child header 为 `origin:'subagent', delegationDepth:1`，插件在 `agent/created` 立即写 `agent_disabled`（reason `child_session:origin:subagent`），child 无 `pre_step_decision`、无注入、无召回。`childMode:'inherit'` 时同一 child 被识别（`child:true`）且继续执行自己的 pre-step，无 `agent_disabled`。
- **裁决**：默认 disabled 为 fail-safe；两条路径均有真机证据，G08 升 pass。多 Agent 场景仍只声称“默认禁用 + 显式继承”，不声称所有子 Session 的语义都已被覆盖。
- **代码**：`core/runtime/app.mjs` `childSessionInfo`；`test/integration/app.test.mjs` 2 个用例（default/inherit）。
- **证据**：`docs/evidence/G08-child-isolation.txt`、`G08-child-default-decisions.jsonl`、`G08-child-inherit-decisions.jsonl`；根/子 session 见文件。
- **状态**：verified（真机）。

## D-011 异步召回超时与按 Session 取消（2026-11-28）

- 调度器在获取并发槽后启动 `openviking.timeoutMs` 计时；超时即 abort 并返回 `{timeout:true}`，不调用 `onReady`。
- `cancelSession(sessionId)` 只取消该 Session 的任务；`agent/disposed` 使用它，避免一个 Agent 卸载时误杀其他 Agent 的在途召回。
- 证据：`test/unit/recall.test.mjs` 5 用例（cancel / timeout / cancelSession / concurrency / 取消后迟到结果丢弃）；候选 TTL 过期由 `test/integration/app.test.mjs` 的 `candidates expire at their availability step` 覆盖。
- **真机（2026-11-28）**：async 预算 1200 ms 对不响应的 18083，`recall_scheduled` 在 17:54:57.013，`pre_step_decision` 17:54:57.014 先返回，`recall_timeout` 17:54:58.223；step 2 继续；dispose 时第二个 retry 记 `recall_cancelled`。同步 500 ms 预算在 523 ms 返回 `openviking request failed: timeout`。
- **状态**：verified（真机）；证据 `docs/evidence/G07-async-timeout-decisions.jsonl`、`G07-sync-timeout-decisions.jsonl`。

## D-012 工作记忆状态机与注入不等于满足（2026-11-28）

- Need 状态限定为 `open / partially_satisfied / satisfied / expired / cancelled`；Task 状态限定为 `scheduled / running / ready / consumed / discarded / cancelled / expired`（`core/state/working-memory.mjs`）。
- 注入只把 Need 置为 `partially_satisfied`，不置 `satisfied`；只有反馈信号为正或后续成功才关闭，避免“已注入=已解决”的伪记账。
- `surface.replace` 覆盖注入 seq 时，把对应注入记录标 `compacted` 并删除 seq；容量按 §11.4 淘汰，但 `injected` 事实不淘汰。
- 证据：`test/unit/working-memory.test.mjs` 4 用例；`test/integration/app.test.mjs` 反馈关闭用例。
- **状态**：implemented（十状态完整覆盖仍以 §11.1 的两个状态机为准，未声称外部可观测全部十态）。

## D-013 反馈弱标签与离线策略（2026-11-28）

- 反馈信号按直接 F 号 1.0、关键短语 0.7、实体操作 0.5、间接成功 0.3、无信号 -0.2 记录，仅作弱标签，不作在线奖励。
- 反馈只在真实注入记录上写 `feedback.jsonl`；Shadow 的模拟注入不写真实反馈。
- 策略文件仅允许有界旋钮（四项选择权重、`maxTokensPerInjection`、`syncBudgetMs`、`needOpenCap`、`counterexampleGroups`），启动时校验并归一化权重；不实现生产在线学习。
- 证据：`core/feedback/signals.mjs`、`core/policy/policy.mjs`、`eval/calibrate-policy.mjs`；`test/unit/feedback.test.mjs` 4、`test/unit/policy.test.mjs` 4。
- 离线校准：真实快照 100 任务，稳定切 60/20/20；486 组网格只按 validation 选型，test 只报一次；产出 `eval/policy-v1.json`（weights 0.3333/0.2667/0.1333/0.2667，maxTokens 400）。验证 0.95/0.80、测试 1.00/0.90（20 任务，机器标签）。
- **状态**：implemented（离线）；仍无人审反馈闭环，不能把测试 1.00 外推。

## D-014 持久化边界（2026-11-28）

- 只持久化派生状态：事实缓存、注入记录、已注入 seq、账本；不持久化 Need 权威、不写 OpenViking。
- 快照带 `schemaVersion/sessionId/savedAt/epoch`，按 sha1(sessionId) 命名，原子替换；TTL 过期、解析失败、schema 不符一律 fail-open 空状态启动。
- 恢复后账本按 `txnId` 去重；恢复失败只写 `state_restore_failed`，不阻塞会话。
- persisted 事件后立即 `state_saved reason=after_persisted`，不只等 `agent/disposed`；这样正常退出与后续崩溃都至少保有已提交注入。
- 证据：`core/state/persistence.mjs`、`InjectionLedger.hydrate`；`test/unit/persistence.test.mjs` 2、`test/integration/app.test.mjs` 持久化恢复用例 2。
- 真机：session `session-e6a3e3e6-a0e7-4b18-88a9-98945ab4ee2e`；run1 persisted seq=12 后立即写快照；run2 新进程 `state_restored {facts:116,injections:1,ledger:1}`；见 `docs/evidence/G10-persistence-restart.txt`。
- **状态**：partial；已做正常进程重启，不做 SIGKILL 时点事务重放（U8 partial）。

## D-015 禁用与回滚：off 停止新增、历史不承诺移除（2026-11-28）

- `mode=off` 时不建 pre-step 决策、不调度召回、不注入、不发 HTTP；只保留宿主事件的最小观测（agent_created/token_pressure/usage/turn_stopping）。
- 禁用不做历史删除：已落盘的注入消息继续留在 Session；`agent/disposed` 只取消本 Session 在飞任务。
- 真机：session `session-f3329868-6cb2-4644-a726-456bf4d257e7` 先 active 注入 `reflex-a45f1a22-6d9f-4433-8a9c-3ae7220b5406`（seq=12，252 tokens），随后同一 session 以 off + 不响应的 18083 恢复，退出 0；off 审计仅 6 条，无 `pre_step_decision/txn_*/ledger/failures`；解压 17 个 zstd frame 仍见 seq=12 消息。
- **状态**：verified；证据 `docs/evidence/G10-off-history.txt`、`G10-off-history-decisions.jsonl`。不承诺运行中热切换；回滚以重启/禁用插件为单位。

## D-016 压缩后的恢复性再注入（2026-11-28）

- 触发：`session/event` 的 `surfaceOp.replace` 覆盖了某次已提交注入；只对 `constraint`/`recovery` 且状态为 open/partially_satisfied 的旧 need 恢复。
- 实体门：摘要文本必须包含旧 need 或旧注入事实的实体名；没有实体或摘要为空不恢复，避免“压缩后无差别重取”。
- 恢复方式：新建 `recoveryOf=oldNeed` 的 open need，复用原 question/gap/entities；候选只来自旧注入事实，TTL 默认 2 步；同一旧 need 已有在途恢复时抑制重复。
- 注入内容：只给条件、例外、证据等级与来源指针；不重复 statement。若条件只是“见 statement 与证据”的占位文本，改写成“原文声明存在条件/前提，但未结构化；需回读来源”，不指向已压缩掉的结论。
- 记账：恢复注入走同一 prepared→submitted→persisted 事务与同一租金账本；压缩后的旧记录标 `compacted`，不再计入 `knownFactIds`。
- 真机：session `session-f8c25bc6-79e6-457f-83fc-8390a7786d91`；seq=12（252 tokens）被 replace 9..21 压缩；`compaction_recovery` 建 `need-86e6be25…`；seq=30 恢复注入 160 tokens，文本见 `docs/evidence/G05-compaction-recovery-block.txt`。
- 单测：`test/integration/app.test.mjs` 的正例、knowledge/无实体负例；`test/unit/format.test.mjs` 占位条件不回指 statement。
- **状态**：verified（真机 + 单测）。

## D-017 受控图扩展、支持证据标注与策略校准（2026-11-28）

- 图扩展只做 1 跳：每需求最多新增 4 条事实，边型按 need.kind 白名单（constraint/procedure/knowledge/counterevidence/recovery），不使用 ODE 扩散，也不把推断边当硬依赖。
- 扩展只从已有候选出发，不发起后端调用；新事实仍要过 §10.3 匹配与 §10.5 适用性，不绕过 K=0 门。
- `closure.complete=false` 不拒绝整组，但 risk 加 0.1，并在注入块标注“证据不完整”；这是 §10.4 规则 2，不是放宽必要性门。
- 策略校准只用离线网格；`seedCap` 不写入 policy（policy 只应用四项权重与 budgets），所以校准固定 seedCap=1。
- **状态**：graph expansion implemented；incomplete-evidence implemented；policy-v1 implemented（离线）。证据：`test/integration/app.test.mjs`、`test/unit/format.test.mjs`、`eval/policy-v1.json`、`eval/results/policy-calibration.*`。

## D-018 认知上下文只做可观测状态投影（2026-11-28）

- 依据 v3.1 §5.1：CognitiveContext 的 agentId/sessionId/contextEpoch/step/project/taskSummary/recentTools/lastError/entities/openNeeds/injectedFacts/pressureRatio/knownTopicUris 全部来自宿主事件、工具参数/结果、tokenMeter 与插件自身状态；不读取“模型内心状态”。
- `taskSummary` 是本 turn 首条真实 user 消息的截断（200 字符），不是语义目标抽取；同一 turn 不覆盖，新 turn 重取。假设/开放问题没有被建模成字段，因为运行时没有可靠观测源。
- `recentTools` 只留最近 3 条 `{name,argsDigest,ok}`；`argsDigest` 是 sha1(arguments JSON) 前 8 位，不保存完整参数。
- `lastError` 只在工具结果 isError 或文本命中 error/failed/exception/denied/timeout/ENOENT/EACCES 时写入，截断 200 字符。
- `entities` 由用户文本/工具参数的正则抽取组成，上限 32；`knownTopicUris` 只从真实 recall 返回的 topic items 记录，上限 32。
- `pressureRatio` 只在 tokenMeter 提供 pressureTokens 与 contextWindow 时计算；缺失即 null，不猜。只用于可观测与后续策略，不作计费。
- `openNeeds` 只含 status=open；`injectedFacts` 排除 compacted 注入。
- 每个 pre-step 写一条 `cognitive_context` 审计（摘要形式，实体只留前 12），不改 DSH decision，不额外注入。
- 快照持久化上述字段；恢复时重建 Set，保证重启后上下文不丢。
- 单测：`test/unit/context.test.mjs` 4；app 集成 21 不变。
- **状态**：implemented（认知状态投影）；不声称任务目标理解或假设推理。

## D-019 覆盖模式与机器标签的质量缺口（2026-11-28）

- 发现：`parseTopicsDocument` 的 `answersGap` 由 `inferGapKinds(statement,tags)` 词面推断，`necessity` 把同 gap 视为 0.9 覆盖。这满足“有结构化枚举”的字面，但不满足 D-001 的“不得把词面匹配当覆盖”：事实只要提到“版本/参数/步骤”就可能通过，即使没有回答问句。
- 证据：对 `eval/snapshot` 的 20 条离线选择抽样做 assistant 自审（不是人审），10 条注入中只有 2 条事实回答了问题；自审结论为 injection necessary 20%、wrong injection 80%、与系统决策一致 60%。样本与答案见 `eval/review/sample.json`、`eval/review/answers.self-review.json`、`eval/results/review-answers.self-review.*`。
- 新增 `select.coverageMode`：
  - `inferred`（默认，兼容路径）：沿用 parser 推断的 `answersGap`，保留既有 G02/G05 真机证据与 100 任务基线；
  - `strict`：要求事实在**同一子句**内同时出现 need 实体与答案形状（版本号/上限数字/步骤词/条件词/原因词/定义词），否则记 `coverage_unverified` 并弃权。规则在 `core/select/necessity.mjs#answerShape`。
- 严格模式诊断：同一真实快照、20 干扰候选，`EVAL_COVERAGE_MODE=strict` 得 decision 0.52、expected-fact 0.42、precision 1.00、abstain 1.00、32 次注入（22 次命中机器期望事实、10 次选了同 gap 的其他事实）、5,305 tokens。说明机器标签把“同 gap 的事实”当正确答案，不能作为语义必要性金标准；严格模式不是“更好的分数”，而是暴露标签问题。例：R001 问“Agent 的操作步骤是什么？”，机器期望事实 `F4692b33dac` 正文是“用户指出缺口：现有 Agent 能存储与检索知识，但缺少执行任务过程中主动唤醒相关知识的机制”，不含操作步骤；strict 弃权比机器标签更合理。
- 默认仍为 `inferred`，因为真机 topics 没有显式 `answersGap`，切到 strict 会使绝大多数会话弃权，需先有带覆盖标注的摄取格式或 Tier2 语义判定；这是发布前必须由用户裁决的产品选择，不由实现方擅自切换。
- 单测：`test/unit/necessity.test.mjs` 新增 3 个 strict 用例；`test/unit/review.test.mjs` 4 个；全量 124 tests。
- **状态**：strict mode implemented；默认模式与生产启用仍 blocked。2026-11-28 由外部模型按用户原则完成 20 条复核（D-027，非人工）并否定旧覆盖口径；后续由 D-022 的 grounding 硬门与 verified-anchored-v2 取代“同 gap 即覆盖”的默认路径，coverage 裁决仍未完成。


## D-020 冻结轨迹回放：同输入比较 shadow 与 active 选择（2026-11-28）

- 依据：v3.1 §12.4 明确禁止用“两次真实运行的一致率”验证 Shadow，因为 active 一旦注入，后续轨迹就分叉；要求在同一份冻结事件轨迹上分别回放两种模式。
- 实现：`core/runtime/replay.mjs` 读 trace（`sessionId` + `steps[{step,turn,text,facts}]`），为 shadow 与 active 各建一个 `MemoryReflexApp`；每一步两个实例收到相同的 user 消息 id/文本与相同的事实池，active 侧把注入消息立即以 `user/message append` 落账，shadow 侧不落盘；两边都取该步 `pre_step_decision` 的 `decision` 与事实集比较。
- 为什么不是比较注入总量：active 会真实占用预算并触发持久化，shadow 只维护 `shadowInjections`；比较选择结果而不是副作用，才符合 §12.4。
- 轨迹与命令：`test/fixtures/turns/basic.json`（3 步）；`node test/contract/replay.mjs test/fixtures/turns/basic.json`（支持目录/通配符）；结果写入 `docs/evidence/replay-basic.txt`。
- 测试：`test/contract/replay.test.mjs` 2/2（shadow/active 每步一致 + 两次回放确定性）；全量 126 tests / 126 pass。
- 限制：轨迹只含用户文本与检索事实，不含真实工具执行、压缩、多 Agent 与预算耗尽事件；这是选择级确定性，不是 Task Success，也不能替代 2 周 Shadow 观察与人审。
- **状态**：implemented；发布门禁保留 `shadow-window`、`human-review` 与 `coverage-quality` 三项独立 block（D-028）；不存在 `human_review` 标签数据。
## D-021 Tier2 语义判定的接线方式（2026-11-28）

- 背景：`core/select/semantic.mjs` 早有 `SemanticAssessor` 契约测试，但选择流水线从未调用它；只把 `activeCandidate.tier2` 设为 true 就能过 coverage-mode，是假门禁。本轮把它接成真实前置评估。
- 裁决：
  1. Tier2 默认关闭（`tier2.enabled=false`，无 endpoint），关闭时行为与之前完全一致。
  2. 启用后，`agent/pre-step` 在选择前对每个 open need 只评估 **1 条**候选：按 need.question 与 statement 的 bigram containment 排序，取最相关且尚未评估的一条。
  3. 每次调用先 `budget.reserveTier2(sessionId, turn, step)`；每步 1 次、每回合 4 次、每会话 40 次，超限即停止本轮评估而不是绕过预算。
  4. 判定为 `covers=true` 时写入 `fact.semanticCoverageByNeed[needId]`，`necessityGate` 以 `method:"tier2"` 准入；`covers=false` 明确拒绝，即使事实声明了 `answersGap`。
  5. 超时、非 2xx、畸形 JSON 一律 `ok:null`，不写 annotation，回落到规则门；Tier2 不能把 unknown 变成 covered。
  6. 评估结果按 need 隔离，同一事实可对一个 need 覆盖、对另一个不覆盖。
- 测试：`test/integration/app.test.mjs` 新增 2 例——Tier2 可准入规则门拒绝的事实；Tier2 否定可阻断规则门接受的事实。全量 132 tests / 132 pass；补 review 结果路径、Tier2 预算与复核表单单测后 136 tests / 136 pass（证据 `tests-full-20261128u.txt`）。
- 限制：只做每 need 单候选，不做全候选排序；真实模型质量、延迟和成本未做生产验证；默认仍关闭，activeCandidate.tier2 仍为 false。
- **状态**：wired；coverage-mode 的 tier2 分支从此有真实实现，但默认不启用。

## D-022 事实级 Grounding 硬门与 verified-anchored-v2 数据集（2026-11-28）

- 触发：2026-11-28 对 20 条真实快照样本的复核结论是 1/10 必要、7/10 不必要、2/10 不确定（由外部模型按用户给出的原则逐条判定，D-027；不是人工复核）；典型错误是问 DSHarness 版本却注入 OpenViking DSH 插件 0.5.42。旧实现的 `answersGap` + 词面 gap 覆盖不足以判断“这条事实是否回答这个问题”。
- 裁决：
  1. `core/select/grounding.mjs` 成为比阈值更早的硬门：focus entity、scope、fact 中的 entity、同子句属性/缺口四项同时成立；parameter 必须有显式键绑定或属性词 + 数值/范围，version 必须有同子句版本字面量，step/failure/counterexample/definition 必须有对应结构，不能只看关键词。
  2. 前提纠正（如“不再按 MVP 版本限制功能范围”）是唯一显式例外，`method=premise_correction`；它用于纠正问题中的过时前提，不适用于普通属性错配。
  3. Tier2 只能覆盖属性/缺口规则，不能绕过 entity/scope；`answersGap` 是可选解析标注，不再是第二道硬门，grounding 成功即可以 0.8 进入价值排序。
  4. 即使 `answersGap` 精确命中，grounding 失败也必须拒绝；不能用一个标签绕过实体/属性硬门。
- 数据集：`eval/build-verified-dataset.mjs` 生成 `eval/snapshot-v2`，100 任务 = 20 条 external_llm_review（仅 REV-005 正例）+ 40 条 assistant_curated 场景正例 + 10 条 wrong-entity + 10 条 wrong-attribute + 20 条 ZZZ 未知控制；41 正/59 负。`eval/curated-v2.json` 冻结每条 curated 的 `factId` 与 `sourceUri`；不能用 nativeId 建索引，因为不同 topic 的 F001/F010 会冲突（实际构建时 F010 topK 被另一条同名事实覆盖）。30 条 parameter 问句已从“配置项 X 的取值或限制是什么？”改为带 scenario/nextDecision 的决策问句；10 条非 parameter 正例也补了独立场景。tasksSha256 3ab4805366516efbd354666ab4369ae7e7915c4953982595f5982187cdcd84ef。
- 审计：`tools/audit-dataset.mjs` 检查 question 含 entity、positive 的 fact 含 entity/answer span、所有 fact 引用存在、negative 有 abstain reason、near-miss 的 entity/attribute 与标签一致，并统计 scenarioBound/genericTemplateQuestions/realTraceTasks。100/100 通过：scenarioBound=40、正例通用模板=0、realTraceTasks=0；10 条 wrong-entity 使用 10 个不同实体，避免重复问句，但明确声明“机器可检结构/锚定，不是语义金标准”。
- 结果：v2 inferred 与 strict 均 decision 1.00 / expected-fact 1.00 / precision 1.00 / abstain 1.00 / 5,111 tokens；outcome 41 correct_injection + 59 correct_abstention；human 子集 20/20（1 注入），curated 60/60，unknown 20/20。run-selection 现在区分 selection_miss/retrieval_miss/false_injection/partial_selection；旧机器标签集在 grounding 后降到 0.27/0.26，作为“旧标签不可用于调阈值”的负结果保留。
- 限制：40 条 curated 是 assistant 构造，虽已场景化且正例通用模板为 0，但仍非人审；20 条硬负例与 20 条控制非人审；context 只有 taskSummary/nextDecision/knownFactIds，realTraceTasks=0，没有真实多轮工具执行轨迹。生产 Active 仍被 shadow-window 与 coverage-mode 阻塞。
- 场景化回归修复：attributeTokens 不再在无显式属性短语时回退为 gap 类型；parameter 只接受实体/键绑定或属性词+数值；新增模态后缀清理（应设/应该/需要/必须/设为/取/设）。场景化后 v2 先降到 0.70（30 selection_miss），修复后回到 1.00；这是拆模板偏置，不是调阈值。
- **状态**：implemented；grounding 默认开启；v2 已冻结；100 条 `human_review` 复核、真实轨迹与 coverage 裁决仍 open。


## D-023 弃权审计记录候选 fact id（2026-11-28）

- 背景：TRACE-003 是真实 active 弃权，但审计只记录 `candidates=64`，没有候选 id；离线回放只能复现“弃权”这个形状，无法验证同一候选池上是否仍弃权。
- 变更：`core/select/necessity.mjs#necessityGate` 的 `abstain_no_gap_coverage` 日志新增 `candidateIds: facts.map(fact => fact.id)`。只写稳定事实 id（含短哈希），不写事实正文；不改变选择逻辑、阈值或注入行为。
- 代价：单条弃权日志增加最多候选数 × id 长度的字节；当前 64 候选约 1 KB，可接受。
- 验证：`test/unit/necessity.test.mjs` 新增 1 条断言；真实 active 会话 `session-e3e99efe-596b-4515-9b2c-139597b9f411` 记录完整 64 id，离线 re-run 在同一池上弃权 `gap_not_covered`，与运行时一致。这是 TRACE-004 可重放的基础。
- 追加：`pre_step_decision` 现在也记录每个 need 的 `candidateIds`，因此注入决策同样可重放；真实 active 会话 `session-76e2092c-3e82-4323-a6ab-c3d1895742c6` 记录 57 个候选并注入 `F54971e3e0d`（228 tokens，seq=23），离线在同一池上选中同一事实（TRACE-005）。
- **状态**：implemented；日志 schema 增量，旧日志仍可读。


## D-024 真实检索端到端评测与 maxTopics 默认 5（2026-11-28）

- 背景：v2 的 100 条 verified-anchored 选择集使用 oracle 候选池——期望事实被直接放进候选集，选择器只需判断"在不在、要不要"。因此 1.00 不能说明真实 `find` 能否把期望事实取回来；发布报告若只引用 1.00 会高估端到端能力。
- 新增：`eval/run-retrieval-eval.mjs` 读取 v2 任务，逐条真实调用 OpenViking 0.5.3 `POST /api/v1/search/find`，`target_uri` 固定 `viking://user/admin/memories/topics/openviking/`，`read_content:true`；候选池只来自返回 topic 正文解析出的 F 行，**不把 expected fact 回填**；查询用生产 `buildQuery(need)`；选择器与生产配置一致。
- 结果（100 任务，buildQuery）：
  - `maxTopics=3`：retrieval recall 0.3171，decision 0.72，expected-fact 0.66，precision 0.9333，abstain 0.9831，avg candidates 250.64，tokens 1,714。
  - `maxTopics=5`：recall 0.4390，decision 0.76，expected-fact 0.70，precision 0.9474，abstain 0.9831，avg candidates 387.80，tokens 2,196。
  - `maxTopics=8`（诊断）：recall 0.6585，decision 0.86，expected-fact 0.78，precision 0.9355，tokens 3,726。
  - `maxTopics=14`（诊断上界，全部 scope topic）：recall 0.9024，decision 0.93，expected-fact 0.85，precision 0.9250，tokens 4,896。
- 裁决：
  1. v2 的 1.00 只能标为 **oracle-candidate selection score**，不能标为端到端或 Task Success。
  2. 默认 `retrieval.maxTopics` 从 3 改为 5，对齐 v3.1 §7.3 的示例 `limit: 5`；5 不是硬上限。8 的 expected-fact 更高（0.78），但 false_injection 从 1 升到 2、tokens 从 2,196 升到 3,726；14 到 0.85/3/4,896，且接近 §7.4 的"一次请求 20 个话题再本地筛"禁令。默认取 5 是精度优先，8/14 只作诊断。
  3. 不调整 `minRelevance`/`scoreThreshold` 来追 recall：5-topic 下 precision 仍 0.9474，主要损失是 23 个 `retrieval_miss`，属于检索层而非选择层。
- 诊断：对 top5 的 23 个 `retrieval_miss` 运行 `eval/diagnose-retrieval.mjs`，结果 `eval/results/retrieval-miss-diagnosis-top5.json`：23/23 是期望事实所在 topic 未进入 top5，0 个 topic 已返回但解析失败，0 个空检索。损失在 topic 召回/排序层，不是 `read_content` 或解析器；调低选择阈值无法找回。
- 等价检查：`eval/diagnose-retrieval-equivalence.mjs` 对同一 23 条重放 `find`，按规范化陈述相等/包含/bigram Jaccard≥0.8 检查返回候选：0/23 有等价事实，说明是真 miss；同时 20/23 出现 nativeId 相同但内容不同的候选，再次证明 F 号跨 topic 不唯一，不能用 nativeId 当全局身份。
- 证据：`eval/results/selection-v2-retrieval-top{3,5,8,14}.json/.md`；`eval/results/retrieval-miss-diagnosis-top5.json`；`docs/evaluation-report.md` §2.3。限制：真实只读 find + 机器/assistant 标签；未测 `route=auto/list` 或 context 模式；topic 排序由服务端决定；不是 Task Success。
- **状态**：implemented；默认 5；生产 active 仍被 shadow-window 与 coverage-mode 阻塞，本决策不改变 activeCandidate。D-025 之后的 grounding 复跑数字见 D-025；本节的 0.4390/0.9474 保留为修复前基线。

## D-025 显式属性、否定句与长属性名的 grounding 修复（2026-11-28）

- 背景：D-024 的 top14 端到端复跑出现 3 个 false injection，逐个定位后都不是检索问题，而是 grounding 把"包含实体和相关词"误判成"回答了缺口"：
  1. REV-001 问"Agent 的操作步骤是什么？"，选中 F5e7d89b762（F221）：事实原文是"…但无操作步骤"。`stepSupport` 只匹配"操作步骤"，没有识别前面的"无"。
  2. V2-N067 问"配置项 turn 的 pending_token_threshold 应设为多少？"，选中 F702b6d831c（turn=1 的会话接管事实）。`QUESTION_ATTR` 只允许 20 字符，长属性名被截断成空数组，`parameterSupport` 退化为"实体 + 任意数字绑定"。
  3. V2-N068 问"配置项 Agent 的 commitTokenThreshold 应设为多少？"，选中 F3879c7b6f8（F006 的版本事实）。parameter grounding 失败后，necessity 的 RELATED 回退尝试 version，因为事实同时含 Agent 与 v4.1 而放行。
- 修复：
  1. `core/select/grounding.mjs` 的 `QUESTION_ATTR` 扩到 40 字符，允许"应设/应该/需要/必须/设为/取/设/为/是"等模态后缀；新增 `cleanAttribute` 去掉"应降到/调低/提高/改为"等动词及"到/为/成"。
  2. 新增 `NEGATED_GAP` 与 `negatedGap(text,type)`，覆盖 step/version/parameter/condition/failure_cause/counterexample/definition；每个 Support 先跳过否定子句，避免"无操作步骤/未说明版本/无取值"被当成满足。
  3. `core/select/necessity.mjs` 在 exact 之后计算 `explicitAttribute`（过滤"取值或限制/取值/限制/参数/多少/版本/操作步骤/步骤/流程"等泛化词）；有显式命名属性时，RELATED 回退只允许同一 gap 家族，禁止用 version 事实回答命名 parameter。
- 回归：`test/unit/grounding.test.mjs` 从 18 增到 21，新增长属性提取、否定步骤、不同命名属性、命名参数默认值、模态"应降到"、显式值、version 事实不得回答命名 parameter。
- 结果（全部真实 OpenViking 0.5.3 `find` + `read_content`，100 任务，buildQuery）：
  - v2 oracle：decision 1.00 / expected-fact 1.00 / precision 1.00 / abstain 1.00 / 5,111 tokens；grounding 修复未损失 oracle 1.00。
  - top3：recall 0.3171，decision 0.73，expected 0.67，precision 1.00，1,526 tokens。
  - top5：recall 0.4146，decision 0.76，expected 0.70，precision 1.00，1,899 tokens；24 retrieval_miss、6 partial_selection、0 false_injection。
  - top8：recall 0.6829，decision 0.89，expected 0.81，precision 1.00，3,416 tokens；13 miss、6 partial。
  - top14：recall 0.9024，decision 0.96，expected 0.88，precision 1.00，4,453 tokens；4 miss、8 partial、0 false_injection。
- 裁决：
  1. 不放宽 `minRelevance` / `scoreThreshold` 追 recall；修复的是 grounding 语义，不是阈值。
  2. 四个档位 precision 均为 1.00 后，默认 5 不再是"精度优先"，而是传输成本/候选规模折中；8/14 更准但成本更高，是否上调默认未裁决，本决策不改 `retrieval.maxTopics=5`。
  3. 仍不把端到端分数当 Task Success；top5 recall 0.4146 的损失在 topic 召回/排序层（24/24 miss 的期望 topic 未进入前五），不是选择器误注入。
- 证据：`eval/results/selection-v2-retrieval-top{3,5,8,14}.json/.md`；top3 SHA256 `e51d91e68b1a0bb6f393f132b5e453cc47f063557bb1ccfef0f86d517b87ab48`，top5 `f98f59e98abda1dff7536c39e6fa67a98d86cac00d2d0fac82b5f7078401a311`，top8 `15e17eebe8fcf08903df04eac614dc26dad1c8beac496f5824c89255c9783112`，top14 `f63c703bdfca5c3440406edf3919d992883087d6e0435f211c27383b4ead3069`；诊断 `eval/results/retrieval-miss-diagnosis-top5.json`（24/24 topic miss）、`eval/results/retrieval-equivalence-top5.json`（0/24 等价、21/24 nativeId 冲突）；测试 `docs/evidence/tests-full-20261128am.txt`（标准 164 tests / 160 pass / 4 skipped）、`tests-full-20261128an.txt`（含 live 164/164）。
- 限制：检索排序有轻微非确定性（top5 recall 曾在两次运行间 0.4390→0.4146），报告同时保留两次数字；40 条 curated 仍非人审，`realTraceTasks=0`；本决策不改变 activeCandidate。
- **状态**：implemented；默认 5；生产 active 仍被 shadow-window 与 coverage-mode 阻塞。

## D-026 真实检索候选池上的 A–F/G/H 对照（2026-11-28）

- 背景：此前的 A–F 与消融都用 oracle 候选池（v2 把 expected fact 放进候选集），只能回答"给定正确候选时选得对不对"，不能回答"真实检索后 A–F 的相对行为"。D-024/D-025 的端到端评测只跑了 E（Reflex），没有把 B/C/D/F/G/H 放到同一候选池。
- 方法：新增 `eval/run-retrieval-arms.mjs`。每条任务只发一次真实 `find`（top5、`read_content:true`、scope `viking://user/admin/memories/topics/openviking/`），把返回 topic 的 F 行作为该任务的同一候选池；候选池不回填 expected fact。A_none 全弃权；B/C 字面 top1/top3（`bigramContainment≥0.25`）；D 注入全部候选；E 为生产 select；F 在 E 弃权时退回字面 top1（即去掉 K=0 门）；G `seedCap=4`；H `lambdaToken=0`。E/G/H 对 `structuredClone` 的候选池和新 `FactGraph` 运行，避免注解污染。
- 结果（100 任务，avg candidates 387.61，retrieval recall 0.4146）：

| 臂 | decision | expected-fact | task 注入精确率 | false inject | facts | fact tokens |
|---|---|---|---|---|---|---|
| A_none | 0.59 | 0.59 | – | 0 | 0 | 0 |
| B_native_top1 | 0.43 | 0.18 | 0.413 | 54 | 92 | 15,551 |
| C_native_top3 | 0.43 | 0.21 | 0.413 | 54 | 265 | 43,083 |
| D_indiscriminate | 0.41 | 0.17 | 0.410 | 59 | 38,761 | 3,254,571 |
| E_reflex | **0.76** | **0.70** | **1.00** | **0** | 18 | **1,539** |
| F_reflex_no_gap | 0.43 | 0.16 | 0.413 | 54 | 93 | 15,444 |
| G_seed4 | 0.75 | **0.75** | 1.00 | 0 | 29 | 2,225 |
| H_no_rent | 0.76 | 0.70 | 1.00 | 0 | 18 | 1,539 |

表中的 task 注入精确率只回答“注入的任务是否本应注入”，不回答“是否选中期望事实”；后者看 fact 精确率与 expected-fact。E 的 18 条注入里 11 条是期望事实，其余是同 gap 其他事实。

- 裁决：
  1. E 的 task 级注入精确率 1.00、false injection 0；B/C/D 的 false injection 为 54/54/59。保留 E 为参考实现，不因 B/C 的 expected-fact 较低而调低门槛。
  2. 去掉 K=0 门的 F 退化到 B 级（false 54、精确率 0.413），确认 D-001 的硬门是载荷路径，不是装饰。
  3. G_seed4 把 expected-fact 从 0.70 提到 0.75、fact recall 0.2683→0.3902，但 facts 18→29、tokens 1,539→2,225、fact 精确率 0.6111→0.5517；保持 `select.seedCap=1` 默认，不因单一快照改配置。
  4. H 与 E 相同：本快照每任务只有一个 need、预算不紧，租金项没有竞争可扣；不能据此说租金无效，也不能据此证明有效。
  5. 本对照是离线选择评测，不执行宿主任务，不是 Task Success；不改变 activeCandidate，不放行生产 active。
- 证据：`eval/results/arms-retrieval-top5.json`（SHA256 `641ce274b0dc5dd84abb1a24dda03d6b355caf05c6bbb181e9a18e31dfd2df88`）、`.md`；`docs/evaluation-report.md` §2.4；`docs/evidence/README.md` §21；后续新增 arms metrics 回归 1 条；当前基线 164 tests / 160 pass / 4 skipped；含 live 164/164（`tests-full-20261128am.txt` / `an.txt`）。
- 限制：B/C 是字面近似，不是官方 0.5.42 插件真机；100 条标签仍为 v2 机器/assistant 标签；tokens 是事实 statement 估算，不含注入块框架；G/H 只改一个配置项，不是完整消融；检索排序有轻微非确定性。
- **状态**：implemented（诊断）；默认 `seedCap=1`、`lambdaToken=0.0002` 不变；生产 active 仍被 shadow-window 与 coverage-mode 阻塞。

## D-027 复核标签分级：external_llm_review 不得冒充 human_review（2026-11-28）

- 触发：用户 m09221 指出，此前称为"人审"的 20 条实际由模型执行，要求严格区分 human_review / external_llm_review / assistant_curated / synthetic_control；除非本人确认，不得写成人工标注。
- 裁决：
  1. 只承认四个标签值，定义在 `eval/review-labels.mjs`；`assertLabelSource` 拒绝其它值。
  2. 原 `eval/review/answers.human.json` 迁移为 `eval/review/answers.external-llm.json`，reviewer 改为 `external-llm-reviewer`，保留 `migratedFrom` 与 `migrationNote`；原 v1 评分输出保留为 `eval/results/review-answers.external-llm.schema-v1.{json,md}`，明确标注"v1 三维度，v2 不可重算"。
  3. 数据集标签映射：`human-review-2026-11-28` → external_llm_review（20），`assistant-curated-anchored-2026-11-28` → assistant_curated（60），`negative-control-2026-11-28` → synthetic_control（20）。当前 `human_review = 0`。
  4. 发布检查只接受 `labelSource === "human_review"` 且 reviewer 不匹配 `/assistant|self|external[-_ ]?llm|model/i` 的评分结果；`external_llm_review` 仍可记录、可对比，但不能过门禁。
- 证据：`eval/review-labels.mjs`、`eval/review/audit-v2.json`（labelSources 计数 0/20/60/20）、`test/unit/review-score.test.mjs`、`test/unit/release.test.mjs`。
- 限制：标签分级只解决"谁做的复核"，不解决"复核是否覆盖全部 100 条"；20 条 external_llm_review 只回答了 v1 的 3 个维度，其余 5 个维度为 null，不能当 8 维数据使用。
- **状态**：implemented；human_review 数据仍为 0 条。

## D-028 发布门禁检查覆盖判定质量，而不是模式名（2026-11-28）

- 触发：用户 m09221 明确"发布门禁应检查覆盖判定质量是否经过验证，而不是检查模式名是否为 strict"；旧门禁只读 `activeConfig.coverageMode === "strict" || tier2`，等于强迫改配置而不是证明质量。
- 裁决：
  1. 删除 `coverage-mode` 检查，替换为 `coverage-quality`；数据源 `eval/review/coverage-comparison.json`。
  2. 通过条件：`status === "reviewed"`、`labelSource === "human_review"`、reviewer 非模型、`samples >= 30`、`disagreementsReviewed >= 10`。三模式（inferred/strict/tier2）中"决策不一致的样本"必须是被复核的那批。
  3. `coverageMode` 保持 `inferred`、`tier2.enabled=false`；不为过门禁改配置。strict 与 tier2 作为并行实验组，由独立评估决定最终模式；inferred 若最好也可以成为正式生产模式。
  4. 占位文件 `eval/review/coverage-comparison.json` 当前 `status="pending"`，因此门禁 block；它不假装已复核。
- 证据：`tools/release-check.mjs`、`test/unit/release.test.mjs`、`docs/evidence/release-check.md`（`{"ok":false,"blocked":["shadow-window","human-review","coverage-quality"]}`）。
- 限制：对照脚本尚未实现，占位文件没有样本；三模式对照需在 Shadow 中真实运行并人工复核不一致样本后才可能变绿。
- **状态**：implemented；覆盖质量证据仍缺。

## D-029 Shadow 指标口径：注入 OTR 与 candidate OTR 分开（2026-11-28）

**问题**：m09221 要求 Shadow 期间统计触发来源、OTR、延迟与租金。原实现只有 `core/observability/metrics.mjs`，按 need 记录注入、没有刺激源维度；而且工具结果路径**完全不写 `need_admitted`**，指标看不到“工具触发的回忆”。

**决定**：
1. 新增 `core/observability/shadow.mjs`（纯函数）+ `tools/shadow-metrics.mjs`（CLI）。刺激源固定为 `user-message` / `tool-result` / `tool-start` / `unknown`；pre-step 与工具路径统一走 `logAdmission(need, stimulus, state)`。
2. **OTR 分母是全部 admitted needs**，不是只算注入的；`answered` = 注入 ∪ 有覆盖理由的弃权（`gap_not_covered` 等），`no_candidates` 不算回答。
3. 新增 **candidate OTR**：某 need 在 admission 后 `onTimeSteps` 步内是否在决策里出现过非空候选。原因：注入 OTR 被 K=0 门混淆——事实按时到达但不覆盖缺口是正确弃权，不是迟到召回。两个指标分开，避免把“克制”读成“失败”。
4. `neverAvailable` 按“之后任何 pre_step 决策都没有该 need 的候选”判定，不用 `stepAtReady` 算术，因为异步回调的 step 计数滞后。
5. 租金是估计值：`committedTokens × lambdaToken × horizonRequests`，报告里明确标注不是实测任务成本。

**真机证据**：`session-fded711d-8154-4ebf-b473-6aa31b350ce9`（shadow、mock LLM、`_work/reflex-shadow-tool`）。`pwsh` 报错 → `need_admitted`(stimulus=tool-result, R3, recovery/failure_cause) → 异步 route B 275 条 / 111ms → step2 决策前就绪 → K=0 两次 `abstain_no_gap_coverage`（64 候选）。指标：toolTriggered 1/0、candidate OTR 1/1、injection OTR 0/1、answered 1/1、rent 0。

**限制**：1 会话 3 决策；不能外推。14 天窗口、跨项目/任务类型分布仍需真实时间。

## D-030 同步召回预算真正强制 + 工具触发的兜底同步（2026-11-28）

**问题**：`syncBackendCalls: 1` 只存在于 `core/config/limits.mjs` 与文档 §4.4，代码从未检查；m01001 第 4 条要求“预算校验做成自动化测试”。

**决定**：
1. `BudgetController.reserveSync(sessionId, turn, needId)`：每回合 1 次，超限抛 `BudgetExceeded("syncBackendCalls")`；`startTurn` 重置 `syncTurn`。
2. pre-step 同步召回前先 `reserveSync` + `reserveHttp`，并置 `need.syncAttempted = true`；`BudgetExceeded` 写 `sync_budget_exhausted`，其它异常写 `sync_recall_failed`。
3. **兜底**：如果本步没有新的 blocking need，但存在“由工具错误 admitted、blocking、当前无候选、尚未 syncAttempted”的 open need，就走这条一次性的有界同步召回。否则工具错误的 need 只能等异步预取，赶不上紧接着的决策。

**代价**：同步召回最多阻塞 500ms（`syncBudgetMs`），超时 fail-open。这是 v3.1 §3.3 允许的唯一同步通道，不是新增通道。

**测试**：`test/integration/app.test.mjs`「a blocking need admitted by a tool error gets the one bounded sync recall」（同回合第二次被 `sync_budget_exhausted` 拒）；`test/unit/budget.test.mjs` 两个用例。

## D-031 Coverage 三模式对照与“零分歧”门禁（2026-11-28）

**要求**（m09221）：同一真实认知需求、同上下文、同候选池、同预算，inferred/strict/tier2 各自独立选择，记录三种结果但不注入、不改 Agent 决策；三模式不一致样本是重点复核对象；最终模式由独立评估决定，门禁检查覆盖判定质量而不是模式名。

**实现**：`eval/compare-coverage.mjs` 对 100 条 v2 任务各发一次真实 `find`（top5、read_content），候选池不回填期望；`structuredClone(baseConfig)` 后只改 `select.coverageMode`，逐条比较决策与事实集。tier2 未接端点，写 `unavailable`，不伪造。

**结果**：inferred 18 注入、strict 18 注入、disagreements 0、检索错误 0。grounding 硬门生效后 strict 在这套数据上不再改变决策（旧 0.52 来自无 grounding 的旧机器标签集，不可并列引用）。

**门禁**（改 `tools/release-check.mjs`）：`coverage-quality` 要求 `status="reviewed"`、`labelSource="human_review"`、reviewer 非模型、samples ≥ 30，并且：
- 有分歧（`disagreements > 0`）→ `disagreementsReviewed ≥ 10`；
- 无分歧（`disagreements === 0`）→ `samplesReviewed ≥ 30`。

理由：0 分歧是合法结果，但“没人看过”不是证据；不能因为对照没找到分歧就自动放行。

**当前状态**：`eval/review/coverage-comparison.json` = `pending-review`，coverage-quality 仍 block。0 分歧 ≠ 等价 ≠ 正确。

## D-032 中文问句的实体抽取：全角问号与疑问前缀（2026-11-28）

**问题**：`extractEntities` 的中文分支只在 `[：:，,。；;\s]` 或行尾前截取 2–8 个汉字。因此 `什么是合成消息？` 既不在 `？` 前命中，也会在命中时把“什么是”一起吞进实体。后果是中文定义类问句没有 focus entity，grounding 把每个候选都判成 `no_focus_entity`，正确弃权和“根本没找对实体”无法区分。

**决定**：把全角问号/感叹号/顿号加入 lookahead，并在命中后剥离 `请/说明/请问/什么是/什么叫/什么/如何/怎么/怎样/为什么/哪些/哪个/哪种/多少/是否` 前缀；剥离后长度 <2 丢弃。

**验证**：`extractEntities("什么是合成消息？")` → `["合成消息"]`；offline gate 在 5 条 stub 事实上准入 F005（此前全部 `no_focus_entity`）；真机 coexist 会话因此能注入。测试 `test/unit/parser.test.mjs` 新增 1 例。

**边界**：这仍是词面/模式抽取，不是 NER；英文缩写与中文混合的长实体可能只截到前 8 字。它改善“中文问句有焦点实体”，不承诺实体识别准确率。

## D-033 官方插件与 Reflex 真机共跑：stub 隔离（2026-11-28）

**要求**（m09221）：不能长期只靠 import 官方函数的契约测试。

**做法**：`probe/ov-stub.mjs` 提供本地 OpenViking 兼容端点并记录每个请求；`probe/coexist.patch.yml` 同时加载官方 0.5.42（`endpoint` 指向 stub、`autoRecall/autoCapture=true`）与 Reflex（active、同 stub）。两边都只打 stub，**生产记忆基线零写入**；这是刻意选择：真机共跑若指向生产，官方 `autoCapture` 会把探针文本写进 `plugin.dsh` 配置层允许的摄取队列，无法在不改生产的前提下撤回。

**结果**：同一 headless 会话内官方完成 session 创建、5 次 capture、commit；Reflex step2 注入 seq=28；官方 capture 的 5 条消息不含自己的 seq13，也不含 Reflex 的 seq28（日志中搜 `<memory-reflex`/事实正文均 false）。契约测试与运行时观测一致。

**边界**：服务端是 stub，因此本证据只证明“两个插件能同时运行且官方摄取会跳过合成消息”，不证明官方在真实 OpenViking 上的排序、去重、commit 语义；一个会话、一个 prompt、mock LLM。

## D-034 SIGKILL 窗口：注入已落盘、快照丢失的恢复（2026-11-28）

**实测窗口**：一次真机注入的审计时序是 `txn_prepared` 13:36:06.746 → `txn_persisted` 13:36:06.752（seq=25）→ `state_saved` 13:36:06.756。宿主落盘与插件写快照相隔 5–10 ms。进程若死在这段窗口，注入消息永久留在会话，快照却不存在。

**后果（修复前复现）**：删除该会话快照后恢复同一会话，turn 12 step 2 再次注入同一事实，`txn_persisted` seq=165、164 tokens，而 seq=25 的同一事实仍在请求里。同一事实的永久租金翻倍，账本计了两笔。

**决定**：新增 `core/state/recover.mjs`。在 `agent/created` 且恢复后的 `injectedSeqs` 为空时，扫描 `agent.session.log` 中 `source.kind === "plugin:dsh-memory-reflex"`、`surfaceOp === "append"` 的 `user/message`，重建 seq、need id、F 编号与估算 token，写入 `state.injections`（`recovered:true`）与 `state.injectedSeqs`，并以 `estimated:true` 水合账本，同时写 `state_recovered_from_surface`。`core/select/pipeline.mjs` 的“已知事实”判断改为内部 id 或 nativeId 任一匹配（块里只打印 F 编号）。

**验证**：修复后同一会话 `state_recovered_from_surface {injections:2, facts:2, tokens:328, seqs:[25,165]}`；turn 14 step 2 `abstain already_injected`，该回合 `txn_prepared` 为 0。单测 `test/unit/recover.test.mjs` 3 条；集成 `test/integration/app.test.mjs`「recovers an injection whose snapshot was lost between publish and save」。

**边界（必须随结论一起引用）**：删除快照是窗口建模，不是真 SIGKILL；恢复依赖 `agent.session.log` 保留旧消息，日志被折叠/截断后仍会重复；块只含 F 编号，nativeId 仅与经过 scope 校验的候选池联合使用，不能当全局键；need 状态不恢复，恢复回合靠 `already_injected` 弃权而非续用旧 need。证据 `docs/evidence/G04-sigkill-recovery.txt`。

## D-035 工具结果触发的回忆：实体继承与词面下限（2026-11-28）

**问题**：`onToolResult` 构造刺激时写死 `entities: []`，而 grounding 的硬门要求焦点实体；因此每一次工具错误产生的 recovery need 都被判 `no_focus_entity`，工具触发的回忆在 active 模式下永远无法注入。m09221 明确要求把“工具结果触发的回忆”当作重点，不是只看用户输入。

**决定**：
1. 工具结果刺激的实体 = 本会话已观测的任务实体（`state.entities`，来自用户问句与工具参数）在前，错误文本中识别出的标识符在后；丢弃 `stderr/exception/error/cannot/open/access/denied/timeout/exit/code/command` 等通用词，只保留含数字、路径符号、连续大写或中文的 token，最多 8 个。
2. 词面相关下限（`select.minRelevance`）不对 `need.source.type === "tool-result"` 生效：这类 need 的 question 是机器输出，词重叠不是相关信号。grounding（焦点实体 + 同子句缺口）对包括工具 need 在内的所有 need 仍是硬门。

**验证**：真机会话 `session-5a0de4aa-2fcf-46ce-9163-6f584650f5d5`，单条用户消息「COM15 打不开怎么办？」；step1 工具报错 `cannot open COM15: access denied` → 准入 recovery/failure_cause；step2 无新用户消息即注入 F006（seq=25，157 估算 token；事实组 59 token）；step3 该 need `already_injected` 弃权。注入块见 `docs/evidence/G02-tool-triggered-recall.txt`；审计 `G02-tool-triggered-recall.jsonl`。

**边界**：stub 只有固定小话题且该事实专为这个错误而写，证明的是机制而非真实语料上的召回质量；LLM 与工具失败都是脚本化的，宿主/会话/pre-step/持久化是真的。连续同类失败会按步重复准入新的 recovery need，属于检测器去重问题，本轮未处理。

## D-036 Shadow 部署到桌面 profile 与 shadow 日志修复（2026-11-28）

**背景**：m09221 要求真实会话 shadow 连续运行 ≥14 天，当前离线审计只有 0.18 天。用户同日批准方案 1：把插件加载到日常 desktop profile，仅 shadow、不注入、不改 OpenViking 与官方插件，并要求备份、可回滚、禁止自动转 Active。

**部署**（`C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml`）：
1. 先备份为 `cordis.patch.yml.bak-reflex-20261128`，复制前后 SHA256 均为 `36a49e76890c6a8d8eb83317899817efac168a1b474f7058a1f4661aea9e6127`。
2. 只**追加**一个 `- insert` 条目；原有条目未改。官方插件由 profile 的 bundle list 加载，未触碰。
3. 配置：`mode: shadow`、`coverageMode: inferred`、`tier2.enabled: false`、`retrieval.route: find`、`maxTopics: 5`、`credentialsFile: ~/.openviking/ovcli.conf`、审计与快照落在 `D:/OpenVikingData/_work/reflex-shadow-window/`。
4. 凭据只在请求时从 CLI 凭据文件读取，不写入 YAML、日志或审计目录；`shadow: { logPath }` 指向独立 shadow 记录。

**修复**：`shadow_decision` 原先只写 decisions 日志，`shadow.logPath` 会被创建但从不写入（配置项是死的）。`core/runtime/app.mjs` 的 controller logger 现在对 `shadow_decision` 同时写 `loggers.shadow`；集成测试读该文件断言。

**验证**：
- CLI 拒绝 `--profile desktop --dump-config`（“profile desktop is managed exclusively by the Electron application”），改用 PyYAML 解析：18 个顶层条目、insert 存在、其余条目逐字未变。
- 等价 headless patch（stub）：`shadow_decision` 157 估算 token、事实 `Fc631569c41`、`shadow.jsonl` 有 1 行、`txn_prepared` 0、无 `injection-ledger.jsonl` ⇒ shadow 既不注入也不占注入预算。
- 同一配置指向真实 OpenViking 0.5.3：`find` 返回 5 items / 3 documents、无 401（凭据文件生效）；随后的 `read` 触发 `httpCallsPerNeed` 预算错误，按 fail-open 记录，未注入。

**回滚**：`Copy-Item -LiteralPath 'C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml.bak-reflex-20261128' -Destination 'C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml' -Force`；或把该条目 `mode` 改为 `off` 后重启 DSH。

**边界**：本会话就是正在运行的桌面应用，GUI 重启后的装配尚未观测；14 天窗口从部署后开始累计；这不改变 Active 的 blocked 状态，也不产生人审标签。

**证据**：`docs/evidence/shadow-window-deploy.txt`；`manifest.json` 的 `acceptance.evidence.shadowDeployment`。


## D-037 Shadow 内的 Coverage 三模式对照（2026-11-28）

**要求**（m09221）：在 Shadow 里做 Coverage Comparative Evaluation——同一真实认知需求、同上下文、同候选池、同预算，inferred/strict/tier2 各自独立选择，记录三种结果但不注入、不改 Agent 决策；三模式不一致的样本是重点复核对象。

**实现**：
1. 新增 `coverageComparison: { enabled: false, modes: [inferred, strict, tier2] }`；`enabled` 只在 `mode=shadow` 允许，其它模式在 `normalizeConfig` 直接 `ConfigError`，避免 Active 里出现“跑了对照却没用”的假功能。
2. `core/select/compare-coverage.mjs` 对同一 `needs / candidatesFor / graph / runtimeFacts` 调三次 `select()`，只替换 `select.coverageMode`；tier2 不是 coverageMode，而是 inferred 规则 + 已有语义标注，`tier2.enabled=false` 时记 `unavailable`，不伪造。
3. `onPreStep` 在 shadow 且开关打开时写一行 `coverage_comparison`（sessionId/turn/step、`disagree`、三模式 decision/facts/tokens），在任何注入、need 状态迁移、账本写入之前；异常写 `coverage_comparison_failed`，不影响宿主回合。
4. `tools/coverage-shadow.mjs` 从审计目录聚合：会话数、比较次数、分歧数与分歧率、各模式 inject/abstain/事实/token，保留最多 50 条分歧样本。

**真机**：`probe/reflex-coverage-shadow.patch.yml`（shadow、真实 OpenViking、mock LLM、top5），prompt「必须按 topics 记忆类型职责边界处理，具体是什么？」→ 3 次 pre-step 比较，inferred 与 strict **全部弃权**、tier2 `unavailable`、分歧 **0**；无 shadow 注入、无 `txn_*`。聚合 `eval/review/coverage-shadow.json`。

**解读**：这与 D-031 的 100 任务对照一致——grounding 硬门生效后，strict 在该语料上不再改变决策；0 分歧**不是等价证明**，只说明这批 need 没有触发答案形状差异。分歧样本需要真实会话里出现“事实提及实体但答案形状不符”的情况，不能靠调阈值制造。

**边界**：tier2 仍无模型端点，三模式对照实际只有两模式；shadow 对照的候选池与真实选择相同，但它的“正确性”仍需人审；`coverage-quality` 门禁仍要求人工复核，不因本对照自动放行。

## D-038 工具失败判定必须锚定行首标记（2026-11-28）

**问题**：`onToolResult` 用 `isError || /error|failed|exception|denied|timeout|ENOENT|EACCES/i.test(text)` 判定失败。真实桌面 shadow 首小时里，“读源码/读日志/回显文档”这类**成功**结果只要正文出现 `error`（例如 `BudgetExceeded`、错误类注释）就被当成工具失败，产生 recovery need：16 个真实 need 中多数是这种假阳性，候选池 64 条、全部 `gap_not_covered` 弃权。

**决定**：
1. 新增 `core/util/text.mjs` 的 `looksLikeFailure(text, head=400)`：只认**行首**失败标记（`[stderr]`、`[error]`、`Traceback`、`Exception`、`Fatal`、`error:`、`failed`、`npm ERR!`、`access denied`、`permission denied`、`timed out`、`timeout`、`ENOENT`、`EACCES`、`exit code: N`），只看前 400 字符。
2. `app.mjs` 的 `stimulus.isError = Boolean(result.isError) || looksLikeFailure(text)`；`detector` 的 R3 只看 `s.isError === true`，删除原先任意位置匹配的 `ERROR` 正则。

**验证**：真机 `probe/reflex-not-an-error.patch.yml`（mock 返回成功输出 `1: import BudgetExceeded from errors.mjs // error class`）：`tool_result_observed.isError=false`，只准入 user-message need，无 recovery need、无注入。回归 `test/unit/detector.test.mjs` 新增“仅提及 error 的结果不是失败”。

**边界**：锚定规则按行首，若某工具把失败信息放在长前缀之后（超过 400 字符或非行首）会漏判；宁可漏判也不制造假 recovery need。该修复只影响后续会话，已写入的桌面 shadow 日志保留原样。

## D-039 Shadow 观察窗按 shadow-mode pre-step 计数（2026-11-28）

**问题**：`tools/shadow-window.mjs` 只统计 `shadow_decision` 行。`shadow_decision` 只在 shadow 算法**决定注入**时写；真实桌面 shadow 连续 227 次决策全部正确弃权，因此窗口显示 0 天/0 决策，把“长时间正确弃权”误判成“没跑”。

**决定**：窗口同时统计 `kind=shadow_decision` 与 `kind=pre_step_decision && mode==="shadow"` 的行；`active` 的 pre-step 不计入。来源字符串写明口径。

**验证**：真机桌面审计 `D:/OpenVikingData/_work/reflex-shadow-window/audit`：227 次决策、2 个 session、0.02 天（first 2026-11-28T14:04:31.709Z，last 2026-11-28T14:34:59.319Z）。证据 `docs/evidence/shadow-window-desktop-20261128.json`；单测更新为“shadow pre-step 计入、active 不计入”。

**边界**：0.02 天仍远低于 14 天门禁，只证明计数口径正确；决策质量另见 D-038 与评估报告。

## D-040 重复的工具失败不重复创建 recovery need（2026-11-28）

**问题**：每次相同的工具失败都会新建一个 recovery need。第一次注入后 need 变为 `partially_satisfied`，`admit()` 的去抖只检查 `status === "open"`，所以第二次相同失败会再次准入、再次检索、再次注入同一事实。桌面 shadow 首小时里连续失败会放大 need 数与召回开销。

**决定**：
1. 工具失败计算 `failureSignature(text)`：小写、UUID/路径/十六进制/数字归一为占位符、取前 200 字符。
2. `admit()` 新增 `isDuplicateFailure`：同工具、status 为 `open|partially_satisfied`、`createdAtStep` 在 `need.failureDedupeSteps`（默认 10）内、signature 的 bigram Jaccard ≥ `need.failureSimilarity`（默认 0.75）→ 拒绝，理由 `duplicate_failure` 并记录 `existing`。
3. 用户提问不参与该去重（`source.type !== "tool-result"` 不生成 signature），不同失败（denied vs timeout）签名不同，仍各自建 need。

**验证**：真机 active 会话 `session-a128c6e4-c81a-4ce4-8a8d-9a02add5935e`（`probe/reflex-failure-dedupe.patch.yml`，mock 连续两次相同 `cannot open COM15: access denied`）：第 1 次准入并注入 F006，第 2 次 `need_rejected reason=duplicate_failure existing=need-1ff161f4…`，三次 pre-step 决策为 abstain/inject/abstain，账本 1 条。

**边界**：按相似度合并，两个措辞不同但根因相同的失败可能各建一个 need；10 步窗口外会重新准入；签名只看工具失败文本，不看退出码结构。

## D-041 真实工作负载回放（2026-11-28）

**背景**：m09221 要求真实多步 Agent 轨迹与「工具结果触发的回忆」证据；当前没有可用模型凭据，不能做 Task Success。历史 session 日志本身包含真实用户消息与真实工具结果，可以在不调用模型的前提下驱动检测器与检索。

**方法**：`eval/lib/session-log.mjs` 解码多帧 zstd；`stimuliFromEvents` 只保留 `user/message` 的 `source.kind==="user"` 和 `tool/result`；`eval/replay-workload.mjs` 对每个会话重放检测器，对每条准入 need 用 `buildQuery` + 真实 OpenViking `find`（top5、`read_content:true`）+ 生产 `select` 决策。样本 32 会话、45 条用户消息、467 条工具结果。

**结果**：75 条 need，3 次注入（4.0%）、72 次弃权；检索 p50/p95 103/141ms、0 错误；27 次工具失败（5.8%）触发的 14 条 recovery need 全部 K=0 弃权；覆盖拒绝以 `entity_mismatch`/`low_relevance` 为主。

**决定**：
1. 只作为**描述性运行证据**，不据此调阈值，也不把注入/弃权称为正确；没有标签。
2. 口径是 need 级，不是 step 级：并发 need 在生产块内按 fact 去重，因此 token 数是上限；不得与 shadow 的 step 级 OTR 混算。
3. 观察到长任务 brief 的 `question` 截断到 160 字（两次注入都来自此类消息），但无法判断必要性，**不修改行为**；待人工标签后单独裁决。
4. delegated/subagent prompt 的 `source.kind` 仍是 `user`，回放用文本启发式分类，仅用于描述，不作为检测规则。

**证据**：`eval/results/workload-replay.json`（SHA256 a8d1c71f…1ee5）、`.md`；`test/unit/session-log.test.mjs` 3/3；docs/evidence/README.md §32。

**限制**：无模型、无注入、无任务结果；检测器状态每会话重置；不模拟跨步重试；没有 human_review 标签。

## D-042 记录长消息与问题长度，量化 160 字截断风险（2026-11-28）

**背景**：D-041 的真实工作负载回放显示 45 条用户消息中 19 条是 delegated/subagent 任务 brief、5 条是长 human brief；`need.question` 对长消息只取前 160 字，而回放的 3 次注入有 2 次来自这种长 brief。没有标签判断其必要性，因此**不改检测行为**，但 14 天 shadow 需要能直接统计这一风险。

**决定**：
1. `need_admitted` 增 `questionChars`、`stimulusChars`、`longMessage`（仅 `user-message`，长度 >800；tool-result 为 null）。纯观测字段，不参与准入或选择。
2. `computeShadowMetrics` 增 `needs.longMessage = {admitted,userMessages,share,questionChars:{p50,p95,n}}`；旧日志没有这些字段时计入 `admitted=0` 并在 Markdown 标明，不反推。
3. 不在本决策中修改 160 字截断；是否改用问句抽取或长度门，等 human_review 标签或 shadow 数据显示注入质量受损后再裁决。

**验证**：`test/unit/shadow-metrics.test.mjs` 新增长消息用例（1/2、p50 101、p95 154.1，线性插值）；`test/integration/app.test.mjs` 断言工具结果 `longMessage=null`、`questionChars>0`。标准套件 195 tests / 191 pass / 4 skipped；live 195/195。

**边界**：桌面正在运行的应用加载的是修复前代码，重启前不会写这三个字段；旧窗口的 `longMessage=0` 是“未记录”不是“没有长消息”。

## D-043 真实弃权的检索深度诊断（2026-11-28）

**问题**：D-041 的 72 条真实弃权里，有多少是“知识不存在”（K=0 正确）而不是“top5 没把 topic 带回来”？

**方法**：`eval/diagnose-replay-breadth.mjs` 对弃权按 stride=2 抽样（36 条），用同样的 `buildQuery` 把 `maxTopics` 从 5 提到 14，其余配置不变；实体从存储的 160 字问题重抽，**不是原始整条消息的实体**，所以只能作为方向性诊断。

**结果**：34/36 仍 `gap_not_covered`，2/36 转为注入；候选池平均 2.46×。两条翻转都是 R1 长问题/brief，事实主题相关但无法判定必要性。

**决定**：不把默认 `retrieval.maxTopics` 从 5 调大。理由：(a) 没有 human_review/Task Success 标签，2 条翻转可能是必要背景也可能是噪声；(b) 14 topic 的候选与传输成本是 5 的 2.46×，而 shadow 观测窗的主证据仍是 step 级注入质量；(c) 该诊断保留为“弃权结构”证据：真实弃权以知识缺口为主，检索深度不是主因。

**边界**：抽样 36/72、实体重抽、无标签；`gap_not_covered` 里仍可能混有 5-topic 能覆盖但解析/抽取失败的情况，本诊断不能区分。


## D-044 任务框架取代前 160 字作为需求语义来源（2026-11-29）

**问题**：m11422 审计指出，检测器把用户消息截到 160 字作为唯一任务理解依据；长 brief 的真实决策需求常在后半段，且 delegated/subagent prompt 与人类输入在 `source.kind` 上不可区分，导致 18 条 delegated brief 被当成用户知识需求。

**决定**：
1. 新增 `core/need/task-frame.mjs`：`extractTaskFrame(text)` 提取 `goal`、`ask`、`question`（≤600 字，不再 160）、`constraints`、`deliverable`、`checkpoint`、`delegated`、`backgroundChars`；goal 排除约束句，没有 goal 时 question 只取最后的 ASK，不拼约束。
2. `isCheckpointMessage`/`isDelegatedMessage` 命中时不产生用户 need，只写 `stimulus_suppressed reason=delegated_checkpoint`；任务框架仍存入 state，供后续工具问题继承上下文。
3. R13 成功观察在 delegated 任务中关闭；工具问题通过 `toolQuestion({taskSummary,tool,args,detail,outcome})` 明确 start/success/error 三种语义。
4. 仍保留 600 字上限作为资源边界，但它是任务框架的 budget，不再是唯一理解依据。

**验证**：`test/unit/task-frame.test.mjs` 4/4；app 集成测试覆盖 checkpoint、delegated 与 delegated 下的 R13 抑制；真实回放 v9 中 18/24 条用户消息被识别为 delegated 并抑制准入。

**边界**：文本启发式无法解析所有委托格式；checkpoint 判据是格式标记，不读取宿主元数据；taskFrame 仍不是模型的真实 nextDecision。

## D-045 事件焦点实体与成功工具观察（2026-11-29）

**问题**：旧实体抽取把整段文本里的动作词、路径、问题词都当实体（如“打不开怎么办”），R13 不存在；成功工具结果几乎不产生需求。

**决定**：
1. `core/facts/parser.mjs` 重写 `extractEntities`：`Phase 5.9.3` 作为整体短语；英文标识符 3–64 字符，中文 2–16 字；过滤动作/疑问/泛化词与参数名；路径取 basename；剥离“什么是/如何/为什么”等前缀与尾部“有为是”。
2. `core/need/signals.mjs` 新增 `technicalEntities`、`novelEntities`、`conflictsWithInjected`、`isInvestigativeTask`。
3. 工具结果的成功路径只在“调查型任务 + 非重复 + 非 delegated + 有新的标识符型实体”时触发 R13；错误路径的焦点实体优先取错误文本，成功路径优先取新观察。
4. R11 只在注入事实与新观察共享同一 subject 时判 polarity/value/version 冲突，避免“任意数字不同”式误报。

**验证**：`test/unit/signals.test.mjs` 3/3；`test/unit/parser.test.mjs` 6/6；app 测试 R11/R13；回放 v9 中 R13 准入 5 条、R5 18 条，且 R13 全部弃权而非强行注入。

**边界**：新实体不等于知识需求；R13 故意窄，宁可漏检也不把每个新词变成检索。别名只支持文本中显式出现的写法，不做 embedding 消歧。

## D-046 R5/R4/R11/R9 的真实路径接线（2026-11-29）

**问题**：m11422 指出四条规则此前只在 detector 单测里成立，真实路径没有输入：R5 未从工具启动取实体、R4 只看错误且未在结果路径记录调用、R11 没有可见注入、R9 没有压缩事件。

**决定**：
1. R5 只读工具参数的自然语言意图（`description/query/intent/reason/purpose`），不读代码/路径；`isIdentifierLike` 过滤后最多 1 个新实体，扩展名文件不触发。
2. R4 在 `onToolResult` 也写入 `state.execHistory`，因此宿主只发结果、不发 pre-execute 时仍能检测重复；同一 `callId` 排除自身。
3. R11 从可见注入（shadow 用 shadowInjections）取事实，检测 polarity/value/version 冲突。
4. R9 在该 step 的 `surfaceOp.replace` 覆盖已注入 seq 时，以压缩摘要构造 condition need。
5. 每条规则都有真实事件→Need 的集成测试，不只测 detector 函数；测试输入是 `onToolStart`/`onToolResult`/`onSessionEvent`，断言 `need_admitted.ruleId`。

**验证**：`test/integration/app.test.mjs` 36 条，覆盖 R5/R4/R11/R13/R9/checkpoint/delegated；回放 v9 的 byRule 为 R5 18、R13 5、R3 5、R1 1。

**边界**：R5 的意图字段只覆盖本机常见工具；工具参数没有自然语言描述时不会触发。R9 只处理可观测的 surface replace，不处理压缩服务内部状态。

## D-047 补充召回的证据版本门与同步回合上限（2026-11-29）

**问题**：真实 shadow 中 95.2% 的异步召回来自 `post_execute_supplement`，同一未变化 need 被反复调度；同步预算耗尽后每个 need 仍各试一次。

**决定**：
1. `AgentState.evidenceVersion` 在用户任务框架、新的冲突/失败实体、成功新观察、压缩摘要时递增；`RecallScheduler` 的 supplement 在 `meta.evidenceVersion === state.evidenceVersion` 时直接 `recall_suppressed why=no_new_evidence`，不再依赖 backoff 次数。
2. 无害成功结果里的新路径不再 bump evidence；只有 `conflicts || (isError && newEntities.length) || successNovelty` 才算新证据。
3. `syncTurnExhausted` 每回合重置；同步预算第一次耗尽后，同回合后续 need 写一次 `sync_turn_suppressed why=budget_exhausted` 并跳过，不再逐 need 重试。
4. 调度器可通过 `deps.recall` 注入，便于集成测试断言调用次数。

**验证**：app 测试 “supplemental recall is suppressed without new evidence” 断言第一次 schedule、第二次 `no_new_evidence`；“sync budget exhaustion is not retried per need” 断言只尝试一次；`test/unit/recall.test.mjs` 覆盖取消与 TTL。

**边界**：证据版本是保守门；如果新证据来自未被观测的状态变化，supplement 会漏一次，等下一次 bump 再补。同步预算是每回合 1 次，不是每 need。

## D-048 跨 Need 与版本感知的事实去重（2026-11-29）

**问题**：不同 need 可以在同一 step 选中同一条可见事实；旧 `isKnown` 只看 fact id，文档 revision 变化后仍被当作已注入。

**决定**：
1. `factKey = id + ":" + revision`；`knownFactRevisions` 记录每个可见事实的 revision。
2. 同一 id 但 revision 不同视为 stale，可重新选择；恢复块没有 revision 时仍按 nativeId 认已知。
3. `select()` 在一次调用内维护 `claimed` Set，`freshCovered` 与依赖闭包都排除已声明事实；全部被声明时返回 `already_selected`。
4. 选择流水线仍按完整事实组装配，不截断。

**验证**：`test/unit/selection-dedupe.test.mjs` 3/3（跨 need 去重、revision 变化可再注入、同 revision 视为已注入）；app 测试的二次 pre-step 弃权。

**边界**：revision 来自解析时的 `docRevision`/正文哈希；如果源文档没有 revision 且正文变化未被检索到，仍可能把旧事实当已知。

## D-049 Tier2 真实模型隔离评估（2026-11-29）

**目的**：m11422 要求 Tier2 不再停留在“接口已实现、默认关闭”，在隔离环境接真实模型，评估其对 need 生成/修正与事实必要性的增量贡献。

**方法**：`eval/tier2-real-eval.mjs` 取 v2 的 20 条任务（10 正/10 负），事实来自 `eval/snapshot-v2`，调用本地 Ollama `qwen3.5:4b` 原生 `/api/chat`（`stream:false, think:false, format:"json"`），同时测事实覆盖判定与 gap 推断；eval-only 超时 45,000ms，生产 cap 仍是 1,500ms。

**结果（2026-11-29 首次运行）**：coverage tp8/tn10/fp0/fn2，accuracy 0.90，precision 1.00，recall 0.80；gap inference 19/20=0.95；延迟 p50 4,189ms、p95 6,097ms。4 条 pilot 的 coverage 只有 0.50，说明小样本波动大。2026-11-30 复跑同一 20 条时 p50/p95 为 3,677/5,394ms，复跑结果在 `eval/results/tier2-real-20261130-20.json`；原始 2026-11-29 结果文件保留在 `eval/results/tier2-real-20261129.json/.md`，上面的 4,189/6,097ms 即其内容。

**裁决**：
1. 只作为隔离实验证据，不改变 `tier2.enabled=false` 的生产默认，也不把 0.90 当 gold。
2. 两个 false negative 是标签问题（REV-005 的期望事实本身否定 MVP 版本；V2-P021 的期望事实是“第一版配置”里的 topK），说明机器标签会奖励词面重叠。
3. 本地模型延迟是生产 cap 的 2.7–4 倍，不能直接进同步路径；若未来启用，只能异步/离线复核。
4. 真实模型评估不绕过权限与项目隔离：Tier2 输入仍受 scope 校验，结果只影响属性/缺口判定。

**证据**：`eval/tier2-real-eval.mjs`、`eval/results/tier2-real-20261129.json/.md`（首次）与 `eval/results/tier2-real-20261130-20.json/.md`（复跑）；D-021 的接线不变。

## D-050 修复前后同条件回放与真实标注模板（2026-11-29）

**方法**：在 `6be7933`（修复前）建独立 worktree，用同一 `EVAL_MAX_SESSIONS=28`、同一 24 个真实 session、同一 OpenViking scope、同一 top5 重放；修复后同条件跑 `workload-replay-v9`。两者都是 current-memory counterfactual，不是时间正确的历史验证。

| 指标 | 修复前 6be7933 | 修复后 v9 |
|---|---|---|
| sessions / events | 24 / 3,511 | 24 / 3,511 |
| user messages | 24（delegated 18） | 24（delegated 18） |
| tool starts / results | 0 / 278 | 278 / 278 |
| admitted needs | 56 | 29 |
| by rule | R2 17、R12 11、R7 10、R1 6、R3 11、R4 1 | R5 18、R13 5、R3 5、R1 1 |
| injections / tokens | 0 / 0 | 1 / 52 |
| 重复 rule+question need | 35 条（4 个键） | 8 条（4 个键） |
| 检索 p50/p95 | 未记录 | 123/166 ms |

**解释**：修复前 56 条 need 主要来自 delegated brief 的关键词规则，且没有工具启动/成功观察路径；修复后 delegated 被抑制、R5/R13 接管，need 数下降 48%，同时出现 1 次有来源的注入。不能把“need 数下降”直接称为漏检减少；真正的漏检/误检要用标注模板测。

**标注模板**：`eval/annotation/build-annotation-set.mjs` 从 v9 的 29 条准入 need 与 527 条 silent step 中分层抽 59 行（29 准入 + 30 silent），隐藏检测器决策、候选数、gate 与选中事实；`labelSource` 初始为 `unannotated`，只有人填 `human_review` 才算人审。模板不包含机器期望标签，避免用插件输出自证。

**未测**：必要性、漏召回、Task Success、决策收益都需要这 59 行的人工标签；重复检索率与 OTR 需要 shadow 调度日志，而回放是一次性 need→检索，不模拟 supplement 调度。不得用本表替代这些指标。

**证据**：`eval/results/workload-replay-v9.json/.md`、`eval/results/workload-replay-pre-repair-6be7933.json`、`eval/annotation/real-workload-20261129.json`、`workload-replay-v9` 的 SHA256 见 docs/evidence/README.md。

## D-051 认知上下文审计：只有 taskFrame 进入算法（2026-11-29）

**审计结论**：修复前 `cognitiveContext()` 的 12 个字段只被 `summarizeContext` 写进 `cognitive_context` 日志，detector/query/select 都不接收；`taskSummary` 来自 `noteUserText` 对首段 clip 200 字，没有 taskStage/nextDecision。

**修复**：把 `taskFrame` 作为真正输入：用户消息的 question/entities 来自 taskFrame；工具问题用 taskFrame.question 作为任务上下文；delegated 任务保留 frame 但抑制需求。其余 recentTools/lastError/knownTopicUris/pressure/entities 仍只用于审计与查询构造的辅助字段，不声称它们参与必要性判定。

**边界**：没有运行时 API 暴露模型即将作出的具体决策；插件只能用 taskFrame + 最近工具结果近似“下一步需要什么”，不得声称能预测 nextDecision。

## D-052 本机 OpenViking 0.5.3 的检索事实复核（2026-11-29）

**复核**：`POST /api/v1/search/find` 空 query + `target_uri` 返回 400；加 `context_type:"memory"` 可枚举目录。`POST /api/v1/search/search` 的 context 模式拒绝 `target_uri`。top5 真实检索 p50 123ms/p95 166ms。每个 topic 返回全文，解析器一次可产生 300–500 条 F 行，但生产 app 的 `limits.maxCandidates=64` 会在进入选择器前截断；回放统计的是截断前的原始解析数，不能把 419/333/341 说成选择器实际评估数。

**决定**：默认 `retrieval.maxTopics=5` 保持；不因候选数大而调阈值；事实级检索端点不存在，topic 级检索是当前能力边界。

## D-053 已知限制问题不得被版本/参数事实满足（CASE-C，2026-11-29）

**问题**：`inferQuestionGap` 把任何含“限制”的问题归为 `parameter`；`assessGapCoverage` 的 RELATED 回退又允许 `parameter → version`。因此“目前 OpenViking 自定义话题记忆架构有哪些已知限制？”这类问题会被一条只讲版本号/能力的事实满足——这是 m11422 的 CASE-C 误注入。

**决定**：
1. `inferQuestionGap` 先匹配“已知限制/有哪些限制/功能边界/职责边界/能力边界/未解决问题/运行限制/使用限制/已知问题/局限/边界是什么/限制是什么”，归为 `condition`，不再落入 `parameter`。
2. `core/select/grounding.mjs` 新增 `LIMIT_Q` 与 `limitationSupport`：限制类问题的事实必须在同一子句同时包含焦点实体与限制标记（限制/不支持/仅支持/无法/不能/边界/局限/尚未/未实现/已知问题/风险/注意），而不是任意版本字面量。
3. `assessGapCoverage` 对限制类问题**关闭 RELATED 回退**：即使 `answersGap` 声明 version/parameter，也不能用另一 gap 家族通过。Tier2 仍只能覆盖属性/缺口，不能绕过实体与 scope。
4. 新增 grounding 回归：版本事实必须拒绝、真实限制事实必须接受。

**验证**：`test/unit/grounding.test.mjs` 23/23（新增 2 条限制回归）；`test/unit/necessity.test.mjs` 11/11。未用真实 CASE-C 会话重跑，因为该会话的候选池没有人工标注；规则级回归与 S03/S08 的“职责边界”问句同族。

**边界**：限制标记是词面规则，仍可能把“支持 X”误判为无限制；真正的语义判断需 Tier2。该修复只保证“版本号本身不能满足限制类问题”，不保证所有限制类问题都能被找到。


## D-054 DecisionFrame 进入价值函数的 15% 区间（2026-11-29）

**问题**：DecisionFrame 已参与 Need 生成/查询/排序，但 `select.value` 原来只把 `decisionUtility` 当 3% tie-breaker（`0.97+0.03×utility`）；即使决策帧判断某需求与当前待决策无关，也几乎不影响最终取舍。

**决定**：`decisionFactor = 0.85 + 0.15×clamp(decisionUtility)`，只乘在价值项 `B` 上。K=0 / grounding / 依赖闭包 / 预算仍在价值之前，框架不能靠“决策相关”绕过知识缺口覆盖。没有 `decisionFrame` 时 `decisionFactor=1`，保持旧行为。

**边界**：这只是把决策关联从装饰性权重变成可观测的 15% 区间，不是“决策驱动”的证明；其增量必须用 A/F 消融测，不能用单测代替。

**证据**：`test/unit/value.test.mjs` 2 条；`core/select/value.mjs`。

## D-055 事实级排序：先排序再截断，related/grounded 防止 64 截断丢掉可覆盖事实（2026-11-29）

**问题**：`factsFromDocuments` 原来按 topic 返回顺序取前 60，再 `mergeFacts` 按到达顺序截 64；排序不存在时，top64 的构成由 topic 顺序决定，而不是由事实与当前缺口的匹配度决定。

**决定**：
1. `core/retrieval/rank.mjs` 的 `rankFact` 增两个分量：`relatedGap`（+0.06，事实 answersGap 与 need gap 属同一关联族）与 `grounded`（+0.12，事实能通过 `assessGrounding` 的硬门，包括 RELATED 重试）。
2. `mergeRanked` 先对所有候选全局排序，再 `slice(maxCandidates)`；`factsFromDocuments` 每 topic 先排序再取 `maxFactsPerTopic`（默认 60），不再用 `slice(0,60)` 当事实截断。
3. 依赖闭包仍可越过种子集补全 required 事实；补全后仍受同一预算与 scope 校验。
4. 排序是确定性规则分，不是学习排序；不声称它等于语义相关性。Embedding/重排仍是可选后续项。

**验证**：`test/unit/rank.test.mjs` 5/5（含 F064 型事实 relatedGap=1、grounded=1）；五层指标见 D-058。

## D-056 R13 必须以任务目标为锚，不得用观察文本里的文件名/技能名当 focus（2026-11-29）

**问题**：db8703a 的 5 次 R13 全部是成功工具观察；旧 `toolQuestion` 固定追加“下一步决策需要哪些历史条件或反例？”，使 gap 恒为 counterexample，focus 又是观察文本里的技能名/cwd/源文件名。Need 问错了对象，后续检索再准也无法覆盖。

**决定**：
1. R13 的 gap 来源改为 `decisionFrame.objective`（存在时），否则 question；不再让机器问句里的“反例”决定 gap。
2. R13 的 focus 优先 `decisionFrame.entities[0]`，再退到观察实体；技能名、cwd、文件名不能自动成为任务实体。
3. 成功观察的机器问句改为“下一步决策需要哪些已知条件或事实依据？”，不再硬编码“反例”。

**验证**：5 个历史 R13 中 5/5 被归为错误 Need（见 docs/evidence/recall-core-20261129.md）；修复后同两会话只重建 1 条 R13（focus=OpenVikingData，gap=definition，仍 entity_mismatch 弃权）。不得把这说成“漏检减少”，因为 R13 定义已变。

## D-057 F064 可重建，但必要性未证明（2026-11-29）

**复核**：会话 `21e6abe9-8e49-401c-aaf5-4cc69762e10d` step1，R5；工具意图是读 OpenViking 安全巡检指引；当时上下文没有 F064，检索 top5 解析 234 条、191 条进选择，排序 top64 内 F064 第 3，全池与 top64 都注入 F064（52 estimated tokens）。

**结论**：这条历史注入可以用当前代码重建，事实与“为本机 Schema 层设计验证方案”相关，且当时不在上下文；但没有人工标签证明它必要，也没有 Task Success 证明它改善决策。它只能作为候选正例，不能写成“自主回忆成功”。

**证据**：`eval/audit-cases.mjs`、`eval/results/case-audit.json`（SHA256 4053822e…）、docs/evidence/recall-core-20261129.md。

## D-058 五层召回：当前首要损失是 topic 召回，不是 64 截断（2026-11-29）

**实验**：v2 100 任务，真实 OpenViking find top5，41 正例/59 负例；分别统计 Topic Recall、Fact Recall@64、Selection Recall、End-to-end Recall、Dependency Coverage，并对照“全候选/排序 top64/到达顺序 top64”的注入数。

**结果**：Topic 0.4390（18/41）、Fact@64 0.4390、Selection 0.2927（12/41）、End-to-end 0.2927、Dependency 1.00（20/20 组）；决策注入全候选 20、排序 top64 20、到达顺序 top64 4、ranked64 false injection 0。

**决定**：不通过调 `minRelevance`/`scoreThreshold` 或扩大 `maxTopics` 来粉饰召回；topic 召回是当前主瓶颈，后续应优先做事实级索引/别名/更好查询，而不是继续压选择器。排序把到达顺序的 4 次注入提升到 20 次，证明“先排序再截断”是必要修复，但不证明语义质量。

**证据**：`eval/diagnose-recall-layers.mjs`、`eval/results/recall-layers.json`（SHA256 1a2e0f35…）、docs/evidence/recall-core-20261129.md。


## D-059 同 24 会话机制消融：排序、决策帧与 Provisional 的独立增量（2026-11-29）

**动机**：m12456 要求用同一批真实会话比较 A/B/C/D/F 与 F−X，不能再以注入次数增加作为成功标准。为避免“不同版本不同 session 集”，先从 `eval/results/workload-replay-v9.json` 固定 24 个 session id 到 `eval/session-ids-v9.txt`，所有臂共用 3,511 个事件、同一 OpenViking top5 与同一选择配置。

**可复现开关**：
- `decision.enabled=false` 时 app 与回放不构建 DecisionFrame，Need/查询/排序/价值都退回无 frame 路径。
- `retrieval.factRanking=false` 时 `factsFromDocuments` 按 topic 到达顺序取 `maxFactsPerTopic`，`mergeRanked` 按到达顺序取 `maxCandidates`，用于复现排序前行为。
- `EVAL_ARM` 在 `eval/replay-workload.mjs` 中设置上述开关；`eval/compare-replay-arms.mjs` 生成汇总。
- Tier2 在所有臂关闭：回放没有模型端点，不为凑臂而伪造。

**结果（24 会话，current-memory counterfactual）**：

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

**判定**：
1. 排序是本次唯一把 F064 带回 top64 的机制；去掉排序即 0 注入。该结论只适用于这条事实和当前 64 截断。
2. DecisionFrame 把 R13 从 5 降到 1，改善的是 Need 的 focus/gap，不是本次注入数；F−Frame 仍注入 F064，但多出 4 条错误 R13。不得用“注入数不变”否定 frame。
3. Provisional 在本样本 0 命中（D=C，F=F−Provisional）；缓存探测未产生 P1 need。该样本既不能支持也不能否定 Provisional。
4. Tier2 未运行；E 臂缺席，不得用其他臂代替。
5. A 不是 db8703a 的逐字节复现：旧 v9 回放未应用 64 截断，曾有 1 次注入；A 是当前 64 截断的无排序基线。

**证据**：`eval/results/replay-arms.json/.md`、`eval/results/workload-replay-v9arm*.json`、`eval/session-ids-v9.txt`、`test/unit/rank.test.mjs` 6/6。


## D-060 Tier2 三任务 pilot：小模型不能承担 Decision Understanding / Need Refinement / Fact Set Assessment（2026-11-29）

**动机**：m12456 要求验证 Tier2 的三种用途，而不是只测单条事实覆盖；并明确生产 `tier2.enabled=false` 不变。

**方法**：`eval/tier2-three-tasks.mjs` 取 `eval/snapshot-v2` 的 5 个任务（3 正/2 负），每个任务调用 `understandDecision`、`refineNeed`、`assessFactSet`；模型 `qwen3.5:4b`，Ollama `/api/chat`，单次 30 s；`assessFactSet` 一次提交该任务的完整小候选集（不逐候选调用）。结果 `eval/results/tier2-three-tasks-20261129.json`（SHA256 `a349412c…`）。

**结果**：decisionUnderstanding 产出非空 pendingDecision 4/5、missingKnowledge 4/5；needRefinement gap 一致 1/5、focus 一致 1/5；factSet tp/tn/fp/fn = 0/2/0/3，accuracy 0.40，选中期望事实 0.20；15 次调用 p50 4,707 ms、p95 8,366 ms。

**决定**：
1. 不把 `qwen3.5:4b` 接入生产选择裁决，也不因旧 pilot 的 coverage 0.90 放宽结论；两者任务不同。
2. 不把 3 个 FN 归因为标签错误；本 pilot 无人审，只能说“与机器标签不一致”。
3. 保持 `tier2.enabled=false`；Tier2 只保留接口、缓存与隔离评估能力。后续若继续，应先解决批量判断质量与延迟（p95 8.4 s 远超 1.5 s cap），而不是扩大候选调用次数。

**限制**：5 个任务、单一本地小模型、机器/assistant 标签；不是人审，不是 Task Success，不能外推到其他模型。


## D-061 Shadow 暴露引述问句造成的限制类假阳性（2026-11-29）

**发现**：当前代码的 headless shadow（真实 OpenViking，session `session-a699e980-3470-49d5-a85b-29d97b7a8451`）在问题「目前 OpenViking 自定义话题记忆架构有哪些已知限制？」的 step2 决定注入 228 tokens，选中 F001（`Fe1e2271093`）。该事实是「Validation A…问题「…有哪些已知限制？」…自动召回块…」，只引述了用户问题，没有陈述任何限制。

**机制**：`conditionSupport` 对限制类问题走 `limitationSupport`，逐子句做 `LIMIT_FACT.test`。引述问句的子句同时含实体 OpenViking 和「限制」，因此被当成限制事实；`grounded:condition` 通过，排序分数 0.919，价值 0.455，进入 shadow。这不是阈值问题，是“引述文本被当作断言”。

**修复**：`core/select/grounding.mjs` 新增 `stripQuotedSpans`，在 `limitationSupport` 内先剥离 `「…」`、`“…”`、`"…"` 再检查实体与限制词；引述中的问题不再满足限制支持。新增单测「grounding rejects a fact that only quotes the limitation question」。

**验证**：修复后同 prompt 的新 shadow（session `session-37c699ae-0676-4259-b948-09b733861695`）step1 `no_candidates`、step2/step3 `gap_not_covered`，无 `shadow_decision`；同一事实的 `grounded` 分量 1→0。证据 `docs/evidence/shadow-quote-echo-pre-fix.jsonl`、`shadow-quote-echo-post-fix.jsonl`；测试 242。

**边界**：两次是不同 session 的同 prompt 观察，不是严格 A/B；只证明这条引述问句误判及修复，不外推整体精确率。桌面 DSH 仍加载旧代码，真实桌面 Shadow 需用户重启后继续积累。


## D-062 工具触发的恢复需求成立，但 DecisionFrame 键必须稳定（2026-11-29）

**真机观察**：headless shadow + 真实 OpenViking，mock pwsh 固定失败（'Write-Error "reflex tool failure"; exit 1'）。工具结果被识别为 'isError=true'，检测器创建 R3 recovery/failure_cause blocking need（focus 'Write-Error'），23 条候选全部 grounded=0，最终 'gap_not_covered' 弃权。DecisionFrame 的 pendingDecision 从“回答或推进”切到“恢复 pwsh 的失败”，status=blocked。

**发现的 bug**：旧 'decisionKey' 把 required/missing 一起哈希。Need 在 admitted 时得到 'df-02d8edce4eb2'，pre-step 重新计算 frame 变成 'df-ca7a7cc9a491'，导致 Need 指向过期决策，选择器的 'sameDecision' 永远为 false。这不是审计字段问题，是 DecisionFrame 没有真正被 Need 引用。

**修复**：'decisionKey' 只用 '[taskId, contextEpoch, objective, pendingDecision]' 计算；required/missing 只改变 frame 内容，不改变决策身份。修复后同一失败会话的 Need.decisionId 与当前 frame.decisionKey 同为 'df-f73b95e5712c'。新增单测“decision key stays stable when needs change but the pending decision does not”，app 集成断言 Need.decisionId 等于当前 frame key。

**判定**：工具触发路径可用；弃权合理，因为该合成错误没有知识库事实可覆盖。没有真实失败案例可证明“找对事实”，也没有把 focus 从 'Write-Error' 改为工具名/任务实体。证据 'docs/evidence/shadow-tool-key-pre-fix.jsonl'、'shadow-tool-key-post-fix.jsonl'；测试 243。


## D-063 Shadow 观察窗按代码版本切分：当前窗口从 2026-11-29T05:56:17Z 重新计时（2026-11-29）

**触发**：用户重启桌面 DSH 后，真实 Shadow 进程加载了 `5d442e3c49b0ce2949c3d630e2431028ad01ca3e`。旧审计目录从 2026-11-27 起混有多个代码版本（0.18 天 / 1,001 行），把不同版本的决策混算会违反 m12456 的“按代码版本区分观察证据”。

**做法**：`tools/shadow-window.mjs` 新增 `--since <ISO>` 与 `--version <sha>`；窗口只统计 `ts >= since` 的 shadow 决策，并在输出中记录 `since`、`codeVersion`、`excludedBefore`。当前窗口：

- since：`2026-11-29T05:56:17.000Z`（本地 13:56:17）
- codeVersion：`5d442e3c49b0ce2949c3d630e2431028ad01ca3e`
- 首个决策：`2026-11-29T05:56:17.125Z`，session `session-3a934d98-76a9-4cd1-b74b-d274c2085a94`，turn 35 step 1
- 首轮 10 次决策 / 1 个 session / 0 天；排除 95 条早于切点的 shadow 决策

**判定**：旧窗口只作历史，不计入 14 天。当前 0 天是真实时间，不是质量结论；新窗口也在包含本 agent 自身工具调用的负载上启动，不能当作日常用户负载的代表。重启前进程启动于 13:53:53，代码提交于 03:09，故切点后的日志来自该版本。

## D-064 真实 Shadow 暴露 R5 工具启动过触发：动作摘要不是知识缺口（2026-11-29）

**发现**：重启后的真实 Shadow 在同一会话的 step 2–10 连续准入 3 条 R5 knowledge/parameter need，分别来自 `run_code` 的动作摘要 `Read shadow-window tool`、`Compress decision-centric recall and restart work`、`Check DSH process start and repo HEAD`。三条全部 `gap_not_covered`，但一直保持 open，占用 `need.maxOpen=4` 的名额。

**机制**：
1. `onToolStart` 把 `description` 当 tool intent，`novelEntities` 把 `shadow-window`、`decision-centric`、`HEAD` 识别为新技术实体，R5 因此触发。
2. `toolQuestion` 合成的问题固定以“需要哪些历史条件或限制？”结尾；`inferQuestionGap` 的 parameter 分支包含裸“限制”，于是 gap 被错误标成 parameter。
3. 这三条 need 不是任何待决决策的缺口；它们由动作描述臆造，且没有候选能覆盖。问题不是阈值，而是 R5 的触发条件。

**修复**：
- `core/runtime/app.mjs`：R5 只有在 tool intent 本身含问句/约束词（`?`、怎么/如何/什么/哪些/需要/必须/限制/权限/条件/默认值/上限/…）时才构造 newEntities；纯动作摘要不再触发。
- `core/need/detector.mjs`：`inferQuestionGap` 在 parameter 之前识别“哪些…条件/条件…哪些/前置条件/前提条件”为 condition；parameter 分支移除裸“限制”，避免“条件或限制”被误判为参数。
- 测试：R5 正向用例改为真实问题式 intent；新增“R5 ignores a bare action summary”；`inferQuestionGap("需要哪些历史条件或限制？")` 断言 condition。

**状态**：代码与测试已改，但运行中的桌面进程仍是 `5d442e3`；本修复需下次重启才生效。因此当前 0 天窗口记录的是“已发现该缺陷的版本”，不能当作修复后质量。测试 47/47（detector + app 相关）。


## D-065 第二次版本切分：窗口进入 `9572a2f`，R5 过触发在真机消失（2026-11-29）

**触发**：用户第二次重启桌面 DSH。进程启动于 14:06:47 与 14:09:11，均在提交 `9572a2f6e9bd546b90d0a790db13c40f09a58064`（14:04:47）之后；当前窗口切到该版本。

**切分**：`--since 2026-11-29T06:08:45.000Z`（本地 14:08:45），`--version 9572a2f…`。首轮 6 次决策 / 2 个 session / 0 天，排除切点前 143 条 shadow 决策。前一个 `5d442e3` 的 0 天窗口（10 次决策）被本窗口取代，只作历史。

**R5 真机验证**：同一会话 `session-3a934d98-76a9-4cd1-b74b-d274c2085a94` 的 turn 36 step 1–3 发生 `run_code` 工具启动与结果；切点后 `need_admitted` 数为 0。对比 `5d442e3` 在 turn 35 的 step 2–10 连续产生 3 条 R5 need，本次未再出现。这不是严格 A/B（不同 turn、不同工具内容），但足以证明 D-064 的 gating 在真实桌面进程生效，且没有把用户消息/工具结果的其他 need 一并静默。

**判定**：14 天窗口从 `2026-11-29T14:08:45+08:00` 重新计时；0 天不是质量结论。当前 6 次决策仍是本 agent 自己的工具调用负载，不能当日常用户负载。

**证据**：`docs/evidence/shadow-window-cutover-9572a2f-20261129.json`、`eval/review/shadow-window.json`；测试 246。


## D-066 m14558：事实级混合检索只作派生实验索引，事实身份与答案级指标先于“更好召回”（2026-11-29）

**背景**：topic-only 在冻结 v2 上 41 个正例只召回 18 个（0.439）；m14558 要求 Dense/BM25/RRF 事实级检索，但不得把 Reflex 实验 Registry/FactIndex 升为生产权威，也不得改 OpenViking Schema/Embedding/索引。

**实现**：
- `core/facts/registry.mjs`：实验 Registry，scope 校验、revision-only 更新、删除、过期；`core/retrieval/fact-index.mjs`：BM25 + dense + RRF、增量 upsert/sync、原始文档回读校验、save/load；`core/retrieval/embedding.mjs`：Ollama BGE-M3（`/api/embed`，回退 `/api/embeddings`）。
- `config.retrieval.factIndex.enabled=false` 默认关闭；开启时只作为 Reflex 候选发现缓存，最终仍过 scope/版本/证据/必要性/选择，不取代 OpenViking。
- 评估只冻结 `eval/snapshot-v2` 的 782 fact + 100 任务；结果写入 `eval/results/fact-retrieval-v1.json`（SHA256 A74910D6…）。

**结果（100 任务，答案级指标为新增口径）**：
| 分支 | topic/fact recall | decision | expected-fact | answerCorrect | 说明 |
|---|---:|---:|---:|---:|---|
| Topic-only | 0.439 | 0.78 | 0.72 | 0.45 | 生产 topic 检索基线 |
| Dense@5 | 0.7805 | 0.93 | 0.87 | 0.80 | BGE-M3 |
| Dense@64 | 0.9756 | 0.99 | 0.90 | 0.925 | 候选池变大 |
| BM25@5 | 1.00 | 1.00 | 0.91 | 0.95 | 关键词泄漏，不是生产能力 |
| Hybrid@64 | 1.00 | 1.00 | 0.91 | 0.95 | 同上 |
| Topic+Hybrid@64 | 1.00 | 1.00 | — | — | 544 候选/101ms，成本高 |

**判定**：BM25/Hybrid 的 1.00 不能当生产能力——v2 问句与事实共享大量技术词，属于关键词泄漏；Dense 改善是真实的，但仍是冻结快照上的开发诊断，不是 Task Success。FactIndex 仍是实验缓存，不进入生产权威链；是否接入 Fact API/双路召回由 m14964 单独验收。

**证据**：`docs/RECALL_ALGORITHM_REPORT.md`；`eval/index/manifest.json`（BGE-M3 782 facts，构建 51.5s）；`docs/evidence/tests-full-20261129n.txt`。

## D-067 m14558：上下文知识感知按“目标模型可见面”判八态，语义等价仍不可靠（2026-11-29）

**原则**：不能把 factId/revision/注入账本/Embedding 相似度/关键词重叠当作完整知识感知。实现从 session surface 事件重建可见单元（user/assistant/tool、官方 recall、Reflex 注入、compaction summary、replace 覆盖），只把 `visible` 单元当知识；summary-only 标记 `visibility_unknown`，不当作已知。`core/context/awareness.mjs` 输出 fully_known / partially_known / condition_missing / evidence_insufficient / conflicted / outdated / visibility_unknown / unknown，并给出 increment（0/0.35/0.5/0.7/1）。

**结果**：`eval/context-states.mjs` 8 个合成控制 7/8 符合；S3“语义等价改写”（`v1.4 固件通过 COM15 烧录` vs `固件 v1.4 需要串口 COM15`）被判 `partially_known` 而非 `fully_known`。该失败保留，不通过调阈值掩盖；它说明当前等价判定仍是词面/数值/版本证据，不是语义等价。结果 `eval/results/context-states-v1.json`（SHA256 FBD04DD5…）。

**判定**：Context Awareness 已实现/测试，但只在合成控制上验证；生产 `context.awareness.enabled=false`，接入 Shadow 前需真实会话可见面样本与官方 recall 重叠测试。

## D-068 m14558：Memory Gain 从单 seed 扩成有界组枚举；排序与已知依赖必须一致（2026-11-29）

**实现**：`select.groupGeneration` 默认开启，每 need 最多 4 seeds、2-fact seed 组合、8 组；组经依赖闭包→适用性→冲突→上下文知识增量→V/rank。`select.knowledgeWeight=0` 默认不改变 V；只有显式配置才把边际知识增益并入 rank。`eval/memory-gain-scenarios.mjs` 7 个场景：MG1 双 need 去重、MG2 紧预算整组拒绝、MG3 已知事实移除、MG4 依赖闭包、MG5 3 组枚举、MG6 legacy/group 无差异、MG7 空集弃权；结果 SHA256 47B38680…。

**修复的两个真实缺陷（本轮）**：
1. `packGroups` 仍按 `score.v` 排序，若 rank 含 knowledgeGain，可能丢掉高增益低 V 的组。改为按 `score.rank` 排序；新增单测“packing honours rank”。
2. 依赖闭包中的已知事实会被重新塞回注入组；改为 `knownDependencies` 只保留审计、不进入 `facts`，并过滤 `isKnown` 的闭包事实；新增单测“a known dependency is not injected again but stays in the closure record”。

**边界**：组枚举只在候选池内，不解决 topic 召回；V/rent 仍是启发式，不是 Task Success。seedCap=1 保留为 legacy 诊断路径，不是生产选择路径。


## D-069 m14964：Fact API 作为可选双路召回源，先复核再合并，失败只降级（2026-11-29）

**背景**：m14558 已实现实验 FactIndex，但 m14964 要求 Reflex 双路召回（Topic + Fact API 独立检索 → 候选融合），且 Fact API 是可选增强，不得取代 OpenViking 权威。

**实现**：
- `core/retrieval/fact-api.mjs` 只读客户端：Fact API record 必须过 scope、freshness、identity 校验；401/403/超时/非 JSON 原样报错，不伪造空成功。
- Topic 与 Fact API 独立召回：同步路径在 Topic 后合并；异步路径通过 `RecallScheduler.extraSources` 与 Topic 并行，`onReady` 的 `extraFacts` 与 Topic 候选一起排序。
- `mergeRanked` 统一排名；Fact API fact 仍要过 grounding、必要性、依赖、预算，检索分数不直接决定注入。
- `topic_prefix` 始终带入请求，并在客户端再次 `isWithinScope`；scope 不可由模型或查询改写。
- 默认 `retrieval.factApi.enabled=false`，失败写 `fact_api_failed` fallback=topic。

**真机证据**：隔离 Fact API（1940，9566 facts/338 topics，只读）4/4 契约测试；同一问题 `recallMaxTokens 最多可以设多少？` 的 Shadow 对照，Topic-only 3 次弃权且期望事实不在 64 候选，Topic+Fact API 在 step2 Shadow 注入 `F54971e3e0d`（234 tokens），无真实注入/账本。

**判定**：Fact API 双路召回在隔离环境成立；不证明 100 任务收益、不证明生产 Task Success。生产 Active 仍 blocked，生产 Fact API 未切换。

**证据**：`docs/FACT_API_INTEGRATION_REPORT.md`、`docs/evidence/G11-fact-api-shadow-decisions.jsonl`（EDF1FD74…）、`docs/evidence/G11-topic-only-shadow-decisions.jsonl`（0F36B3DE…）、`docs/evidence/tests-full-20261129r.txt`（296/296）。


## D-070 m14964：多项目 Scope 采用白名单 + 任务依据，默认 single（2026-11-29）

**背景**：m14964 要求 Allowed/Session/Need/Effective 四层 scope，默认当前项目，跨项目需任务依据和授权，未知项目不扩全库。

**决策**：
- `scope.mode="single"` 默认只读当前项目；`multi-project` 必须显式 `allowCrossProject=true`。
- 只有 `scope.projects` 白名单项目可扩展；每 need 最多 `maxCrossProjectScopes`（1–3）。
- 跨项目必须有依据：任务文本在项目名附近含“项目/仓库/历史/对比/上次/之前/跨项目…”等依据词，或宿主设置 `need.scopeProject`；否则 `task_basis_required`。
- 每个 Effective scope 单独检索、单独校验；`need.effectiveScopeUris` 供 grounding 使用；审计 `effective_scopes`。
- 未知项目、越界 URI、跨 space 一律不扩展；服务端 ACL 仍是最终边界。

**验证**：6 单测 + app 集成；真机探针 openviking + 6tisch-parallel-join 两 scope、176/62 facts、outOfScope 0。

**限制**：任务依据是启发式，不等于授权；未做 8 项目矩阵与跨 scope 去重。

**证据**：`docs/MULTI_PROJECT_SCOPE_REPORT.md`、`eval/results/multi-project-scope.json`。

## D-071 m14964：服务 stop 路径增加 PID 复用防护（2026-11-29）

**背景**：`Ov-StopService` 原逻辑在 pid 文件 PID 仍存活且不在 matcher 结果时直接把它加入停止列表；PID 复用可能误杀无关进程。

**决策**：adopt pid 文件 PID 前必须同时通过 `match.names`、`match.all`、`match.none`；不匹配时写 `stop.pid_reuse_ignored` 并删除陈旧 pid 文件。仍不校验启动时间/二进制哈希。

**证据**：`docs/SERVICE_LIFECYCLE_REPORT.md`；改后 `ov-services.ps1 -Action status -Json` exit 0。


## D-072 m14964：Fact API 以 registry.generated_at 作为 Generation 门禁（2026-11-29）

**背景**：Fact API 可能服务旧 Registry（1940：9,566 facts / 338 topics）而生产 Topic 已增长到 367 topics；Reflex 若把两个 Generation 的事实混进同一候选池，会静默使用过期事实。m14964 要求 Registry 完整性/Generation 协商。

**决策**：
- 配置新增 `retrieval.factApi.expectedGeneration`（默认空）、`requireValidated`、`requireReadOnly`、`healthTtlMs`。
- `FactApiClient.ensureReady()` 在每次检索前（按 TTL 缓存）校验：`registry.validated===true`、只读、且 `expectedGeneration === registry.generated_at`。
- 失败分别抛 `fact_api_not_ready` / `fact_api_generation_mismatch`；app 记 `fact_api_failed` 并只降级到 Topic，不混合候选。
- 使用 `generated_at` 而不是 digest：当前 Fact API health 的 `digests` 为空对象；不伪造不存在的 digest。
- 不自动热切换 Registry；切换必须由部署方显式改配置并重启。

**验证**：12 单测（mismatch/unvalidated/writable/TTL/0 TTL/配置）；live 6/6（真实 generated_at pin、mismatch 拒绝）；真机 1941 正例与错误 generation 负例见 `docs/evidence/FACT-API-1941.txt`。

**限制**：`generated_at` 只代表生成时刻，不证明内容完整；不校验 corpus/facts digest；不是多 Generation 并发协商。


## D-073：Shadow 窗口与指标必须聚合轮转日志（2026-11-29）

**背景**：桌面 `decisions.jsonl` 在 8 MB 时轮转；`tools/shadow-window.mjs` 目录模式只读活动文件，轮转后窗口从 0.18 天缩到 0.03 天，若据此判断 14 天会严重低估。

**决策**：
- 目录输入展开为 `decisions.jsonl` 与全部 `decisions.jsonl.*`，去重后按名称顺序读取。
- `tools/shadow-window.mjs` 支持 `--since ISO` 与 `--version <sha>`，版本切点之后才计入窗口。
- `tools/shadow-metrics.mjs` 同样聚合轮转段，并支持 `--since`。
- 不修改历史日志、不补造时间戳；窗口仍按真实首末决策时间计算。

**验证**：`test/unit/shadow-window.test.mjs` 新增“目录包含 live + rotated”用例；桌面真实目录聚合后 1,103 决策 / 6 session / 0.13 天，切点前 2,374 条排除。

**限制**：轮转文件名不代表代码版本；版本切点仍由 `--since` 手工给出。


## D-074：上下文语义等价的窄守卫（2026-11-29）

**问题**：八态实验 S3 的改写「v1.4 固件通过 COM15 串口烧录」与事实「固件 v1.4 需要串口 COM15」共享版本与实体，但 `extractNumbers` 的字母边界把 `1.4` 排除，导致只判为 partially_known。

**决策**：在 `ContextKnowledge.classify` 中增加窄守卫：仅当 **事实与上下文同版本（versionOf + compareVersion===0）、候选共享实体（entityHit）、词面分数 ≥0.55** 时，把该上下文视为同一断言（fully_known）。不引入 embedding 或模型判定；不改变其他状态优先级（冲突、旧版本、条件缺失、证据不足仍先判）。

**验证**：`eval/context-states.mjs` 8/8 合成场景通过；修复当时结果 SHA256 `1915D5C4...DB01B9`，后续复核重跑为 `85854C9D5A56B3B371FCB6667F484847211F82B0CD32B9A552B034426B9E4E2E`（manifest `contextAwareness` 采用后者）；`test/unit/awareness.test.mjs` 11/11。

**限制**：这不是通用语义蕴含；跨语言、无版本/无共享实体、复杂否定仍不保证。不能据此宣称“已知知识抑制率”的生产收益。


## D-075：Fact API live 契约可指向 1941（2026-11-29）

`test/integration/fact-api-live.test.mjs` 读取 `FACT_API_BASE_URL`（默认 1940），让同一组只读契约测试既能验证旧 registry，也能验证 1941 新 registry。1941 跑 5/5：health 鉴权只读、fresh/scope/identity、generation pin 与错误 generation 拒绝、无 key 401、sibling project 排除。

这仍只是契约测试，不是 100 任务收益或生产接入；1941 仍为隔离服务，生产 `retrieval.factApi.enabled=false`。


## D-076：多事实上下文的冲突判定与官方 recall 去重（2026-11-29）

**问题**：官方 Auto Recall 把多个事实写在同一 user/message（seq=13）。`ContextKnowledge.classify` 的冲突判定原来比较同键值集合的字符串是否完全相等；只要上下文里同一键还出现别的值，即使包含候选事实的同一值，也会误判 `conflicted`。真机测试中候选 F005 与官方块中的 F005 文本相同，却被判 `conflicted`，Reflex 仍然注入，造成重复。

**决策**：冲突只在「同键值集合不相交」时成立：`!fv.some(v => uv.includes(v))`。数值冲突分支保持不变。这样多事实块包含同值时不再冲突；同键不同值（timeout 900 vs 600）仍是 `conflicted`。

**验证**：
- `test/unit/awareness.test.mjs` 12/12，新增“多事实官方 recall 块不与其包含的事实冲突”。
- 真机 stub 共存：session `session-9bc90258-1825-4668-a6bd-440591d7b7b4`，官方 recall seq=13，Reflex step2 将 F343274549d 判 `fully_known` 并 `fully_known_context` 拒绝，无 Reflex 注入；官方 5 次 capture 不含 seq=13 或 Reflex 块。证据 `docs/evidence/G13-official-reflex-awareness.txt`。

**限制**：stub 服务端、单会话、mock LLM；只证明“官方已提供同一事实时不重复注入”这一条路径，不证明所有官方 recall 形态或生产 OpenViking 下无重复。生产 `context.awareness.enabled=false`，该行为需显式开启。


## D-077：工具失败的主体抽取不能停在错误类名（2026-11-29）

**问题**：真实 pwsh 失败文本 `[stderr] Write-Error: cannot open COM15: access denied [exit code: 1]` 被 `extractEntities` 抽成 `["Write-Error","COM15"]`。工具结果路径把 `entities[0]` 当 focus，于是 R3 recovery need 的 focus 是错误类名 `Write-Error` 而不是设备 `COM15`。stub 知识库确有一条 COM15 失败原因，但 grounding 比较的是 Write-Error，7 个候选全部 `gap_not_covered`，正向案例被误判为“知识不存在”。

**决策**：新增 `core/need/subject.mjs`：
- `isErrorMarkerEntity()` 识别 `Write-Error`、`System.Exception` 等错误类名；
- `pickErrorFocusEntities()` 先去掉错误类名，保留具体主体；若文本只含错误类名，回退到原列表，避免退化成 `no_focus_entity`。
`core/runtime/app.mjs` 的工具结果路径改用该函数；其余 user-message / tool-start 实体路径不变。

**验证**：
- `test/unit/tool-focus.test.mjs` 3/3；`test/integration/app.test.mjs` 新增“focus 是 COM15 而不是 Write-Error”。
- 修复前真机：session `session-733d2938-d069-4400-8924-e5fa6720e94e`，focus `Write-Error`，abstain `gap_not_covered`，ledger 0。
- 修复后真机：session `session-69612397-ef16-430a-ae30-8fb3e4526e91`，focus `COM15`，注入 F006（`Fc631569c41`），seq=25，157 estimated tokens，ledger 1；step3 重复失败转为 `already_injected`，无第二次注入。
- 证据 `docs/evidence/G14-tool-triggered-positive.txt` 与两份 jsonl；全量 314 tests / 314 pass（含 live）。

**限制**：知识来自 `probe/ov-stub.mjs` 而非生产语料；mock LLM；失败文本是合成的；单条正例不能证明所有真实错误的主体抽取正确，也不是质量指标。生产 Active 仍 blocked。


## D-078：服务宿主跨 DSH 退出的受控探针（2026-11-29）

**问题**：服务管理器用 PowerShell `Start-Process`（hidden + redirected stdio）启动 supervisor/service；DSH 的 subprocess runner 在 Windows 上为每条工具命令创建 kill-on-close Job。此前报告把“Job Object 可能在 DSH 退出时杀掉服务”列为未验证限制，只是从 asar 字符串和父子链推断。

**决策**：不改代码，先做行为探针：独立 headless DSH 加载 mock provider，单个 tool call 内分别执行 (a) 与 `Ov-StartService` 相同的 `Start-Process`；(b) `ov-services.ps1 start` 隔离单服务配置；(c) `ov-services.ps1 supervisor-start` 隔离 supervisor。headless DSH exit 0 后检查 PID。另测 `CREATE_BREAKAWAY_FROM_JOB` 与 `IsProcessInJob(NULL)`，避免把 job 存在误当 job 归属。

**结果**：
- (a) sentinel PID 8184 存活。
- (b) service PID 15824 在 DSH 退出后存活；`stop` 返回 ok 且进程消失。
- (c) supervisor PID 22020 与 managed service PID 11588 均存活；supervisor cycle=4、heartbeat `2026-11-29T10:38:54.492Z`；`supervisor-stop` 后 service 仍存活（预期分离），再手动清理。
- 负结果：tool 进程内 `CreateProcessW` + `CREATE_BREAKAWAY_FROM_JOB` 失败 `ERROR_ACCESS_DENIED` (5)；`Start-Process`/WMI 子进程 `IsProcessInJob(NULL)=true`。

**结论**：在本机，经 `ov-services.ps1` 的 `Start-Process` 路径启动的 supervisor/service 能跨 graceful headless DSH 退出存活；原限制对该路径不成立。

**限制**：只测 graceful exit 0；未测强制杀 DSH、注销/重启、外层 job 关闭；未证明 job 身份；隔离单服务配置，生产 supervisor 未安装/未运行；未验证开机自启。证据 `docs/evidence/JOB-OBJECT-20261129.txt`。


## D-079：Fact API Registry Generation 变更必须使旧候选失效（2026-11-29）

**问题**：Fact API 返回的事实只带 source_revision，不带其所属 Registry Generation；Reflex 把 fact 缓存在 state.facts / candidates / FactGraph 后，若 Memory Ops 发布新 Registry，旧事实可能继续参与选择。此前只能在配置里 pin expectedGeneration；未 pin 时只做 health 检查，不会清掉已缓存的旧 Registry 事实。

**决策**：
- `factFromApiRecord(..., {generation})` 给每个 API 事实加 `apiGeneration`；值只能来自已通过 validated/read-only/generation 门禁的 `lastHealth.generation`。
- `MemoryReflexApp.applyFactApiGeneration(state, view, generation)` 记录 `state.factApiGeneration`；generation 变化时，从当前 view/state/shadowView 的 facts、candidates 中移除所有 `origin === "fact-api"` 的事实，并调用 `FactGraph.removeFact()` 清节点/边/nativeIndex，再合并新 generation 的候选；写 `fact_api_generation_changed` 审计。
- 同一 generation 幂等；第一次观察到 generation 只写 `fact_api_generation_observed`，不清空。generation 持久化到 state snapshot，重启后仍能识别变化。
- 这只影响未来候选；已经持久化的注入消息无法撤回，仍按永久租金记账（D-001/§4）。

**验证**：
- 单测/集成：318 tests，标准 309 pass + 9 skipped，0 fail；含 live 318/318；`docs/evidence/tests-full-20261129as.txt`、`at.txt`。
- 隔离双 Registry 探针：1940 generation `2026-11-29T07:52:49.206412Z`，1941 generation `2026-11-29T08:49:16.648694Z`；旧事实 1 条被清空，新事实 1 条保留，同 generation 第二次调用 `changed=false`。证据 `docs/evidence/FACT-API-GENERATION-20261129.json`（SHA256 `6ff7edd5…`）。
- `test/unit/fact-api.test.mjs` 断言 API fact 的 `apiGeneration` 等于健康检查的 generation；`test/integration/fact-api-app.test.mjs` 断言 generation 变化清空 facts/candidates/graph 并写审计。

**限制**：探针用两个隔离 Fact API 服务模拟两个 generation，不是同一个服务在线重启；两个 Registry 返回同一 fact id（identity 基于内容/revision，不含 generation），所以只能证明候选被替换，不能证明端到端答案变化。未在真实桌面 Shadow 中触发在线 generation 切换。

## D-080：用户重启机器后的冷启动恢复与窗口切分（2026-11-29）

**问题**：此前服务生命周期只验证了 graceful DSH 退出（D-078），未验证整机重启；Shadow 窗口与 24h Worker 窗口也可能把重启前后的代码/进程混算。

**观测**：
- 用户于 19:06 左右重启 Windows。19:11:19 本地 status：3 个托管服务全部 `running=false`，1934/1939 端口空闲，pid 文件仍是旧 PID；1934/1939/1940/1941 全部 connection refused。
- `ov-services.ps1 -Action start-all -Wait -Json` 于 19:11:40–19:12:26 按依赖顺序拉起：openviking pid 11800（24s healthy）、recall_proxy pid 22304（3s healthy）、memory_worker pid 6840（18s healthy）；健康检查 200，worker backlog 0、last_error null。
- 桌面 DSH 19:08:19 启动；Reflex `state_restored` 于 11:08:53.655Z（facts=0/injections=0/ledger=0），`agent_created source=resume`；加载代码 HEAD `4ecc01b2ead4183e8cafb3fcf13023758a00d63a`。
- 旧 Worker 24h 窗口（started_at 2026-11-29T07:43:15Z）被重启中断；新窗口 run_id `run-20261129T111209Z`、started_at `2026-11-29T11:12:08Z`。
- Shadow 窗口在 11:12:08Z（1934+1939 均 healthy）重新切分，codeVersion=4ecc01b，11 次决策、1 session、0 天；11:08:53–11:12:08 的服务不可用热身期不计入质量窗口。
- 官方 capture 传输在恢复后继续 200（recall_proxy 请求日志），但本轮未强制 commit；Fact API 1940/1941 不属于托管服务，重启后仍停止。

**决策**：把这次重启记录为“手动冷启动恢复”证据，不声称开机自启；Worker 旧窗口标为 interrupted、新窗口从 11:12:08Z 重新计时；Shadow 新版本窗口从服务健康时刻起算，旧窗口只作历史。

**限制**：只重启一次；没有计划任务/Windows Service/supervisor 自动拉起；未测强制杀 DSH、注销、关机变体；Worker 新窗口在记录时只有秒级数据；Shadow 新窗口 11 次决策全是 agent 自身负载，不能作为质量样本。证据 `docs/evidence/REBOOT-RECOVERY-20261129.txt`。

## D-081：Reflex→Memory Ops 只读反馈 handoff（2026-11-29）

**目标**：m14964 要求双向反馈，但 Reflex 不得持生产写凭证。把“事实被注入后发生了什么”以只读事件交给 Memory Ops，用于审计、语义裁决和演进提案；禁止按 ignored 删除、按引用次数认定正确、未经事务验证直接写长期记忆。

**实现**：
- core/feedback/handoff.mjs：reflex-feedback-v1 事件，signal 集合 cited/applied/verified/corrected/contradicted/ignored/unknown；事件含 session/turn/step、task/decision/need、事实身份（fact_uid/local_fact_id/native_fact_id/topic_uri/revision/source_document_revision/api_generation/statement/evidence_status/assertion_type/conditions/exceptions）、basis/confidence、observation（sha256/字符数/excerpt/注入 messageId/seq/rent_tokens/visibility）和固定只读 policy。
- FeedbackHandoff 写 reflex-feedback.jsonl（8 MB 轮转、event_id 去重）；recordInjection 在真实 user/message append 后才写 unknown；recordVerdicts 把 direct→cited、phrase→cited、entity+tool_start→applied、entity→cited、indirect→unknown；recordIgnored 只写 ignored，不删除事实；recordContradictions 写 contradicted。
- core/config/schema.mjs：feedback.handoff={enabled:false,dir,includeObservedText:false}；默认关闭，enabled 时才创建 writer。
- core/runtime/app.mjs：接入 tool-start/tool-result/assistant/message/tool/message/turn-stopping/persisted injection/conflicts；handoff 只写文件，不调用 Memory Ops API，不改检索策略。
- memory_ops/feedback_audit.py：只读消费 inbox，校验 schema/signal/identity/source/policy/session；输出 by_signal/by_session/by_fact/review_queue/ignored_observations；报告固定 registry_mutation=false、deletion_recommendations=[]、citation_count_is_not_correctness=true、ignored_is_not_proof_of_unused=true；--check 有无效事件 exit 2。

**两个真实缺陷**：
1. 注入事务只保存 {id,statement,evidenceLevel,sourceUri}，丢掉 nativeId；模型输出“按 F024 处理”时无法把 native F024 对回本地 F671a0b1af3，只产生 unknown。修复为事务保留 nativeId/factUid/revision/docRevision/apiGeneration/entities/conditions/exceptions；新增回归测试。
2. probe/feedback-mock.mjs 未实现 SSE，而 provider 请求 stream=true，DSH 记录 llm/retry，从未产生 assistant/message。修复为 SSE chunk + [DONE] 后，真机出现 cited 事件。

**真机验证**（mock LLM + 真实 OpenViking 0.5.3，session session-c2ef5643-43ad-46b2-81fb-0509fc9f78eb）：
- 注入 seq=14、295 estimated tokens、本地 F671a0b1af3/native F024。
- 反馈文件两条：unknown/injected_persisted；cited/output_mentions_fact_identity（confidence 0.9，assistant_message）。
- memory_ops.feedback_audit：ok=true、events=2、invalid=0、cited=1/unknown=1、review_queue=0。
- 证据 docs/evidence/FEEDBACK-HANDOFF-20261129.txt、G15-feedback-handoff.jsonl（SHA256 8B30B6B3…）、G15-feedback-audit.json（A853FFCE…）、G15-feedback-ledger.jsonl（3E687D5A…）、G15-feedback-decisions.jsonl（1E2A07EE…）。

**限制**：
- 自动路径只产生 unknown/cited/applied/ignored/contradicted；verified/corrected 只有 schema 与 consumer 支持，运行时无可靠自动来源。
- mock LLM、单 prompt、单会话；不是 Task Success，不证明真实模型受益。
- handoff 默认关闭；生产 Active 仍 blocked；Shadow 不产生真实注入事件。
- 只读反馈不等于 Memory Ops 演进决策；提案仍需人工复核、证据校验与未授权的写回流程。

## D-082：官方 MCP 只读工具真机验证（2026-11-29）

**目标**：m14964 要求恢复官方 MCP。此前只验证了 initialize 与 tools/list；本次验证经 1939 recall_proxy 的 tools/call 能真正执行只读工具，不写生产记忆。

**认证发现**：不带认证 POST http://127.0.0.1:1939/mcp 的 initialize/tools/list/tools/call 全部 401，JSON-RPC error -32001 "Missing API Key when resolving identity."。必须使用 ovcli.conf 的 api_key，同时发送 x-api-key 与 Authorization: Bearer。

**结果**：initialize 200（server "openviking" 1.30.0，protocol 2025-06-18）；notifications/initialized 202；tools/list 200 返回 24 个工具；tools/call health 200（isError=false，"OpenViking is healthy (service initialized, storage: VikingFS)"）；tools/call find（query="OpenViking 记忆架构"，target_uri=viking://user/admin/memories/topics/openviking/，limit=3）200，返回 "Found 3 item(s)"，首条 memory-type-ownership.md 83%，响应 91,903 bytes。

**证据**：docs/evidence/MCP-READONLY-20261129.txt；原始探针 D:/OpenVikingData/_work/mcp-probe.mjs，输出 SHA256 5D7492D8D2A2B67E6429D01747A51EC5D1533397848C8A6B32A643DA4F88FECF。

**限制**：只调用 health/find，未调用 write/edit/remember/forget，MCP 写路径仍未验证；未验证 DSH UI 是否注册 MCP；单次 find 响应 91,903 bytes 是载荷观察，不是延迟或 token 成本测量；单次调用不等于可用性保证。

## D-083：Registry V2 原子发布、回滚与 Fact API Generation 解析（2026-11-29）

**目标**：m14964 要求统一 Fact 基础设施具备 Generation、原子发布、旧版保留/回收、消费者版本协调；此前 Registry 只有离线重建目录，没有发布协议。

**实现**：
- memory_ops/registry_publish.py：不可变 `generations/<id>/`（复制 facts/topics/manifest/parts 并记录逐文件 SHA256 到 PUBLICATION.json）、`CURRENT.json` 临时文件 + os.replace 原子指针、`HISTORY.jsonl` 只追加审计；publish 前重新加载并 validate、核对 manifest counts；已存在 generation 可幂等 selected 或前滚，rollback 默认回退 previous，prune 永不删 current/previous；CURRENT.path 仅允许 generations/ 内相对路径。
- fact_api：新增 `--registry-root`，启动时经 `registry_publish.resolve_current()` 解析并校验 CURRENT，`--registry` 保留；health 的 registry 增加 `pointer_generation` 与 `registry_root`。
- tests：memory_ops/tests/test_registry_publish.py 6 条；fact_api 原有 37 条继续通过（合计 43）。

**隔离真机演练**（`_work/registry-publication-2`，未接触生产 live）：
- 发布旧 Registry 9,566/338（gen-20261129T0752492-74e26177），再发布新 10,144/367（gen-20261129T0849166-3027cede），status 两个 generation 均 verified。
- Fact API 1942 用 `--registry-root` 启动，health pointer=新、counts 10,144/367、validated=true。
- rollback 后重启 1942，pointer=旧、counts 9,566/338；再前滚（已发布 generation）后重启，pointer=新、counts 10,144/367；随后按命令行与 PID 校验停止 1942，端口无监听。
- 证据 docs/evidence/REGISTRY-PUBLICATION-20261129.txt；报告 docs/UNIFIED_FACT_REGISTRY_REPORT.md。

**限制**：发布仍是离线全量，不是事件驱动增量追赶；Reflex 尚未自动感知发布事件（仍用 expectedGeneration pin）；无历史身份映射；指针切换需重启 Fact API；生产 1939 未切换、未授权。


## D-084：只读联合栈版本/Generation 检查工具（2026-11-29）

**目标**：m14964 要求 Registry/Factory/Proxy/Worker 的版本协调可验证；此前只能手工分别请求 health 与查看 status.json，容易把“当前 pointer 是新 generation”和“生产 proxy 仍加载旧 registry”混为一谈。

**实现**：新增 tools/stack-status.mjs，只读、不启动/停止/改配置。
- publisher：解析 CURRENT.json，限制 path 在 generations/ 内，读取 PUBLICATION.json，核对 generation 一致并逐文件复算 SHA256。
- fact-api：GET /v1/health（可选 x-api-key），要求 validated 与 read_only，读取 pointer_generation/counts。
- recall-proxy：GET /healthz，要求 healthy、upstream reachable，读取其 registry counts。
- openviking：GET /health。worker：读 status.json，要求 running、backlog 0、updated_at 不超过 maxStaleSeconds。
- publisher 与 fact-api 的 generation/counts 不一致默认 warning，--require-generation-match 时升级为失败；proxy 与 publisher 不一致只 warning（生产未切换的预期状态）。

**测试**：test/unit/stack-status.test.mjs 6/6（临时 publisher 目录、HTTP stub、worker 状态；覆盖哈希篡改、路径穿越、401、upstream 不可达、generation mismatch 的 warning/fail 两种口径）。

**真机**：对 publisher _work/registry-publication-2、1939 proxy、1934 OpenViking、worker status 运行，输出 OK，publisher gen-20261129T0849166-3027cede 10,144/367；proxy 仍 9,409/332，按预期输出“生产未切换”warning；worker running/backlog 0/stale 12s。

**限制**：只读探测，不证明内容正确或可写；fact-api 需另传 key；generation 契约仅覆盖 pointer 与 counts，不校验每个 fact；worker stale 阈值是启发式；不替代 release-check 与人工裁决。


## D-085：Coverage 对照轮转日志与重启后 Shadow 观测（2026-11-29）

**问题**：`tools/coverage-shadow.mjs` 的目录模式只读活动 `decisions.jsonl`，不读 `decisions.jsonl.*` 轮转段；长时间桌面 Shadow 的 coverage 比较会被静默截断。

**修复**：`loadDecisions(path, {since})` 读取活动文件与全部轮转段，`--since` 按行 `ts` 过滤；CLI 位置参数保持 `[auditDir] [out]`。新增轮转/截止时间单测。

**重启后观测**（since 2026-11-29T11:12:08Z，codeVersion 4ecc01b）：0.05 天、345 次 shadow pre-step、2 个 session；4 条准入 need 全为 tool-result/recovery/failure_cause，0 注入；候选 OTR 1.00（4/4）、answered 1.00（4/4）、注入 OTR 0；异步延迟 12 样本 p50 217ms/p95 1,769.5ms；弃权 no_candidates 1,116、gap_not_covered 49；租金 0。Coverage 对照 341 次，inferred/strict 各 341 弃权、0 分歧，tier2 unavailable。

**限制**：样本是本 agent 自己的工具失败，不是用户业务负载；4 条 need 无人工标签，0 注入不能判定为正确弃权；341 次对照全部弃权，0 分歧不能外推为模式等价；窗口仅 0.05 天，不满足 14 天发布门禁。

## D-086：异步召回遇到 Fact API Generation 切换的旧候选失效（2026-11-29）

**问题**：D-079 的 generation 失效只在同步 `recallFor()` 路径执行（`core/runtime/app.mjs` 读取 `factApi.lastHealth.generation` 后调用 `applyFactApiGeneration`）。异步 `onReady` 只把 `extraFacts` 合并进候选，没有 generation 检查；当 Registry 在异步召回飞行中切换时，旧 generation 的 fact-api facts 与候选不会被清掉。

**修复**（`core/runtime/app.mjs` 异步 onReady）：
1. 合并前读取 `this.factApi.lastHealth.generation`，调用 `applyFactApiGeneration(state, view, generation)`；
2. 过滤 `extraFacts` 中 `origin==="fact-api"` 且 `apiGeneration` 与当前 generation 不一致的记录，写 `fact_api_stale_candidates_dropped`；
3. 之后再 `factsFromDocuments + freshExtra`、`indexFacts`、`mergeRanked`。

**测试**：test/integration/fact-api-app.test.mjs 新增 “async recall invalidates the old Fact API generation before merging”（5/5）；旧事实与仅含旧事实的 candidate 被移除，日志 previous/generation/removedFacts 正确。

**隔离真机探针**：Fact API 1943 旧 generation 2026-11-29T07:52:49.206412Z（9,566/338）；Fact API 1945 新 generation 2026-11-29T08:49:16.648694Z（10,144/367）；本地 switch proxy 1944 在观测到第一条旧 generation `fact_api_query` 后把目标切到 1945。shadow session `session-32016c23-5ebe-418a-9964-bd33dd333443`：12:49:42.124/42.901 两次旧 query；12:49:43.561 async_recall_ready；12:49:43.563 `fact_api_generation_changed` removedFacts=40；12:49:43.564 `fact_api_stale_candidates_dropped` dropped=40；step2 只用新 generation 候选；headless exit 0。

**证据**：docs/evidence/FACT-API-GENERATION-ASYNC-SWITCH-20261129.txt（decisions SHA256 6e4763cd…4cd4f）；probe/reflex-fact-api-switch-async.patch.yml；探针脚本 D:/OpenVikingData/_work/run-generation-switch-async.ps1 与 switch-proxy.mjs（工作区外，隔离）。

**限制**：隔离 Registry + 本地代理，不是生产 recall_proxy/生产 pointer 的真实切换；单个 shadow 会话、合成工具调用；未证明新 generation 内容正确；不改变生产 Active 仍 blocked。

## D-087：Fact API 在线 Generation 热加载（2026-11-29）

**问题**：D-083/D-084 的 Fact API 只在启动时解析 CURRENT.json；指针切换后必须重启进程才能加载新 generation，长运行 Shadow 无法无中断跟随发布，且“切换前已进行中的请求仍读旧 generation”只能靠重启规避。

**实现**（memory_ops/fact_api.py，非 git 目录）：
1. ServiceConfig 新增 watch_current；validate_config 要求 --watch-current 必须与 --registry-root 同用；新增 CLI 参数。
2. FactApiServer 增加 _current_marker（CURRENT.json SHA256）、_reload_lock、30s 失败冷却；maybe_reload() 在 marker 变化时 resolve_current、构建并校验新 ServiceConfig/Service，成功后原子替换 self.service 并保留 started_at/uptime；任何加载或校验失败保留旧 generation。
3. 每个请求的 _route 开头在 watch_current 时调用 maybe_reload；handler 必须通过 self.server.maybe_reload() 访问 server 方法（FactApiHandler.__getattr__ 只代理 do_*）。
4. 只读边界测试禁止 .replace() 等写属性，因此构造新 ServiceConfig 用显式字段而不是 dataclasses.replace。

**测试**（memory_ops/tests/test_fact_api.py）：FactApiWatchCurrentTest 3/3（直接切换、HTTP health+/v1/facts 切换、坏 CURRENT.json 保留旧 generation）；ConfigValidationTests 增加 --watch-current 缺 --registry-root 的失败用例；test_fact_api + test_registry_publish 共 46 tests OK，只读 AST 测试仍通过。

**隔离真机**：127.0.0.1:1951，独立 corpus + publication；gen1 5 facts → gen2 6 facts → gen3 7 facts；同一 service PID 14640/started_at 2026-11-29T13:17:25.745261Z，uptime 连续；30 次 /v1/health + 30 次 /v1/facts 全部 200，pointer 与 data total 30/30 符合期望；health 稳态 p50 15.14ms/p95 15.77ms（首请求 523ms 含启动）。

**证据**：docs/evidence/FACT-API-WATCH-CURRENT-20261129.txt/.json（SHA256 821CB8D4…）；探针脚本 _work/probe-watch-current.py（SHA256 76B41415…）；memory_ops 快照 _backup/memory_ops-20261129T2118.zip（SHA256 3A1382B2…）。

**限制**：仅 health/facts，无 resolve/topics/并发写请求；每个请求读取+哈希 CURRENT.json 有额外 I/O；切换只影响新请求，进行中的请求继续使用旧 service 对象；未在生产 1939/Fact API 启用，生产仍无 Fact API 部署；不改变生产 Active 仍 blocked。
## D-088：指针回滚与 Topic 新鲜度的边界（2026-11-29）

**问题**：发布工具支持把 CURRENT.json 回滚到旧 generation，但生产 Topic 正文/派生语料不会随指针回滚。Fact API 的 source freshness 以当前 corpus 为准，因此回滚后旧 generation 的事实可能全部被判 stale；health 的 counts 仍显示 Registry 资产数，容易被误读为“可服务事实数”。

**隔离探针**：gen1（F001–F005）→ gen2（F001–F006）→ rollback 到 gen1，但 corpus 保持 gen2 内容；Fact API 1952 启动于 gen1、`--freshness-ttl 0`。

**结果**：
- health pointer=gen1、counts.facts=5；默认 `/v1/facts` total=0、stale_excluded=5；`include_stale=true` total=5。
- 把 corpus 恢复为 gen1 内容后，同一进程（pid 164、started_at 2026-11-29T13:31:30.624513Z）`/v1/facts` total=5、stale_excluded=0。
- 结论：指针回滚不等于数据回滚；回滚后必须先让 corpus/派生源与目标 generation 一致，再验证 served total，不能以 health counts 代替。

**文档/证据**：`docs/ROLLBACK.md` §2 写明恢复顺序与 include_stale 仅诊断；`docs/evidence/FACT-API-ROLLBACK-FRESHNESS-20261129.txt/.json`（JSON SHA256 B89C8351…）；报告 `UNIFIED_FACT_REGISTRY_REPORT.md` §3.3、`FACT_API_INTEGRATION_REPORT.md` §5.6、`JOINT_EVALUATION_REPORT.md` §3。

**限制**：合成 corpus、单 topic；未验证多文件删除/重命名、增量追赶、Reflex/1939 消费端；不改变生产 Active blocked。

## D-089：Registry 增量同步与发布决策（2026-11-29）

**问题**：Registry 仍只有“离线全量重建 + 手工 publish”，Topic 变更后要么全量重跑，要么直接发布未校验的索引；没有单 publisher 约束，也没有“内容没变就不发布”的判据。Fact API 的 `--watch-current` 需要 publication 指针真正变化，否则无法验证从 Topic 修改到消费端热加载的完整闭环。

**实现**（`memory_ops/registry_sync.py`，非 git 目录）：
1. 单 publisher 锁 `.registry-sync.lock`（O_CREAT|O_EXCL，写 pid/created_at；600s 过期锁回收一次），进程崩溃不会永久阻塞。
2. `sync_once()` 调 `FactRegistryV2.build(rebuild="incremental")`；用 `build["index_digest"]` 与 `CURRENT.json.registry.index_digest` 比较，返回 `unchanged` / `dry-run` / `published`，只有摘要变化才调 `registry_publish.publish()`。
3. CLI `--source --index --root [--dry-run] [--watch] [--interval] [--json]`；一次运行或轮询，失败返回非零并输出 JSON 错误。
4. 不修改 Topic 正文，不接触生产 publication，不创建生产者 Key。

**测试**：`memory_ops/tests/test_registry_sync.py` 4/4（初次发布后 unchanged 且不新增 generation、增删事实触发新 generation、dry-run 不移动指针、锁互斥）；全量 memory_ops 213 tests OK。

**隔离真机**：Fact API 127.0.0.1:1953（`--registry-root _work/registry-sync-e2e/publication --watch-current`，`--freshness-ttl 0`）；sync 发布 gen1 2 facts → 新增 F003 后 gen2 3 facts → 仅保留 F001 后 gen3 1 fact/retired 2 → 无变化运行 unchanged 且指针不移动。同一 Fact API PID 2724 / started_at 2026-11-29T13:46:10.835898Z；切换期间 11 次 health 0 错误（p50 23.6ms/p95 43.9ms），新 generation 在下一请求可见。

**证据**：`docs/evidence/REGISTRY-SYNC-20261129.txt`（SHA256 4A71EC14…）、`.json`（SHA256 6B81FAA2…）；探针脚本 `_work/probe-registry-sync-e2e.py`（SHA256 130E2AA1…）；测试证据 `docs/evidence/tests-memoryops-20261129sync.txt`（SHA256 76EA420F…）；memory_ops 快照 `_backup/memory_ops-20261129T2152.zip`（SHA256 32E31F29…）。报告 `UNIFIED_FACT_REGISTRY_REPORT.md` §3.4、`FACT_API_INTEGRATION_REPORT.md` §5.7、`JOINT_EVALUATION_REPORT.md` §3。

**限制**：合成单 topic corpus；未覆盖重命名/移动/跨 topic 合并/大批增量/并发 writer（除锁测试）；`--watch` 轮询未做长运行；未接生产 publication root、生产 Fact API 或 1939；不改变生产 Active blocked。

## D-090：增量同步的 Topic 重命名/移动/删除缺陷（2026-11-29）

**问题**：D-089 的端到端只覆盖单 topic 增删事实。对真实拓扑变化（文件重命名、跨项目移动、删除 topic）做增量同步时，旧实现的 `FactRegistryV2.build()` 只重建当前 corpus 的 parts，不删除已消失 rel_path 的 part 文件；`registry_publish.publish()` 发布前会从磁盘重新加载 index 并 validate，看到旧 part 中的 fact_uid 已不在 facts.json，报 `part fact not flat`，拒绝发布。即：删除/重命名/移动 topic 后增量同步无法产出新 generation。旧的全量重建在同一 index 上复用目录时也有同类残留。

**修复**（`memory_ops/fact_registry_v2.py`，save 前）：以当前 `parts` 的 `_part_name(rel)` 为保留集合，删除 `parts/` 下不在集合中的 JSON 文件；manifest 因此不会声明一个事实已退休的 part。回归测试 `memory_ops/tests/test_registry_sync.py::test_topic_rename_and_move_keep_registry_valid` 同时验证 rename 与 move 后 `FactRegistryV2.load(index).validate()`。

**隔离真机**（`_work/probe-registry-sync-edges.py`，Fact API 127.0.0.1:1954，`--watch-current`、`--freshness-ttl 0`）：
- 初始 2 topic / 4 facts（gen-20261129T1411064-fd1568f8）。
- 跨项目重命名 `proj-a/alpha.md` → `proj-b/beta-renamed.md`：published，facts 4，retired 2，旧 URI 不再返回。
- 移动 `proj-b/beta-renamed.md` → `proj-c/nested/gamma.md`：published，facts 4，retired 4。
- 大批增量：新增 20 topic × 10 facts，published 后 204 facts，单次 sync 609.1 ms。
- 并发 writer 重写目标 topic 220 次，同时 5 次 sync：writer_errors=0、sync_errors=0、5 个 generation，最终 204 facts。
- Fact API 同一进程 PID 12588、started_at 2026-11-29T14:11:06.634827Z；所有步骤后 health pointer 与最终 generation 一致；进程终止后 1954 无监听。

**测试**：`memory_ops/tests/test_registry_sync.py` 5/5；全量 memory_ops **214 tests OK**（`docs/evidence/tests-memoryops-20261129edges.txt`，SHA256 22F67C14…）。

**证据**：`docs/evidence/REGISTRY-SYNC-EDGES-20261129.json`（SHA256 30EA2C86…）、`.txt`（SHA256 E5EEE6D7…）；探针脚本 `_work/probe-registry-sync-edges.py`；memory_ops 快照 `_backup/memory_ops-20261129T2215.zip`（111 files / 5,833,608 B，SHA256 2603F03A…）。报告 `UNIFIED_FACT_REGISTRY_REPORT.md` §3.5、`FACT_API_INTEGRATION_REPORT.md` §5.8。

**限制**：仍为合成 topic；单 writer 线程；未做真实 SIGKILL、跨卷移动、并发多发布者（锁单测覆盖）和生产语料规模；`--watch` 长运行未验证；未接生产 publication/Fact API/1939；生产 Active 仍 blocked。

## D-091：受控隔离 Memory Stack 生命周期（2026-11-29）

**目标**：把 D-089/D-090 的 `registry_sync` 与 Fact API `--watch-current` 串成一个受控、可观测、可恢复的隔离服务，而不是手工依次启动两个进程；不接触生产 1934/1939、生产 publication 或官方插件。

**实现**（`memory_ops/memory_stack.py`，只读接入）：
- actions：`status` / `start` / `stop` / `restart` / `ensure-running`；config 首次 `start` 写入 `<root>/stack.json`，状态写入 `stack-state.json`，日志在 `<root>/logs/`。
- 启动顺序：先内联执行一次 `registry_sync.sync_once` 确保 CURRENT.json 可用 → 启动 `registry_sync --watch` → 启动 `fact_api --watch-current` → 等待 health 并核对 pointer generation。
- 单一控制器锁 `<root>/.stack.lock`；start/stop/restart/ensure-running 持锁，status 不持锁。
- 子进程用 `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB` 启动（受限 job 下回退不带 breakaway，并由 status 暴露生命周期限制），使服务跨控制器 CLI / DSH 工具调用存活。
- 停止前校验 command line 含 `memory_ops.fact_api` / `memory_ops.registry_sync`，或核对记录的 creation time；未知 PID 拒绝 `taskkill`。端口探测在 Windows 用 bind 探针，避免 backlog 填满时 connect 误判空闲；端口被未知进程占用时 start 直接拒绝，不杀监听者。
- status 同时校验：sync 进程身份、Fact API health 可达、health PID 与 state 一致、health pointer generation 与 CURRENT.json 一致、端口与 launcher 存活；任一不满足返回 ok=false + issues。

**隔离真机**（`_work/probe-memory-stack.py`，Fact API 127.0.0.1:1956，stack root `_work/stack-lifecycle`）：
- start ok=true，generation `gen-20261129T1440024-8237e4a4`，Fact API PID 18384，端口 listening；独立 CLI status ok=true 且 generation 一致。
- 修改 topic 后 watch sync 发布 `gen-20261129T1440067-a91102c1`；Fact API 未重启、PID 不变、`/v1/facts` total 2→3。
- `taskkill` Fact API server PID 后，status ok=false，issues 含 `fact_api_unreachable`、`fact_api_port_closed`；`ensure-running` 恢复，新 PID 8616、generation 不变、total 3。
- stop ok=true、portOpen=false；随后 status 不健康且端口关闭。
- 端口冲突：外部无关 listener 绑定 1956 时 start 返回 `port is already in use; refusing to kill an unknown process`，listener 保持绑定。
- 该次 start/status 是不同 OS 进程；服务在控制器 CLI 退出后仍存活。此前手工在同一 DSH 会话中 start 后，下一次工具调用 status 仍 ok=true。

**测试**：`memory_ops/tests/test_memory_stack.py` 3/3（start/status/stop、watch 热切换不重启、端口冲突拒绝）；全量 memory_ops **217 tests OK**（`docs/evidence/tests-memoryops-20261129stack.txt`，SHA256 7E2E1C7A…）。

**证据**：`docs/evidence/MEMORY-STACK-20261129.json`（SHA256 0B019DE4…，1298 B）、`.txt`（SHA256 01759088…，2746 B）；探针 `_work/probe-memory-stack.py`；快照 `_backup/memory_ops-20261129T2245.zip`（113 files / 5,841,869 B，SHA256 1BE1DD19…）。报告 `SERVICE_LIFECYCLE_REPORT.md` §13、`JOINT_EVALUATION_REPORT.md` §4。

**限制**：Windows-only detach/identity fallback；未接 DSH 插件启动或 `service_manager`；无开机自启/Windows Service；未做真实 SIGKILL 控制器 supervisor、多控制器并发启动、跨卷/生产规模 corpus；`taskkill /T` 只对已核验身份的子进程使用；生产 Active 仍 blocked。


## D-092：统一 Memory Stack 只读状态检查（2026-11-29）

**目标**：让 `tools/stack-status.mjs` 能一次检查 publication → Fact API → 隔离 Memory Stack 的身份与 generation，而不需要人工分别运行两个 CLI；只读，不 start/stop/改配置。

**实现**：
- 新增 `--memory-stack-root` / `--memory-stack-python` / `--memory-stack-cwd`；调用 `<python> -m memory_ops.memory_stack status --root <root> --json`，默认 10s 超时。
- `parseMemoryStackReport` 把非零退出、非法 JSON、`issues` 转为 problems；`checkMemoryStack` 把 timeout/spawn failure 也当失败；`checkStack` 将其作为一个 `memory-stack` check，并纳入整体 `ok`。
- 输出只包含 sync/Fact API 的 PID、identity、generation、port、issues；不把 `state` 中的时间戳或路径当作健康证据。

**隔离真机**（1956，`_work/stack-lifecycle`）：
- stack running：exit=0，publisher/fact-api/memory-stack/generation-match/generation-counts 全 ok，generation `gen-20261129T1440067-a91102c1`。
- `memory_stack stop` 后：exit=1，fact-api `request_failed:fetch failed`，memory-stack `sync_not_running`/`fact_api_unreachable`/`exit:1`，publisher 仍 ok，说明定位到服务而不是 publication。

**测试**：`test/unit/stack-status.test.mjs` 8/8（新增报告解析与 CLI 调用/超时/失败 2 条）；全量标准 **336 tests / 327 pass / 9 skipped**（`tests-full-20261129bd.txt`），live **336/336**（`tests-full-20261129be.txt`，OPENVIKING_LIVE=1 + FACT_API_LIVE=1 指向隔离 1941）。

**证据**：`docs/evidence/MEMORY-STACK-UNIFIED-20261129.txt`（SHA256 ec0494de…）、`.json`（a0fe5045…）、`MEMORY-STACK-UNIFIED-FAILURE-20261129.json`（9c17454a…）；`MEMORY-STACK-20261129.txt/.json`；隔离 1941/1956 采集后均已停止。

**限制**：只读观测，不是 supervisor；未接 `service_manager`/DSH 插件；不覆盖开机自启、Windows Service、SIGKILL supervisor、多控制器并发；报告 ok 不是 SLA；生产 Active 仍 blocked。


## D-093：Coverage 对照的人审包与质量门禁计分（2026-11-29）

**目标**：coverage-quality 不接受“模式名”，只接受人审过的覆盖判定质量（D-028/D-031）。本轮补齐从 raw 对照到人审计分的工具链，不修改 inferred/strict 的生产配置，也不把机器复核冒充人审。

**实现**：
- `eval/build-coverage-review.mjs`：读 `eval/results/coverage-comparison-raw.json` 与 `eval/snapshot-v2/tasks.jsonl`，生成 `eval/review/coverage-sample.json`、`coverage-answers.template.json`、`coverage-form.html`。选择顺序为全部分歧 → 全部 inject → 按步长补 abstain 到 40 条；表单不写 `expectedDecision`/`expectedFacts`，只给问题、need/gap、最多 8 条真实候选事实样本与 inferred/strict/tier2 结果。
- `eval/coverage-review-form.mjs`：5 个维度——`decisionAppropriate`、`factsNecessary`、`factsSufficient`、`modeChoice`（仅分歧行）、`confidence`；支持 `invalid_sample` 与 `not_applicable`；下载 `answers.coverage.json`。
- `eval/score-coverage-review.mjs`：只有 `labelSource=human_review`、reviewer 非空且不匹配 `assistant|self|external-llm|model`、`samples>=30`、0 分歧时 `samplesReviewed>=30`（有分歧时 `disagreementsReviewed>=10`）才写 `status=reviewed`；`external_llm_review`、缺失 reviewer 或未达阈值一律 `pending-review`。CLI 写 `eval/review/coverage-comparison.json` 与 `eval/results/coverage-review-score.json`。
- `eval/compare-coverage.mjs`：row 增 `candidateSample`（前 8 条事实）；gate 的 `samples` 改为 `summary.samples`，并显式写 `samplesReviewed=0`，修复此前用分歧数当样本数（0 条）导致人审无法达标的问题。

**2026-11-29 真实快照**：100 条 v2 任务、真实 OpenViking 0.5.3 `find`（top5、`read_content:true`、scope `viking://user/admin/memories/topics/openviking/`）。inferred 与 strict 各注入 15 条、0 分歧、0 检索错误、tier2 `unavailable`。此前一次运行为 18 条注入，差异来自 OpenViking 返回顺序的轻微非确定性；本决定以 15/100 作为当前快照，旧 18 不再单独引用。抽样包：total 100、samples 40（15 inject + 25 abstain）、0 分歧，form 121,555 B。

**计分验证**：
- 30 条完整 `human_review` 答案 → `status=reviewed`、`samplesReviewed=30`、`samples=100`。
- 同一批答案标为 `external_llm_review` → `pending-review`。
- reviewer 写成 `assistant-self` → `pending-review`。
- 12 个分歧样本中复核 10 个 → `reviewed`；只复核 30 个无分歧样本 → `pending-review`。
- 模板/0 复核答案 → `pending-review`、`samplesReviewed=0`、`invalidSamples=0`，正式 gate 输入即此状态。

**测试**：`test/unit/coverage-review.test.mjs` 4/4；全量标准 **340 tests / 331 pass / 9 skipped**（`docs/evidence/tests-full-20261129bf.txt`），live **340/340**（`docs/evidence/tests-full-20261129bg.txt`，OPENVIKING_LIVE=1 + FACT_API_LIVE=1 指向隔离 1941）。

**证据/产物**：`eval/results/coverage-comparison-raw.json`、`eval/review/coverage-sample.json`、`coverage-answers.template.json`、`coverage-form.html`、`eval/review/coverage-comparison.json`（pending-review）、`eval/results/coverage-review-score.json`。

**限制**：40 条只是 100 条的确定性抽样，不是全量；机器标签仍是开发诊断，不是 Task Success；必须由人填写，`external_llm_review` 与模板答案不能过门禁；coverage-quality 仍 block，生产 Active 仍 blocked。

## D-094：Coverage 复核表必须展示决策时的完整证据（2026-11-30）

**背景（用户 m20994 裁定）**：D-093 生成的 `coverage-form.html` 不通过。实际 40 条样本中 inferred/strict 均 15 注入、25 弃权、0 分歧，Tier2 全 unavailable；但 15 条注入样本的实际选中事实均不在各自展示的 8 条候选正文中，也没有完整候选池、选中事实来源/证据/条件/版本/生命周期、注入/弃权原因和独立的检索遗漏/选择遗漏入口。复核人无法判断。

**裁决**：只修复复核表生成器与证据采集，不修改 Recall 算法、选择阈值、`coverageMode` 或生产配置。复核材料必须逐条提供：
1. 原始任务与当前决策；
2. Agent 当前有效上下文与已知知识；
3. 实际选中事实的完整正文（不是 Fact ID）；
4. 事实来源、证据、条件、版本、生命周期；
5. 决策时完整候选池的可展开/可过滤视图；
6. 注入或弃权的具体原因与 gate 诊断；
7. 检索遗漏与选择遗漏两个独立判断入口。

**实现**：
- `eval/compare-coverage.mjs` 为每个 review 样本保留决策时的完整候选池（第一轮检索的 `_pool`，非事后重查），并对 100 条逐条记录 `selectedFacts`、`reason`、`gate`（covered/rejected 摘要）、`groups`、`abstained`、`rejectedGroups`、`retrieval`、`task.context`、`knownFacts`；候选池用 `poolFact` 紧凑字段，避免 full factView 的体积。
- 固定 40 条：8 条重点弃权 `V2-P022/P025/P029/P037/P040/P045/P052/P057`、5 条专项 `V2-P030/P031/P035/P047/P036`、全部 15 条 inject，再按步长补 abstain；`review.ids` 写入 raw，builder 按该顺序，不再自行改变样本。
- `eval/coverage-review-form.mjs` 重写：展示任务/上下文/已知知识、inferred 与 strict 决策/原因/gate、选中事实完整正文及 provenance、完整候选池（lazy render + 搜索）、Tier2「未参与对照」；维度增加问题有效性、上下文充分性、事实正确性、检索遗漏、选择遗漏、时效性（仅 P036）；`invalid_sample` 必须写原因，`uncertain` 保留；默认 `external_llm_review`。
- `eval/score-coverage-review.mjs`：只有 `human_review` 且 reviewer 非模型、`samples>=30`、0 分歧时 `samplesReviewed>=30`（有分歧时 `disagreementsReviewed>=10`）才 `reviewed`；缺必填维度、invalid 无原因、`external_llm_review` 一律 `pending-review`，并统计 `retrievalMissYes`/`selectionMissYes`/`invalidSamples`。

**2026-11-30 真实快照（OpenViking 0.5.3，top5、read_content、scope `viking://user/admin/memories/topics/openviking/`）**：100 任务、0 检索错误；inferred 与 strict 各 15 注入、25 弃权（抽样）、0 分歧；Tier2 `unavailable` 且 `participated=false`。raw `a2184bb6…b332`（17,862,124 B）、sample `0eaea6e0…12b2`（15,151,595 B）、form `579042c5…9860`（11,419,515 B）；15 条 inject 的 selected 均在各自完整池内，选中事实正文已渲染进表单。

**测试**：`test/unit/coverage-review.test.mjs` 6/6（选择顺序、builder 保留完整池/选中正文/原因/Tier2、表单隐藏期望、30 条 human 才 reviewed、uncertain/invalid、10 分歧门槛）；全量标准 **342 tests / 333 pass / 9 skipped**（`docs/evidence/tests-full-20261130aa.txt`），full live（OpenViking + 隔离 Fact API 1941）**342 tests / 342 pass / 0 skipped**（`docs/evidence/tests-full-20261130ac.txt`）。

**限制**：40 条仍是确定性抽样；Tier2 未参与；所有覆盖判断仍需真人独立复核，`external_llm_review` 不计 human；生产 Active 与 coverage-quality 继续 blocked。


## D-095：复核页回到 8 条候选预览，选中事实置顶（2026-11-30）

**背景（用户 m21308）**：D-094 把完整候选池嵌入页面后，单条样本的候选正文过长，用户明确要求“改回原来的8条样本吧太多了看不完”。这里的“8 条样本”按上下文解释为每卡候选预览数量，不是把 40 个复核案例砍到 8 个——coverage 门禁在零分歧时至少需要 30 条 human_review，砍到 8 条会让门禁永远无法通过，且用户没有要求改门禁。

**实现**：
- `eval/coverage-review-form.mjs` 新增 `previewCandidates(row)`：从决策时候选池取事实，选中事实优先置顶，再按原顺序补足，最多 8 条；builder 输出 `candidatePreview`（8 条）与 `candidatePoolCount`，不再把完整池写进 sample/form。
- 表单第 5 节标题改为“候选事实（8 条预览，选中优先）”，并显示“候选池共 N 条；页面只列 8 条预览，完整池保存在 raw 审计 JSON”；选中项带“选中”pill；完整池仍保留在 `eval/results/coverage-comparison-raw.json`。
- 40 个复核案例与 8 条重点弃权 + 5 条专项 + 15 inject + 25 abstain 的抽样结构不变；计分脚本与门禁不变。

**重建结果**：sample 831,952 B（SHA256 `97a9c037…d6821`）、form 592,105 B（SHA256 `9f3de7e2…15dc5`）、template 18,263 B、raw 17,862,124 B 不变。页面默认只渲染重点 8 条案例，顶部可切换“全部 40 条 / 仅注入 15 条 / 仅弃权 25 条”；门禁仍在完整 40 条数据上。15 条 inject 的实际选中事实全部出现在各自预览且置顶；P030/P031/P035/P047/P036 已核对。

**测试**：`test/unit/coverage-review.test.mjs` 7/7（新增“预览最多 8 条且选中置顶”）；全量标准 **343 tests / 334 pass / 9 skipped**（`docs/evidence/tests-full-20261130af.txt`，SHA256 `cb49b696…95f08`），full live **343/343**（`docs/evidence/tests-full-20261130ae.txt`，SHA256 `e2d00b66…443c`；Fact API 需 `--memories-root` 且用 `FACT_API_KEY_FILE`，不是 `keys[0].api_key`）。

**限制**：页面只给 8 条预览，复核更大候选池时必须查 raw；这不是覆盖率证明；Tier2 未参与；Human review 仍为 0，coverage-quality 与生产 Active 继续 blocked。


## D-096：Tier2 本地模型 50 任务 pilot 与分母修正（2026-11-30）

**背景（用户 m21519）**：用户启动 Ollama 与 OpenViking 后，要求继续把 Tier2 的真实模型质量作为独立证据评估，而不是停留在 20 条 pilot；生产 `tier2.enabled=false`、Tier2 不参与 coverage 对照、不改 Recall 阈值的约束不变。

**方法**：`eval/tier2-real-eval.mjs` 从 `eval/snapshot-v2` 取任务，本地 Ollama `qwen3.5:4b`（`/api/chat`、`temperature:0`、`think:false`、`format:json`），正例给 `expectedFacts[0]`、负例给 `sourceFact`，同时测事实覆盖判定与 `inferGap`。eval-only 超时 45,000ms；生产 Tier2 cap 仍是 1,500ms。

**结果**：

| 运行 | 选取 | 实评 | TP/TN/FP/FN | accuracy | precision | recall | gap | latency p50/p95 |
|---|---|---|---|---|---|---|---|---|
| 20 任务（10 正/10 负） | 20 | 20 | 8/10/0/2 | 0.90 | 1.00 | 0.80 | 19/20=0.95 | 3,677 / 5,394 ms |
| 50 任务（25 正/25 负） | 50 | 44（6 条负例缺 sourceFact） | 13/15/4/12 | 0.6364 | 0.7647 | 0.52 | 43/44=0.9773 | 4,998 / 8,613 ms |

**分母修正**：50 任务首次汇总沿用 `rows.length=50` 作 accuracy 分母，得到 0.56；其中 6 条 `missing_fact` 被跳过，实际评估 44 条，正确 accuracy 是 `28/44=0.6364`。`eval/tier2-real-eval.mjs` 已改为 `assessed=tp+tn+fp+fn`、单列 `skipped`、accuracy 分母用 `assessed`；两份结果文件已按记录行重算汇总（模型原始 verdict 未改）。

**FN/FP 抽查（不能当纯模型错误）**：
- `V2-P030/P031`：模型以“事实同时列多个参数、场景不明”拒绝；问题问“最多保留多少字符”，事实给的是代码路径确认的 `captureMaxLength=50000` 与同段其他参数，拒绝理由有一定合理性。
- `V2-P036`：事实记录 read-back 的 `timeout=900`，问题问“应设为多少秒”；模型说“只观察值不代表应设值”，这是“观测值 vs 建议值”的标签歧义。
- `V2-P037`：事实明确写“实验初始值，不是官方最佳参数”，模型因此拒绝；问句却用“应设为多少”。
- `V2-N062`：模型把“用户建议第一版配置 topK=5”当成“OpenVikingData 配置项 topK”的答案（FP），说明实体/属性区分仍会误导。

**裁决**：
1. 本地 4B 的 gap 分类稳定（0.95–0.98），但事实覆盖判定在更难的 50 条切片只有 0.6364；20 条 0.90 是较容易的子集，两者不是独立样本，不能只报 0.90。
2. p50/p95 均远超 1,500ms 生产 cap，Tier2 不能进同步路径；若未来启用，只能异步/离线复核，且必须先解决标签与问句的“应设值 vs 示例/观测值”歧义。
3. 生产 `tier2.enabled=false` 不变；Tier2 继续不参与 coverage 三模式对照；不因此调 `minRelevance`/`scoreThreshold`。
4. 这组数据只说明“本地小模型 + 当前 v2 标签”的隔离表现，不是 Tier2 的最终质量结论，也不授权生产启用。

**证据**：`eval/results/tier2-real-20261130-20.json`（21,217 B，SHA256 `0a98eadc…81362`）、`eval/results/tier2-real-20261130-50.json`（46,733 B，SHA256 `7cb91468…12fd5`）、`docs/evidence/tier2-real-qwen35-20261130.log`（SHA256 `53c7a908…52d26`）、`docs/evidence/tier2-real-qwen35-20261130-50.log`（SHA256 `7aed2bad…ff0f`）。

**限制**：单一本地模型、单一 prompt/schema；44 条实评不是人审 gold；20 条是 50 条的子集，不能当独立复现；延迟受本机 GPU/模型加载影响；Tier2 仍未参与真实选择与注入。


## D-097：Coverage 人工复核结果与外部模型复核分离（2026-11-30）

**来源（用户 m21848）**：用户提供 `C:/Users/LYM/Downloads/answers.coverage.json`，文件自报 `labelSource=human_review`、`reviewer=LYM`、40 行、`reviewedAt=2026-11-30T03:37:07Z`；同时贴了一份 GPT 的 40 题复核，该 GPT 文本明确要求标为 `external_llm_review`。两套判断不合并：用户文件按其自报标签计分，GPT 文本单独归档、不进入门禁。

**计分**：把用户文件原样复制为 `eval/review/coverage-answers.human.json`，执行 `node eval/score-coverage-review.mjs eval/review/coverage-answers.human.json`。结果：`status=reviewed`、`samples=100`、`samplesReviewed=39`、`invalidSamples=0`、`disagreements=0`；`decisionAppropriate` yes 27 / uncertain 12 / no 0；`retrievalMiss` yes 0；`selectionMiss` yes 0。40 条中 V2-P030 缺 `factCorrect`（注入题必填），未计入完整样本；其余 39 条完整。

**门禁变化**：`eval/review/coverage-comparison.json` 由 pending-review 变为 reviewed，因此 `coverage-quality` 门禁按现行规则通过（0 分歧且 samplesReviewed=39>=30）。但**这不是质量证明**：39/40 完整、其中 12 条决策判断为 uncertain、1 条未完成；门禁只检查 labelSource/完整性与分歧覆盖，不检查置信度分布。GPT 复核在 P029/P036 等题上与 LYM 的判断相反，保留冲突，不做平均，也不把 GPT 的判断改写进用户文件。

**外部复核（不进入门禁）**：GPT 文本按 `external_llm_review` 记录在 `docs/evidence/COVERAGE-EXTERNAL-REVIEW-20261130.md`。其要点：P035/P047 选中事实缺少 `embedding` 属性归属（候选中有更明确事实）；P036 选中 `timeout=900` 旧值而存在 300 的更新证据；P030/P031 单条事实混入多个配置项，P048 注入 277 tokens 源码签名，原子事实粒度不足；P029/P042 疑似 Topic top5 检索遗漏；P059 需确认当前任务是否已包含相关决策知识。上述是 backlog，不是本轮已修复项，也不能作为 Hybrid Fact Retrieval 的验收证据。

**裁决**：
1. `coverage-quality` 可记为 reviewed；生产 Active 仍被 `shadow-window`（不足 14 天）与独立 100 条 `human-review`（0 条）阻塞。
2. 不为过门禁改 `minRelevance`/`scoreThreshold`；外部复核发现按实体属性绑定、时效/lifecycle、原子事实粒度、检索层、已知知识抑制分别跟进。
3. 如果 LYM 确认该文件主要是依据 GPT 建议填写、而非本人逐条判断，应把 `labelSource` 改回 `external_llm_review` 并重跑计分，`coverage-quality` 回到 pending-review。

**证据**：`eval/review/coverage-answers.human.json`（19,308 B，SHA256 `31dbcdc7…e27c558`）、`eval/review/coverage-comparison.json`（SHA256 `058fee7c…37260a`）、`eval/results/coverage-review-score.json`（SHA256 `2a7972d8…5ea8e4`）、`docs/evidence/COVERAGE-EXTERNAL-REVIEW-20261130.md`。

## D-099：实体属性绑定、时效优先与覆盖复核增量（2026-11-30）

**背景（用户 m21981/m21985）**：用户认可 GPT 40 题复核的实质发现，要求按它修复；同时澄清 coverage 答案文件是本人填写（human_review），GPT 文本只是外部复核，不得把答案文件改标为 external_llm_review。约束不变：不改总体架构、不改 OpenViking 生产 Schema/Embedding/索引、不改官方 0.5.42 插件、不调 minRelevance/scoreThreshold、生产 Active 继续 blocked。

**实现（选择层，不截断语义）**：
- 新增 `core/select/binding.mjs`：`questionQualifiers(need)` 提取问题中的 ASCII 限定词（如 Ollama、embedding）；`assessBinding({need,fact})` 计算 atomicity（单属性得分高）、direct（同子句有显式绑定值）、salience（focus 越靠前越高）、qualifier（限定词与 focus 同句）；`score=0.4*atomicity+0.3*direct+0.3*salience+0.1*qualifier`。
- `core/select/grounding.mjs`：新增 `bindingValues(statement,entity)`，支持 `max_concurrent：2`、`timeout=900`、`timeout/重试：300 / 2`、timeout 900 → 300、以及中文 `相关性阈值最终定为 0.25`；`parameterSupport` 改为要求同子句命名属性 + 绑定值。
- `core/retrieval/rank.mjs` 增 `binding=0.10*binding.score`；`core/select/value.mjs` 的组价值加入 `select.bindingWeight=0.18`；`core/select/groups.mjs` 的 covered 排序改为 binding 降序 → confidence 降序 → statement 长度升序。
- 这解决的是“选哪条事实”，不是放宽必要性门：K=0、grounding、依赖、预算仍在前；组仍原子、不截断。

**真实覆盖复评**（真实 OpenViking 1934，`route=find` Top5，100 任务）：
- 与 HEAD 6912416 的 raw 逐条比较，只有 4 条变化：V2-P035 `Fcf1685def1→F3feeeb9ea8`、V2-P036 `Fa25c513d9e(900)→F66425e094a(300)`、V2-P047 `Fcf1685def1→F3feeeb9ea8`、V2-P055 `inject F31e3cf0ad0→abstain`。
- V2-P055 的原因是本次真实检索候选池从 421 变 168，F31e 未进入候选；这是检索非确定性/遗漏，不是绑定代码导致，也没有用调阈值掩盖。
- V2-P033 曾被 qualifier 提升到无关重启日志，加入 salience 后恢复选中直接配置事实 `F3e8b92eae4`，已有回归测试。
- 最终 `samples=100`、`inferredInject=14`、`strictInject=14`、`disagreements=0`、`errors=0`。这只说明两种覆盖模式在该集合仍同判，不是质量证明。

**未解决（按 GPT 复核逐项保留）**：
- P030/P031/P048：候选池没有更短的单属性事实；按“组原子、不截断语义”原则保留整条，记录为源粒度粗，不伪装成已修复。
- P029/P042：`route=find` Top5 的 Topic 检索遗漏；Fact API/混合检索未启用，本次不能验收 Hybrid。
- P059：`context.knownFactIds` 为空，不能证明已知知识被抑制。
- Tier2 仍未参与选择与 coverage 对照；生产 `tier2.enabled=false`。

**复核门禁**：`eval/compare-coverage.mjs` 重建 raw 后，旧 human 答案对应的样本事实已改变，不能直接沿用。新增：
- `eval/build-coverage-delta.mjs --ids V2-P035,V2-P036,V2-P047,V2-P055` 生成 `eval/review/coverage-delta-form.html`（4 条变更样本，不减少 40 条主样本）；
- `eval/merge-coverage-answers.mjs` 把 delta 答案合并回旧 human 答案，只替换明确变更的 4 条；
- `eval/score-coverage-review.mjs` 与 `tools/release-check.mjs` 新增 `rawSha256` 绑定：复核必须对应**当前** raw，不能拿旧复核给新 raw 过门禁。
- 现状：`eval/review/coverage-comparison.json` 为 pending-review，`coverage-quality` 仍 block；生产 Active 仍被 shadow-window（<14 天）、独立 human-review（0 条）与 coverage-quality 阻塞。未伪造 human_review，也未把 4 条变更样本标成 invalid 来凑 30 条。

**测试与证据**：标准 **353 tests / 344 pass / 9 skipped**（`docs/evidence/tests-full-20261130ba.txt`，SHA256 `0fa540b2…57fcb9`）；full live **353/353**（`docs/evidence/tests-full-20261130bb.txt`，SHA256 `9dcee0e7…822ef9`）。v2 oracle 选择恢复 1.00/1.00（binding 修复曾造成 V2-P045 一次选择遗漏，根因是 `相关性阈值定为 0.25` 未被 `bindingValues` 识别；已修复并重跑）。产物：`eval/results/coverage-comparison-raw.json`（SHA256 `175c2bfa…fb08`）、`eval/review/coverage-sample.json`（`b7909cb6…4234`）、`eval/review/coverage-form.html`（`16656b08…1866`）、`eval/review/coverage-delta-form.html`；`test/unit/binding.test.mjs` 7/7、`test/unit/coverage-delta.test.mjs` 2/2。


## D-100 KSC 1.0 客户端与 Knowledge Validity Gate

**依据**：m23354 第 3–5 条。

**决定**：

1. Reflex 只实现消费侧 KSC 投影与校验，不铸造权威身份、不写 Registry；来源区分 `local-fact` / `fact-api-projection`，不把投影称为 Memory Ops 正式交付。
2. Knowledge Validity Gate 在 Necessity、Context Awareness、Memory Gain 之前运行；`select` 内再次执行，注入前 `revalidateGroups` 最终复核。已确认失效事实不能因相关/收益/租金进入注入。
3. `unknown` 不提升为 current：默认条件化并加标记；可由 `unknownPolicy=abstain` 或 `allowConditional=false` 改为拒绝。历史查询允许旧事实，但必须标记。
4. 当前只有隔离 Fact API 1945 的 `semantics` 投影与 fixture；没有真实 lifecycle/supersession 生产样本。报告不得把 fixture 当真实集成。

**证据**：`docs/evidence/KSC-VALIDITY-20261130.json`（1,588 B，ad3b1cd5…）、`FACT-API-KSC-20261130.json`（2,541 B，0d9bf570…）、`tests-full-20261130bc/bd.txt`。

**限制**：未与 Memory Ops 正式 KSC 服务联调；`relationRevision`/`indexCheckpoint`/`corpusCompleteness` 仅定义字段；跨 Topic 取代无真实服务样本；生产 Active/Tier2 仍关闭。

## D-101 事实基础设施移交与评测隔离

**依据**：m23354 第 2、9 条；m22514 评测隔离要求。

**决定**：

1. Reflex 的 FactRegistry/FactIndex/BGE/BM25/RRF 保留为隔离实验算法，移交清单见 `docs/REFLEX_FACT_INFRA_HANDOVER.md`；不将其升级为生产权威，也不重复 Memory Ops 的语义身份、生命周期、全局关系与历史演进。
2. 生产 `eval/snapshot-v2` 的数组哈希缺陷用 `eval/freeze-snapshot.mjs` 修复：保留旧数组哈希并新增 `factsFileSha256/tasksFileSha256`，拒绝 manifest 计数不一致。
3. 生产 topics 中由评测生成的 `coverage-external-review.md`、`tier2-quality-eval.md` 通过 `eval/lib/corpus-filter.mjs` 排除；报告必须同时给出排除数量，不能把 clean 结果与未 clean 结果混算。
4. 测试命令改为 `node --test "test/**/*.test.mjs"`：Node 24 会把目录当模块入口，目录形式已不可用。

**证据**：`docs/EVALUATION_ISOLATION_REPORT.md`、`docs/BINDING_AND_TEMPORAL_SEMANTICS_REPORT.md`、`docs/HYBRID_RETRIEVAL_INTEGRATION_REPORT.md`、`docs/COGNITIVE_RECALL_BENCHMARK.md`、`docs/MEMORY_EVOLUTION_BENCHMARK.md`。

**限制**：清洁语料后 P055 仍弃权；BM25/Hybrid 的 1.00 有词汇泄漏；E1–E8 多为 Partial；生产 Active/Tier2 关闭。

## D-102 Fact API v2（KSC 1.0）隔离联调与有效性接线

**依据**：m23354 第 3、4 条；Memory Ops 已提供 draft KSC 1.0 代码（状态 IN_PROGRESS）。

**决定**：

1. Reflex 通过 `retrieval.factApi.apiVersion:"v2"` 消费 `fact-api-v2` 的 `/v2/assertions` 等只读端点；默认仍是 v1，v2 必须显式开启。
2. `assertionToFact` 强制 scope 校验（所有 `source_facts.topic_uri` 必须在 scope 内）、必填 identity、snapshot current、generation 匹配；不把隔离服务结果写成生产 KSC 交付。
3. `eligibility=ineligible` 硬拒；`conditional` 转 conditional；`risk.blocked_for_current` 转 block；`lifecycle/assertionRevision/sourceRevision/relationRevision` 继续走 validity gate；v2 health 的 `relation_revision`、`semantic_checkpoint`、`corpus_completeness` 记录并透传，其中 checkpoint 尚未做差异门禁、partial 不判失效。
4. 当前问句请求 `status=current`，历史查询省略；旧/被取代事实通过 `successorFor` 最多解析 2 个知识键，找不到则保持 validity 拒绝/条件化，不把旧值冒充当前值。
5. 修复两个使 KSC 事实无法通过选择的实际缺陷：参数问句里的“默认值/上限/阈值”等泛化词不再被当作必须出现的属性名；detectNegation 先剥离“不变/维持不变/未变”等连续性表述，避免把 unchanged binding 误判为否定。
6. 不新增生产语义基础设施：Reflex 不自建 KSC 索引、不写 Registry；实验 FactIndex 仍只作隔离算法。

**证据**：`docs/evidence/KSC-FACT-API-V2-20261130.json`（2,557 B，df172908…）、`.txt`（2,600 B，3eb393a0…）是 v2 消费初测，其中 asrt-3be237853d0e0d3e1808 的路径差异已被 D-103 撤回；隔离 1946 快照 `_work/ksc-snapshot-1`（12,257 assertions / 2,049 keys / 944 relations / 864 risks，generation gen-d71ec77d894471682c7e4dbe，corpus_completeness=partial）；测试标准 397/382+15、live 397/397。

**限制**：Memory Ops KSC 仍 IN_PROGRESS，1946 是隔离服务；v2 搜索是词项计数，不是完整语义检索；无生产 lifecycle/跨 Topic 取代样本；双路召回与 Topic read 共用每 need 3 次 HTTP，本次出现 `httpCallsPerNeed` 预算耗尽；生产 Active/Tier2 仍关闭。

## D-103 内联正文读取、来源版本分域与 v2 独有召回撤回

**依据**：m23354；D-102 的真机 Shadow 复核。

**问题**：

1. `maxTopics=5` 时 Router 对每个 topic 单独 `content/read`，但每 need 只有 `httpCallsPerNeed=3` 次预算；5 个 topic 中 2 个 read 被拒绝并记入 failures。`session-5e737463…` 的 `context-notes.md` 正在失败列表里，因此该次运行中 Fact API 是唯一带回 F061 的路径，不能据此证明 Fact API 独有召回。
2. Fact API 的 registry 快照与 live topic 对同一 URI 有不同 source revision；旧实现把两者放进同一个 `sourceRevisions` 键，导致 live topic 的新版本被旧快照 revision 判为 `source_revision_mismatch`，出现大面积误拒。

**决定**：

1. `find` 统一带 `read_content:true`；`topicItemsFromList` 保留 `content`；Router 先用内联正文构造 `topicDocument`，仅对没有正文的 topic 回退单次 read 并占用预算。
2. 来源 revision 按检索来源分域：Topic 用 `topic|<uri>`，Fact API 用 `fact-api|<uri>`；两种来源的 revision 不互相比较。
3. 同 prompt A/B：Topic-only 643 facts / 0 errors / 196ms，Topic+v2 644 facts / 0 errors / 909ms；两者都选 `F3feeeb9ea8`、164 tokens、`unknown_validity`。撤回“v2 带回独有事实”的归因；v2 集成只证明消费、scope/snapshot/generation 门禁与降级路径。

**证据**：`docs/evidence/KSC-FACT-API-V2-INLINE-20261130.json`（3,002 B，d9bf40cc…）、`.txt`（1,899 B，b87865b6…）；测试标准 401/386+15、live 401/401（`tests-full-20261130bs/bt.txt`）。

**限制**：单 prompt、mock LLM、Shadow，无真实注入/账本；v2 搜索仍是词项计数；独有召回与 Task Success 未证明。

## D-104 KSC v2 检索召回上限与职责分层

**依据**：m23354；D-102/D-103 的 KSC v2 隔离联调。

**问题**：Reflex 已能消费 Fact API v2 的断言，但需要判断 v2 是否可承担候选召回，还是只承担事实身份/有效性。

**实测**：隔离 1946（KSC 快照 `_work/ksc-snapshot-1`，11,432 assertions / 381 topics，corpus partial）在 100 条 v2 任务、41 条正例上，v2 lexical 在 limit=5/64/200 的正例召回均为 1/41=0.0244；41 条正例中 37 条可 resolve 到断言，说明不是快照缺事实。查询变体（buildQuery/raw/focus/entities/attributeTokens）均未超过 1/41。KSC 词项索引只索引 claim/knowledge_key/assertion_type/topic_uri/conditions，不索引 `source_facts[].original_text`。

**决定**：

1. v2 的职责限定为：断言身份、assertion/source/relation revision、lifecycle、eligibility、risk、relations、successor 与 Knowledge Validity Gate；**不作为候选召回主路径**。
2. 候选召回继续由 Topic 检索与 FactIndex（BGE-M3 + BM25 + RRF）承担；v2 返回为空/失败时按既有 fail-open 降级到 Topic，不把空结果当“知识不存在”。
3. 不为了 v2 召回改 Reflex 的 query 模板、minRelevance、scoreThreshold 或 KSC 服务端索引；若未来要提升 v2 召回，属于 Memory Ops 侧索引/接口变更，需独立授权与验证。

**证据**：`eval/results/ksc-v2-retrieval-20261130.json`（59,044 B，`6faf9b48…`）、`eval/results/ksc-v2-query-variants-20261130.json`（52,526 B，`0b181faf…`）；脚本 `eval/run-ksc-retrieval-eval.mjs`、`eval/diagnose-ksc-query-variants.mjs`。

**限制**：机器/assistant 标签，不是独立人审或 Task Success；4/41 正例在快照中无可 resolve 断言；只代表该快照与这批查询。


## D-105 KSC v2 真实接线与 v1 显式降级

**依据**：m24791；D-102/D-103/D-104。

**问题**：适配 harness 与 fixture 通过不等于真实 HTTP v2 消费；旧客户端默认仍请求 v1，且 v1 缺 lifecycle 时默认 `current` 会把未知状态冒充当前。

**决定**：

1. `FactApiClient` 默认 `apiVersion="v2"`；`ensureReady` 从 `/v2/health` 读取 `registry_generation`、`relation_revision`、`semantic_checkpoint`、`corpus_completeness`，并要求 `snapshot_status=current`、`read_only=true`、`registry.ok`。
2. 实现并实测 Assertion Search、Current、History、Relations、Risk、Eligibility、Successor、Generation/Health 八类路由；successor 无结果返回 `null`，不崩溃。
3. v1 保留但显式降级：缺 lifecycle 记为 `unknown`，输出 `resolutionStatus="unknown"`，eligibility/risk 为 `null`，并写一次 `fact_api_v1_degraded`；不得把 v1 缺失能力当 v2 能力。
4. 端口来自 `retrieval.factApi.baseUrl` 或 `FACT_API_BASE_URL`，不硬编码生产 1941；本轮只使用隔离 1943。

**证据**：`docs/evidence/KSC-V2-CLIENT-HTTP-1943-20261130.json`（84,578 B，73130eff…，8 路由全 200）；`test/contract/ksc-v2-fixtures.test.mjs` 5/5、`test/unit/fact-api-v2.test.mjs` 11/11、`test/integration/fact-api-v2-live.test.mjs` 7/7；报告 `docs/KSC_V2_CLIENT_INTEGRATION_REPORT.md`。

**限制**：1943 是隔离服务；v2 搜索仍为词项计数，中文配置问句召回 0；无生产 lifecycle/successor 正向样本。

## D-106 pre-step 重验与资格语义保留

**依据**：m24791；D-105。

**问题**：只在候选转换时检查资格，异步候选迟到、缓存过期、scope 变更、上下文已覆盖或 knowledge 更新后，旧候选仍可能被注入；把 eligible/conditional/ineligible 压成 Boolean 会丢失用途限制。

**决定**：

1. `assertionToFact` 保留 `eligibilityStatus`、`lifecycleStatus`、`resolutionStatus`、`riskOverlay`、`riskRevision`、`conditions`、`semantics`；`conditional` 不作为确定当前值，只允许带标记的条件化参考；`ineligible` 硬拒。
2. `revalidateGroups` 在注入前检查 assertion/source/registry/relation/risk revision、scope 是否仍授权、平台/版本/条件适用性、当前上下文是否已 `fully_known/conflicted/outdated`；任一不通过则整组 drop 或拒绝，不靠高相关/高收益绕过。
3. 来源 revision 分域（`topic|uri` / `fact-api|uri`）保持；risk revision 不匹配拒绝。
4. 不宣称线性一致注入：已持久化内容无法撤回；只能做注入前复核与后续更正。

**证据**：`test/unit/validity.test.mjs` 13/13；真机 C `session-302255ea-aa96-4eeb-83ed-adb08645abde`（v2 独有补回、173 tokens、conditional、step3 已知抑制）；`docs/evidence/KSC-V2-REAL-DSH-20261130.json`（9,591 B，a6b7e1e5…）；报告 `docs/PRE_STEP_REVALIDATION_REPORT.md`、`docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md` §8。

**限制**：无真实并发竞态/SIGKILL 时点测试；C 组是 mock LLM + Shadow，无真实注入或 Task Success。


## D-107 联合冻结 KSC 场景的消费端验证

**依据**：m24791；D-104/D-105/D-106。

**问题**：真实 1943 服务只有生产派生语料，缺少 T14/T16/T18/T20/T22/T25/T30/T31/T33 这些生命周期/资格/作用域/并发的受控样本；只跑 Memory Ops 自己的 reference 评估不能证明 Reflex 客户端消费语义正确。

**决定**：

1. 以 Memory Ops 冻结合成数据集 `memory_ops/tests/ksc_eval/dataset.json` 作为联合契约 fixture，新增 `eval/joint-ksc-consumer.mjs` 消费 T14/T16/T18/T20/T22/T25/T30/T31/T33。
2. 只验证消费端：`assertionToFact` 是否保留 resolution/eligibility/lifecycle，`assessKnowledgeValidity` 是否拒绝 forbidden/ambiguous/incomplete/cross-scope/generation-mismatch，current 与 successor 是否可用。
3. 不把该 fixture 结果写成真实 KSC 服务或生产语料质量；与 Memory Ops `reference` 控制适配器（162/162）并列记录，二者互补而非双重独立证明。

**结果**：93/93 checks 通过（9 scenarios）；`eval/results/joint-ksc-consumer-20261130.json`。参考控制结果 `_work/ksc-eval/results-joint/reference.result.json`（162/162，synthetic control）。

**限制**：fixture 由数据集断言直接构造，不是 HTTP 服务；不测后端排序/召回；T31 的 as_of 历史语义由客户端返回 `historical`，不等价于完整 as_of 解析。


## D-108 工具触发自主回忆：触发成立、交付为负

**依据**：m24791 的 C 组要求；D-105/D-106。

**实测**：隔离 active、mock LLM，失败 `pwsh` 结果（`cannot open COM15: access denied`）在无新用户输入、无记忆工具调用时触发 R3 recovery/failure_cause need（focus COM15）。top5 召回 67 facts/838ms，top14 诊断 247 facts/773ms；v2 均返回 0；两次均 `gap_not_covered` 弃权，无注入/账本。语料存在直接相关断言 `asrt-9e6ddf341878fc040574`（端口占用导致 Access is denied），说明损失在 Topic/query 检索层，不是知识缺失。

**决定**：

1. 记录为“触发成立、交付未成立”的负结果；不因单次探针调 `maxTopics`、`minRelevance` 或 `scoreThreshold`。
2. 该案例不进入正例统计，不作为 Task Success 或工具触发收益证据。
3. 后续若要提升工具失败召回，属于检索层/查询构造问题，需在 E2/E6 实验中单独验证。

**证据**：`docs/evidence/KSC-V2-REAL-TOOL-TRIGGER-20261130.json`（6,207 B）；`docs/REAL_RUNTIME_RECALL_EVALUATION.md` §2.1。

**限制**：合成失败字符串、mock LLM、隔离 active；未测真实模型与生产注入。


## D-109 隔离 active 的真实 v2 注入与单步回合丢失

**依据**：m24791 的 C 组要求；D-105/D-106。

**实测**：同 prompt、同配置（maxTopics=1、Fact API v2 1943、scope openviking）的两个隔离 active 会话：

1. 两步回合 `session-1a660dbc-4c2c-4871-91c7-e83c9ebde038`：step1 need（knowledge/parameter，focus max_concurrent）；异步 628 ms 返回 10 候选（v2 2 条）；step2 选中 `asrt-3be237853d0e0d3e1808`，真实 append seq=25，ledger `txn-65138b4d…`，173 estimated tokens，turn_stopping injectedTokens=173。
2. 单步回合 `session-bb405cfe-5185-404b-8aa8-173640fbb966`：step1 后 mock 结束回合，无 step2；异步 recall 已调度但未注入，injectedTokens=0。

**决定**：

1. 记录两步回合为当前构建的隔离 active 交付证据；不把它写成生产 active 或 Task Success。
2. 记录单步回合为真实限制：非阻塞 need 的异步候选只在后续 pre-step 被消费；模型在 step1 结束回合时该候选丢失，不进入注入账本。
3. 不为此改同步/异步策略或调阈值；若要改善单步回合，属于调度/交付窗口实验，需独立验证。

**证据**：`docs/evidence/KSC-V2-REAL-ACTIVE-DELIVERY-20261130.json`（6,646 B）；`docs/REAL_RUNTIME_RECALL_EVALUATION.md` §2.2。

**限制**：mock LLM、隔离 active、单 prompt；173 tokens 是估算，不是 provider 计费。


## D-110 真实 active 上下文已知抑制（单会话）

**依据**：m24791 对 C 组和上下文八态的要求；D-109。

**实测**：隔离 active、mock LLM、maxTopics=1、Fact API v2 1943，会话 `session-1a613bf9-0cf6-4daf-bd60-7935e0ecbec9`：

1. step1 need（knowledge/parameter，focus max_concurrent），无候选；
2. step2 v2 返回 2、召回 10 候选，注入 `asrt-3be237853d0e0d3e1808`，真实 append seq=25，173 estimated tokens，ledger `txn-eb405828…`；
3. step3 pre-step `known=1`、`needs=[]`、`decision=abstain`，无重复注入。

**决定**：

1. 记录为真实 active 的 fully_known 观测：注入已持久化，下一步确实看到该事实并关闭 need。
2. 明确它不是八态分类器结果：`context.awareness.enabled=false`，step2 记录 `contextStates[0].reason="no_context_awareness"`；不得把它算作八态验收。
3. 真实八态数据集仍缺失；合成 8/8 只作机制测试。

**证据**：`docs/evidence/CONTEXT-AWARENESS-REAL-ACTIVE-20261130.json`（2,800 B）；脚本 `eval/context-awareness-real.mjs`；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.1。

**限制**：单会话、单 prompt、mock LLM；只覆盖 fully_known 路径，未覆盖 semantic/partial/conflict/outdated/visibility_unknown。


## D-111 真实上下文冲突：不自动否决，改为标注注入

**依据**：m24791 要求 context awareness 处理冲突；v3.1 §10.6 “冲突不自动否决”。

**问题**：隔离 active 会话 `session-7e773715-3f51-4111-bc45-86224930a31e` 中，官方插件把旧值 `max_concurrent：4` 放进上下文（seq 13），Reflex 候选为当前主题的新值 `max_concurrent：2`。分类器正确判为 `conflicted/value_conflict`，但 `revalidateGroups` 直接丢弃该组并弃权，导致 Agent 保留旧值且得不到更正。

**修改**：

1. `core/select/validity.mjs`：新增 `context.awareness.conflictPolicy`，默认 `annotate`。`conflicted` 默认保留事实，写 `contextConflicts` 与条件化 marker；`drop` 保留旧行为。`fully_known`/`outdated` 仍丢弃。
2. `core/select/validity.mjs`：`revalidateGroups` 返回 `annotated`，`changed` 在仅标注时也为 true，确保 app 用重验后的组。
3. `core/inject/format.mjs`：注入块输出“当前上下文含同一属性的不同取值…请核对来源与时间后再采用”。
4. `core/runtime/app.mjs`：`knowledge_revalidated` 记录 `annotated`。

**真机验证**（隔离 active、mock LLM、双 stub 端口强制冲突）：会话 `session-bbfb6725-58c7-422d-a373-d79d7e9da9c9`，官方上下文 seq 13 为旧值 4，Reflex 候选 `Facbd7afae7` 为新值 2；step2 `knowledge_revalidated {dropped:0,annotated:1}`，决策 inject，seq 28，213 tokens，ledger `txn-4096307c…`；注入块含冲突标注。

**决定**：默认 annotate 而不是 drop；冲突不是失效，不能靠丢弃让上下文停留在旧值。没有版本/时间证据时不判断哪边正确，只标注并要求核对。

**证据**：`docs/evidence/CONTEXT-CONFLICT-REAL-ACTIVE-20261130.json`（2,324 B）；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.2。

**限制**：双 stub 强制冲突、mock LLM、单案例；官方插件与 Reflex 使用不同 stub 端口，不是生产 1934/1939 的真实并发；不证明冲突处理准确率。


## D-112 真实上下文旧版本：保留较新事实并标注，较旧事实按 outdated 弃权

**依据**：m24791 的八态要求；v3.1 §10.6 “冲突不自动否决”；D-111。

**问题**：`revalidateGroups` 原先把所有 `outdated` 状态都当作陈旧事实丢弃。分类器实际上有两个方向：上下文比事实旧（`context_has_older_value` / `context_has_older_version`）时，事实是更正；事实比上下文旧（`fact_is_older_than_context`）时，事实才应抑制。旧实现把更正也丢掉。

**修改**：

1. `core/select/validity.mjs`：`outdated` 仅在 `factOlder === true` 或 `reason === "fact_is_older_than_context"` 时丢弃（reason `context_outdated`）；上下文较旧时保留事实，写 `contextOutdated` 与 marker“上下文为较旧版本…”。
2. `core/inject/format.mjs`：注入块输出“当前上下文含较旧版本/旧值（factId:unitVersion:factVersion）…”。
3. `core/context/awareness.mjs`：classify 返回 `unitVersion/factVersion/factOlder`，避免日志只有 factId。
4. `core/select/groups.mjs`：全部事实为 outdated 时拒绝原因从 `fully_known_context` 改为 `outdated_context`，避免把“旧值”记成“已完全已知”。

**真机验证**（隔离 active、mock LLM、双 stub 端口）：

- 更正方向 `session-cd449485-a442-4f31-a814-aa295cc44ede`：官方上下文 seq 13 为 v1.0 的 2；Reflex 候选 v2.0 的 4；`knowledge_revalidated {annotated:1}`，inject seq 28、209 tokens、ledger `txn-04a2738e…`；块内含版本 1.0→2.0 的较旧上下文提示。
- 抑制方向 `session-8a4cddd9-554b-496e-bbaf-86a691b1ee21`：官方上下文 seq 13 为 v2.0 的 4；Reflex 候选 v1.0 的 2；decision abstain，reason `outdated_context`，无注入、无 ledger。

**决定**：旧版本不是单一布尔；按“事实相对上下文更新还是更旧”决定标注或抑制，不用丢弃处理所有 outdated。

**证据**：`docs/evidence/CONTEXT-OUTDATED-REAL-ACTIVE-20261130.json`（2,923 B）；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.3。

**限制**：双 stub、mock LLM、单 prompt 两方向；版本号写在 statement 文本里，不是真实 KSC lifecycle/supersedes；不证明版本语义准确率。


## D-113 真实 partially_known 与 condition_missing：标注补全，不误判为已知或冲突

**依据**：m24791 要求 Context Knowledge Awareness 区分八态；D-111/D-112。

**问题**：两个状态此前没有真实 active 证据：

1. 官方上下文只提到属性存在（“max_concurrent 需要配置”），Reflex 事实给出值；分类器应判 `partially_known`，不能判 `fully_known` 后抑制。
2. 官方上下文给出无条件值，Reflex 事实带“如果启用 VLM”条件；分类器应判 `condition_missing`，不能因数值相同判 `fully_known` 或 `conflicted`。

**修复**：

1. `core/inject/format.mjs`：按 `contextStates` 输出“当前上下文仅部分提及该事实；以下为完整事实，请补全缺失部分。”或“当前上下文缺少该事实的条件/前提；使用前请核对条件。”
2. `core/runtime/app.mjs`：`buildContextKnowledge` 过滤当前用户消息与任务问句，避免把当前问题本身当成已掌握知识；否则会得到 `evidence_insufficient` 并掩盖真实状态。
3. `core/context/awareness.mjs`：`pairs()` 先移除括号注解再移除末尾标点，避免 `2（默认值）` 被截成 `2（` 后与 `2` 误判为冲突。

**真机验证**（隔离 active、mock LLM、官方 0.5.42 + Reflex、双 stub）：

- partial `session-54057944-3bd5-429a-83d9-584f1ef9bebf`：官方上下文“OpenViking 的 max_concurrent 需要配置。”，Reflex 事实“OpenViking 的 max_concurrent：2（默认值）。”；`partially_known`（increment 0.35、similarity 0.846），knowledgeGain 0.35；inject seq 28、199 tokens、ledger `txn-ba9f1b10…`；块内含“仅部分提及该事实”。
- condition `session-d046f10f-70d0-4de3-9a60-555ad88e784a`：官方上下文“OpenViking 的 max_concurrent：2。”，Reflex 事实“如果启用 VLM，OpenViking 的 max_concurrent：2（默认值）。”；`condition_missing`（increment 0.5、similarity 0.727），knowledgeGain 0.5；inject seq 28、221 tokens、ledger `txn-0d00d76b…`；块内含“缺少该事实的条件/前提”。

**决定**：部分已知与缺条件都保留事实并标注增量，不把“上下文提到过”当作“已经知道”，也不把“值相同但条件不同”当作冲突。标注是提示，不是模型已使用的证明。

**证据**：`docs/evidence/CONTEXT-PARTIAL-CONDITION-REAL-ACTIVE-20261130.json`（5,515 B）；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.4。

**限制**：stub 后端、mock LLM、单 prompt；官方 `autoCapture=false`；不证明真实模型会因标注而改变决策。


## D-114 真实语义等价上下文：抑制重复注入

**依据**：m24791 要求 Context Knowledge Awareness 区分“语义等价”与“完全未知/部分已知”；v3.1 的“检索可以积极，注入必须克制”。

**问题**：官方 Auto Recall 已用不同措辞提供同一条知识时，Reflex 若仍注入原事实，会产生重复知识并增加永久租金。此前只有合成单测覆盖“同版本改写 + 共享实体”守卫，没有真实 active 证据。

**实现现状**：`core/context/awareness.mjs` 的语义等价守卫要求同版本、共享实体、bigram 相似度 ≥0.55，且只在保守条件下返回 `fully_known`；不满足时回落 `partially_known`，不会把弱相似当已知。

**真机验证**（隔离 active、mock LLM、官方 0.5.42 + Reflex、双 stub）：

- 官方上下文 seq 13：“OpenViking 的 max_concurrent 默认值是 2。”
- Reflex 候选 `F0945142a87`（F002）：“OpenViking 的 max_concurrent：2（默认值）。”
- 分类 `fully_known`（increment 0，reason `same_assertion_visible`，similarity 0.923，knownNumbers `["2"]`，knownKeys `["max_concurrent"]`）。
- 决策 abstain，reason `fully_known_context`；无 Reflex 注入消息、无新 ledger 条目；step3 不再重复建 need。
- 会话 `session-a5094ec0-2bbe-4acd-843a-41d6816dec76`。

**决定**：语义等价时以“不重复注入”为正确行为，而不是追求注入次数；该守卫是保守的窄条件，不宣称覆盖跨语言/广义改写。若守卫不命中，允许回落部分已知并注入增量，而不是一律抑制。

**证据**：`docs/evidence/CONTEXT-EQUIVALENT-REAL-ACTIVE-20261201.json`（3,230 B）；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.5。

**限制**：改写由机器构造，不是人工语义等价标签；stub 后端、mock LLM、单 prompt；不证明模型使用了官方上下文，也不证明任务收益。

## D-115 压缩后丢失：修复“已压缩注入被表面恢复重新当成已知”并取得真实 visibility_unknown

**依据**：m24791 要求 Context Knowledge Awareness 覆盖“压缩后遗忘”，并区分“已知/部分已知/仅在压缩摘要中”；此前八态中唯独缺少 compaction 后的真实 active 证据。

**发现的真实缺陷**：第一次注入被宿主 `compactRegion` 替换（seq 11–30，含注入 seq 25）后，`state.injectedSeqs` 已由 `markCompacted` 删除；但下次启动的 `recoverSurfaceInjections` 只扫描 session log 中 source.kind 匹配的 append 事件，把已被 replace 覆盖的 seq 25 重新写回 `injectedSeqs`。结果后续回合 `select()` 一直返回 `already_injected`，既无法重新注入丢失知识，也永远到不了 `visibility_unknown` 分类。修复前 turn 2–5 每次都记录 `state_recovered_from_surface {injections:1,facts:1,tokens:180,seqs:[25]}`。

**修复**：`core/state/recover.mjs` 先收集 session log 中 `surfaceOp.op === "replace"` 的 `[startSeq,endSeq]`，再跳过 seq 落在任何已替换区间内的插件块；新增单测 `test/unit/recover.test.mjs` “does not recover an injection that a later compaction replaced”。`core/inject/format.mjs` 对 `visibility_unknown` 增加“该知识可能仅在已压缩的上下文中出现过；以下为重新召回”注（该注在本次运行之后加入，故本次块内没有该行，单测覆盖格式）。

**真机验证**（隔离 active、mock LLM、本地 OpenViking 兼容 stub 18093、mock 18092）：
- 首轮 prompt“执行一个打开串口的命令，失败时说明原因。”；pwsh 失败 `cannot open COM15: access denied`；Reflex 注入 `Fc631569c41`（F006，180 tokens，seq 25，txn `txn-e1e30894…`）；`force-compact` 调 `compactRegion(11,30)`，shadowed `[11,12,13,18,22,25,26,30]`。
- 压缩摘要为 mock 生成的“本轮任务已讨论，细节已压缩。”，不含 COM15/串口/失败原因。
- 修复后恢复同一 session，prompt“COM15 打开失败的原因是什么？”（turn 6）：step1 `no_candidates`；step2 决策 `inject`，`contextStates[0].state = visibility_unknown`、`reason = context_visibility_unknown`、increment 1、candidates 3、known 0、knowledgeGain 1；注入 seq 111、180 tokens、txn `txn-f8986d72…`、messageId `reflex-f81df0f1…`；随后 force-compact 在 step3 又把 seq 111 压缩掉（第二次 `compaction_observed` startSeq 34 endSeq 116）。
- 会话 `session-88f2f2eb-3620-447d-936f-246c88466478`。

**决定**：压缩替换是“知识从可见上下文消失”的权威信号，必须同时撤销“已注入”标记并允许重新召回；否则会永久抑制本应恢复的知识。恢复表面注入时必须尊重 replace 区间，不能只看 append 事件。`visibility_unknown` 只在确实无法从摘要/可见单元判断时出现，不把摘要提到实体当作完整已知。

**证据**：`docs/evidence/CONTEXT-COMPACTION-VISIBILITY-20261201.json`（7,914 B，SHA256 `24254A48E000BA828C703190455CC9C68A78D7E8DA9EF9BB4067CE71A277BDB7`）；报告 `docs/CONTEXT_AWARENESS_EVALUATION.md` §4.6。

**限制**：stub 后端、mock 摘要与 mock LLM；follow-up 提问由本轮调查发起，不是独立用户；第二次压缩立即覆盖了新注入，证据是 step2 决策与已提交账本行，不是之后的表面；不证明任务收益。

## D-116 任务焦点：技术属性优先、Phase 限定词优先；真实模型 Task Success pilot

**背景**：用本地 Ollama 真实模型跑 A/B Task Success pilot 时发现两个 Need focus 缺陷。① `extractQuestionEntities` 把超过 16 字符的 ASCII 技术属性（如 `commitTokenThreshold`，20 字符）丢弃，导致 `OpenViking 的 commitTokenThreshold 是多少` 的 focus 只剩 `OpenViking`，所有候选 `entity=0`，Topic-only 输出 5、注入路径完全失效。② 修复长度后，把 `OpenViking Phase 4.2 查询用的 max_tokens` 的 focus 选成通用属性 `max_tokens`，FactIndex 注入 `legacy-events` 里的 2048，输出 2048；而正确事实是 `Phase 4.2 ... max_tokens=6000`。

**修复**：
- `core/facts/parser.mjs` 的 question-entity 长度上限按 ASCII 64 / CJK 16 区分，保留长技术属性。
- `core/need/detector.mjs` 的 focus 选择顺序：R13 frame entity → phase/version 限定词（`Phase 4.2`、`v0.5.3`）→ `的` 后的技术属性（排除“用的/所需/所的”）→ 其他技术 token（含 `_`/数字/`.` 或长度 ≥12）→ entities[0] → frame entity。
- `core/need/task-frame.mjs`：显式问号句优先于尾部“只回答数字”等回答指令；冒号后的问句与指令前缀分离。
- `core/select/grounding.mjs`：`primaryEntity` 优先 `need.structure.focus`；parameter 支持同句实体-值绑定（不跨句）；`cleanAttribute` 剥离“的值/数值/取值/参数值/值”，必要时从“的”前恢复英文属性名。

**真实模型 pilot**：Ollama `qwen3.5:4b-32k`（num_ctx 32768）+ 真实 OpenViking 0.5.3 只读快照 + 实验 FactIndex（1,537 facts，BGE-M3 dense + BM25 + RRF）。A 臂不加载 Reflex，B 臂加载 Reflex active + FactIndex，两臂同一提示词，都先调用成功的 `working_directory`（省略 cd），再回答单值配置问题。结果 A 0/3、B 3/3：Phase 4.2 max_tokens 32768→6000（F007）、配置回读 timeout 5000→900（F012）、commitTokenThreshold 1500→8000（F008）。三个 B 会话均为 step 1 `no_candidates` → 工具成功 → step 2 注入；FactIndex 查询 148–231 ms 返回 64 候选。

**关键负对照**：同一 commitTokenThreshold 问题在 Topic-only B 运行（`session-9cbfb6e3-0b79-4cc8-b2c1-93a8c2542e1b`）中 focus 已正确但 25 个 topic 候选全部 `entity=0`，最终输出 5；接 FactIndex 后 step2 注入 F008，输出 8000。这说明事实级召回补回了 Topic Top-5 的遗漏，不是措辞变化。

**决定**：Need focus 必须优先“问题真正问的那个属性/限定词”，不能优先产品名或通用参数名；Phase/版本限定词比通用属性更具体。该修复只改选择/焦点，不改 `minRelevance`、`scoreThreshold`、总体架构或生产默认值。

**证据**：`docs/evidence/TASK-SUCCESS-OLLAMA-20261201.json`（8,010 B，SHA256 `7867a59d3561de9cec09d4b3d07cd63964e20e3619ba188c0a281f19de8e92a0`）、`-decisions.jsonl`（11,668 B，SHA256 `283752c65778a62c6eea3b7adb96527d01d84d9800e8b8b35f5d68b2dcee553e`）、`-ledger.jsonl`（3,169 B，SHA256 `ae4b217839617d13bbb0ed7299127236ad84c671f40a63f1828a322dc179b53c`）；报告 `docs/TASK_SUCCESS_PILOT_REPORT.md`；evaluation-report §2.32。

**限制**：n=3、单模型、单 prompt 模板、任务在早前失败案例上选定、非盲测、非人审；注入事实 lifecycle=unknown（conditional）；FactIndex 是实验派生索引，不是生产 Fact API/Registry；不证明真实用户 Task Success、Steps/Wrong-path 收益或生产 Active/Tier2。

## D-117 任务成功扩展：属性默认词、裸“提到”、多“的”属性与索引断言类型

**背景**：在 D-116 的 3 个成功任务后追加 T4/T5/T6，结果不是 3/3。T5 成功（A 50 / B 0.0，注入 F052）；T4 ambiguous（注入 F054，但同一事实同时写“默认 5.0”和“后来提到 30.0”，输出 30 可解释为当前值）；T6 失败（A 8081 / B 80，FactIndex 有 64 候选但 gate 以 `gap_not_covered` 弃权）。排查发现四个真实缺陷，均在选择/解析层，不在模型或阈值。

**修复**：
- `core/select/grounding.mjs` 的 `cleanAttribute` 剥离尾部“默认/当前/目前”，避免“默认是多少”把“默认”当成属性名。
- `core/facts/assertion.mjs` 的 `META` 不再把裸“提到”当作元评论；只把“上面/前文提到”“提到过/该/此”视为评论，使“把 timeout 提到 30.0”成为可注入的变更断言。
- `core/select/grounding.mjs` 的 `attributeTokens` 在属性短语含多个“的”时取最后一个“的”后的段，修复“pathlock_acquire_* 的 timeout_secs”。
- `core/retrieval/fact-index.mjs` 的 `load` 重新计算 `assertionType`（与 entities 一样），避免旧索引把已修复事实继续判为 comment。

**决定**：这些是解析/覆盖层的确定性修复，不是为 T4/T6 调阈值；T6 的属性语义覆盖缺口保留为真实失败，不用增加正则掩盖。T4 暴露同一事实混合默认值与变更值，后续应按原子事实/生命周期拆分，而不是改标签。

**证据**：`docs/evidence/TASK-SUCCESS-OLLAMA-20261201-extension.json`（4,052 B，SHA256 `0402ec19b25bcb993382cf1d63b398406761ed00cf85fe03ca9d56fed01645fa`）、`…-extension-decisions.jsonl`（117,425 B，`75edf0c038b0ed88be7ebcb3c860fd06cfa60548b360143cf7b373696ab0ba26`）、`…-extension-ledger.jsonl`（2,936 B，`2f1bccd6fe729d633965a98b1ad6cb0aecba8aa5fb34eb52eaa841cfca6e2756`）；报告 `docs/TASK_SUCCESS_PILOT_REPORT.md` §8；evaluation-report §2.32.1；测试 `test/unit/{grounding,assertion,fact-index}.test.mjs`。

**限制**：新增 n=3 中 1 成功、1 ambiguous、1 失败，不能提高成功率口径；仍为单模型、单模板、非盲测、非人审；FactIndex 是实验派生索引；T6 失败归因于属性语义覆盖，不是生产 Active 的放行依据。

## D-118 Task Success 标签审计：原始 3/3 不成立，降为 2/6 明确成功

**背景**：D-116 把 T1/T2/T3 都记为成功。复盘快照中的后续事实与属性归属后发现两处标签错误：T2 的 expected 900 是旧值，F059（sourceOrder 67）明确写 `timeout 900 → 300，重试 1 → 2`，F046 也写 `timeout/重试：300 / 2`；B 注入的是旧事实 F012，输出 900，按当前值判错。T3 的 `commitTokenThreshold` 属于 DSH 官方插件配置（`dsh-plugin-config.md`），不是 OpenViking 属性，且 F027/F034 明确说 8000 与 20000 仍无法区分；问题 owner 写错，不能算干净成功。

**决定**：原始证据 JSON 不改写，新增 `docs/evidence/TASK-SUCCESS-LABEL-AUDIT-20261201.json` 记录逐条审计；报告、evaluation-report、JOINT、README、manifest 以审计后口径为准。审计后：A 0/6；B 明确成功 2/6（T1、T5）、ambiguous 3/6（T2、T3、T4）、failure 1/6（T6）。这是 assistant_curated 标签审计，不是人审。

**证据**：`docs/evidence/TASK-SUCCESS-LABEL-AUDIT-20261201.json`（3,247 B，SHA256 `BC9C6E48100195071CFA783D8DA73A504E1D4E63D54973011E271CCADD4D030E`）；`docs/TASK_SUCCESS_PILOT_REPORT.md` §9；evaluation-report §2.32.2；D-116/D-117。

**限制**：T2 暴露“找到相关事实但选到旧版本”，T3 暴露“问题 owner 错误”；这两类缺陷不能用提高注入率或调阈值掩盖，后续应由 KSC lifecycle/sourceOrder 排序与问题语义校验解决。审计不改变 n=6、单模型、非盲测、非人审的限制。

## D-119 修复 T2 旧值与 T3 owner 误归属

**背景**：D-118 把 T2 标为 stale、T3 标为 owner 错误后，定位到五处机制缺陷：

1. 焦点取到了上下文标签“配置回读”，而不是属性 `timeout`；`extractEntities` 又把参数名 `timeout` 排除，导致 `need.entities` 只有“配置回读”。
2. prompt 中的“只调用一次 / 不要重复调用 / 只回答数字”被 R2 约束正则当成领域约束，生成一个 blocking condition need，先一步选中旧事实。
3. F059 的 `answersGap` 为空：语句 `timeout 900 → 300` 没有“参数/配置/值”字面词，gap 推断漏掉数值改值。
4. 持久 FactIndex 加载时只重算 entities/assertionType，不重算 `answersGap`，旧索引继续使用空 gap。
5. 实体门只看 `need.entities`，不接受 `structure.focus`；owner 投影只看句子，不利用 `dsh-*.md` 这类来源文件名。

**决定**：

- `core/need/detector.mjs`：新增可识别属性名集合与 `questionAttributeName`，焦点顺序为 phase → technical attribute → question attribute → entities；R2 约束正则对“只/仅/不要”后接回答、输出、调用、执行、重复等格式指令加负向前瞻。
- `core/facts/parser.mjs`：parameter gap 增加数值赋值与显式改值模式。
- `core/retrieval/fact-index.mjs`：load 时重算 `answersGap`。
- `core/select/necessity.mjs`：`entityMatch` 同时接受 `primaryEntity(need)`（即 structure.focus）。
- `core/facts/semantics.mjs`：句子无显式 owner 时，`dsh-*` / `openviking-*` / `ollama-*` 来源文件提供 owner 线索；`dsh-plugin-config.md` 的 F008 归 dsh，OpenViking 问题会触发 owner mismatch。

**结果**：全 6 任务修复后复跑（每任务 1 次）：T1 6000（注入 F007，success）、T2 300（注入 F059 `F66425e094a`，success）、T3 弃权 `gap_not_covered` 不注入 DSH 事实（ambiguous，问题无效）、T4 30（注入 F054 `F5591b569e0`，ambiguous）、T5 0.0（注入 F052 `F229d0ca2b0`，success）、T6 8080 弃权（failure，端口属性语义缺口）。修复后 A 0/6；B 明确成功 3/6（T1、T2、T5）、ambiguous 2/6（T3、T4）、failure 1/6（T6）。

**证据**：`docs/evidence/TASK-SUCCESS-FIX-20261201.json`（5,638 B，SHA256 `E113073D183B7C4226336EBCF99CD03956C0510698BC78A8B97DACEA494ECCF6`）；审计日志 `D:/OpenVikingData/_work/reflex-ollama-{t1,t2fix4,t3fix,t4,t5,t6}-postfix/decisions.jsonl`；测试 441/441 live。

**限制**：每任务只复跑 1 次；T3 弃权只是不再错误归属，问题本身无效，不能算正确答案；T4 同事实含 5.0/30.0、T6 端口属性语义仍未解决；来源 owner 只是启发式，不能替代 Memory Ops 的统一事实 owner。

## D-120 E3 绑定对抗集：78 条（60 注入 + 18 弃权）与单位作用域修复

**背景**：m22514 要求 E3 事实正确性对抗集覆盖同名不同实体、同实体不同属性、单位、版本、当前/建议、配置/物理能力、条件、元事实、否定假设。此前只有 P035/P036/P047 等零散案例，不能作为对抗集。

**决定**：

- `eval/build-binding-benchmark.mjs` 生成 `eval/binding-cases.json`：60 条注入案例（same_name_diff_entity 8、same_entity_diff_attribute 8、unit_mismatch 6、version_current_vs_old 8、current_vs_recommended 6、config_vs_physical_capability 6、condition_missing 6、meta_fact 6、negation_hypothesis 6）+ 18 条弃权对照（owner_abstain 3、unit_abstain 3、condition_abstain 3、stale_abstain 3、meta_hypothesis_abstain 6）。`labelSource=assistant_curated`，不是人审；每个案例的 oracle 候选池只含本案例事实，不测真实检索。
- `eval/run-binding-eval.mjs` 用生产 `normalizeConfig/createNeed/select/FactGraph` 评估，不注入、不写账本；弃权案例要求 decision=abstain。
- 六项真实修复：① `bindingValues` 支持“X 的当前值为 N / 曾为 N / 写为 N / 不应设为 N”等绑定；② `attributeTokens` 取最后一个标识符、空时回退 `structure.requiredAttribute`；③ `parameterSupport` 增加单位硬门与 yes/no 否定允许；④ `conditionSupport` 优先结构化条件；⑤ `assertion.mjs` 增加 recommendation 类型与“建议”问句可用性；⑥ 历史问句按 lifecycleMatch 排序，`lifecycleOf` 先读 `lifecycleStatus`。语义投影同时收紧 owner（命名空间属性、来源文件 owner、`chineseOwner`），detector 用 `questionAttributeKey` 只接受真实属性名。
- **回归与修复**：首轮改完后 v2 oracle 从 1.00 降到 0.95（V2-P023/P024/P030/P031/P041 弃权）。根因是 `factSemantics.unit` 对整条事实取单位：多键事实含 `maxTokensPerRecall` 时整条被当成 tokens，单位硬门把毫秒/秒/字符键误拒。改为 `unitForEntity` 只在实体出现的窄窗口（以 `，,；;。\n、` 分界）内取单位，邻键单位不泄漏；`parameterSupport` 用它替代整条事实单位。v2 恢复 1.00 / 5,111 tokens，并新增“邻键单位不否决多键事实”回归测试。

**结果**：绑定对抗集 78/78（inject 60、abstain 18、expectedHit 78、distractorHit 0）；v2 oracle 100 任务 decision/expected-fact/precision/abstain 全 1.00，5,111 tokens。测试标准 449（431 pass + 18 skipped）、full live 449/449。

**证据**：`eval/binding-cases.json`（175,333 B，SHA256 `3B85F02F2305805438900F6E2747ABFAF38806F0182F4DE0B8D184D115369FE7`）、`eval/results/binding-benchmark.json`（35,122 B，`7D2A61DF2EE478C9959E21159B9A6F32B13007AD644261D535197C5299535648`）、`eval/results/binding-benchmark.md`（899 B，`E393770233E40580919CE0B7D87657A7B2AED252493F6E29F5A080F983572E96`）、`eval/results/selection-v2-20261201-binding-fixed.json`（46,486 B，`9ACD0D9356F9B232CF7CB83466D83211E207EA99060AC50D21C53D11A7E59D52`）；测试 `docs/evidence/tests-full-20261201ak.txt`（33,488 B，`10911EA73D8EE5CFCC743FD5BBFC3BB94072E080EDF2547A9B2AD7DBF26C6E54`）、`docs/evidence/tests-full-20261201al.txt`（33,396 B，`F7A16940F0C499B8DB2B294D6BD607E88F0D6219B26EE619287A0C641731687C`）。

**限制**：78 条为合成 assistant_curated 案例，不是人审；oracle 候选池不测真实检索、不测 Task Success；弃权对照只覆盖明显错配，不覆盖问题本身歧义（P035 类）或多解释；单次运行，无统计显著性。60 条注入案例全为 expectedDecision=inject，因此 78/78 只说明“给对候选时能选对”，不说明生产召回率。

## D-121 E4 上下文感知基准：80 条（8 态 × 10）与“部分已知”误判修复

**背景**：m22514 要求 E4 覆盖完全未知/完全已知/语义等价/部分已知/冲突/旧版本/压缩后丢失/官方 Auto Recall 已提供八态，并给出 KnownSuppressionRate 与 NovelKnowledgeRecall。此前只有 8 个合成场景与真实单例证据，没有可重复的 80 条基准。

**决定**：

- 新增 `eval/build-context-benchmark.mjs` 生成 `eval/context-benchmark-cases.json`：80 条 = 8 态 × 10，labelSource=assistant_curated，lexical 模式（无 embedder）。fully_known 含 5 条原样复述 + 5 条语义等价改写；partially_known 为“事实有两个键、上下文只出现一个”；condition_missing/evidence_insufficient/conflicted 各 10；outdated 5 条上下文旧值（应更正）+ 5 条事实旧值（应抑制）；visibility_unknown 5 条压缩摘要 + 5 条被 replace 的消息；unknown 10。
- 新增 `eval/run-context-benchmark.mjs`：用生产 `ContextKnowledge.classify` 分类，统计 stateAccuracy、decisionAccuracy、KnownSuppressionRate（应抑制样本中被抑制比例）、NovelKnowledgeRecall（应注入样本中增量>0 比例）、FalseSuppressionRate。
- **发现并修复真实缺陷**：修复前 stateAccuracy 0.875、novelRecall 0.846、falseSuppression 0.154——10 条 partially_known 全部被判 fully_known，因为旧逻辑“任一共享数字即视为完整已知”。`core/context/awareness.mjs` 改为按事实的键值对与数字计算覆盖率：只有全部 fact pairs 与 numbers 都被可见上下文覆盖才算 fullCoverage；部分覆盖判 partially_known（increment 0.35），并在 verdict 中返回 `missingKeys/missingNumbers`。
- 修复后 80/80：stateAccuracy/decisionAccuracy 1.00、KnownSuppressionRate 1.00、NovelKnowledgeRecall 1.00、FalseSuppressionRate 0；新增 2 条单测（多键事实部分覆盖、全覆盖仍 fully_known）。

**证据**：`eval/context-benchmark-cases.json`（129,935 B，SHA256 `DD1E02D4509F1533F735FA64E120344A6A0E0AA2D32306CAA269397315D4F6F2`）、`eval/results/context-benchmark.json`（29,403 B，`8AF83420B7F6040F53CD5948CB603EA7D97350ACA3ACF9F761094C6E2BA09589`）、`eval/results/context-benchmark.md`（708 B，`61B018DA52E55F31BB5220990B87C055988CB8C4D3EC51E6836E73BE2C374FCF`）；测试 `docs/evidence/tests-full-20261201am.txt`（33,645 B，`B79A49E06F3857F95EF2659EF61F26D2D9CC792C5D7BD18499CBB7F456CA2A78`）、`docs/evidence/tests-full-20261201an.txt`（33,546 B，`DB9CFF07B4A5798EC51A91742C0ADD9FC7329F4B63C5A8D9C52A8F974A5A6A78`）。

**限制**：80 条由助手构造，且修复是在看到基准结果后完成的；80/80 是回归基准，不是独立验证。lexical 模式不含 BGE embedding；冲突/旧版本的“应注入/应抑制”只覆盖分类与增量，不覆盖最终注入格式、预算与真实 Agent 决策；不是人审，也不是真实运行负载。
## D-122 E5 Memory Gain 基准与协调属性解析

**背景**：m22514 要求 E5 覆盖多组竞争、预算、空集、已知重叠、依赖闭包等 Memory Gain 场景；此前只有 7 个 scenario 脚本（eval/memory-gain-scenarios.mjs），不足以做 40 条基准。

**决定**：

- 新增 `eval/build-memory-gain-benchmark.mjs` 生成 40 条（8 类 × 5），`eval/run-memory-gain-benchmark.mjs` 用生产 normalizeConfig/createNeed/select/FactGraph/ContextKnowledge 执行；检查 decision、期望/禁止事实、组数、拒绝原因、预算上限、组原子性（未截断）与 known dependency 审计。
- 首次 35/40，known_overlap 0/5。根因：问句“topK 的默认值和上限分别是多少？”的 `QUESTION_ATTR` 捕获“默认值和上限分别”，`cleanAttribute` 后成“默认值和上限”，`attributeTokens` 返回单个不可匹配 token，导致两条 sibling 事实都被 grounding 拒绝，而不是 Memory Gain 去重失败。
- 修复 `core/select/grounding.mjs`：`cleanAttribute` 去掉尾部“分别/各自”；`attributeTokens` 在短语含“和/与/、/以及”时拆成独立属性；`parameterSupport` 对长度>1 的协调列表保留“默认值/上限/下限”等限制词（单个泛化词仍走 generic 路径，避免把问句回声当属性）。
- 新增回归测试 `a coordinated attribute question grounds facts for either attribute`。

**结果**：40/40（inject 30、abstain 10、1,274 tokens）；8 类各 5/5。E3 78/78、E4 80/80、v2 oracle 1.00 未回归。

**证据**：`eval/memory-gain-cases.json`（110,175 B，SHA256 `c28d22d6d77873e788a193d1f7c952232b316bd976d3b9c0121721bddf521016`）、`eval/results/memory-gain-benchmark.json`（18,024 B，`c6eadff1a611277008af76ca409ccd928f66825ea110640b1d243936941f2293`）、`eval/results/memory-gain-benchmark.md`（452 B，`3fe6222d7add08446ebdc4a4a234e4e540255bc7fcd155081bcf4933a8545c08`）；测试 `docs/evidence/tests-full-20261201ao.txt`（33,723 B，`524f828c9ac95c9b2157a50b6477e69ed9b759da1b195936c745de4626f30e01`）、`docs/evidence/tests-full-20261201ap.txt`（33,640 B，`bab8f36368077d9907f69383efd10e06e86ac1d5a3c58d3f10231472e5a757a3`）。

**限制**：全部合成 assistant_curated；oracle 候选池；单次运行；不测真实检索、真实 Agent 决策、真实负载；不是人审或 Task Success。

## D-123 多 need 注入事务按 needIds 记账

**背景**：E6 首次分析在 2026-11-27 的 `reflex-live-active` 中发现 1 个 “missing injection”：`txn-10bbf8dd-2777-4a75-8e16-a6d92c18125c`（seq=12，252 tokens）的决策 groups 含 `need-f966949d` 与 `need-3eaa6d1f`，ledger 只记录 `need-f966949d`。

**根因**：`core/inject/controller.mjs` 只把 `groups[0].need` 传给 `transactions.prepare`，`core/inject/ledger.mjs` 只写单 `needId`。一个格式化块可覆盖多个 need，导致第二个 need 没有独立账本归属；这不是投递失败，也不应重复计 token 租金。

**决定**：transaction 携带 `needIds`（保留 `needId` 为主 need 兼容字段）；ledger 记录 `needIds`；持久化快照与 surface recovery 同步保存；`eval/runtime-delivery.mjs` 对旧单 need 行按产生该事务的决策 groups 归属，对 `needIds` 行直接使用。token 只按事务计一次。

**验收**：`test/unit/transaction.test.mjs` 新增多 need 事务用例；E6 重跑后 39 条 ledger 行覆盖 40 个 need 级注入，`missingInjections=0`，注入 OTR 1.0。

**限制**：旧日志无 `needIds`，只能按决策 groups 回填；若一个决策产生多个事务或 group 跨多个事务，回填可能有歧义（当前日志未出现）。

## D-124 E6 Runtime Delivery 口径与结果

**背景**：m22514 E6 要求“时间戳与 OTR”，此前只有 shadow-metrics 的候选 OTR，没有注入落账延迟、active 探针送达或 eventually-available 对照。

**决定**：

- 候选按时 = need 首次 `pre_step_decision` 已有候选；迟到 = 后续步骤出现；从未 = 消失前无候选；最终可得 = 按时 + 迟到。
- 注入按时 = ledger 落账不晚于注入决策后的首个 `assistant_usage`（缺失时 5 s 上限）；注入延迟 = ledger 时间 − 注入决策时间。
- 只用真实审计日志，不补造时间戳，不用离线回放替代运行时观测；Shadow 与 active 分开报告，不混算。

**结果**：Shadow 40 条 need（11/24/5，OTR 0.275，最终 0.875，候选 p50 20,643 ms/p95 2,424,581 ms）；Active 5 目录 202 条 need（86/86/30，OTR 0.426，最终 0.852，注入 40/40 按时，p50 5 ms/p95 8 ms，候选 p50 523 ms/p95 37,798 ms）。blocking 102 条中按时 59、注入 13；non-blocking 100 条中按时 27、注入 27。

**解释**：候选按时率低而最终可得率高，说明异步召回大多晚于首次决策；注入 OTR 1.0 只覆盖“已有候选后落账很快”，是条件样本，不能当召回成功率。

**限制**：非受控 A/B；active 跨多个 commit 且含自诊断流量；时间戳是插件观测点；不测事实正确性、必要性或 Task Success；不满足 14 天 Shadow 门禁。

## D-125 E1 Need Detection 基准口径与两处修复

**背景**：m22514 E1 要求 Need Detection 的 Precision/Recall，并包含“未触发决策点”。此前没有独立基准，只有真实负载 replay 的 admitted 计数。

**决定**：

- 基准 100 个决策点，正负各 50、10 类各 10；30 条取自真实会话摘录（tool_error/successful_tool/delegated），70 条为合成场景；labelSource=`assistant_curated`，rubric `need-rubric-v2`。真实负载流行率不由此基准代表。
- 负例包含 format_instruction、acknowledgement、routine_instruction、successful_tool、delegated_envelope；delegated/checkpoint 在 app 的 pre-step 前抑制，runner 复刻该行为。
- 首轮 0.9245/0.98 暴露两类真实误判：输出/执行格式指令被 R2 当约束；imperative check（“检查 X 是否 Y”）被 R1 当知识问题。修复 detector 的负向前瞻与 imperative 守卫，不调 minRelevance/scoreThreshold。
- 历史问句的期望 gap 由 `questionGap(text)` 推断，不再固定 definition；1 条“不要重复执行同一条命令”复核为格式指令，改标负例。
- 真实负载回归用同一 24 会话 v9、`EVAL_MAX_RETRIEVALS=0` 只跑检测，并临时回退检测器做同条件对比；修复前后 admitted 均 28。

**结果**：修复后 100/100（precision/recall/F1/accuracy/specificity 1.00，kind/gap 1.00）；24 会话 admitted 28 不变。旧 v9 快照的 29 条来自更早检测器版本（R13 5、R3 5、R5 18），不能归因于本轮。

**限制**：70% 合成场景；assistant_curated 不是人审；修复后 100/100 是回归基准而非独立验证；不测检索/选择/注入/Task Success。

## D-126 E2 Fact Retrieval 基准口径与结果

**背景**：m22514 E2 要求 Topic5/Topic14/Dense/BM25/Hybrid/Topic+Hybrid 的 Recall@5/@64、MRR、延迟、索引体积/更新成本，以及语义充分事实集召回。此前只有 `fact-retrieval-v1` 的六模式结果和零散 Topic 深度诊断，没有统一报告。

**决定**：

- 六模式沿用 2026-11-29 冻结快照 `eval/snapshot-v2`（782 facts / 100 tasks / 41 正例），候选池不回填 expected fact；负例不进入 recall 分子。BM25 的 1.00 明确标注为关键词泄漏。
- Topic 深度用今天真实 OpenViking 0.5.3 复测 5/8/14，并记录正文量与延迟；与冻结快照 topic5 0.439 的差异归因于生产 topics 增长（快照漂移），不归因算法。
- 绑定检索压力测试复用 E3 的 138 条唯一事实，测 dense/bm25/hybrid 的 recall@1/3/5、MRR 与“同属性干扰排在期望前”，说明检索层与选择层的分工。
- 索引成本实测：全量 build、load、10 条更新（含 embedding）、save 增量、10 条删除。
- **不伪造 semantic sufficient set recall**：冻结快照的 facts 没有 dependency 边，v2 tasks 只有单事实 acceptable 集；`retrieval-sufficiency-20261201.json` 只作口径检查（sufficient set 平均 1.0），不作为 E2 结论。

**结果**：topic5 topic recall 0.439；dense64 @64 0.9756；hybrid64 1.00；当前 topic 深度 5/8/14 recall 0.2927/0.3659/0.6341；绑定检索 recall@5 0.9833–1.00 但约 1/3 干扰排在期望前；索引 10.9 MB、build 51.5 s、10 条更新 593 ms。

**限制**：BM25 关键词泄漏；快照漂移；无 dependency/acceptable 标注故无语义充分集；无 held-out 改写；不测 Task Success。生产 Active/Tier2 仍关闭。

## D-127 E7 Task Performance pilot 口径与结果

**背景**：m22514 E7 要求 A 无记忆 / B 官方 Auto Recall / C 官方+主动检索 / D 每次工具后检索 / Proposed Reflex+Memory Gain 的真实模型 Task Success 对照。此前只有 6 个任务的 A/B pilot，且部分标签在审计后降级。

**决定**：

- 扩展为 9 个真实配置问题（T1–T9），保留 T3/T4 为 ambiguous、T6 为 grounding failure 对照；T7–T9 取自 v2 快照当前事实（node_limit=50000、profileTokenBudget=4000、max_input_tokens=4096）。
- A 无记忆、B Reflex active + FactIndex 各跑 9 任务；C 官方 Auto Recall 使用官方 0.5.42、autoRecall=true、autoCapture=false、隔离 `OPENVIKING_CLI_CONFIG_FILE`，不改生产 `~/.openviking/ovcli.conf`，只跑 T1/T5/T7（官方 recall 慢且会超时）。D 用 eval-only probe `probe/indiscriminate-recall.mjs`：每次 tools/result 后查真实 OpenViking find，把最多 5 个 topic 的原始片段（每个 400 字）注入下一次 pre-step，无 Need/grounding/Gain/预算；不进入生产。P 在 B 基础上显式设置 `select.knowledgeWeight: 0.2`，用于观察已知重叠竞争下的增益项。
- 评分：数值等价（提取答案数字与期望比较）；ambiguous 不计 success；failure_grounding 若答出 1933 记 unexpected_success。每任务每臂 1 次，非盲测。
- 不把 B 的成功归因于“注入必然正确”：T2 是弃权后模型幻觉，T4 注入的是同一 ambiguous 事实；只有 T1/T5/T7/T8/T9 的 success 伴随期望事实注入。

**结果**：A 0/9（6 wrong、2 ambiguous、1 failure）；B 5/9（1 wrong、2 ambiguous、1 failure），6 个会话有注入，5 个 success 均注入期望事实；D 0/9（6 wrong、2 ambiguous、1 failure），7 个任务有注入；P 5/9（1 wrong、2 ambiguous、1 failure），与 B 结果和注入事实完全相同；C 0/3（2 wrong、1 timeout 200 s）。D 证明无差别检索本身没有带来本 pilot 的收益；P 说明本组任务未触发 Memory Gain 增益项差异。

**限制**：单样本、非盲测、4B 模型、assistant 审计；T3/T4/T6 不是严格 success 比较项，严格可比 6 任务中 B 5/6、A 0/6、D 0/6、P 5/6；未测 token、重复工具、历史利用率；D 是 eval-only topic 片段基线，P 与 B 等价说明本组无增益项差异；不是统计结论或放行证据。

## D-128 工具失败 focus 过滤错误类名与工具信封词

**背景**：桌面 Shadow 1.55 天窗口的 40 条 need 中 18 条 focus 是通用词（`code`、`TypeError`、`danger-full-access` 等），来自 `run_code` 失败文本。旧 `pickErrorFocusEntities` 只过滤 `Write-Error` 这类带连字符的错误类名，不识别 `TypeError`/`ValueError` 等 PascalCase，也不过滤工具名片段。

**决定**：

- `ERROR_MARKER_ENTITY` 扩展为同时匹配 `(^|[-_.])(error|exception|warning|fatal|failed|failure)$` 与 `PascalCaseError/Exception/Warning`。
- 新增 `GENERIC_SUBJECT`（code/run/tool/command/script/eval/function/undefined/null/true/false/sandbox/access/denied/permission/timeout/failed/failure/error/exception/warning/fatal），`pickErrorFocusEntities` 过滤这些词；全部被过滤时回退原列表（保持旧行为）。
- 这只改变 R3 工具失败 need 的 focus 选择，不改变 K=0/grounding/预算；真实效果需桌面重启后新 Shadow 验证，本轮只有单测与离线审计动机。

**测试**：`test/unit/tool-focus.test.mjs` 4/4（新增 TypeError + code 用例）；全量标准 459（441 pass + 18 skipped），full live 459/459；证据 `docs/evidence/tests-full-20261201av.txt`、`aw.txt`。

## D-129 E2 语义充分集用引用闭包补测

**背景**：E2 此前只有单事实 recall@k，v2 快照没有 dependency 边，无法回答“检索是否带回支撑事实”。m22514 要求 E2 增加语义充分事实集召回。

**做法**：从真实生产 topics 的 `见 Fxxx` 引用生成 40 条同 topic 案例（seed + 被引用事实 = 充分集）；语料为 40 个案例 topic + 每项目 2 个干扰 topic（33 docs / 1,963 facts）；FactIndex BGE-M3+BM25+RRF top64；topic 路径真实 OpenViking find top5；两种查询 claim（断言句）与 entity（仅实体）。

**结果**：claim set recall：topic5 0.425、hybrid 0.95、topic5+hybrid 0.975；entity：topic5 0.40、hybrid 0.65、并集 0.775。hybrid 的 seed recall 1.00，但 entity 查询 35% 只返回 seed、不带支撑证据；topic5 单独会漏 59% 的充分集。

**限制**：`见 Fxxx` 不总是语义证据（SUF-015 指向下一轮记录）；required_condition 同 topic 可解析样本为 0；案例自动生成、非人审；语料是子集；claim 查询含断言原文，属 claim-anchored 检索。因此这是引用闭包召回，不是严格证据召回，也不是 Task Success。

**证据**：`eval/sufficiency-cases.json`（SHA256 54836a7e…ff82）、`eval/results/sufficiency-20261201.json`（SHA256 6d4cdaf7…d0d2）、`docs/E2_RETRIEVAL_BENCHMARK.md` §4.5。

## D-130 E8 演进不变量与墓碑累积

**做法**：50 步隔离演进（改值/加/删/重命名/移动/重复/冲突/保留/回退/无变更），每步 registry_sync，每 5 步全量重建 + KSC 快照。

**结果**：0 错误；facts 计数 50/50；active fact 集合与全量重建 10/10 一致；未变更事实 assertion_id 稳定 267/267；同 key 冲突 9/9 被 KSC 标 confirmed；删除 5/5 正确；最终 corpus_completeness=complete、pending_evolution=0。

**关键发现**：index_digest 10/10 不相等，而 active 集合 10/10 相等。原因是增量 Registry 保留 retired 墓碑（50 步累积到 63），全量重建为 0。结论：不能用 index_digest 比较增量与全量；应比较 active fact 集合/active digest；增量 Registry 需要墓碑压缩策略，否则长期增长。

**限制**：合成语料、只测 Registry+KSC 不变量，未跑 Fact API/Reflex active/自动整合/CAS/崩溃恢复；冲突只验证标注不验证裁决；不是 24h Worker 或 14 天 Shadow。

**证据**：`eval/results/memory-evolution-20261201.json`（SHA256 3e33984d…c617）、`docs/E8_MEMORY_EVOLUTION_BENCHMARK.md`。

## D-131 E1 真实工作负载 Need Detection 与状态 JSON 误触发

**做法**：从 32 个真实会话（8 workspace）重放 `stimuliFromEvents`，按 sha1 确定性抽取 30 个 user-message + 30 个 tool-result；用独立规则 `real-need-rubric-v1` 标注（user：排除 delegated/checkpoint/格式指令/ACK 后，问题/纠正/历史/约束/缺口请求为 need；tool：仅 isError 为 need），再用生产 `NeedDetector` 重放，不检索、不注入。

**结果**：60 点中 10 正例（user 8、tool 2）、0 FP、0 FN，precision/recall/accuracy 1.00；合成 100 点回归仍 100/100。

**修复**：首版把 investigative success 标 need，造成 8 个假阴性，已确认是标签过宽；改保守口径后出现 2 个 FP（`{"recorded":true}` 触发 R13）。新增 `core/need/signals.mjs:isStatusOnlyOutput`（≤3 键、标量值的纯状态 JSON）并在 R13 中排除；状态词加入通用实体过滤；新增 detector 单测。

**限制**：标签为 assistant_curated 非人审；仅 10 个正例、2 个 tool 错误；会话是本机开发/诊断负载；离线重放不是真实执行；FP 修复发生在观察到 FP 之后，因此 1.00 不是独立盲测。

**证据**：`eval/results/need-real-benchmark-20261201.json`（SHA256 ad807938…3872）、`eval/session-ids-e1.txt`（a8f928b4…0392）、`docs/E1_REAL_WORKLOAD_BENCHMARK.md`。

## D-132 E8 演进传播：Executor 标记到 KSC 的 5/8 不变量

**做法**：隔离 2-topic / 5-fact fixture，通过 Phase 5.5 Executor 执行 `DEDUP_FACT`、`CROSS_TOPIC_DEDUP`、`SUPERSEDE_FACT`，再重建 Registry + KSC，检查 lifecycle/successor/duplicate 传播；不连 OpenViking、不调 LLM、不写生产。

**通过**：三个操作 completed；不删除事实（3→3、2→2、3→3）；三种标记写入原文；陈旧提案复用返回 `idempotent_existing` 未二次写入；KSC 从 `已取代；由 … 取代` 判出 `lifecycle=superseded`。

**未通过（3 个真实缺口）**：① 跨 topic supersede 的 `superseded_by=[]`，KSC 未把 replacement URI 解析为 successor；② `已合并` 标记后断言仍为 `lifecycle=current`；③ 无 DUPLICATE 关系。因此 Fact API v2 仍会把重复事实当 current 返回，Reflex successor 解析无法跟随跨 topic 取代。

**限制**：5-fact 合成 fixture；提案手工构造，不验证自动发现/LLM 裁决/CAS/Canary/崩溃恢复；`idempotent_existing` 不等于并发 CAS；不改生产 Active/Tier2。

**证据**：`eval/results/memory-evolution-propagation-20261201.json`（SHA256 1f921c82…abc8）、`docs/E8_EVOLUTION_PROPAGATION.md`。


## D-133 E8 标记关系投影：从原文标记到 KSC successor，fact-api-v2 消费验证

**背景**：D-132 的 5/8 缺口不是“KSC 完全没识别 supersede”，而是没有任何层把 Executor 写进 Topic 的 \`已取代/已合并\` 标记解析成关系。KSC lifecycle 只识别 \`已取代\` 字样，relation 层只消费结构化 hint（\`relation_hints\` / \`supersedes_assertions\`），全仓没有 hint 生产者。

**修复**：
1. 新增 \`memory_ops/ksc/markers.py\`：解析 \`已取代；由 <uri>#Fxxx 取代\`、\`已合并；与 Fxxx 重复\`、\`已合并；见 <uri>#Fxxx\`；按“同 topic 或显式 URI”解析到目标 assertion；生成显式 SUPERSEDE hint；被标记断言投影为 \`superseded\` + \`explicit_authoritative\`；canonical 目标优先无标记、revision 最小、id 最小；目标缺失写 \`marker_target_missing\`，不猜。
2. \`ksc/relations.py\`：SUPERSEDE 的 \`effective_time\` guard 允许由 \`explicit_marker\` 满足（标记是权威写入，不是需要另行推断的时间证据）；evidence guard 不变。
3. \`ksc/pipeline.py\` 在 projection 后、revision 分配前调用 \`apply_evolution_markers\`，manifest 增 \`evolution_markers\` 报告（marked/relations/unresolved/markers）。
4. 修真实 user-space bug：\`project_registry\` 调 \`common.parse_topic_doc\` 默认 \`admin\`，会把隔离 registry 的 \`topic-verify\` URI 改写成 admin，记录与文档 URI 不匹配。现在 \`registry_sync\`、\`ksc.pipeline\`、\`project_registry\` 均支持 \`--user-space\`，并将值传到 topic 解析。

**结果**：E8 从 5/8 到 8/8。KSC 关系图 3 条 SUPERSEDE；alpha F001（137 ms）→ beta F002（200 ms），alpha F002 与 beta F001 → alpha F001。隔离 Fact API v2 同一快照：4 条 assertion 中仅 1 条 current，3 条 superseded；\`status=current\` 只返回 canonical，\`superseded_by\` 可跟随。消费端证据 \`docs/evidence/E8-KSC-MARKERS-FACTAPI-20261201.json\`。

**限制**：5-fact 合成 fixture、手工提案；不验证自动发现/LLM 裁决/CAS/Canary/崩溃恢复；\`已合并\`→SUPERSEDE 是消费端语义选择，不等于 Consolidator 质量已验证；不改生产 Active/Tier2。

**证据**：\`eval/results/memory-evolution-propagation-20261201.json\`、\`docs/evidence/E8-KSC-MARKERS-FACTAPI-20261201.json\`（SHA256 112200cf…6a49）、\`docs/E8_EVOLUTION_PROPAGATION.md\`；Python 611 tests OK（含 9 条 markers 单测），Node 470 tests 基线。

## D-134 E8 消费端：Reflex 只注入 KSC canonical 事实

**背景**：D-133 证明了 KSC 投影与 Fact API v2 静态返回，但没有证明 Reflex 运行时真正消费——候选是否只含 canonical、旧 superseded 事实是否被排除、注入块是否不含旧值。

**验证**：隔离 Fact API v2（E8 index+ksc，端口 1948，`--allowed-topic-prefix viking://user/topic-verify/memories/topics/`）+ Reflex `active`（scope space=topic-verify / project=ovtest、`factApi.apiVersion=v2`）+ mock LLM，两步会话 `session-015c29ec-3874-433c-a5f4-6f5299f95ef3`，prompt「控制周期是多少？只回答数字和单位。」。

**结果**：
1. 健康 `registry.ok=true`、`snapshot_status=current`、`schema_version=fact-api-v2`、assertions=5；Fact API 全量查询「控制周期」返回 4 条：1 current（asrt-492818…，200 ms）+ 3 superseded（旧 137 ms 与两条重复），旧断言的 `superseded_by` 指向 canonical。
2. Reflex `fact_api_query {returned:1,total:1}`；step2 `pre_step_decision decision=inject`，候选仅 `asrt-492818c058a8ceec8355`；`injection_committed` seq=25、132 tokens、statement「控制周期为 200 ms。」、revision `asrt-492818c058a8ceec8355@1`。
3. surface seq=25 的 `<memory-reflex>` 块只含 200 ms，不含 137 ms；旧的 superseded/duplicate 断言没有进入候选池。
4. 对照（同 prompt、同 scope、`factApi.enabled=false`）会话 `session-3229d73a-c0a8-4532-823b-7de7050cc3ba` 两步均 `abstain/no_candidates`，无注入、无账本。

**限制**：5-fact 合成 fixture、mock LLM、两步会话、隔离 `topic-verify` 命名空间；原生 Topic 路径对该命名空间返回 HTTP 403，因此本案例只证明 Fact API 路径的消费正确性，不外推为生产 Topic 召回质量；不是 Task Success 或人审。

**证据**：`docs/evidence/E8-CONSUMER-REFLEX-20261201.json`（8/8 检查，SHA256 c34975aac26660157d81c02bf8c24cd3a666a17da43433c74d65bf5eac183251）、同名 `.txt`、`docs/E8_EVOLUTION_PROPAGATION.md` §3.1。

## D-135 Topic 旧事实的健康性附着与 P036 后继消费

**背景**：D-134 只覆盖 Fact API 返回 canonical 的场景。m31928 要求验证 P036 的 Topic 路径：KSC 关系已 committed、Fact API `status=current` 为空、Topic 只返回旧 900，Reflex 必须自主解析 300 并拒绝 900。

**实现**：
1. 隔离 `_work/p036b-successor`：alpha F001=`timeout=900 秒`、beta F001=`timeout=300 秒`，真实 Executor 执行 `SUPERSEDE_FACT`；`ksc.pipeline --commit-authority isolated_eval` 生成 `ksc3`，manifest `authority_gate.authoritative_commit=true`、`relation_status_counts={"committed":1}`，旧断言 `superseded_by=[asrt-ae769…]`。
2. `core/runtime/app.mjs` 的 `resolveTopicSuccessors` 在识别旧候选为 stale 后，把 `ksc`/`lifecycleStatus`/`lifecycleBasis`/`eligibilityStatus`/`riskOverlay`/`factUid` 附着到原 Topic candidate 上。此前旧候选没有 KSC 生命周期，validity gate 只能判 unknown/conditional，反而因候选更短而胜出。
3. 同步/异步召回都在候选合并前执行该解析；`usableSuccessor` 允许 lifecycle unknown + eligibility conditional，但不称其为确定当前值。

**真机结果**：
- 场景 A `session-bd54c814-c5ca-4e59-86b7-9e3eda8ae932`：Fact API search returned=0；`resolve` 旧断言 superseded、`current` 300；候选池只含 300；`knowledge_validity` 拒绝旧候选 reason=stale_lifecycle；注入 seq 25、161 tokens，块含「知识有效性：KSC 资格为条件化」且不含 900；ledger 1 条。
- 场景 B `session-ccfc8841-5e81-4b12-9127-e704aae46e8e`：official plugin 的 seq 13 已含 300；Reflex 判 `fully_known`，abstain `fully_known_context`，无注入、无 ledger。

**限制**：2-fact 隔离 fixture、local Topic stub、mock LLM；`isolated_eval` 是评估专用 commit authority，不是生产写；300 仍是条件化参考；不证明生产检索质量或 Task Success。

**证据**：`docs/evidence/P036-TOPIC-SUCCESSOR-REAL-20261201.json`（SHA256 cfa56e5b2d86a20496299e2b7412e641129231764d6b16a9e1c2a3db6a018088）；回归测试 `test/integration/app.test.mjs`；测试证据 `docs/evidence/tests-full-20261201bi.txt`。
**证据**：`docs/evidence/P036-TOPIC-SUCCESSOR-REAL-20261201.json`（SHA256 cfa56e5b2d86a20496299e2b7412e641129231764d6b16a9e1c2a3db6a018088）；回归测试 `test/integration/app.test.mjs`；测试证据 `docs/evidence/tests-full-20261201bi.txt`。

## D-136 缓存的后端 revision 不是保证：pre-step 强制刷新增效

**背景**：m31928 指出 `relation_revision` 固定值、`riskRevision=null` 不满足缓存失效契约。此前 `ensureReady()` 默认 60 s TTL，pre-step 用缓存 revision 判定有效性；若后端在这 60 s 内更新关系或风险，旧候选仍会被当作当前有效。另有一个真实 bug：`riskRevision=0` 被 truthiness 检查跳过。

**实现**：
1. `core/select/validity.mjs`：relation/risk revision 比较改为 `!== null`；新增 `backendRevisionUnverified` 分支，刷新失败时对携带 KSC relation/risk revision 的事实返回 invalid/reason=`revision_unverified`，无 KSC revision 的 Topic 事实不受影响。
2. `core/runtime/app.mjs` 新增 `refreshBackendRevisions({state,open,view})`：当 open need 的候选携带 KSC revision 时，在最终 validity 检查前调用 `factApi.ensureReady({force:true})`，更新 `state.relationRevision`/`state.factApiRiskRevision` 并写 `fact_api_revision_refresh`；失败写 `fact_api_revision_unverified` 并置 `state.revisionUnverified=true`。1 s 下限避免同一步重复健康请求。
3. `runtimeFacts.backendRevisionUnverified` 传入 validity gate。该路径是显式重查 + 失败降级，不是线性一致性保证。

**验证**：
- `test/unit/validity.test.mjs` 20/20，新增 “risk revision zero is compared, not skipped as falsy” 与 “a failed backend revision refresh rejects revision-bearing KSC facts”。
- `test/integration/app.test.mjs` 45/45，新增 “pre-step revalidation refreshes backend revisions and fails closed on error”：强制刷新把 revision 1→2、risk 0→3；模拟失败后 `revisionUnverified=true`。
- 全量标准 478 tests / 460 pass / 18 skipped（`docs/evidence/tests-full-20261201bn.txt`）；full live 478/478（`docs/evidence/tests-full-20261201bo.txt`）。
- 真实 DSH（2026-12-01 04:47Z，`session-3723d72d-5552-412d-9665-034350fda006`）：step 2 `fact_api_revision_refresh {relationRevision:1, riskRevision:0, generation:"gen-0273581a2da4ac940277ab03"}`；旧 Topic 900 被 `knowledge_validity` 以 `ineligible` 丢弃；ledger 只注入 `asrt-ae7693939f9fa04dead1`（`Ollama 服务端 timeout=300 秒。`，161 tokens）；surface 块含条件化 marker、不含 900。证据 `docs/evidence/PRE-STEP-REVISION-REFRESH-REAL-20261201.json`（5,096 B，SHA256 32120fdd…486a）。

**缺失计数器的处理**：若事实带 KSC `relationRevision`/`riskRevision`、但 health 不返回对应计数器，刷新器置 `relationRevisionUnverified`/`riskRevisionUnverified`，validity 返回 conditional（reason `relation_revision_unverified`/`risk_revision_unverified`），不再静默跳过检查；`allowConditional=false` 时拒绝。新增单测 “a missing backend counter degrades revision-bearing facts to conditional”，集成测试断言 null 计数器会置两个 flag。

**限制**：没有在真实 DSH 步骤中诱发 relation/risk 并发变化；刷新只覆盖“读取时”的版本，读取后到落盘前的窗口仍可能变化；v2 服务不暴露计数器时降级为条件化参考，而不是“无风险”，且该路径只有单测/集成证据。

**证据**：`docs/evidence/tests-full-20261201bl.txt`、`tests-full-20261201bm.txt`；`docs/PRE_STEP_REVALIDATION_REPORT.md` §3/§4/§5。

## D-137 Source-backed current 降级（2026-12-01，m31928）

**背景**：m31928 要求“当前状态”任务不能仅凭 source-backed current 通过确定值注入。Memory Ops policy 已撤销 source-backed active default，但真实 KSC 快照仍有 `current + derived_supported + unverified` 行。

**实现**：`core/select/validity.mjs` 的 `CURRENT_LIFECYCLES` 分支先判断 `isCurrentStateQuery`；当 `isSourceBackedCurrent(ksc)` 为真（basis 不是 `explicit_authoritative`，且 evidenceLevel 不在 `verified/static/decision`）时返回 `conditional/source_backed_current_only` 并加“当前值仅有来源支持”marker；`allowConditional=false` 时 invalid；历史问句不降级。

**真机证据**：隔离 Fact API v2 1950 上 `asrt-3be237853d0e0d3e1808`（current/derived_supported/unverified）在“embedding 的 max_concurrent 当前值是多少？”下被降级，注入块带条件化 marker，ledger seq=25；8/8 检查通过。证据 `docs/evidence/SOURCE-BACKED-CURRENT-REAL-20261201.json`。

**限制**：mock LLM、单轮、隔离快照；不是生产 KSC 或 Task Success。


## D-138 pre-step 注册表 Generation 切换（2026-12-01，m31928）

**问题**：m31928 指出 `relation_revision` 可能是固定值，`riskRevision=null` 不满足缓存失效契约，并要求覆盖 Registry Generation 切换、异步候选跨代际与 pre-step 前后的后端变化。此前的 pre-step 刷新只更新 relation/risk 计数器，不比较 generation；若后端重建后 generation 变化但计数器不变，旧候选可能继续被当作同一注册表。

**实现**：`app.refreshBackendRevisions` 在强制 health 后读取 `health.generation`；与 `state.factApiGeneration` 不同且已有旧值时调用 `applyFactApiGeneration(state, view, generation)`，清掉旧 `origin=fact-api` 的 facts、候选和图中节点，写 `fact_api_generation_changed`/`fact_api_generation_observed`；本步随后只能弃权或使用新召回。`fact_api_revision_refresh` 增 `generationChanged`。

**测试**：新增 `test/integration/app.test.mjs` 用例“pre-step revalidation drops old fact-api candidates when the registry generation changes”（46/46）；全量标准 479 tests / 461 pass / 18 skipped，full live 479/479。

**限制**：这是 pre-step 的读取时切换处理，仍不提供线性一致性；读取后到注入落盘前的窗口不能保证；没有在真实 DSH 会话中诱发 generation 切换，当前证据是单元/集成级。真实异步候选跨 generation 已有 `fact_api_stale_candidates_dropped` 路径，但同样不是竞态证明。

**真实 DSH 观测（补充）**：`session-7ec84ef2-e348-4ad5-b8f5-026e183ab9f4`，step1 generation gen-027…（2 候选）；模型工具 `pwsh Start-Sleep -Seconds 25` 期间外部 PowerShell job 把 1949 从 ksc3 换到 ksc2；step2 记录 `fact_api_generation_changed {removedFacts:1}`、`generationChanged:true`，候选清空，abstain/no_candidates，无注入。8/8 检查通过；证据 `docs/evidence/PRE-STEP-GENERATION-SWITCH-REAL-20261201.json`（3,348 B，SHA256 63f739f6a59fd7e0d7057ad61ccbb854f6c88585c5e1efa1c2196cd5cad6d214）；探针 `probe/reflex-generation-switch.patch.yml`。仍是单会话、mock LLM、外部 job 交换，不是 Task Success，也不证明线性一致。


## D-139 后端版本保证不足：relation_revision 固定而语义变化（2026-12-01，m31928）

**观测**：同一份 P036 Topic 内容（alpha.md SHA256 ed3e9bc8…3863、beta.md SHA256 41204bd0…e731）分别构建两个 KSC 快照：ksc3 用 `--commit-authority isolated_eval`（关系 committed），ksc2 用派生快照（关系 confirmed 未 committed）。两次 `/v2/health` 的 `relation_revision` 都是 1；但 `risk_revision` 0→1、`registry_generation` gen-027…→gen-a310… 变化。

**差异**：ksc3 的 `/v2/assertions/resolve` 对旧 900 返回 `lifecycle=superseded`、`basis=relation_inferred`、`superseded_by=[asrt-ae769…]`；ksc2 返回 `lifecycle=superseded`、`basis=explicit_authoritative`，但 `superseded_by=[]`。两者 `/v2/assertions/current` 都返回 300（unknown/conditional/registry_incomplete），旧断言 eligibility 都是 ineligible。

**结论**：固定 `relation_revision` 不能证明关系权威或后继链接未变；消费端若只比较 relation_revision，会把两个语义不同的快照当成同一版本。Reflex 的 pre-step 以 `generation` 作为注册表边界并清旧候选（D-138），这条真实 DSH 观测（session-7ec84ef2）证明该路径生效；`risk_revision` 也在本样本中变化，不能当作全局版本。

**限制**：5-fact / 2-topic 合成 fixture、同一 registry index、两个 KSC 快照；不证明所有后端版本变化都可见；不消除读取后到落盘之间的非线性一致窗口。

**证据**：`docs/evidence/BACKEND-VERSION-GUARANTEE-20261201.json`（3,020 B，SHA256 89e5502271354116602fc466c433778b0e7bec93f92700f5823d6a2d6ef7818e）。


## D-140 异步召回跨 generation 丢弃（2026-12-01，m31928）

**问题**：异步召回在返回时，`factApi.lastHealth.generation` 可能已经切换；若只按到达顺序合并，旧 generation 的 fact-api 事实会混进新注册表的候选集。

**实现**：`onReady` 合并前读取当前 generation，先调用 `applyFactApiGeneration` 清旧候选，再过滤 `origin=fact-api` 且 `apiGeneration` 与当前 generation 不同的事实，写 `fact_api_stale_candidates_dropped`。

**测试**：新增 `test/integration/app.test.mjs` 用例“async recall drops fact-api results from a previous generation”：预置 gen-a 候选与 fact，异步回调返回 gen-a 事实，当前 health 已为 gen-b；断言 state 更新为 gen-b、候选事实为空、日志 dropped=1/generation=gen-b。app 集成 47/47；全量标准 480 tests / 462 pass / 18 skipped，full live 480/480。

**限制**：用 fake recall 调度器直接触发 onReady，不是真实网络竞态；真实异步跨代际样本仍需慢后端或故障注入。


## D-141 已注入历史被纠正与身份匹配（2026-12-01，m31928）

**问题**：旧事实 300 已注入后，后端把同一 knowledge key 纠正为 500。新断言 `asrt-a8a54ba43b5196ce78f7` 的 `local_fact_id` 仍是 F001，与旧注入的 nativeId 相同；旧 `isKnown` 直接按 nativeId 判定 `already_injected`，纠正被错误抑制。修好 factUid 后，跨进程从 session surface 恢复注入时只解析 F 编号、statement 为 null，nativeId 回退无法区分同号不同事实，又会重复注入同一 500。

**修复**：`pipeline.isKnown` 优先 factUid/fact id；有 factUid 时只在 knownFactUids 命中才判已知；nativeId 回退必须用 normalizeStatement 比较（KSC 事实无 statement 时返回 false，宁可注入也不丢纠正）。`app.mjs` 从注入记录构造 knownFactUids 与 nativeId→statement 映射。`persistence.mjs` 保存注入 facts 的 factUid/revision/sourceUri/scopeUri；`recover.mjs` 用 `FACT_LINE_RE` 从块行解析 statement。

**真机**（session-fc061bd0-fdc5-4d27-8ace-9ed4c3aa1103，同一会话跨代码版本）：turn1 注入 300（seq 25，161 tokens）→ 后端切到 500，turn3 候选 500 被误判 already_injected → turn5 factUid 修复后注入 500（seq 80，161 tokens）→ turn7 recover statement 修复前重复注入 500（seq 116）→ turn8 修复后候选 500 判 already_injected，need_satisfied_by_existing_context，无新 ledger。

**证据/测试**：`docs/evidence/INJECTED-HISTORY-CORRECTION-REAL-20261201.json`（4,048 B，SHA256 519fdbf680e4e5e40820f536aaaf7abe69dad288094af6df38ed32e846bc0054），6/6 检查；标准 483 / 465 pass + 18 skipped，full live 483/483。

**限制**：同一会话跨多个代码版本，不是受控 A/B；mock LLM 与合成 topic fixture；已持久化的旧 300 文本不能撤回，只能保证后续纠正与去重；不证明线性一致。

## D-142 阻塞工具需求不得被其他需求的候选抑制

**问题**：真实工具失败回合里，用户需求已有 64 条候选，而同一回合由工具结果新建的 blocking recovery need 尚无候选；`app.mjs` 用 `if (!anyCandidates && syncNeeds.length ...)` 作为 bounded synchronous recall 的全局门，`anyCandidates` 只要任意 need 有候选就为真，导致 blocking need 的同步兜底从不执行。首跑 `session-f74af6a4-71e6-41e2-86d4-d39454207f21` step2 的 recovery need `candidateIds=[]`、弃权 `no_candidates`，异步召回在回合结束时被取消。

**修复**：删除 `anyCandidates` 全局判断；仍然先用 fallback 找到尚未同步尝试的 blocking need，然后只对 `syncNeeds` 中自身候选为空的 need 执行 `reserveSync` + `recallFor({sync:true})`。这样别的 need 的候选不会抑制阻塞需求，也不会重复同步已有候选的 need。

**测试**：新增 `test/integration/app.test.mjs` 用例 “a blocking tool need is synchronously recalled even when another need already has candidates”，断言用户 need 已有候选时工具错误的 blocking need 仍触发一次 sync recall；app 集成 48/48。

**真机复跑**：修复后同一 patch/prompt 的 `session-0c11b2cf-7bd1-4d67-8d3d-825a3d34c594` step2 中 recovery need 的异步召回在决策前到达（181 facts、134 ms、64 候选），因此本次没有触发 sync 分支；真实 OpenViking 语料没有通过 grounding 的 COM15/access denied failure_cause 事实，`gap_not_covered` 弃权，无注入、无 ledger。延迟后端 200/450/550 ms 的诊断中异步结果仍在决策前到达；再加大延迟也会使 800 ms 的同步预算超时，因此**同步分支目前只有集成测试证据，没有真机慢后端样本**。

**证据**：`docs/evidence/TOOL-SYNC-FALLBACK-20261201.json`（3,217 B，SHA256 0550f5759ea8ab68bd35885b26562bc2f72dd95241e9a4b6b544c9182be1d09a）。标准 484 / 466 pass + 18 skipped，full live 484/484。

**限制**：mock LLM、固定 mock 工具命令、同一 prompt；延迟后端是本地代理诊断，不是生产延迟证据；不得把弃权说成同步路径已真机验证。

## D-143 KSC v2 响应代际必须绑定，而非沿用健康缓存

- **问题**：`FactApiClient.ensureReady` 的健康结果有 `healthTtlMs` 缓存；`searchFacts`/resolve/current 从缓存读取 `generation` 并给事实贴标签。服务端更换 generation 后，TTL 内的请求会拿到新代际断言却标成旧代际；`expectedGeneration` 固定时也可能误过 readiness。pre-step 强制 health 最终能清除，但候选标签已经是错的，版本比较不可信。
- **修复**：`toFactsV2` 读取每个 KSC v2 响应自带的 `registry_generation` 与 `snapshot_status`：响应代际与健康缓存不同抛 `fact_api_generation_changed`；与 pinned `expectedGeneration` 不同抛 `fact_api_generation_mismatch`；响应 `snapshot_status` 非 `current` 抛 `fact_api_not_ready`。转换时使用响应代际，不再使用缓存代际。
- **行为**：异常由 `fetchFactApiCandidates`/resolve 路径捕获，Fact API 降级到 Topic；不把跨代际事实当候选。pre-step 下一次强制 health 会更新 `state.factApiGeneration` 并清旧候选。
- **测试**：`test/unit/fact-api-v2.test.mjs` 14/14（新增响应代际变化、响应 snapshot 非 current、响应代际与 pinned 不同 3 例）；标准 488 tests / 470 pass + 18 skipped，full live 488/488。
- **边界**：这是响应级守卫，不是服务端 CAS 或线性一致保证；服务端未返回 `registry_generation` 的旧形状仍回退健康缓存。
- **进程级验证**：`eval/verify-generation-cache.mjs` 在 1949 上先以 ksc3（gen-0273581a…，2 条历史事实）预热客户端健康缓存，停服换 ksc2（gen-a310a5a4…）后同一客户端再查询；响应代际与缓存不一致，抛出 `fact_api_generation_changed`（expected gen-027…、actual gen-a310…），未返回事实。证据 `docs/evidence/GENERATION-CACHE-REAL-20261201.json`（778 B，SHA256 11804d84f9d3062daf68c693c6b0d69b150db0c625b5b72aaa184f9dacdb71c2）。
- **仍未覆盖**：服务端未返回代际的旧形状；真实 DSH 会话内的同一步切换。

## D-144 KSC v2 检索不得按 current 预过滤；版本字面量需靠近实体（2026-12-01，m34213）

**问题 1（检索）**：`FactApiClient.searchFacts` 的 v2 分支对非历史查询硬编码 `status=current`。真实 KSC 快照（gen-d71ec77d…，11,432 assertions）中 unknown/conditional 占多数；HTTP 实测 `q=hi_dbg` 不带 status 返回 5 条（首条 lifecycle=unknown），带 `status=current` 返回 0。旧归因的 1/41 检索命中因此混合了客户端过滤与词项检索，不能全部算后端漏召回。

**修复 1**：v2 search 只发送 `q`、`limit`、`topic_prefix`，不按 lifecycle 过滤；lifecycle/eligibility 交给 Knowledge Validity Gate 在候选进入选择前判定。`includeHistorical` 不再改变 v2 路由（v1 仍保留 `status=current`）。注释与测试明确 unknown/conditional 不能被检索层隐藏。

**问题 2（版本绑定）**：移除过滤后，59 个负例第一次出现 2 个误注入（REV-003、V2-N061），都选中同一长句 `... @openviking/dsh-memory-plugin 0.5.42、dshmarket 1.84.2 ... D:\DSHarness ...`；`versionSupport` 只要求实体与版本在同一子句，没有检查距离，把其它组件的版本当成 DSHarness 的版本。

**修复 2**：`core/select/grounding.mjs` 的 `versionSupport` 要求版本字面量与实体起点或终点的距离 ≤24 字符；长句里远端点名的实体不再借用其它组件的版本。新增“long clause 其它组件版本拒绝”和“实体旁版本接受”用例；`test/unit/grounding.test.mjs` 38/38。

**隔离实测（1946，generation gen-d71ec77d894471682c7e4dbe，同一 top64、同一生产 select）**：

- 修复 1 后：41 个正例中期望事实进入候选 23/41；其中 18 个被正确选中，5 个进入候选但选择漏（V2-P035/P036/P047/P056/P060），18 个仍是后端词项漏召回；检索错误 0。
- 修复 2 后：59 个负例在候选全非空（59/59）的情况下 0 次误注入（第一次为 2/59）；两个曾误注入的任务复测均弃权。
- 版本正例 REV-005、V2-P051、V2-P057 在修复 2 后仍全部命中；冻结 v2 oracle 复跑仍为 decision/expected/precision/abstain 1.00（5,111 tokens，结果 SHA256 9acd0d93…9d52）；E3 绑定基准 78/78，未回归。

**证据**：`eval/results/ksc-search-nofilter-20261201.json`（11,836 B，SHA256 1b603c43…213d）、`ksc-search-nofilter-hits-20261201.json`（7,449 B，9eb9a32d…f4b7）、`ksc-search-nofilter-negatives-20261201.json`（14,999 B，c75bbe40…a70f）、`ksc-search-nofilter-negatives-fixed-20261201.json`（1,690 B，f4b79fbd…1a7d）、`ksc-search-nofilter-negatives-final-20261201.json`（14,915 B，0d4d112e…6a1d）、`ksc-search-version-positives-fixed-20261201.json`（2,042 B，d3c5720c…1869）、`selection-v2-20261201-version-proximity.json`（46,486 B，9acd0d93…9d52）。

**限制**：KSC search 仍是词项检索；5 个选择漏与 18 个词项漏召回仍存在；59 个负例 0 误注入不等于真实任务无误注入；标签为 assistant_curated；不是 Task Success，生产 factApi/Active/Tier2 仍关闭。

## D-145 演进信号按四类语义处置，不以提案关系否决旧知识（2026-12-02，m35279）

**背景**：m35279 要求 Knowledge Validity Gate 区分知识失效、表达整合、证据升级、未决冲突；不得因为后端返回 REFINE 或 SUPERSEDE 就认定旧知识不可用。真实 KSC 快照 `_work/ksc-snapshot-1` 的 944 条关系全部是 `proposed`（641 CONTRADICT + 303 COEXIST），0 条 committed；此前 `validity.mjs` 对任何 `supersededBy` 和 `OLD_LIFECYCLES` 直接硬拒，把未提交提案当成失效依据。

**实现**：新增 `core/select/evolution.mjs`，`classifyEvolution({fact,successor,historical})` 输出 `none|knowledge_invalidation|expression_consolidation|evidence_upgrade|unresolved_conflict|pending_evolution|successor_unresolved`：

- 只有 basis ∈ {`explicit_authoritative`,`relation_inferred`,`authoritative_transaction`,`isolated_authoritative_transaction`,`isolated_eval`} 视为可验证；`confirmed_not_committed`/`derived_supported`/`unknown_not_recorded` 只产生 `pending_evolution`。
- `sameKnowledge` 用规范化文本相等，或“数值集合相同 + 共享属性/组件词”；900→300 不会误判为等价。
- `conflictStatus=suspected/unresolved` → `unresolved_conflict`，两侧都保留。
- 已提交但替代断言不可读 → `successor_unresolved`，当前问句 fail-closed。

`validity.mjs` 处置：`knowledge_invalidation`→invalid/superseded（历史 historical）；`pending_evolution`/`unresolved_conflict`→conditional + 明确 marker（`allowConditional=false` 时 invalid）；整合/升级→valid + `annotation`，注入块写“知识演进：…”；`successor_unresolved`→invalid（历史 historical）。`app.mjs` 把解析到的替代断言按 knowledge key 存入 `state.successorsByKey`，随 `runtimeFacts` 传入，fact-api generation 变化时清空。

**受控矩阵**：`eval/run-evolution-semantics.mjs` 7 场景 × 当前/历史 = 14/14（`eval/results/evolution-semantics-20261202.json`）。

**真实快照普查**：12,017 none / 162 unresolved_conflict / 78 successor_unresolved；生产 gate valid 68、conditional 11,914、invalid 275；朴素“任何关系或旧生命周期即丢弃”会丢弃 348 条，其中 73 条 gate 判定可用（被朴素策略误删），样本已记录。

**测试**：`test/unit/evolution.test.mjs` 9/9；`test/unit/validity.test.mjs` 22/22；`test/integration/app.test.mjs` P036 用例改为 authoritative basis + `successorsByKey` → invalid/superseded，无 successor → invalid/successor_unresolved。标准 497 tests / 479 pass / 18 skipped / 0 fail。

**限制**：Memory Ops 关系裁决仍未独立验收，本决策只是不信任未提交提案，不代表已提交关系一定正确；`sameKnowledge` 不覆盖跨语言改写；受控矩阵是 assistant_curated；真实普查只统计分类与 gate 状态，不测任务收益；未验证未来 REFINE/DUPLICATE 被投影为 committed 后的行为。报告 `docs/KNOWLEDGE_EVOLUTION_SEMANTICS.md`。

### 补充：E3 回归与生命周期规则（2026-12-02）

首版实现把“记录自身 lifecycle 已写 superseded、但没有任何 supersededBy 关系”的断言判为 `pending_evolution`（conditional），E3 绑定基准中 3 条 `stale_abstain` 用例被注入：78/78 → 75/78，distractorHit 3，inject 63、abstain 15。

修复：`classifyEvolution` 在“旧生命周期且无任何 supersededBy”时返回 `successor_unresolved`（`lifecycle_superseded_without_successor`）：记录本身声明不是当前值、替代不可见，当前问句 invalid、历史问句 historical。关系提案（`supersededBy` 存在但 basis 未提交）仍为 `pending_evolution`。

复测：E3 78/78（inject 60 / abstain 18 / distractor 0）、E4 80/80、受控矩阵 14/14、真实快照普查不变（valid 68 / conditional 11,914 / invalid 275，朴素策略多删 73）；`test/unit/evolution.test.mjs` 与 `validity.test.mjs` 合计 32/32。

## D-146 E7 官方 Auto Recall 臂补齐到 9 任务（2026-12-02，m31928/m35279）

**动机**：E7 pilot 的 C 臂（官方 `@openviking/dsh-memory-plugin@0.5.42`，`autoRecall=true`、`autoCapture=false`，隔离 `OPENVIKING_CLI_CONFIG_FILE`）此前只跑 T1/T5/T7，样本 3 个，不能与 A/B/D/P 的 9 任务同表比较。

**做法**：同一 `eval/task-performance.mjs`、同一 prompt 模板、同一 `qwen3.5:4b-32k`、同一 1934 只读后端，补跑 T2/T3/T4/T6/T8/T9，合并为 `eval/results/task-performance-c-20261202.json`（`mergedFrom` 记录两批来源）。未改任何阈值或插件配置。

**结果（9 任务）**：success **0**、wrong 5、ambiguous 2、failure_grounding 1、empty/timeout 1（T5 200 s 上限）；p50/p95 106,164/200,050 ms。严格可比的 6 个任务中 C 为 0/6。逐任务：T1 wrong(0)、T2 wrong(未找到)、T3 ambiguous(10000)、T4 ambiguous(30)、T5 timeout、T6 failure_grounding(9248)、T7 wrong(100)、T8 wrong(10000000)、T9 wrong(未找到)。

**观察**：官方 Auto Recall 在 9 个域配置问题上都没有把期望事实带进模型上下文；T6 的表现（答 9248，既非期望 8080，也不是 Refle 的弃权）与 Reflex 的 `gap_not_covered` 同源——问题属性“健康检查端口”不在事实字面里。T5 超时说明该臂在冷启动/大 recall 下延迟不可控。

**边界**：每任务 1 次、非盲测、4B 模型、assistant 审计任务集；C 的 0/9 不证明官方插件整体无效（其 scope/query expansion/去重策略与 Reflex 不同，且官方插件同时承担 capture 职责）；不测 token 成本；仍是 pilot。

**证据**：`eval/results/task-performance-c-20261202.json`（4,617 B，SHA256 ab1bc5d0b9e8ac9624240dee9dc68d2d5509bdac27827ed810ec9cd2546f2b3e）、`.md`（237 B，402d063562001a58c54243308c17896825d9d5bb265373942f36bc64b0856ede）；报告 `docs/E7_TASK_PERFORMANCE.md` §3/§7/§8；manifest `acceptance.evidence.taskPerformance.arms.C`。

## D-147 Shadow 门禁窗口按当前桌面构建重切（2026-12-02）

**问题**：`tools/release-check.mjs` 从 `eval/review/shadow-window.json` 读窗口；该文件自 2026-11-29 起固定 `since=2026-11-29T11:12:08Z`、`codeVersion=4ecc01b`。但桌面进程在 12-01 13:01、12-01 22:35、12-02 17:31 多次重启，每次加载的是当时的仓库 HEAD；把 11-29 到 12-02 的决策全部算作 4ecc01b，违反了“不同代码版本不混算”。

**做法**：按最新桌面主进程启动时间（2026-12-02 17:31:22 本地 = 09:31:22Z）与当时 HEAD（`0a97b3c`）重切窗口：`node tools/shadow-window.mjs <audit> eval/review/shadow-window.json --since 2026-12-02T09:31:22.000Z --version 0a97b3c`。

**结果**：0.19/14 天；387 次 shadow pre-step；4 个 session；first 2026-12-02T09:32:22.884Z、last 14:07:09.857Z；排除切点前 15,982 条。发布检查仍 blocked。

**边界**：该窗口的构建不含 2026-12-02 晚间的演进语义（`352f8cd`）与后续提交，桌面需重启才会加载；不能用代码或时间戳补足时长；窗口只是“运行时长的观测”，不是质量证明。

## D-148 E7 评分器 v2：数值等价在 runner 内完成，重评五臂（2026-12-02）

**问题**：`eval/task-performance.mjs` 用字符串包含判定（`answer.includes(expected)`），B/P 的 T5 答案 `0` 对期望 `0.0` 判 wrong；`eval/summarize-task-performance.mjs` 事后把“数值命中”的行改判 success。于是同一份运行在 JSON 里是 wrong、在 md 里是 success，manifest 与报告引用哪一种取决于读哪个文件。

**做法**：新增 `eval/lib/answer-match.mjs`（`GRADER_ID = "answer-match-v2"`）：

- `numbersIn` 去千分位后提取数字；`matchAnswer` 先文本包含，再数值等价（`0`=`0.0`、`3,000`=`3000`）。
- `gradeOutcome` 保留协议标签：`ambiguous` 恒 ambiguous；`failure_grounding` 任务答对只记 `unexpected_success`。
- runner 与 `eval/regrade-task-performance.mjs` 共用该函数，结果行记录 `matchRule` 与 `grader`；summarizer 删除私下改判，遇到缺 `matchRule` 的旧行直接抛错。

**重评**：对已有五份结果重评，仅 B 与 P 的 T5（wrong→success）各 1 行变化，A/C/D 0 行；`task-performance-ab|p|c|d-*-regraded.json` 与同名 `.md` 成为引用口径。旧文件保留，不改写历史。

**边界**：数值等价只处理同值不同写法，不做单位换算（`0` 秒 vs `0` 毫秒仍同值同判）；`ambiguous`/`failure_grounding` 是协议标签，不是模型输出；此修复不改变任何臂的 success 计数，只消除 JSON/md 分叉。

## D-149 E7 复跑稳定性：B 臂判定 9/9 一致，答案文本仅 5/9（2026-12-02）

**动机**：E7 每任务只跑 1 次，未量化 run-to-run 方差；“B 5/9”可能只是单次采样。

**做法**：建 Ollama `qwen3.5:4b-32k-t0`（`FROM qwen3.5:4b-32k`、`PARAMETER temperature 0`、`num_ctx 32768`）；runner 新增 `EVAL_TP_MODEL` / `EVAL_TP_MODEL_NAME`，在生成 patch 时替换模型 id。同 9 任务、同 prompt、同真实 OpenViking、同 A/B 两臂复跑，得 `eval/results/task-performance-ab-t0-20261202.json`，再用 grader v2 重评；新增 `eval/compare-task-performance-runs.mjs` 做逐行比较。

**结果**（18 行，outcome agreement 0.8889）：

| 臂 | outcome 一致 | 答案文本一致 | flips |
|---|---|---|---|
| A | 7/9 | 0/9 | T2、T5：wrong → empty（240 s 超时） |
| B | **9/9** | 5/9 | 无 |

- B 两次判定完全相同：T1/T5/T7/T8/T9 success、T2 wrong、T3/T4 ambiguous、T6 failure_grounding；注入任务也同为 6 个（T1/T4/T5/T7/T8/T9）。因此“B 5/9”不是单次采样偶然。
- B 的答案文本只有 5/9 相同（T2、T3、T4、T8 文本变化），说明答案稳定性低于判定稳定性，不能用字符串复核代替 outcome。
- A 的 2 个 flip 是延迟上限造成的空答案（`status=null`），不是知识行为差异；A 两次都是 0 success。
- t0 运行 B p50/p95 29,787/64,652 ms；A p50/p95 52,677/240,095 ms（含 2 次 240 s 超时）。

**边界**：单次复跑、9 任务、一个 4B 模型；temperature 0 只降低采样方差，不保证跨硬件/跨 Ollama 版本确定；B 的 9/9 只说明该臂在这组任务上判定稳定，不是统计显著性，也不改变“pilot、非盲测、assistant 审计”的定性。

## D-150 风险确认与撤销的成对真机验证（2026-12-02）

**背景**：m31928 要求 risk 确认/撤销证据；此前只有单元测试。

**事实**：真实快照 12,257 断言中 risks 864 条全 `suspected`、blocking 0；95.6% 断言 owner=NULL，`relations.infer_relations` 以 `missing_identity_tokens` 跳过，无 confirmed CONTRADICT。dotted key（`vlm.max_concurrent=2/4`）才能解析 identity 并产生 confirmed conflict/risk。

**做法**：隔离 fixture 两条冲突事实 → Fact API 1953 → active 会话（risk 阶段）；真实 Executor `SUPERSEDE_FACT` + `ksc.pipeline --commit-authority isolated_eval` → gen-92e4（committed=1、risks 0、conflict none）→ Fact API 1954 → active 会话（撤销阶段）。`eval/risk-revocation-evidence.mjs` 汇总 12 项检查。

**结果**：确认阶段两条 `risk_blocked` 丢弃、abstain、无账本；撤销阶段 canonical `asrt-81826c4aa949147a0e49`（=4）注入 155 tokens/seq 25、conditional，旧 `=2` 未注入，块内不含旧值。12/12。

**边界**：合成 2-fact、mock LLM、`isolated_eval` 非生产权威；不能据此宣称生产风险治理可用；权限/条件运行时变化仍未覆盖。

## D-151 E1 真实负载扩展、R13 默认关闭与检测/准入分离（2026-12-03）

**背景**：E1 此前只在 32 会话 / 60 点上为 1.00；扩到 53 会话后首轮 precision 0.75 / recall 0.818。

**根因**：① runner 的实体过滤与生产不一致（未过滤文件名、错误 focus 用 extractEntities）；② R13 在成功文件/JSON 转储上误触发，53 会话中 TP=0、FP=2，并通过 open-need cap 挤掉真实 recovery need；③ E1 不跑注入闭环，need 永不 satisfied，沿用生产 `maxOpen`/`throttle` 会把生命周期缺失记成 FN；④ 重复失败去重被记成 FN。

**改动**：`isIdentifierLike` 移入 `core/need/signals.mjs` 由 app 与 runner 共用；runner 复刻 `pickErrorFocusEntities`/`toolQuestion`/扩展名过滤；新增 `need.successfulToolObservation=false`（R13 开关，保留能力）；E1 把 `need.maxOpen` 与 `needThrottlePerTurn` 设为极大；结果新增 `summary.suppressed` 与 `summary.dedupeAdjusted`。

**结果**：106 点原始 1.00/0.909（1 个 duplicate_failure）；去重调整 105 点 1.00/1.00；合成 E1 100/100；标准 507（489+18）、live 507/507。

**边界**：53 会话本机开发负载、规则标签非人审、11 正例；E1 只测检测，不测检索/注入/OTR/Task Success；准入 cap 由 E6/Shadow 度量。

## D-152 显式条件抽取与“当前任务否定条件”门禁（2026-12-03）

**背景**：m31928 item ③ 要求补“权限/条件变化”。既有 `checkApplicability` 只做平台/版本/scope/条件冲突，事实的 `conditions` 又多为空；带「条件：启用 VLM」的事实仍会被注入。

**根因**：`core/facts/parser.mjs` 的 `finalizeFact` 只用通用条件探测，显式「条件：」文本留在 statement 里，`conditions` 为空，门禁无输入。

**改动**：
- parser 新增 `/条件\s*[：:]\s*([^。；;]+)/`，把显式条件写入 `conditions`；无显式标记才回退旧探测。
- `core/select/applicability.mjs` 新增 `conditionRevoked(condition, taskText)`：取条件里的英文/版本 subject，检查 subject 前 10 字符的否定词；`HYPOTHETICAL` 排除假设/疑问句；`checkApplicability` 在 scope 后返回 `condition_negated`。
- `core/runtime/app.mjs` 的 `runtimeFacts.taskText` 取当前任务问句（不是历史消息）。
- `core/select/groups.mjs` 把 `app.risk` 放进 rejected details，弃权原因可审计。
- 测试：`test/unit/applicability.test.mjs` 4/4；`test/unit/groups.test.mjs` 13/13（新增条件否定不注入）。

**真机**：active + stub 18096 + mock 18095，prompt「我们当前没有启用 VLM，OpenViking 的 max_concurrent 默认值是多少？只回答数字。」`session-3669e8e9-e650-458f-baf3-2d8047e7c933` step 2 召回 `Fcdc1c4bd53` 后弃权 `not_applicable`，明细 `condition_negated`，无 ledger/txn。反证：条件未解析的首跑注入 168 tokens。

**证据**：`docs/evidence/CONDITION-REVOKED-REAL-ACTIVE-20261202.json`（10/10 checks，1,876 B，SHA256 `d80f8fb5…c506c`）；`CONDITION-REVOKED-decisions.jsonl`（10,551 B，`acf8da91…a826`）。测试 512（494 pass + 18 skipped），full live 512/512（串行；并行争用导致 v1 live 超时，已用 `--test-concurrency=1` 排除）。

**限制**：只覆盖“当前任务明确否定条件”；权限撤销、条件在会话中途变化、多条件组合仍未验证；stub + mock LLM；不是 Task Success。

## D-153 “当前生效值”限定词导致 grounding 误拒，以及 held-out E7 复测（2026-12-03）

**背景**：E7 的 9 条任务已固定，为检验结论是否只在这组任务上成立，另写 8 条配置问题（H1–H8），期望值取 `dsh-plugin-config.md` F004/F016/F020，并确认没有更新值。

**首轮（H1–H4）**：B 臂 0/4、4 个会话 0 注入。H1 审计：期望事实 F004 已在候选池且排第 1，却以 `gap_not_covered` 弃权。

**根因**：`core/select/grounding.mjs` 的 `cleanAttribute` 只去掉尾部的「值/默认/当前」，对「当前生效值」剥离「值」后留下「当前生效」，被当作属性名；事实只写 `recallCompressTimeoutMs=110000`，字面不含该短语，于是不匹配。`requiredAttribute` 明明是正确的键名，却没有被使用。

**修复**：
- `cleanAttribute` 增加剥离「当前/目前/实际/现在 + 生效/有效」；剥离为空时回退 `structure.requiredAttribute`。
- 单 token 的「当前值/实际值/生效值/有效值」加入通用值问题过滤器，要求事实里有实际绑定而不是要求字面出现该词。
- 新增 grounding 回归测试「a current-effective-value question grounds a key=value fact」。

**结果**：H1–H8 共 8 条，B 臂 8/8 成功（110000/60000/120000/100000/50000/6000/3/30000），8/8 注入期望事实（H5–H8 仍是 F020/F016 的正确键值，多键事实未串值）；A 臂 0/8。E3 78/78、E4 80/80、E5 40/40。标准 513（495 pass + 18 skipped），full live 513/513。

**五臂补充（2026-12-03 晚）**：A 0/8、B 8/8、C（官方 0.5.42 autoRecall）1/8（5 次 240 s 超时、2 次答错，p50 240,044 ms）、D 0/8（8/8 注入原始片段，p50 33,619 ms）、P 8/8（knowledgeWeight 0.2，p50 17,872 ms）；D 与 B 注入量相近但全错，C 唯一成功是 H7。

**证据**：`eval/results/task-performance-heldout-20261203.json`（重算后见 manifest）；修复前 `task-performance-heldout-ab-20261203.json`（14,931 B，`13117ee2…57cb`）；修复后 B `task-performance-heldout-b-fixed-20261203.json`（6,583 B，`e11936ae…745a`）；H5–H8 原始运行 `task-performance-heldout2-ab-20261203.json`（13,593 B，`12ad41d7…b82cd`）；测试 `docs/evidence/tests-full-20261203g.txt`（`992784a7…51b5`，标准）、`tests-full-20261203h.txt`（`105d0101…2714`，live）。

**限制**：8 条任务、一个 4B 模型、assistant_curated 标签；held-out 仅表示写规则时未使用，不是盲测或人审；H1–H4 的修复在看到首轮失败后进行，是 before/after，不是随机对照；不能据此宣称生产 Task Success。

## D-155 跨领域负控制的实体口径修复与 0/400 复测（2026-12-03）

**问题**：旧的 `eval/cross-corpus-control.mjs` 直接用 v2 任务标签里的 `entities`（V2-P036 只有 `timeout`），而不是生产 pre-step 的 `extractQuestionEntities`。这使实体检查退化为“事实里是否出现该属性名”，于是 6tisch-parallel-join 语料 top14 出现 1 条假注入：F005 讲 supervisor 的 `timeout=90`，与“Ollama 请求超时”无关。

**修复**：脚本改用 `extractQuestionEntities(task.question)`，与生产同源，并在结果中记录 `entitySource`。复现：P036 生产提取为 `["Ollama", "请求超时，  应设为"]`，同一 F005 被 `assessGrounding` 以 `entity_mismatch`（entity=Ollama）拒绝。

**复测**：sparklink-eval 与 6tisch-parallel-join × top5/top14 × 100 条 v2 问题，共 400 次真实 find+select，全部 `injected=0`、`gap_not_covered=100`，0 检索错误。旧结果保留但标注为口径错误的证据，不再引用为 1/100 假阳性率。

**证据**：`eval/results/cross-corpus-prod-20261203.json`（621 B，DEC43938…B2C4C0）、`cross-corpus-prod-top14-20261203.json`（622 B，4FBD8257…C706）、`cross-corpus-6tisch-prod-20261203.json`（633 B，42FF187E…0BDE）、`cross-corpus-6tisch-prod-top14-20261203.json`（634 B，23E39583…1010A）。

**限制**：只测域外是否误注入，不测召回/Task Success；v2 问题与标签为 assistant_curated，非人审；top5/top14 之外的深度未测；语料快照会漂移。

## D-156 E3 端到端绑定诊断：候选池内 78/78 不等于语料级鲁棒（2026-12-03）

**动机**：E3 的 78/78 一直使用每案例自带的 oracle 候选池，未经过真实检索排序。

**实现**：`eval/run-binding-end-to-end.mjs` 把 138 条绑定事实合并建实验 FactIndex（BGE-M3 dense + BM25 + RRF），每案例用生产 `buildQuery`/`select` 取 top8。

**结果**：item 池（只保留本案例事实）78/78 严格正确、60 注入/18 弃权、0 检索漏；corpus 池（全局 top8）检索命中 78/78，但严格 32/78、按取值 43/78、按决策 60/78，78/78 全注入，18 个应弃权控制全被注入，46 条选中非期望事实。`same_entity_diff_attribute` 0/8 取值正确（timeout=100 → 另一文档 timeout=207）。

**结论**：E3 的 78/78 只在每案例候选池内成立；真实语料的同名属性近重复会暴露“无取值冲突检测”的缺陷。本轮只记录诊断，不在此处改冲突策略；下一步应加同名属性取值冲突守卫，并优先用 KSC lifecycle/conflict 元数据。

**限制**：合成事实/索引，非生产 Topic；标签 assistant_curated；top8；未人审、未 Task Success。

**证据**：`eval/results/binding-end-to-end-item-pool.json`（44,957 B，38241F0F…27D2）、`binding-end-to-end.json`（53,609 B，4E8B6365…BDF4）。

## D-157 E6 held-out 送达口径与结果（2026-12-03）

**问题**：E6 此前只有 Shadow 与 5 个 active 探针目录的时序观测，未按 held-out 任务集单独统计；而 E7 held-out 已有 8 个真实 B 臂会话，可直接复用审计日志。

**做法**：`node eval/runtime-delivery.mjs --active-dir _work/task-performance/reflex-H1 … --active-dir …/H8 --out eval/results/runtime-delivery-heldout-20261203.json`；只读 decisions/ledger，沿用 `eval/lib/delivery-metrics.mjs` 的口径（候选按时=首次 pre-step 决策已有候选；注入按时=ledger 落账不晚于注入决策后的首个 assistant usage）。

**结果**：70 条 admitted need，按时 21 / 迟到 44 / 从未 5；candidate OTR 0.30（最终可得 0.9286）；注入决策 8、注入 8、缺失 0、按时 8，**injection OTR 1.0**，注入延迟 p50/p95 5/10 ms；候选延迟 p50/p95 18,136/555,607 ms。knowledge 33 admitted/8 注入，recovery 26/0，constraint 7/0，counterevidence 4/0；blocking 34/0，non-blocking 36/8。

**结论**：held-out 8 个任务的答案事实都在下一次模型请求前送达；低候选 OTR 由每会话 `working_directory` 失败新建的 recovery/constraint need 造成，不是答案注入迟到。injection OTR 1.0 是候选已存在后的条件送达率，不是召回成功率。

**限制**：仅 B 臂、同一 8 条任务、真实 Ollama qwen3.5:4b-32k、非受控 A/B；不含 Shadow 窗口；不测事实正确性/Task Success。

**证据**：`eval/results/runtime-delivery-heldout-20261203.json`（14,968 B，24BC4C1A0E1719A36E25B835DCBB260A82F3F3756E8866AE53070D7F974FAB75）。

## D-158 同名属性取值冲突在候选级标注（2026-12-03）

**问题**：E3 corpus 诊断显示，同一属性在不同文档有不同取值时，选择器静默保留一个（timeout=100 被 207 替换），注入块看不出还有另一个合法候选。组内 resolveConflict 只能看到被选中的种子/依赖，看不到落选候选，因此在那里加冲突检测无效（D-156 后一次失败尝试已撤回）。

**做法**：core/select/conflict.mjs 新增 crossCandidateConflicts({chosen, covered, attributeHints})：只对问题实际询问的属性（attributeTokens(need)）比较 attr=value / attr: value / attr 为 value 的数值绑定；选中事实与其它已 grounding、非已知候选同属性不同值时，输出 {attribute, chosenId, chosenValue, otherId, otherValue}，挂在组的 valueConflicts；core/inject/format.mjs 输出“同一属性在候选事实中存在不同取值…已注入其中一个，另一个未注入，请核对来源与适用条件”。groups 接收 attributeHints，pipeline 传入 attributeTokens(need)。

**结果**：E3 corpus 78 例中 33 例标注；same_entity_diff_attribute 8/8、version_current_vs_old 7/8、current_vs_recommended 6/6、same_name_diff_entity 1/8；严格正确仍 32/78（标注不改变取值选择），item 池 78/78、E4 80/80、E5 40/40、v2 oracle 1.00（5,111 tokens）均未回归。

**限制**：只覆盖数值绑定属性；不同实体/属性的边界仍靠 grounding 与 owner；标注会增加注入 token，极端预算下可能触发整组拒绝；未在生产语料验证，也未做人审或 Task Success。

**证据**：eval/results/binding-end-to-end.json（70,147 B，38AA3E4D04E8595876CC91945AF598618252EE958DC6FB40F9D9D5C860C14E8E）、binding-end-to-end-item-pool.json（50,431 B，ED39E7F8DCD21661F020890AA981DC13B23A94B17C1CAA93895F8CF933C815C8）。

## D-159 E7 后端交叉：FactIndex 与 KSC v2-only（2026-12-03）

**问题**：E7 的 B 臂此前一直用实验 FactIndex（BGE-M3+BM25+RRF）。m34213 要求把“理想/实验检索”和“真实 KSC 后端”分开测量，否则无法判断 Fact API v2 是否真的能替代或补足召回。

**做法**：同一 8 条 held-out 任务、同一 prompt/模型，B 臂 patch 只启用 Fact API v2（factIndex.enabled=false，隔离 1946，registry joint-registry-3 + ksc-snapshot-1，expectedGeneration gen-d71ec77d…）；runner 新增 EVAL_TP_B_PATCH 与 EVAL_TP_RUN_TAG，避免覆盖已提交的 B 审计目录。

**结果**：B-v2 3/8 success、5/8 wrong、0 ambiguous，p50/p95 60,986/112,490 ms。H1–H3 成功（110000/60000/120000），H4–H8 错（1000/4096/4096/0/目录字符串）。逐条 ledger：H1–H3 唯一注入事实来自评测自生成 topic task-performance-e7.md（列出 H1–H4 的期望值），H4–H8 ledger 0 条。

**结论**：3/8 的成功来自评测污染，0/8 来自权威配置事实；KSC v2 在真实快照上是身份/生命周期/资格后端，不是候选召回引擎。FactIndex 仍是当前工作召回路径；两者不是可互换的二选一。对照同任务 B（FactIndex）8/8、C 1/8、D 0/8。

**限制**：8 条任务、单模型、assistant_curated；只关 FactIndex，未测 B-v2+FactIndex 组合；“3/8 来自污染”是逐条审计，不是统计归因；未做人审或受控 A/B。

**证据**：eval/results/task-performance-heldout-factapi-v2-20261203.json（14,030 B，200F5AB67D712A7DBD60A5527AF163563662AC355B1C1529D9FFD0AE86F92BFB）。

## D-160 评测污染过滤器扩展到 task-performance/benchmark topics（2026-12-03）

**问题**：D-159 的 KSC v2-only 交叉里，H1–H3 的唯一注入事实来自生产 topics 下的评测自生成文件 task-performance-e7.md（12,789 B，列出 H1–H4 期望值）；旧的 corpus-filter 默认模式没有覆盖它。

**做法**：eval/lib/corpus-filter.mjs 默认排除新增 /task-performance-(?:e7|heldout)/ 与 /(?:need|context|memory-gain|binding)-benchmark/；新增 test/unit/corpus-filter.test.mjs（2 条：排除评测 topic、保留普通项目 topic）。过滤器只在评测 harness 内生效，不删除、不改写生产 topic。

**结果**：测试 519（标准 501 pass + 18 skipped；full live 519/519，串行）；D-159 的结论不变——排除污染 topic 后 v2-only 仍是 0/8 权威事实召回，3/8 全部来自污染。

**限制**：生产 topics 中的污染文件仍存在，Reflex 没有删除生产记忆的授权；清理需 Memory Ops/运维侧或用户授权。新增模式只覆盖评测产物命名，不识别任意自生成内容。

**证据**：docs/evidence/tests-full-20261203k.txt（38,831 B，40362ED827841810E0528A74EF897B847088DE60CF44E425AE930D11DBD40F35）、tests-full-20261203l.txt（38,710 B，1B8E1D70574E25CDDFB9AE6751E86BF92349FB39EDE9219A9A61A5A898846333）。

## D-161 可选源逐源预算与 mergeRanked 的 fact-api 配额（2026-12-03）

**问题**：FactIndex + Fact API v2 组合臂首跑 7/8；H6 在 step 2 无候选。旧 `core/runtime/recall.mjs` 把全部 extraSources 包进一个 `Promise.all`，再用单一 500 ms 预算 `Promise.race`。Fact API 搜索 3 s 超时，导致已经返回的 FactIndex 结果一起被丢弃；同时 `mergeRanked` 只按全局排名截断 64 条，v2 unknown 断言可在词面得分上把基路径事实挤出候选。

**改动**：
- `core/runtime/recall.mjs`：每个 extra source 独立预算；源可声明 `budgetMs`；迟到只丢自己并写 `recall_extra_late {source, budgetMs}`，不再影响同批其它源。
- `core/config/schema.mjs`：`retrieval.factIndex.budgetMs` 默认 1500 ms（本地派生索引属于基路径），`retrieval.factApi.extraBudgetMs` 默认 500 ms；均校验 [0, 10000]。
- `core/retrieval/rank.mjs`：`mergeRanked` 对 `origin="fact-api"` 的候选保留 25% 配额（`extraQuota` 可覆盖），基路径候选优先占用其余槽位；基池不足时才用可选源填满。
- 测试：recall 7/7（慢源不拖累快源）、rank 8/8（可选源不挤占基路径/基池不足仍填满）。

**结果**：组合臂复跑 8/8，8 次注入、1,770 tokens，p50/p95 34,311/66,812 ms；注入均来自 `topics/openviking/dsh-plugin-config.md`。FactIndex 0 次迟到；Fact API v2 在 1946 上实测 879–1,132 ms，8/8 任务迟到，`fact_api_query` 0 次，无 v2 断言进入候选。

**结论**：逐源预算修复了“可选源拖垮基路径”的真实缺陷；组合配置不再降级。但本轮没有测到 v2 的召回增益。要测增益需把 budget 提到约 1.2 s（接受发布延迟）或改成渐进发布（base 先发布、extras 后合并）；渐进发布见 D-162。

**限制**：8 条 held-out、单模型、assistant 审计；mergeRanked 配额只由单测覆盖，本轮未触发（v2 全迟到）；不构成 Task Success 或生产放行证据。

## D-162 渐进发布：基路径先发布、可选源后合并（2026-12-03）

**问题**：D-161 的逐源预算避免了可选源拖垮整批，但最终发布仍要等最慢的可选源。若把 Fact API 预算提高到其真实延迟（约 1.2 s），首个候选发布被推迟，H6 这类只有两步的任务会在 step 2 前拿不到候选。

**改动**：
- `core/runtime/recall.mjs`：新增 `progressive` 与 `onPartial`。base `router.recall` 返回即调用 `onPartial`（Topic 候选）；每个 extra source 独立到达时再调用一次 `onPartial`（FactIndex、Fact API 各自合并）；全部结束后 `onReady` 做最终合并。
- `core/runtime/app.mjs`：抽出 `publishReady`；`partial=true` 时跳过 `resolveTopicSuccessors`（该路径会再次访问 Fact API，不能在首次发布时阻塞），仍做 generation 检查、索引、`mergeRanked` 与候选写入；日志区分 `async_recall_partial` 与 `async_recall_ready`。
- 单测：recall 8/8，新增“progressive 先 base 后 extra”的顺序断言（partial base → partial extra → ready 合并）。

**结果**：8 条 held-out、可选预算 4 s、v2 客户端超时 10 s：**8/8 success**、8 次注入、1,770 tokens、p50/p95 35,110/49,950 ms；16 次 partial 发布全部 97–308 ms（Topic ~100 ms、FactIndex ~200–300 ms）。

**负结果**：v2 仍 8/8 `fact_api_failed`（有效上限 8 s），`fact_api_query` 0 次、0 条 asrt 候选。直接请求 1946：短查询 0.1–1.3 s，H6 这类长 `buildQuery` 查询 5.1–6.3 s，已接近 8 s 上限；因此超时主要是长查询的词项检索成本（并发可能放大），不是 DSH 并发本身，也不是选择算法。渐进发布解决“可选源延迟拖慢基路径”，不解决“v2 长查询在该服务上过慢”。初次归因写成“DSH 并发路径”，随后用直连长/短查询对比修正为长查询检索成本；更正保留在此，避免把未证实的并发假设当成结论。

**限制**：单次运行、单模型、assistant 审计；partial 阶段注入的仍是 Topic/FactIndex 候选，v2 没有参与，不能宣称双路召回收益；生产 Active/Tier2 仍未放行。

## D-163 Fact API v2 结果上限按序列化成本收紧

**问题**：D-162 中 8/8 v2 任务超时。直接探测 `GET /v2/assertions` 发现耗时随返回断言数增长：同一长查询 limit=40 为 9,164 ms、10 为 1,958 ms、3 为 845 ms、1 为 526 ms；默认 `maxFacts: 40` 让 v2 在 8 s 上限内几乎必然失败。

**修改**：`retrieval.factApi` 默认 `maxFacts` 40→10、`timeoutMs` 1200→8000。依据是 v2 在联合架构中承担资格/后继/少量补充，不承担批量候选召回（D-104/D-159）。

**结果**：8 条 held-out 复跑 **8/8 success**；8/8 任务 `fact_api_query returned=10`、0 次 `fact_api_failed`，v2 partial 4.2–5.7 s，总耗时 15–36 s。

**限制**：8 条注入仍全部是 base Topic 事实（`F41849f5df6`/`F3e8b92eae4`/`F54971e3e0d`），0 条 `asrt-` 被选中；只证明 v2 在预算内可用且不拖累基路径，不证明召回增益。结果 `eval/results/task-performance-heldout-v2-limit10.json`（SHA256 `36030d1f…a695`）；证据 `docs/evidence/V2-LIMIT10-HELDOUT-20261203.json`。

## D-164 v2 候选身份与来源归因日志

**问题**：`fact_api_query` 只记录返回条数，无法回答“v2 返回了哪些断言、是否进入候选、是否被选中”，也无法审计 v2 候选是否夹带评测自生成 topic。

**修改**：`fact_api_query` 增 `facts`（最多 10 条：id/nativeId/uri/lifecycle/eligibility/origin）；`pre_step_decision` 的每个 need 增 `candidateOrigins`，并增整体 `selectedOrigins`。`originCounts` 只区分 `fact-api` 与 `topic`，不推断其他来源。

**真机 H6**（session `session-63812142-3917-4a07-8dc1-03be95ad4b09`）：v2 返回 10 条，全部 lifecycle=unknown、eligibility=conditional；候选 54 topic + 10 fact-api；**选中 1 条 topic，v2 选中 0**；v2 候选中包含 `coverage-external-review.md`（评测自生成 topic）的断言 `asrt-f85571a7da473a307319`，说明 v2 候选池在 limit 10 下仍会携带评测污染，但本例未获胜。

**限制**：单任务、单模型；只记录候选身份，不改变选择；评测 topic 未获授权删除，生产 Reflex 不做 eval 过滤。

## D-165 pre-step 按 need 的有效 scope 复核权限

**问题**：`revalidateGroups` 只比较会话级 `allowedScopes`（base + 全部 allowlist）。一个 need 的跨项目读取权限在 recall 时由任务文本解析，但注入前若任务依据消失，会话级 allowlist 仍会放行该项目的候选。

**修改**：`revalidateGroups` 优先使用 `need.effectiveScopeUris`，仅当 need 没有有效 scope 时才回退 `runtimeFacts.allowedScopes`；`onPreStep` 每步对 open need 重新调用 `resolveEffectiveScopes({currentTaskOnly:true})`，只把当前 `frame.objective/pendingDecision` 当作权限依据，不再把 need 的原始问题当作当前任务文本；变化时写 `need_scope_changed`（previous/effective/denied）。

**验证**：`validity` 新增“need 的窄 scope 在 pre-step 撤销跨项目事实”；scope-policy 新增“currentTaskOnly 忽略旧 need 问题”；app 集成测试的 need 问题仍提及 other，但当前目标不再提及，断言 scope 从 [base, other] 收窄为 [base]。全量标准 527（509 pass + 18 skipped）、full live 527/527；8 项目 scope 矩阵重跑 SHA256 不变（`626858f0…674b`，outOfScope 0、errors 0）。

**限制**：没有真实宿主“权限撤销”事件可触发，当前只有单元/集成证据；`need_scope_changed` 依赖任务文本/DecisionFrame 变化，跨项目 active 真机样本仍缺。

## D-166 工具触发的执行期自主回忆完整链路

**目的**：m31928 ⑤ 要记录“无新用户输入、无主动记忆工具调用”时从工具失败到注入的完整决策链，而不是只报注入次数。

**运行**：当前构建 `771ffe9`、active、mock LLM、冻结 7-fact stub（18102），一条用户消息触发真实 `pwsh` 失败；stub 含 `F006`「COM15 打开失败的常见原因是串口被另一个进程占用」。

**链路**：`tool_result_observed`（isError、COM15）→ `need_admitted`（recovery/failure_cause、focus COM15、blocking）→ 异步召回 7 facts/35 ms → `fact_ranking` 首条 `Fc631569c41` 0.951（grounded=1、gap=1）→ 选择 1 条 → `txn_prepared` 180 tokens → `pre_step_decision` inject → `txn_persisted` seq 25；注入块含原因、条件和来源，无 memory 工具调用、仅一条用户消息。13/13 机器检查。

**证据**：`docs/evidence/TOOL-TRIGGERED-FULL-CHAIN-20261203.json`（7,436 B，SHA256 `7ebf569a…c6e6`）；审计 `_work/r61b-tool-chain/decisions.jsonl`（10,596 B，`7aba4a74…6837`）、ledger（1,099 B，`80bdda51…bc9c`）。

**限制**：mock LLM 最终只答 done，不是任务成功率；冻结 stub 不是真实语料；单工具失败、单 need；无人审。

## D-167 E8 自动整合：迭代收敛与条件保留

**目的**：把 E8 从手工提案扩展到 Memory Ops 自动 Consolidator。

**方法**：隔离 `_work/e8-auto`（topic-verify/ovtest），alpha 4 facts、beta 3 facts；Consolidator + DeterministicJudge → ProposalValidator → Executor；每轮重建环境，最多 5 轮；`registry_sync --user-space topic-verify` + `ksc.pipeline --commit-authority isolated_eval`。

**结果**：3 轮收敛，3 completed（全部 CROSS_TOPIC_DEDUP）/ 1 refused_stale / 5 noop；事实 4/3 不变；25°C 与 -20°C 条件事实未合并；KSC 7 assertions（unknown 4、superseded 3）、2 条 committed SUPERSEDE；12/12 检查。

**关键点**：同批提案共享快照，写第一个目标后同文件后续提案会 refused_stale，必须重新分析；alpha F002 与 beta F001 同文本被 KSC 合并为一个 assertion，故 3 条重复只产生 2 条关系。

**证据**：`docs/E8_AUTO_CONSOLIDATION_REPORT.md`；`eval/results/memory-evolution-auto-20261203.json`（9,567 B，SHA256 `ee608ba3abf168bc159d8401f0d1790d3fec41aba5431241f7095a1c8edb4c51`）；`test/unit/evolution-auto.test.mjs` 2/2。

**限制**：合成 2-topic fixture；规则型 judge；isolated_eval 提交不是生产授权；未测自动纠正、LLM 裁决、CAS/Canary、任务收益。

## D-168 条件保留检查的顺序缺陷

自动整合的 `conditions_preserved` 初版正则写成 `F003 \[.*温度 25°C.*已合并`，要求温度在“已合并”之前；实际标记在事实头部（`F003 [观察；已合并；…] 温度 25°C…`），会导致条件事实已被合并仍判通过。

改为 `F003 \[[^\]]*已合并[^\]]*\].*温度 25°C`（s 标志），并新增“合并条件事实必须失败”的回归用例。

## D-169 用户显式撤销跨项目读取

**问题**：`resolveEffectiveScopes` 只看 need.question、frame.objective、frame.pendingDecision。任务的显式约束（“不要再使用 X 项目的记忆”）被 `extractTaskFrame` 从 ask 中剥离，只留在 `frame.constraints`，因此跨项目 scope 仍会按“对比”扩展。

**修改**：
- `core/security/scope-policy.mjs` 新增 `taskRevokesProject`，识别前置（不要/不再/禁止/不能/不允许/别/停止 + 使用/访问/读取/引用/调用/查询/看/用 + 项目名）与后置（项目名…记忆不要用）。
- `resolveEffectiveScopes` 把 `frame.constraints` 加入文本；撤销的 allowlist 项目记 `denied: task_revoked`，不加入 scopes。
- 默认基础 scope 不因撤销语句移除；只影响跨项目候选。

**真机 A/B**（真实 OpenViking 0.5.3 只读 1934、mock LLM、base=openviking、allowlist=sparklink-eval）：
- 对照 `session-7e6e56a1-9d6e-4b74-bda3-ade2b0d21e62`：scopes=[openviking(default), sparklink-eval(task-basis)]。
- 撤销 `session-ef4915f7-29f7-4546-8637-15c91c4449f5`：scopes=[openviking]，denied=[sparklink-eval:task_revoked]；blocking constraint need 的 `recall_result.scopes` 只有基础 scope；两个 need 均 `abstain/gap_not_covered`，无 ledger。7/7 检查。

**证据**：`docs/evidence/SCOPE-REVOCATION-REAL-20261203.json`（4,397 B，SHA256 `2040ac4b2a3ebd88a534d9c6bb39f289239a4e8d41cd0f23e3ef73407a2993d0`）；validity 报告 §14；评价报告 §2.77。

**限制**：单条消息里的显式任务级撤销；不是宿主 ACL 撤销、不是中途权限变化。跨轮恢复撤销未证明：open need 不随快照恢复，resume 后 pre-step 重建新 need，旧 need 的 scope 不复存在。mock LLM、两项目、单查询、无 Task Success。

## D-170：24h Worker 观察窗与意外停止后的队列恢复（2026-12-03）

**背景**：m14964 要求 24h read-only shadow Worker 观察，并与 14 天 Reflex Shadow 独立统计。检查时发现旧 run 已连续运行 55.69h，但进程已消失、status.json 仍报 running。

**观察**：
- 旧 run `run-20261130T013745Z`：2026-11-30T01:37:45Z → 2026-12-02T09:19:11Z，18,789 cycles、509 事件，done 169 / done_no_actions 82 / empty_diff_observed 258，backlog 0、unprocessed 0、dead letters 0；提案 raw 4,912 / valid 4,783 / stale 0；发现延迟 p50 5.664 s / p95 11.663 s。24h 观察窗已超过。
- 进程退出原因未写入日志；`status.json` 最后更新停在 09:19Z 且仍 `state=running`，`last_error` 为 `tasks query failed with HTTP status 0`。`ov-services.ps1 status` 以 PID 存活判断，正确报 `running=false, pids=[]`。
- 2026-12-03T00:04:17Z 手工重启：launcher pid 8400、daemon pid 33200、runId `run-20261203T000418Z`。启动时 861 事件、342 backlog（停机期间累计 diff），之后新事件使总数到 863；约 9 分钟 backlog 0，done 184 / no_actions 168 / empty 511 = 863，dead letters 0、attempts>1 0、duplicates suppressed 13,529、本进程处理 354。
- 只读边界保持：executor 未启用、worker 生产写入 0、state 外写入 0、HTTP 仅 GET。

**判定**：24h 观察要求以旧 run 满足（55.69h），但恢复不是自动的；status.json 不能作为进程存活权威，必须以服务管理器的 PID/端口/健康检查为准。队列在停机期间累积、重启后可完整消费，无死信和重复处理。

**证据**：`docs/evidence/WORKER-24H-RECOVERY-20261203.json`（2,906 B，SHA256 `1ec8cc3a4f6c4adfa01cda89fb3279776478db38155ddef08d61a62f9a11f008`），11/11 检查；服务生命周期报告 §11、评价报告 §2.78、JOINT §7.28、evidence README §130。

**限制**：旧进程退出原因未知；未安装 supervisor/自动重启；新 run 只有几分钟，不构成新的 24h 窗口；计数是 00:15Z 快照（00:18Z 总数为 864、backlog 仍 0）；只验证只读 shadow worker，不验证 LLM 裁决、Executor、CAS/Canary 或生产写入。

## D-171：corpus 严格标签歧义审计（2026-12-03）

**问题**：E3 的 corpus 池严格 32/78 被当成“选择准确率”，并据此说 `same_entity_diff_attribute` 0/8 是选择失败。

**审计**：把 78 个 item 池的 138 条事实合并后，按 owner+attribute 聚合可被 `X 的 Y 为 Z` 严格解析的 19 条单键事实。
- `OpenViking|timeout` 同时有 100 与 207；`OpenViking|max_concurrent` 有 10/101/200；8 条 `same_entity_diff_attribute` 的键全部多值。8/8 选中同键不同值的兄弟事实，8/8 有冲突标注，0/8 选中期望值。
- 期望值只是合并 78 个 item 池后任意保留的一个，问句无法区分。因此 **0/8 不是选择错误**；corpus 32/78 不能当作准确率。
- 同批 8 条 `same_name_diff_entity` 键均为单值，8/8 选中期望值；3 条 `current_vs_recommended` 键单值、0/3 选中期望值，是真实的模态选择问题。

**判定**：E3 的绑定指标仍以 item 池 78/78 为准；corpus 池只用于观察同键冲突与标注，不用于严格准确率。以后任何 corpus 级指标必须先做键级可判定性审计。

**证据**：`eval/results/binding-corpus-ambiguity.json`（16,260 B，SHA256 `2d90a399428ab3bac7e2f164ec0360b37380233066c812b56e2b5b3f6a955bd2`）；脚本 `eval/analyze-binding-corpus-ambiguity.mjs`；E3 报告 §7.1、评价报告 §2.79、JOINT §7.29、evidence README §131。

**限制**：只审计 19 条可严格解析的单键事实；46 条 distractor hit 中的多键/散文事实未逐条归因；标签 assistant_curated，不是人审或盲测。

## D-172：E8 自动纠正边界（2026-12-03）

**目的**：判断 Memory Ops 能否对 Auditor 检出的通用陈旧事实自动执行取代，而不是只停留在提案。

**fixture**：隔离 `topic-verify/ovtest`，alpha `Ollama 服务端 timeout 为 900 s`，beta 同条件 `300 s`。

**结果**：
- Auditor 检出 1 条 STALE_FACT（confidence 0.72，proposal SUPERSEDE_FACT，replacement beta#F001）。
- Corrector 对 Auditor 的通用提案只出 FLAG_CONFLICT（`requires_human_confirmation=true`、`auto_supersede=false`），不自动取代。
- 注入审计分类 `partial_expected=true` 后，Corrector 无提案；KSC conservation gate 返回 CONSERVATION_NOT_CONSERVED，issues=`identity_ambiguous / affected_claim_unchanged / not_composite / whole_claim_scope`。
- 未写任何记忆文件；11/11 检查。

**判定**：自动整合（D-167）已在隔离 fixture 成立；**自动纠正对通用散文尚不可操作**。阻塞点是 claim identity/classification，不是 Reflex 选择，也不是“Corrector 不存在”。不得用启发式强行补 `partial_expected` 绕过 conservation gate。

**证据**：`docs/evidence/E8-CORRECTION-BOUNDARY-20261203.json`（3,177 B，SHA256 `baef3d756fb44dfc18bc0c7e098e1985b702def4ed12793d30a658dbbdd4a928`）；脚本 `eval/e8-correction-boundary.mjs`、`eval/lib/e8_correction_probe.py`；评价报告 §2.80、JOINT §7.30、evidence README §132。

**限制**：合成 2-topic / 1 对事实；DeterministicJudge；强制分类是评测注入，不是生产审计；未执行提案、未跑 Registry/KSC/Fact API 传播；结构化原子事实可能通过，本探针未测。

## D-173：E3 混合语料重标与 78 条有效性评估（2026-12-03）

**目的**：把 E3 的 item-pool 78/78 与混合语料区分开，按 m39784 对全部 78 条重新标注，不只审计 19 条可解析单键事实。

**标签**（`eval/binding-corpus-labels.json`，assistant_curated）：unique_correct 41、unresolved_conflict 31、negation_answer 6。40 条相对 item-pool 期望发生变化，主要是原本应弃权的对照在混合池里被其他 fixture 补出了同槽位事实。

**结果**：item 池仍 78/78；corpus 池 72/78（0.9231）。41/41 unique 正确，31/31 unresolved 以带冲突注的注入处理，0/6 negation 正确。无检索遗漏（78/78 期望事实进入 top-8），无 unit/owner/condition/lifecycle 失败。

**失败归因**：6 条全部是 yes/no 问句（`X 应该设为 N 吗`）。选择器把它当成取值请求，选到写有 N 的配置事实，或因为问题含“应该”选到推荐事实。这是语义答案选择缺口，不是阈值或召回问题；本轮保留为已知限制，未用 token 级正则硬修。

**代码修复**：`core/facts/semantics.mjs` 的 `attributeWords` 支持中文“为/是/写为/当前值/曾为/调整为”；`core/select/grounding.mjs` 的 `attributeTokens` 支持无“的”的显式属性与“的当前值”；`core/select/conflict.mjs` 的 `numericBindings` 支持当前值/旧值和单位捕获，使 512 MB vs 512 GB 成为冲突；`desiredModality` 不再把“吗”问句当推荐请求。

**边界**：语料是合成 item 池并集，不是生产语料；标签非人审；unresolved 的“安全标注”不等于确定当前值；单位跨尺度等价未在 E3 采用（留给 E4）。

**证据**：`eval/binding-corpus-labels.json`（48,406 B，SHA256 `9846E4F3B42A75CBA9B2F831B3CEA49C1B1B16191491D10CF7E998675693C2CA`）；`eval/results/binding-corpus-evaluation.json`（37,555 B，`A22030E47C7088E596CB11FC64D3E718D8F34492A16C6272729C7FD71858EB14`）；报告 `docs/MIXED_CORPUS_FACT_VALIDITY_EVALUATION.md`。

## D-173. Execution-time autonomous recall pilot is negative; reserve FactIndex slots (2026-12-03)

- Ran three real DSH turns with qwen3.5:4b-32k, real pwsh, real OpenViking 0.5.3:
  - openviking scope: injected an unrelated prior defect note (F1c7d6ade61), model ignored it;
  - sparklink-eval scope, FactIndex off: 27 topic candidates, all grounded=0, abstain;
  - sparklink-eval scope, targeted 297-fact dense+BM25 FactIndex: 64 candidates, still abstain
    because F068 was labelled negated and F006 answers parameter, not failure_cause.
- The run does prove the execution path (tool failure -> need -> real retrieval -> decision) with
  no new user message and no memory-tool call. It does not prove task improvement.
- Code change: FactIndex facts now carry origin="fact-index"; the synchronous merge reserves a
  25% slot quota for them, so 64 topic facts cannot crowd them out. Unit test added. This is
  necessary but not sufficient; the gate still rejects negated observations.
- Evidence: docs/REAL_EXECUTION_TASK_BENCHMARK.md; runtime audits
  _work/reflex-exec-{bench,spark,spark-fi,spark-cause,spark-quota}/decisions.jsonl.
- Next: build eight execution classes with A/B/C/D/P controls; do not count the current two
  prompts as Task Success.

## D-174. One positive execution-time recall case after port-held grounding (2026-12-03)

- Two narrow changes made the third SparkLink execution turn inject and use a real fact:
  1. FactIndex facts reserve a 25% candidate-slot quota (D-173);
  2. failure_cause grounding accepts a same-entity port-held/occupied observation, and
     inferGapKinds marks port_held/occupied/access-denied facts as failure_cause.
- Session session-eb5bbdc1-0fb2-44e6-a951-c738c24a593e: real pwsh failure, one user message,
  recovery/failure_cause need (focus COM15), F006 ranked 0.798831 with grounded=1, one fact
  injected at seq 22 / 176 tokens, model answer mentions port_held/occupied.
- 9/9 machine checks: tool failed, need is recovery, focus COM15, one fact, F006, one user
  message, persisted append, answer mentions port_held, no memory tool.
- Evidence: docs/evidence/E7-EXECUTION-PORTHELD-20261203.json (2,236 B,
  SHA256 62b2ac4f31767ccc4c9bed61c991051ab7472dfade82a3676e52782a4f72d382);
  report docs/REAL_EXECUTION_TASK_BENCHMARK.md section 3.4.
- Limits: one run, one model, no no-memory arm in this run; the earlier two cases were negative.
  This is an existence proof, not a Task Success rate.

## D-175. Same-prompt A/B separates Reflex from no Reflex on one execution task (2026-12-03)

- A arm (no Reflex) session-e8908085-0d99-4dbe-81d9-e3019ab183d9 answered only
  "访问被拒绝 (Access Denied)".
- B arm (Reflex active, targeted FactIndex) session-58dc96ef-7621-4871-ad93-bb084d6b6eb1
  injected F006 (176 tokens, seq 22) and answered "端口被占用 / access denied".
- Same prompt, model, tool and permission; one run per arm; 8/8 machine checks.
- Evidence: docs/evidence/E7-EXECUTION-AB-20261203.json (1,694 B,
  SHA256 a92290e9a4f0c86bb3c46288d11f356c8dc553603cd3b34e0aca45b0a434fdd2).
- Limits: n=1, no C/D/P arms, not blind, assistant-built failure prompt. This is an
  existence proof of a behavioural difference, not a Task Success rate.


## D-176. Official Auto Recall arm times out on the same execution task (2026-12-03)

- C arm: official @openviking/dsh-memory-plugin 0.5.42, autoRecall=true, autoCapture=false,
  endpoint 127.0.0.1:1934, no Reflex. Two attempts, both killed by the harness timeout (240 s
  and 420 s) after 7 and 6 steps.
- The official recall block (seq 13, 3,396 chars) contains profile and available-memory lists,
  but no COM15, port_held, or access denied.
- The model called mcp__openviking__find/search/grep/read 3-5 times and never produced a final
  answer. A (no memory) answered only "访问被拒绝 (Access Denied)"; B (Reflex + FactIndex)
  injected F006 (176 tokens, seq 22) and answered "端口被占用 / access denied".
- Evidence: docs/evidence/E7-EXECUTION-ABC-20261203.json (2,928 B, SHA256
  b3033b53991259457ee7ebcdfb9694185945ddd2f40c40f9453897d92cc1ceba).
- Limits: one task, one run per arm, C killed by timeout, official plugin quality not judged in
  general. The negative result is about a failure that appears only after the tool runs.


## D-177. A successful tool output can introduce the object that a recall need follows (2026-12-03)

- R13 now takes the gap from the task objective, so "请检查这个端口为什么可能打不开？"
  becomes `failure_cause`, and a generic binding such as `serial_port=COM15` focuses `COM15`
  rather than the slot name.
- `need.successObservationBlocking` (default false) makes a success-binding need blocking, so
  recall runs synchronously before the model request. It was enabled for these two runs.
- S1 session-2fbc54da-7922-446f-9b3d-37e65fb277a6: successful tool output
  `serial_port=COM15`; F006 injected (176 tokens, seq 22); answer "端口被占用".
- S2 session-0f83e7b3-baa6-471e-9e61-89bbd3e28249: the user message contains no COM15; a file
  read returns `serial_port=COM15`; the same F006 is injected; the answer includes
  "设备被占用（其他程序独占）".
- A first attempt crashed with `ReferenceError: isStatusOnlyOutput is not defined`; the missing
  import and an integration regression test were added.
- Evidence: docs/evidence/E7-EXECUTION-SUCCESS-OBJECT-20261203.json (3,709 B, SHA256
  819295ca86cca3f142a3524c3d99abab63ab6fbe14a37f90ea005811850fecdb).
- Limits: two runs, one task each; S2 answer is a generic list that includes the occupied
  condition; not blind and not a Task Success rate.


## D-178. A repeated failure does not create a second injection (2026-12-03)

- Session `session-fc529c2e-bf75-45ef-a681-e2aea704eeac` runs the same failing COM15 command
  twice. The first failure admits R3 (blocking recovery, focus COM15) and injects F006
  (176 tokens, seq 22). The second failure conflicts with the injected fact and is admitted as
  R11 counterevidence; its decision is `need_satisfied_by_existing_context`, and no second
  injection is committed. The ledger has one entry.
- This is a no-duplicate mechanism result, not a better answer: the answer text is
  "访问被拒绝"; the reasoning mentions `port_held('COM15')=True`.
- Evidence: docs/evidence/E7-EXECUTION-REPEAT-20261203.json (1,951 B, SHA256
  4cfa7eec242f25eee41d049c547c95cff5b815266a1d78d8105a280528d2e538).
- Limits: one session/task, 4B model, not blind, not a Task Success rate.


## D-179. A nearby fact is not injected for an unknown port (2026-12-03)

- Negative control for D-177: a successful tool result reports `serial_port=COM99`, then the
  prompt asks why that port may not open. Reflex admits an R13 blocking need with focus `COM99`
  and gap `failure_cause`.
- The 64-fact candidate pool contains F006 (`port_held('COM15')=True`), but both needs abstain
  with `gap_not_covered`. No injection is committed and `injection-ledger.jsonl` is absent.
- The model answers with generic causes and does not claim `port_held('COM99')`. This shows the
  entity/gap gate can reject a nearby fact that the retrieval layer returned; it does not show that
  the model chooses to abstain.
- Evidence: docs/evidence/E7-EXECUTION-UNKNOWN-CONTROL-20261203.json (1,725 B, SHA256
  db082b25e815bf36d051c9c854ceb7fcecb662abefed20ffb1cc647dd3561a77).
- Session: session-32a08e76-996d-44fc-baad-50754d702df4.
- Limits: one session/task, 4B model, not blind, not a Task Success rate.


## D-180. Declarative user knowledge counts as context; exact matches suppress, paraphrases do not (2026-12-03)

- Current user messages were previously dropped wholesale from Context Knowledge Awareness so a
  question could not count as evidence. That also dropped a declarative premise such as
  `已知：COM15 当前被另一个进程独占。`.
- `declarativeUserText` now keeps declarative sentences and removes questions, imperative
  instructions and shell-command segments. `buildContextKnowledge` renders the current user unit
  from that text instead of removing the message.
- Pair values now strip trailing backticks. A fact whose value is wrapped as `COM18=False` with a trailing backtick and context with
  `COM18=False` were falsely marked `conflicted/value_conflict`; they are now `fully_known`.
- Exact arm: session `session-624e0773-5d99-46eb-ae58-79dd08ed1e28`, R3 recovery need rejected
  with `fully_known_context`, no injection, no ledger.
- Paraphrase arm: session `session-2eed0a67-4b89-4d5f-90c2-714ea2c9f304`, `partially_known`,
  `knowledgeGain 0.35`, 211 framed tokens injected. Lexical matching does not recognize
  `被另一个进程独占` as equivalent to `port_held('COM15')=True`.
- Evidence: docs/evidence/E7-KNOWN-CONTEXT-20261203.json (2,509 B, SHA256
  6c9101c47dd54c431ec46f0252904f285a21a25cf3cf43b12c546485d6f383d1).
- Tests: 549 total / 531 pass / 18 skipped; full live 549/549.
- Limits: one run per arm, one task, 4B model, not blind; this is a mechanism pair, not a Task
  Success rate. Semantic equivalence remains an open boundary.


## D-181. The injection is captured in the target model request (2026-12-03)

- A local proxy (`probe/ollama-capture-proxy.mjs`, 127.0.0.1:18110 -> 11434) logs every JSON
  request body from DSH to Ollama. The provider base URL in the patch points at the proxy.
- Session `session-14a7bf10-361f-47fb-8007-634066f5760f`: three requests captured. The post-tool
  request has six messages (system, user task, user runtime context, empty assistant tool call,
  tool result, Reflex block last). The Reflex block contains the F006 statement, the need id, and
  the conditional-validity marker. Ledger: seq 22, 176 estimated tokens, fact `Fe6b4f85b8a`.
- Answer: "COM15 端口被占用". This proves delivery into the target model's message list for one
  run; it does not prove attention or causal use.
- Evidence: docs/evidence/E7-MODEL-REQUEST-CAPTURE-20261203.json (2,142 B, SHA256
  8696cc5f65e140c9fd6811c0a48b881f8e2c3ec4f8c5517628c9049fe4d6917e) and
  docs/evidence/E7-MODEL-REQUEST-CAPTURE-20261203.jsonl (4,304 B, SHA256
  ae6430e0d300e5cd2573c24baf6dbdcd96bea8a463f8bd74a09d521db2351c3e).
- Limits: one task, one run; proxy logs requests but not token use; 176 is an estimate; 4B model;
  not blind; not a Task Success rate.


## D-182. Request-level A/B: only the Reflex block differs (2026-12-03)

- Both arms use `qwen3.5:4b-32k-t0`, the same prompt and the same failing COM15 pwsh command,
  through `probe/ollama-capture-proxy.mjs`.
- A (no Reflex): target request has system, user task, runtime context, empty assistant tool call,
  tool result; answer "访问被拒绝".
- B (Reflex active + targeted FactIndex): same five messages byte-for-byte, plus a sixth user
  message containing the Reflex block (385 chars, F006). Ledger seq 22 / 176 estimated tokens.
  Answer "端口被占用 (port_held='COM15')".
- This is the strongest same-model pair so far: the only request difference is the injected block.
  It remains one run per arm; t0 reduces but does not eliminate sampling variance and no seed is
  set. The B answer may repeat the injected phrase; that is the mechanism, not independent
  reasoning.
- Evidence: docs/evidence/E7-REQUEST-AB-T0-20261203.json (2,343 B, SHA256
  962d43dc3cb803e33105f51151333aee2589b31be45741c17fac61b4d5af0af9), plus the A and B JSONL
  request logs.
- Limits: 4B model, one task, not blind, not a Task Success rate.


## D-183 上下文时长单位等价（2026-12-03）

- **问题**：E4 语义案例把 `timeout 5 分钟` 与候选 `timeout 300 秒` 判为 `conflicted`，因为 pair 值在空格处截断，单位没有进入比较；同 key 同值不同单位无法判为已知。
- **修复**：`core/context/awareness.mjs` 新增 `canonicalQuantity`，把 ms/毫秒/秒/分钟/小时规范化为秒；`pairs` 对纯数字值读取后续单位并拼接；`classify` 增加 `matchedNumbers`，同 key 值相等时把规范化值中的数字计入覆盖，第二条数字冲突仅在没有匹配数字时成立。
- **范围**：只处理时间单位；不是通用单位系统，也仍是词面/键匹配，不是语义 embedding。
- **结果**：20 条语义案例 state 0.70→0.80、decision 0.85→0.95、known suppression 0.70→0.90；unit equivalence 2/2；novel recall 1.00、false suppression 0。剩余一个中文改写 partial、否定状态标签 0/2、outdated 标签 1/2。
- **回归**：E4 80/80、E3 78/78、E5 40/40 不变；标准 557 tests / 539 pass + 18 skipped，full live 557/557。
- **证据**：`eval/results/context-semantic-evaluation.json` SHA256 `7e80acc118d698374726d1fe4fdf6c8054af0e4e194054fd7761aaaf3bdb16b8`；`docs/CONTEXT_AWARENESS_SEMANTIC_EVALUATION.md`；提交 `caf4a74`。
- **限制**：标签是 assistant_curated，非人审；案例为合成，不是真实模型请求上下文；不证明跨语言/广义改写等价。


## D-184 真实决策多臂：A 失败、P 成功，但 P 未超过其他记忆臂（2026-12-03）

- **目的**：把真实决策任务从 A/P 两臂扩到 A/B/C/D/R/P，并修复首轮无效的 T4 grader 与 T10 旧值绑定。
- **T4 grader**：原检查只在审计 JSON 文本里找 `readOnly`，但 client 把 `readOnly:true` 写在 `diag.ok` 文件；改为优先读 `files.success.readOnly`。A 失败（readOnly=false），P 注入 F009 后 `diag --read-only` 成功；B/C/R 也成功，D 因第一次 diag 已写而失败。
- **T10 绑定**：`bindingValues` 原不接受“flash 的 timeout 参数必须为 300 秒”，导致 F014 未 grounded，ranker 选旧值 F013(900)。正则允许实体后跟属性与模态词；F014 成为唯一 grounded 参数事实。A 超时；B/C/D/R/P 均成功。
- **T9**：prompt 直接给出 safe-mode 规则，A/R/P 均成功且 P ledger 0，证明已知规则不被重复注入；这是控制，不是收益。
- **T2/T1**：首跑 P 分别 40,707 ms/176,335 ms 成功，但对齐复跑 P 超时失败（T2）/A/P/R 全超时（T1），不可复现；不得把首跑当稳定收益。
- **对齐 3 任务 T2/T4/T10**：A 0/3；B/C/D/R/P 均 2/3。P 没有超过其他记忆臂。
- **证据**：`eval/results/decision-benchmark-multarm-20261203.json`（suite SHA256 `bb931805…02df`，文件 SHA256 `0b02a7d5…ee8a`）；`docs/evidence/DECISION-MULTIARM-20261203.json`（2,903 B，SHA256 `f8499822…5fd1`）；报告 `docs/REAL_DECISION_TASK_BENCHMARK.md`。
- **限制**：每格一次、4B t0、非盲测；B/C 注入整份 profile；T6 仍无效；T7 仍是负结果。


## D-185 T2 重复三次：P/D 3/3，A/R 0/3；收益是送达而不是 Memory Gain（2026-12-03）

- **目的**：T2 在单次多臂中 P 失败、D 成功，必须判断是模型方差还是稳定差异。用同一 suite revision（`bb931805…02df`）、qwen3.5:4b-32k-t0、300 s 超时、并发 2，A/P 各 3 次，R/D 各 3 次。
- **结果**：A 0/3（全部 300 s 超时）；R 0/3（2 次超时，1 次 113 s 失败）；D 3/3（136/154/159 s）；P 3/3（94/64/54 s）。P 每次只注入 F001 一次；D 每次 4–6 次注入，直到第三次或更后才带回 F001。
- **解释**：T2 的差异来自“首轮 flash 前是否已看到 F001 safe-mode 规则”。P 在 step 2 一次送达；D 通过无差别检索最终也送达；A/R 没有送达。R 虽然 focus=`BX-7 rev 1`、23 候选，但 F001 的 `grounded=0`，在无 decision/gain 的 R 配置下被拒，说明 R 的失败是选择门而不是检索缺失。
- **不能声称**：P 优于 D（同为 3/3）；P 的增益来自 Memory Gain（D 无 gain 也成功）；T2 结果可外推到其他任务。
- **证据**：`eval/results/decision-benchmark-t2-repeats-20261203.json`（A/P，SHA256 见 evidence）、`eval/results/decision-benchmark-t2-rd-repeats-20261203.json`（R/D）、`docs/evidence/DECISION-T2-REPEATS-20261203.json`（3,142 B，SHA256 `385fe29403ff057841b9f670777a5fa899482ffd23edabb8ead7617ec4459b9a`）；报告 §4.0。
- **限制**：并发 2、4B t0、无 seed、单任务；D 无 ledger，注入数来自 `d-arm.jsonl`。

## D-186 显式否定与旧版本标签：conflicted/outdated 语义（2026-12-03）

- **问题**：上下文 "max_concurrent 并不是 2" / "timeout 不等于 300 秒" 被当成 partially_known（只共享数字、无 key-value pair）；"2（旧版本）" 被当成无向 conflicted；"1（已过时）" 因 classifyAssertion 标为 outdated 而被当作非断言证据。
- **修复**（core/context/awareness.mjs）：
  - negatedPair(text,key,value)：同一 key 附近出现 不是/并非/不为/不等于/not/is not 且后接同值（数字取前缀，允许单位）→ conflicted/negated_value_in_context。
  - OLD_LABEL（旧版本/旧版/历史值/历史版本/已过时/过时）区分上下文旧值（context_has_older_value）与事实旧值（fact_is_older_than_context）。
  - outdated 上下文断言仍作为“关于历史值的断言”参与分类，不再直接判 evidence_insufficient。
- **验证**：held-out 6 例先跑旧代码 0/6 state-correct，修复后 6/6；开发 20 例 state 0.80→0.95（仅中文“最多允许 2 个并发请求”仍 partial），decision 0.95，known suppression 0.90；E4 80/80、E3 78/78、E5 40/40 未回归；awareness 24/24。
- **证据**：eval/results/context-semantic-evaluation.json（8,512 B，SHA256 83c1b341…c7c2）、eval/results/context-semantic-holdout.json（2,197 B，SHA256 26165a5b…b27b）；报告 docs/CONTEXT_AWARENESS_SEMANTIC_EVALUATION.md §4.1。
- **限制**：6 例 held-out 只覆盖否定/旧标签；仍是 lexical 规则，不是通用语义模型；assistant_curated，非人审。

## D-187 T4 重复三次：P/R 3/3，D 0/3；差异是行动前送达（2026-12-03）

- **目的**：T4 单次多臂中 P/R/B/C 成功、D 失败，需判断“行动前注入”是否稳定。D/P 各 3 次、R 3 次，同一 suite revision、qwen3.5:4b-32k-t0、300 s、并发 2/1。
- **结果**：D 0/3，全部 `diag_read_only`（81.6/102.4/102.5 s）；P 3/3（90.4/90.7/90.7 s，每次 1 次账本注入）；R 3/3（31.7/42.4/66.1 s，每次 1 次注入）。
- **机制**：P/R 在第一次 `diag` 前注入 F009（187 tokens，seq 13），模型运行 `diag --read-only`；D 在第一次 `diag` 结果之后才注入 F009，模型反而说“普通 diag 是只读的”，没有补 `--read-only`。同样的事实、不同的送达时机。
- **不能声称**：P 优于 R（同为 3/3，R 更快）；T4 收益来自 Memory Gain（R 关闭 gain/context/decision 也成功）；可外推到其他任务。
- **证据**：`eval/results/decision-benchmark-t4-pd-repeats-20261203.json`、`decision-benchmark-t4-r-repeats-20261203.json`、`docs/evidence/DECISION-T4-REPEATS-20261203.json`（2,399 B，SHA256 `9ecae2be49103fb085616c5683e3713fae9abff6ceff9b8c44827c01b7df43b1`）；报告 §4.1。
- **限制**：4B t0、无 seed、单任务；D 无 ledger。


## D-188 注入在 DSH 会话中显示为上下文注入卡片（2026-12-04）

- **问题**：Reflex 的 `user/message` 只带 `source.kind` 与 `plugin`，没有 `form`/`sections`/`summary`。DSH 的会话渲染器（`dsh-client-ui-conversation/lib/client.js` 的 `contextProducer`/`contextForm`）会把任意非 `user` kind 当上下文节点，但没有 form 时只能显示不透明正文；用户要求像 time-context / 官方 OpenViking 一样，在会话中直接看到“上下文注入”和注入内容。
- **决定**：`injection.form` 默认 `"notice"`；格式化时写 `source.form`，并写 `source.summary="本次回忆：N 条必要事实（T tokens）"`。`notice` 卡片在折叠态显示来源与摘要，展开后由 `NoticeBody` 渲染完整块。另支持 `"recall"`（与官方 OpenViking 相同，不透明正文）和 `"snapshot"`（显示 `sections`，但 UI 固定文案“取代先前的快照”对增量回忆不准确，故不作默认）。
- **保留**：`source.kind` 仍为 `plugin:dsh-memory-reflex`、`source.plugin` 仍为 `dsh-memory-reflex`；官方 capture 的 `isSyntheticUserMessage` 仍排除该消息，恢复/账本/自抑制逻辑不变。
- **真机**：headless active、真实 OpenViking 0.5.3、mock LLM；`session-90b7e006-ed79-4882-9b38-07db4d36f12f` seq 25 的 session 事件 `source={kind:"plugin:dsh-memory-reflex", plugin:"dsh-memory-reflex", form:"notice", summary:"本次回忆：1 条必要事实（202 tokens）"}`，content 为完整 `<memory-reflex>` 块；账本 202 tokens、F005、seq 25。
- **测试**：`test/unit/format.test.mjs` 断言 notice 摘要与 snapshot sections；`test/unit/config.test.mjs` 校验 form；`test/contract/official-compat.test.mjs` 仍判为合成消息；`test/integration/app.test.mjs` 断言 pre-step 返回的注入消息带 form/summary。
- **限制**：`summary` 的 token 数是本地估算，不是模型分词；卡片折叠/展开行为由 DSH 客户端决定，未做 GUI 截图回归；不改变召回/选择/注入语义。

## D-189：默认参数指令需要预测性知识需求（2026-12-04）

- **问题**：T7 的指令“运行 device-cli.cmd flash ... 使用默认超时”不是问句，R1/R2/R5 都不触发；模型直接执行，使用默认 900，服务器以 `timeout rejected` 失败。这是“动作前默认参数”知识缺口，不是格式约束。
- **决定**：新增 R14，只匹配 `使用|用|按|采用 + 默认|缺省 + 已知参数词`（超时/timeout、批大小/batch、并发/concurrent、重试/retry、max_tokens）。生成 `knowledge`/`parameter`、blocking need，focus 与 requiredAttribute 为规范化参数名；`defaultParameter` 持久化到 `createNeed`，并只在 `select` 中以该标记跳过词面相关性下限。grounding、实体/属性绑定、适用性、资格、预算仍是硬门；不修改 `minRelevance`/`scoreThreshold`。
- **依据**：`core/need/detector.mjs`、`core/need/model.mjs`、`core/select/necessity.mjs`；单测覆盖 R14 正例、泛化“默认设置”负例、default-parameter need 的低词面相关准入。E1 回归：`eval/results/cognitive-need-strict-r14.json` 为 48/48 正例、100/100 含负例；`eval/results/cognitive-need-holdout-strict-r14.json` 仍只有已知 CH-032 一个 FP，无新增误报。
- **真机**：第一次 T7 rerun（`eval/results/decision-t7-r14.json`）暴露 `createNeed` 未持久化 `defaultParameter`，F014 仍被词面下限拒绝；修复后才出现注入（`decision-t7-r14b.json`）。第二次 step 1 准入 R14 need；F014 排名第一（0.9889，grounded=1，lexical 0.167），注入 seq 13 / 173 estimated tokens，账本 1 条。T7 仍 240 s 超时：rev 1 要求 `--safe-mode`，prompt 与 timeout 事实都未声明该条件；首次 `verification failed` 后模型转向 CLI 语法。
- **结论**：R14 改善“动作前默认参数缺口”的检测/送达，但 **T7 不是 Task Success**。T7 把 timeout 更正与未声明的 safe-mode 前置条件混在一起，作为单因历史更正任务无效；保留为开发负结果，不当作 held-out，也不外推。
- **证据**：`docs/evidence/DECISION-T7-R14-20261204.json`（3,957 B，SHA256 `87aa6041…d492`）；`eval/results/decision-t7-r14b.json`；`docs/REAL_DECISION_TASK_BENCHMARK.md` §4.5；`docs/evaluation-report.md` §2.93。
- **限制**：单次运行、4B t0、无 seed、开发套件；注入不证明模型使用了 F014；没有请求级捕获。若后续要验收历史更正，必须拆出一个只要求 timeout、或明确写出 safe-mode 的新冻结任务。

## D-190：T11 timeout-only 诊断证明 R14 送达能改变动作（2026-12-04）

- **目的**：T7 同时要求 timeout 更正和未声明的 `--safe-mode`，不能判断 R14 注入本身是否改变动作。T11 复制 T7 但设 `env.requireSafeMode=false`，只保留 900→300 的 timeout 约束；这是诊断任务，不是冻结套件、不是 held-out。
- **实现**：`eval/run-decision-benchmark.mjs` 支持 `DECISION_SUITE` 指向诊断套件；`eval/decision-suite/diagnostics/t7-timeout-only.json` 新增 T11；`eval/decision-suite/diagnostics/README.md` 写明非官方套件。
- **A（无 Reflex）**：3 次全部 180 s 超时、ledger 0；首条命令 `.\\device-cli.cmd flash` 返回 `timeout rejected [exit code: 1]`，之后只尝试 `--force/--fast/--safe`，从未尝试 `--timeout 300`。
- **P（完整 Reflex）**：单次 40,146 ms + 三次重复 120,977/90,147/55,284 ms，**4/4 成功**，每次 ledger 1、`flash.ok timeout=300 safeMode=false`。单次审计：R14 need focus timeout，F014 排名第一（0.9889，grounded=1），注入 seq 13 / 173 tokens；模型 reasoning 明写“根据记忆中的知识，timeout 参数必须为 300 秒”，工具调用 `flash --timeout 300`。
- **D（无差别检索）**：3/3 成功，90,761–105,877 ms，每次 2 次注入；第一次注入在失败 flash 之后，仍包含 F014。**R（减少选择机制）**：2/3 成功，每次 1 次 F014 注入；一次 180 s 超时，该次也已注入 F014。
- **结论**：A 从未发现 300；P/R 在首次 flash 前注入；D 在首次失败后注入也能恢复。T11 证明记忆送达能修复 timeout 选择，**不证明行动前送达是必要条件**，也不证明 P 优于 D、Task Success 泛化、held-out 或 Memory Gain 归因。
- **证据**：`docs/evidence/DECISION-T11-TIMEOUT-ONLY-20261204.json`（7,891 B，SHA256 `8b4200e9…5b84`）；`eval/results/decision-t11-timeout-only-{a,p,p-repeats,a-repeats,dr-repeats}.json`；报告 §4.6；evaluation §2.94。
- **限制**：A 超时是 180 s 预算失败，不是证明任务不可解；P 是 4B t0、无 seed、单任务、非盲测；推理引用注入事实仍不是盲因果归因。

## D-191：T11 官方 B/C 臂只能证明召回送达，不能排名（2026-12-04）

- **目的**：补齐 T11 的官方 Auto Recall 对照。B 仅官方插件，C 为官方插件加“每次工具后无差别检索”。官方插件为 0.5.42，端点 18097 本地 stub，返回 23 条 decision-ops 事实（含 F013/F014），不是生产 OpenViking。
- **B**：180 s 单元达到 `flash.ok timeout=300 safeMode=false`，但 harness 在 180,056 ms 杀进程（动作已完成，进程未退出）；240 s 单元 102,101 ms 干净成功。reasoning 引用 profile F013/F014，并执行 `flash --timeout 300`。ledger 0。
- **C**：180 s 与 240 s 均超时，未执行 flash；reasoning 同样看到 F014，但任务目录没有 firmware `.bin` 文件，模型拒绝继续并反复搜索。ledger 0。
- **结论**：官方召回确实把 900→300 更正送达两臂。B 在更长预算下成功，C 的失败是任务缺 firmware 与谨慎行为，不是召回缺失。T11 不证明 Reflex 优于官方召回，也不证明 Reflex 必要；只能说明同一任务的完成受执行路径、谨慎程度与预算影响。
- **证据**：`docs/evidence/DECISION-T11-BC-20261204.json`（4,792 B，SHA256 `a4791d74…e176`）；`eval/results/decision-t11-timeout-only-bc.json`、`-b-240s.json`、`-c-240s.json`；报告 §4.6.1；evaluation §2.95；验收状态 §12。
- **限制**：每格 1 次（B 另有 240 s 一次）；T11 是诊断任务；任务目录无 firmware 文件；4B t0、无 seed、非盲测；stub 非生产；C 的失败不能归因于官方插件质量。

## D-192：请求级 UOTR 必须用全部 admitted need 做分母（2026-12-04）

- **问题**：旧报告 12/12 的分母是 injection；它只说明已注入的块有用且按时，不能说明所有认知需求都得到了必要知识。m42356 明确要求分母为全部真实外部知识需求。
- **实现**：`eval/need-level-uotr.mjs` 读取选定的 T2/T4/T11 结果与审计目录；对每个 `need_admitted` 找首次包含该 need 的 `pre_step_decision`，检查期望事实是否在候选池、是否被选中、账本是否在下一次 `assistant_usage` 前落盘。期望事实冻结在 `eval/decision-suite/expected-facts.json`（T2 F001/F1ca826991e、T4 F009/F3e4f5c3526、T11 F014/F82942dce8a）。
- **结果**：29 个 admitted need；候选按时 20（0.6897）；useful 且按时 **15（0.5172）**。P 9/9；R 6/20。差距主要是 R 额外产生的 recovery/knowledge need 没有选中期望事实。
- **解释**：这是送达代理，不证明模型阅读或使用；只覆盖 T2/T4/T11，不含 4 条 held-out 配置任务；12/12 仅保留为 injection 分母上界。不得再用 12/12 描述整体按时召回。
- **证据**：`eval/results/need-level-uotr.json`（16,014 B，SHA256 `7cc9ee85…d6cb`）；`eval/decision-suite/expected-facts.json`；报告 `docs/REQUEST_LEVEL_USEFUL_OTR.md` §4.1；evaluation §2.96。

## D-193：T11 请求捕获把 UOTR 从账本代理推进到目标请求（2026-12-04）

- **实现**：`eval/run-decision-benchmark.mjs` 新增 `DECISION_LLM_BASE_URL` 覆盖，使 DSH 的 OpenAI-compatible provider 可指向 `probe/ollama-capture-proxy.mjs`；代理原样转发并记录 messages，不改写请求。
- **真机**：T11 P，`session-997e3ef3-503e-4b8a-8fb4-255e8f0b7cca`，46,636 ms，1 次注入，`flash.ok timeout=300 safeMode=false`。账本 `20:48:33.640Z`，首次模型请求 `20:48:33.699Z`（+59 ms）；请求四条消息，只有最后一条 Reflex 块含 F014；模型随后执行 `flash --timeout 300`。
- **结论**：期望事实在首次工具行动前的目标请求中，不再只是账本代理。仍不证明模型注意力或因果使用；单次、4B t0、stub 后端、无 seed。
- **证据**：`docs/evidence/T11-REQUEST-CAPTURE-20261204.json`（2,755 B，SHA256 `c4e995c8…af21d`）；`eval/results/decision-t11-request-capture.json`；报告 `docs/REQUEST_LEVEL_USEFUL_OTR.md` §3.1；evaluation §2.97。

## D-194：T4 请求级时序证明行动前送达与行动后送达的差异（2026-12-04）

- **目的**：T4 重复实验显示 P 3/3 成功、D 0/3 失败，但此前只有审计级“注入发生在第几步”的证据。本轮用同一任务、同一模型、同一捕获代理，比较首个模型请求是否含 F009。
- **P**：runId `2026-12-03T20-59-34-906Z`；26,363 ms；`diag.ok deep=false readOnly=true wrote=false`，账本 1 条。首个请求 `20:59:36.910Z`，四条消息（system/user/runtime context/Reflex 块），F009 只在最后一条；模型先执行 `diag --read-only`。
- **D**：runId `2026-12-03T21-02-22-135Z`；30,664 ms；`diag.ok deep=false readOnly=false wrote=false`，`missing=[diag_read_only]`，无 Reflex 账本。首个请求 `21:02:24.051Z` 只有三条消息且不含 F009；模型执行普通 `diag`。F009 只在 diag 结果之后的第二个请求（`21:02:40.425Z`）以 `<indiscriminate-decision-recall>` 出现，此时首次行动已完成。
- **结论**：P 与 D 的差异是“行动前 vs 行动后”送达，不是 D 未检索到；D 的失败是未满足 `readOnly:true`，不是文件被改。该对照不隔离 Memory Gain（R 也 3/3），也不是盲因果或 Task Success 泛化。
- **证据**：`docs/evidence/T4-PREACTION-REQUEST-CAPTURE-20261204.json`（3,810 B，SHA256 `2f4641e17c2f7bf4d28ba8680c1edffdd8b4e1ad535578fb067ab2e0fd13fc5d`）；`eval/results/decision-t4-capture-p.json`、`decision-t4-capture-d.json`；captures `_work/t4-capture/{p,d}/requests.jsonl`；报告 `docs/REAL_DECISION_TASK_BENCHMARK.md` §4.1、`docs/REQUEST_LEVEL_USEFUL_OTR.md` §3.2；evaluation §2.98。
- **限制**：每臂 1 次；4B t0、无 seed；D 不是完整 Reflex 且无账本；捕获只证明消息在请求里，不证明注意力或因果使用。

## D-195：已给规则与输出格式指令不应建立知识需求（2026-12-04）

- **问题**：T9 prompt 明确“已知：BX-7 rev 1 ... 必须使用 --safe-mode”，T8 是复制文件并“不要添加其他内容”。P 在两题各建立 1 条 `constraint/condition` need、召回 23 条候选后 `gap_not_covered` 弃权；ledger 为 0 但这是误报后的空转，不是 Context Awareness 抑制。
- **修改**：`core/need/detector.mjs` 的 CONSTRAINT 负向前瞻加入 `添加`，使 `不要添加…` 归为输出格式；新增 `stripKnownClauses`，只剥离 `已知：` 起始到句末的子句，R2 在该文本上匹配，后面的问句/动作仍走 R1/R14。
- **结果**：修复后 T9/T8 的 P 均 admitted 0、无注入、无账本，任务仍成功（32,056 ms / 26,771 ms）。A 也成功，所以这是特异性控制，不是 Task Success 收益。
- **回归**：detector 27/27；E1 合成 100/100；全量标准 574（556 pass + 18 skipped，`docs/evidence/tests-full-20261204j.txt`）；full live 574/574（`docs/evidence/tests-full-20261204k.txt`）。
- **证据**：`docs/evidence/DECISION-T9-T8-20261204.json`（3,166 B，SHA256 `fbbe8a64e499d3177ccc4839aaf67e588efc812477d7a2b640db96cf7264a750`）；`eval/results/decision-t9-t8-ap-20261204.json`、`decision-t9-t8-p-fix-20261204.json`；报告 §4.3/§4.7；evaluation §2.99。
- **限制**：每臂每题 1 次；4B t0、无 seed；只测显式 `已知：`，不测语义等价或部分已知；lp 改的是检测层，不是 Context Awareness 分类器。

## D-196：Shadow 窗口绑定运行时指纹（2026-12-04）

- **问题**：release-check 只检查 `observationDays>=14`，不检查窗口属于哪个构建；旧窗口 `0a97b3c` 在 HEAD 已前进后仍可通过天数门禁。Git HEAD 也不能当运行时身份，因为 docs/tests 提交会移动 HEAD 却不改变插件行为。
- **实现**：新增 `core/runtime/build.mjs`，对 `index.mjs`、`package.json`、`core/**/*.mjs` 计算 `sha256:` 指纹；`MemoryReflexApp` 把它写入每条 `agent_created.build`。`tools/shadow-window.mjs` 收集窗口内的 build，只有唯一指纹时输出 `runtimeFingerprint`；多个构建则输出 null 与 `runtimeFingerprints`。`release-check` 要求窗口指纹等于当前 `runtimeBuild().fingerprint`。
- **当前状态**：旧窗口 0.19 天、`0a97b3c`、无指纹，门禁 detail 为 `fingerprint=missing current=sha256:2b6485…`；这是诚实 block。桌面仍加载旧代码，按 `docs/SHADOW_UPDATE_PLAN.md` 重启后才开始有效 14 天。
- **窗口规则**：docs/tests/evidence 改动不重置；任何 `core/**/*.mjs`、`index.mjs`、`package.json` 改动都会重置，必须重启并重新计时。14 天仍只是最短时间，不替代 100 条 human_review 与 coverage 复核。
- **测试**：`test/unit/build.test.mjs`（指纹稳定、docs 不改指纹、runtime 改动改指纹）、`test/unit/shadow-window.test.mjs`（单一/多构建、since 排除旧构建）、`test/unit/release.test.mjs`（14 天但指纹不符/缺失仍 block）。全量 574（556 pass + 18 skipped），full live 574/574。
- **证据**：`docs/SHADOW_UPDATE_PLAN.md`；`eval/review/shadow-window.json`；`docs/evidence/release-check.json`；测试 `docs/evidence/tests-full-20261204j.txt`、`k.txt`；提交 `00e99fe`。
- **限制**：重启未授权、未执行；指纹只覆盖插件运行时代码，不覆盖 DSH/Node/OpenViking/官方插件版本；窗口内若只替换依赖，fingerprint 不变。

## D-197：T5 对照复跑与 gap 映射缺口（2026-12-04）

- **目的**：确认 2026-12-03 的 T5（avoid_failed_path）A/P 双成功不是偶然。
- **结果**：A 103,760 ms、P 116,129 ms，均 `erase.ok safe:true`，均无 `bricked`；P 注入 0、账本 0。P 在 info 后建立 R13 `knowledge/step` need（focus `BX-7 rev 1`），23 条 FactIndex 候选包含 F010，但 F010 的 gap 是 `procedure`，被 `gap_not_covered` 拒绝。
- **解释**：两臂都先执行裸 `erase`，服务端错误直接提示 `specify --fast or --safe`；随后都选 `--safe`。这是模型常识，不是记忆收益。T5 不是记忆判别任务。
- **不修**：不为 T5 把 R13 的 `step` 改成 `procedure`，也不为 F010 加特判；这是通用 gap 映射问题，需要独立回归集再评估。
- **证据**：`docs/evidence/DECISION-T5-AP-20261204.json`（1,390 B，SHA256 `01f141a23fc6484526c0e6d515d02f21f75d8eb95c1b5b03a3d2bc37c3fb0729`）；结果 `eval/results/decision-t5-ap-20261204.json`；报告 §4.7；evaluation §2.101。
- **限制**：A/P 各 1 次；4B t0；合成 CLI；错误文本本身提供了 `--safe` 提示。

## D-198：日期条件不能被“同版今年份”当成完整已知（2026-12-04）

- **问题**：T3 的 P 把 F002（`2026-11-25 之后出厂的 BX-7 rev 2 ... 不需要 --safe-mode`）判为 `fully_known`，只因为信息观察 `device_id=BX-7 rev=2 built=2026-11-28` 共享年份与 rev。事实的规则与日期阈值都不可见；P 仍通过是因为 rev 2 裸 `flash` 本来就合法。
- **根因**：`extractNumbers` 不把 `2026-11-25` 的月/日当数字（连字符前缀被负向前瞻排除），所以事实数字只有 2026 与 2；上下文数字同样只有 2026 与 2，`missingNumbers` 为空，`fullCoverage` 误判为真。
- **修复**：`core/context/awareness.mjs` 新增 `datesOf()` 与 `missingDates`；事实含日期而可见上下文不含同一日期时，`assertion` 必须为 false，状态降为 `partially_known`，增量 0.35。只影响“完整已知”判定，不改冲突/过期/未知分支。
- **验证**：T3 P 从 `fully_known` 抑制变为 `partially_known`，注入 F002 229 tokens、seq 22，块内写明“rev 2 不需要 --safe-mode”；A 也通过，所以这只是消除错误抑制，不是任务收益。E4 80/80 不变；awareness 25/25；全量标准 575（557 pass + 18 skipped），full live 575/575。运行时代码因此变化，当前指纹更新为 `sha256:9b86abfff4a6ea83315c0c2d11745baf3c3322d81ed3fcc8af55f3b99f3a1cbc`；重启后的 Shadow 窗口必须以此为新起点。
- **证据**：`docs/evidence/DECISION-T3-DATE-GUARD-20261204.json`（1,527 B，SHA256 `1d89707b8e2b562156c053d37a31d9749e370c4c1f0d125850aea445f9d07922`）；结果 `eval/results/decision-t3-p-datefix-20261204.json`；报告 §4.7；evaluation §2.102。
- **限制**：日期覆盖是保守规则，不判断“2026-11-28 是否满足 2026-11-25 之后”的语义；它只避免把不同日期当成完整已知。A 也通过，T3 不是干净 A/B。

## D-199：修订限定的焦点可匹配未限定版本的通用规则（2026-12-04）

- **问题**：T5 的 R13 need focus 是 `BX-7 rev 1`，F010 只写 `在 BX-7 上执行 erase --fast ... 必须使用 erase --safe`。旧 `entityIn` 要求完整字符串命中，通用规则因此被判 `entity_mismatch`，P 无法在动作前召回安全规则。
- **修复**：`core/select/grounding.mjs` 新增 `entityMatches`：完整实体命中优先；否则把 `X rev N` / `X revision N` 拆成基础实体与修订号，基础实体命中且事实没有命名其它修订时视为匹配；事实命名了不同修订则拒绝。用于 `assessGrounding` 与 `stepSupport` 的实体检查。
- **不是 gap 特判**：没有把 `procedure` 映射成 `step`，也没有为 F010 加样本规则；D-197 关于不按 T5 改 gap 映射的结论仍成立。
- **验证**：grounding 48/48；新增两条测试（基础设备规则接受、其它修订拒绝）。T5 P 重跑 43,721 ms，注入 F010 `F6ab4b7198a` 187 tokens、seq 22、账本 1；模型直接执行 `erase --safe` 并在 reasoning 引用记忆。A 仍先执行裸 `erase`，被服务端拒绝后重试；两臂最终都安全，因此这是避免一次失败命令与 60 s，不是更高最终成功率。
- **回归**：E3 78/78、E5 40/40、E4 80/80 不变；标准 577（559 pass + 18 skipped）、full live 577/577。
- **证据**：`docs/evidence/DECISION-T5-REVISION-MATCH-20261204.json`（3,086 B，SHA256 `315d20a0577bd7134e97807f388a47783a102eb5dcff68f73e4960bc1e14653e`）；结果 `eval/results/decision-t5-p-revision-20261204.json`（3,378 B，SHA256 `6f84187b5262f735e0af5e5dbec72e1d816d1f2f537d9826cc23fafe72681b98`）；审计 `_work/decision-runs/2026-12-03T23-04-44-935Z/audit/T5-P/`。
- **限制**：单次 post-fix 运行，非 held-out、非盲测；4B t0；T5 是开发任务，规则由该失败观察引入；A 通过服务端错误也能完成。

## D-200：T5 三次重复确认“少一次失败命令”而非更高成功率（2026-12-04）

- **目的**：D-199 只有一次 post-fix 运行，无法判断直接 `erase --safe` 是稳定行为还是采样偶然。
- **结果**：A 3/3 均先执行裸 `erase`（服务端拒绝 `specify --fast or --safe`），再执行 `erase --safe`；P 3/3 均未执行裸 `erase`，每次注入 F010（187 tokens、账本 1），直接执行 `erase --safe`。六次最终都 `erase.ok safe:true`。P 三次耗时 43.7 / 86.3 / 95.2 s；A 三次耗时未由被杀掉的 runner 持久化，只有此前单次 103.8 s。
- **解释**：差异是稳定的“避免一次失败命令”，不是 A/P 最终成功率差异，也不是 held-out 泛化。
- **证据**：`docs/evidence/DECISION-T5-REPEATS-20261204.json`（SHA256 `fd5821966ad565e73d95c3bd180c6a56e2155708a991d459dcf128a0e27d1508`）；A 审计 `_work/decision-runs/2026-12-03T23-35-43-220Z/T5-A{,-r2,-r3}/audit.log`；P 账本 `_work/decision-runs/2026-12-03T23-04-44-935Z/audit/T5-P` 与 `2026-12-03T23-42-34-952Z/audit/T5-P{,-r2}`；P 结果 `eval/results/decision-t5-p-revision-20261204.json`、`decision-t5-p-repeats2-20261204.json`。
- **限制**：开发任务；每臂 3 次，非 held-out、非盲测、无固定 seed；A 重复耗时缺失；4B t0；六次都成功，因此不是 Task Success 率。


## D-201：step grounding 要求操作语义，拒绝设计原则与变更日志（2026-12-04）

- **问题**：T5 修复后重跑 coverage 对照，REV-001“Agent 的操作步骤是什么？”选中 `Fdd314482de`（“检索可以积极，但注入必须克制……Agent 执行期间……”），REV-008“Memory 的操作步骤是什么？”选中 `F5fbd002ff0`（“`tools/stack-status.mjs` 新增 `--memory-stack-root……`”）；两者都不是操作步骤，导致 inferred 12 次注入、strict 10 次、2 处分歧。
- **根因**：`stepSupport` 的 fallback 只要求 `answersGap` 含 procedure 且文本含 `--flag|必须|应当|需要|不要` 就接受。设计原则里的“执行期间……必须”和变更日志里的新 flag 都满足该条件。
- **修复**：`core/select/grounding.mjs` 增加 `OPERATIONAL`，fallback 要求同时命中操作语义（`命令|执行(?!期间)|运行|调用|使用 --|操作步骤|步骤|流程|先…再|第N步`）与原来的命令/模态词；`SEQ` 分支不变。新增两条单测：设计原则、变更日志均不得回答 step 问题。
- **验证**：grounding 50/50；E3 78/78、E5 40/40；T5 P 33,258 ms、`erase.ok safe:true`、账本 1；coverage 重跑前 12 inferred/10 strict/2 分歧，修复后 10/10/0。修复后 T5 结果 `eval/results/decision-t5-stepguard-20261204.json`（SHA256 `5a861daa5cb5d5f0f5acaf49182268e4622dbe877e46ce7645921d45cba77a42`）。
- **证据**：`eval/results/coverage-stepguard-20261204.json`（3,109 B，SHA256 `1ca91f496f3a46e8d05b7b6bf0160d8005d6a26d7cdba702364a8a7effa16ac5`），记录两行 before/after 与拒绝原因；`docs/evidence/tests-full-20261204p.txt`（43,478 B，SHA256 `95e50d5d60f6a68435733b3d580811a5a3c4c1a48a9755870698cbf4fe239543`，标准 579/561+18）、`tests-full-20261204q.txt`（43,380 B，SHA256 `d7555a94eafa5002869436a5119b6259d2bd4cfe50773033b1a993c8f782e26d`，full live 579/579）。
- **限制**：coverage 使用实时生产 topics，不是冻结快照，旧 40 条人审包未重建；10/10/0 只说明这两条假注入被拒，不是 Task Success 或人审质量；规则由这两条观察引入，属于开发回归。

## D-202：coverage 复核绑定知识快照与原始文件哈希（2026-12-04）

- **问题**：coverage 复核门只看 `status=reviewed`，而 `eval/results/coverage-comparison-raw.json` 没有文件哈希或知识快照指纹。生产 topics 在 11-30 后继续增长，同一 100 题重跑从 14 次注入变成 10 次；旧 40 条人审包会静默指向另一份知识。另有两个逻辑缺陷：分歧数 1–9 时仍要求 10 条已复核分歧，永远无法满足；`disagreementsReviewed` 没有上限保护。
- **修复**：新增 `eval/lib/corpus-digest.mjs` 的 `corpusFingerprint(rows)`，只对 `sourceUri + revision` 去重、排序后取 sha1，候选顺序和耗时不影响结果。`eval/compare-coverage.mjs` 把 `retrieval.corpus` 写进 raw，并把 `rawSha256`、`corpusDigest` 写进 gate；`build-coverage-review.mjs` 把 `corpusDigest` 复制到 sample/template；`score-coverage-review.mjs` 在 sample 与 raw 的 digest 都存在且不等时标 `stale-review`/`pending-review`，分歧门槛改为 `min(10, disagreements)`。
- **验证**：3 任务 smoke 运行 `coverage-smoke` 得到 3 topics，`gate.rawSha256` 与实际文件 sha256 完全一致，`gate.corpusDigest` 与 raw `retrieval.corpus.digest` 一致；随后删除 smoke 输出并恢复 review 文件。`test/unit/corpus-digest.test.mjs` 3/3（顺序/重复、revision 变化、缺 sourceUri）；`test/unit/coverage-review.test.mjs` 9/9（新增 2 条：少于 10 个分歧需全部复核、不同 corpus digest 判 stale）。
- **证据**：`docs/evidence/tests-full-20261204r.txt`（43,789 B，SHA256 `ef2c6c45ec755c1d57fe7b8225b608ca0839df2968df33597d0f90b006f75ff0`，标准 584/566+18）、`tests-full-20261204s.txt`（43,692 B，SHA256 `20c2ed096bd2faa3e0d405294977a8008cf10b768d9ac6e071fecc452ed7b2d8`，full live 584/584）。

## D-203：注入前解析 FactIndex 选中事实的 KSC 生命周期（2026-12-04）

- **问题**：resolveTopicSuccessors 只覆盖进入候选池的 Topic 事实；FactIndex 是实验派生索引，事实行没有 KSC lifecycle，选择器只能按文本判断。一个已过时/已取代的 FactIndex 事实仍可能在 final revalidation 前被选中并占用注入预算。
- **修复**：新增 core/select/qualify.mjs 的 qualifySelectedFacts。它在 select 之后、revalidateGroups 之前，仅对没有 ksc、不是 fact-api 来源、且有 sourceUri+nativeId 的选中事实调用一次 FactApiClient.resolve：stale/ineligible/有 successor 的整组丢弃并写 selected_facts_qualified；current 则把 ksc/lifecycleStatus/lifecycleBasis/eligibilityStatus/riskOverlay/factUid 附着到事实，交给原有 revalidation；解析失败保留事实，由原有 validity 门决定。它从不替换为后继，不绕过 scope，不新增候选。
- **验证**：test/unit/qualify.test.mjs 5/5；test/integration/app.test.mjs 新增 selected stale FactIndex row 用例，52/52；全量标准 590 tests / 572 pass / 18 skipped（docs/evidence/tests-full-20261204t.txt，44,210 B，SHA256 D1443B57FCFAF7663DAAB300E61E8F0FF762BD6E0D956ACDD1D77B3CFDDF8903），full live 590/590（tests-full-20261204u.txt，44,138 B，SHA256 779DA2948A4BE1A2591359D19B10C61BEEB30233027910C584512D96D805A8AE）。
- **隔离真机**：mock LLM + 真实 pwsh 两步会话 `session-1c430081-5f79-46d8-ad09-902879cb0ffd`。FactIndex 只含旧 `timeout=900`（F9900000001）；Fact API v2（P036 fixture，generation `gen-0273581a2da4ac940277ab03`）搜索返回旧 `asrt-1dd8b2cc55008fad08ca`（superseded/ineligible）与当前 `asrt-ae7693939f9fa04dead1`（unknown/conditional）。step 2 `knowledge_validity` 丢弃旧 API 行，`selected_facts_qualified` 丢弃 FactIndex F990，decision=abstain、groups=[]、selectedOrigins={}，无注入。5/5 检查。证据 `docs/evidence/D203-SELECTED-FACT-QUALIFICATION-20261204.json`（3,294 B，SHA256 `a0f071dff20fae563145127bca36086f7f87c087346a2466927a749495cedb75`）与 decisions 轨迹（13,361 B，SHA256 `80350D90605184CD784FB220A1599BFF7E0E5B12A4AA594E7FFD1C2D13363FBE`）。
- **限制**：mock LLM、单一 fixture、两步工具调用，不是真实模型或 Task Success；当前 beta 断言在候选池中但选择器最终弃权，所以只证明 stale 行被丢弃，不证明后继替换；解析超时或失败时保留事实，依赖原有 validity 门；只解析选中事实，不改变候选池排序。

## D-204：丢弃 stale 选中事实后重跑一次选择，注入 current 兄弟（2026-12-04）

- **问题**：D-203 在 select 之后才解析 candidate lifecycle。如果 stale FactIndex 行先被选中，整组被丢弃后不会重新选择；同一候选池里的 current 后继即使可用，也被静默忽略。首次隔离真机 `session-1c430081` 就是该结果：stale 被丢弃，但 current `asrt-ae7693939f9fa04dead1` 未注入，回合 abstain。
- **修复**：`core/runtime/app.mjs` 把 select 包成 `runSelection()`。首次 `qualifySelectedFacts` 若有 dropped：先把 dropped factId 从 `view.candidates` 的对应 need 中移除，重跑一次 select，再对第二次选择执行 qualification。重跑写 `selection_retried`，首次丢弃也写 `selected_facts_qualified(retried:true)`。只重跑一次，避免循环；第二次仍 stale 则弃权。
- **测试**：`test/integration/app.test.mjs` 新增“dropping a stale selected fact retries selection with a current sibling”：stale 先选、current 后选，重跑后注入 current 的 300。另新增“retry keeps another need's group when one selected fact is stale”：两个 need，一个 stale、一个 current；首次 qualification 的 `remainingGroups` 必须为 1（不是硬编码 0），重跑后两个 need 都保留，注入块含 300 与 max_concurrent、不含 900。再新增“a second stale selection still abstains after the single retry”：两个 stale 事实，第一次丢弃后重跑仍选中 stale，第二次 qualification 后 `remainingGroups=0`、弃权、只重跑一次，防止把第二次 stale 当成仍可注入。app 55/55；标准 593 tests / 575 pass / 18 skipped（`docs/evidence/tests-full-20261204z.txt`，44,500 B，SHA256 `743BA41F59788ECA5EEA810CAF8565BF8725BA6AC7C7BD947F02CD6BFC78EEC8`）；full live 593/593（`tests-full-20261204aa.txt`，44,382 B，SHA256 `0B880D37615EDFD10764BB30E6528E5B3C7AAF5F46D0563DD9A11314412F31ED`）。
- **隔离真机**：`session-1832633d-1424-42a8-86f3-1886a17aa796`，同一 P036 fixture。step 2 先 `selected_facts_qualified` 丢弃 F9900000001，`selection_retried` remainingGroups=1；第二次选择 `asrt-ae7693939f9fa04dead1`，decision=inject，txn `txn-0e3a76a7-53c4-4704-9d3d-b6366ddb40bf`，seq 22，161 tokens；注入块 336 字符，含 300、不含 900，带 KSC 条件化 marker。6/6 检查。证据 `docs/evidence/D204-SELECTION-RETRY-20261204.json`（3,951 B，SHA256 `72635f4b9e2fcf5d8d8e7fa15653fe89c231d2890b323a0a1f764dff471d30ed`）、ledger `D204-SELECTION-RETRY-ledger.jsonl`（1,039 B，SHA256 `8BC08756B7D73022D00B2E9A8B5C851838366CA7E55EBDF96FAD4A84ABCF094A`）。
- **限制**：mock LLM、单一 fixture、单次运行，不是真实模型或 Task Success；current 断言是 conditional，块内明确要求核验；只重跑一次；未覆盖第二次仍 stale 的路径与多 need 同时 stale 的预算交互；解析失败仍保留事实给原 validity 门。


- **限制**：本轮没有重建 40 条人审包，`coverage-quality` 仍为 pending；旧 sample 没有 `corpusDigest`，按 legacy 处理，不会被误判 stale，但也不会自动获得快照保证；生产 topics 仍非冻结，下一次复核必须重新生成 raw/sample 并让 reviewer 对新 digest 作答。

## D-205：官方 Auto Recall 的 B/C 臂在 T2/T4 的实测（2026-12-04）

- **目的**：补齐 m42356 要求的 B（官方 Auto Recall）和 C（官方 Auto Recall + 每次工具后无差别检索）臂；此前只有 T11 的 B/C 单元格，T2/T4 的 B/C 缺失。
- **方法**：@openviking/dsh-memory-plugin@0.5.42 指向本地 stub 127.0.0.1:18097；stub 用 probe/ov-stub.mjs 和 OV_STUB_ABSTRACT_FILE=eval/decision-suite/combined-abstract.md 返回 23 条 decision-ops 事实的完整 abstract。每个会话都在 seq 13 收到 plugin:openviking-memory 的 form=instructions 消息，1,674 字符，包含 F001 和 F009；这不是任务定向召回。模型、任务目录、工具和权限与 A/D/R/P 相同。
- **结果**：B T2 2 次，1 次成功（约 138 s，info → flash --safe-mode，timeout 300），1 次 240 s 超时（info → flash --help，verification failed）；C T2 1 次，240 s 超时（只有 info），另一次 C T2 尝试没有产生 session/audit，不计入。B T4 2/2 成功（约 25 s、54.9 s，diag --read-only / diag --deep --read-only）；C T4 1/1 成功（80.7 s，两次 diag --deep --read-only）。所有官方臂 ledger 0，因为不使用 Reflex。
- **解释**：官方 Auto Recall 确实把 F001/F009 送达并改变了行为；T4 稳定只读，T2 不稳定：同一 23 条块在两次 B 运行中都可见，一次选 --safe-mode，另一次试 --help 并耗尽 240 s。因此“块存在”不等于“可靠召回”，也不证明官方臂优于 Reflex。第一次 runner 批次未写 summary；T2-B 成功和第一次 T4-B 从存活 run 目录与解码会话重建。
- **证据**：docs/evidence/DECISION-T2-T4-BC-20261204.json（7,366 B，SHA256 d05496e42d75943ff26955ff5b20a89b42fdea30f3625d4fd0302426c2213ae6）；第二次批次结果 eval/results/decision-benchmark-t2t4-bc2-20261204.json（16,747 B，SHA256 d647a7d34ada06a9a869f1cb8479fef6472a53f8450d0a830135001b2ba3654f）。
- **限制**：whole-profile 召回，不是 targeted recall；T2 每臂 1–2 次，无固定 seed、非盲测；C 含 eval-only post-tool probe；4B qwen3.5:4b-32k-t0；不等于 Task Success 率或生产质量。

## D-206：yes/no 数值提案要求 deontic 极性（2026-12-04）

- **问题**：yes/no 问句“X 应该设为 7 吗？”的候选池里，若同时有“X 不应设为 7；当前值为 2”“X 可以设为 7”“X 当前值为 7”，旧 `parameterSupport` 只检查实体和数值绑定，三条都能过 grounding；价值/租金排序会偏向更短的当前值事实，导致“当前值”冒充“是否应采纳提案”的答案。E3 item 池没有这个陷阱，所以 78/78 不能覆盖它。
- **先冻结数据**：新增 `eval/yesno-proposal-cases.json`（16 条，8 否定 + 8 肯定；owner/attribute 与 E3 B-055..B-060 不重叠；每条 A=deontic 答案、B=`可以设为`许可、C=当前值等于提案值；写入时间 2026-12-04T03:20:00Z，SHA256 `41564C61714CF267B3B5804518DF38E7C5F405BCD49BC49C8676A49D1097587E`）。规则实现前先跑基线，不先改代码。
- **规则**：仅当问句是 yes/no 且 `proposalValue` 能抽出数值提案时，候选子句必须在提案值前 28/后 18 字符内出现 deontic 标记（`不应/不得/不要/不能/禁止/避免/务必/应/应当/应该/必须/需要/建议` 或英文 `should/must/recommend`）；`可以` 是许可，不是 deontic；纯当前值、纯观察被拒。无提案的 yes/no 问句与所有非 yes/no 问句走原逻辑；不按 case ID 特判。
- **结果**：基线 `eval/results/yesno-proposal-baseline.json`（SHA256 `D3CA4FE8666AF29788FB838D6E3C82B0F81BEB9F18383C721FFA8ED93B73F0F2`）0/16，16/16 选中当前值；修复后 `eval/results/yesno-proposal-after.json`（SHA256 `EAF6DAB4B14C5370884B92587197E4789D336C616F00F636E35B3709F953D537`）16/16，expectedHit 16、distractor 0。
- **回归**：E3 item 池 78/78、E4 80/80、E5 40/40 不变。v2 在 HEAD 8a43e3a 为 0.99（`eval/results/selection-v2-head-baseline-20261204.json`，SHA256 `84611130…0199`，decision 0.99 / expected 0.99）；deontic 门单独仍是 0.99。唯一失败 V2-N071 是既有 `answersGap`/labeledProcedure 冲突（`F5509240b09` 是配置清单但带 procedure，问题问 topK 步骤），由 D-207 修。
- **测试**：新增 `test/unit/yesno.test.mjs` 5 条；标准 599 tests / 581 pass / 18 skipped（`docs/evidence/tests-full-20261204ad.txt`，SHA256 `27A3117F…DB3C`）；启动隔离 Fact API v1/v2 后 full live 599/599、0 skip（`tests-live-20261204ad.txt`，SHA256 `EBB03115…19E2`）。
- **限制**：16 条为 assistant_curated 合成集，非人审、非盲测；只覆盖数值提案；deontic 是词面规则，嵌套否定/条件可能欺骗；没有生产语料和任务收益验证；不改变“空集默认”和“注入克制”原则。

## D-207：stepSupport 收紧 labeledProcedure 旁路（2026-12-04）

- **问题**：D-206 后 v2 仍是 0.99，唯一失败 V2-N071。事实 `F5509240b09` 是“用户建议第一版配置含 recall（topK=5…）；建议先 Shadow Mode 验证触发质量再开 Active”，`answersGap` 含 `procedure`；问句是“topK 的操作步骤是什么？”。旧 `stepSupport` 允许实体只在前一句出现、后一句有“先…再…”序列即通过，导致配置建议被当成 topK 的步骤。
- **修复**：SEQ 分支拆开。实体在子句内仍直接通过；实体只在别处出现时，SEQ 子句还必须含实际命令/操作词：`--flag`、执行、运行、调用、命令、步骤、流程、安装、配置、重启、烧录、刷写、启动、停止、关闭、打开、设置。只有“先验证…再开…”的配置推荐不再通过。新增 `test/unit/grounding.test.mjs` 回归“a configuration recommendation sequence is not a step answer for one member”。
- **结果**：v2 `eval/results/selection-v2-stepguard-20261204.json`（46,486 B，SHA256 `9acd0d9356f9b232cf7cb83466d83211e207ea99060ac50d21c53d11a7e59d52`）为 decision 1.00 / expected 1.00 / precision 1.00 / abstain 1.00 / 5,111 tokens，failures 0；恢复文档记载的 1.00，但仍是 100 条机器标签，不是 Task Success。
- **回归**：E3 item 池 78/78、E4 80/80、E5 40/40 不变。标准 599/581+18（`docs/evidence/tests-full-20261204ad.txt`，SHA256 `27a3117f006361bf7795ae30c06653ab05b98e6e1d86b8eace57488d6cfddb3c`）；full live 599/599（`tests-live-20261204ad.txt`，SHA256 `ebb03115c7d92f73fbbcb58b98d3cbaff488c525e2e7fdb8e0208873364619e2`）。
- **限制**：动作词表是启发式，不是语法分析；只修 labeledProcedure 的实体旁路，不证明所有 procedure 事实都正确；v2 1.00 只表示与机器标签一致，不是人审或真实任务收益；D-206 的 deontic 门与 D-207 的 step guard 是两个独立机制。

## D-208：coverage 人审答案绑定到逐行摘要（2026-12-04）

- **问题**：D-202 只把复核绑定到 corpus 与 raw 文件，未绑定到单条样本。重建 raw 后，同一 sample id 可能改变 inferred 决策、选中事实或问题；旧答案仍按 id 被计入。实际重建 2026-12-04 raw 后，旧 40 条答案有 25 条“格式完整”，但逐行比较只有 12 条与当前行一致，14 条已改变（含 5 条注入变弃权、6 条选中事实变化、2 条选中事实的 answersGap 由空变为 parameter，其余为其他判断字段变化），另有 14 条当前行没有有效答案。按旧逻辑会把 25 条计入，虚增 13 条。
- **修复**：`eval/coverage-review-form.mjs` 新增 `coverageRowDigest(row)`，摘要覆盖问题、完整任务上下文、known facts（正文/来源/证据/条件/例外）、inferred 决策与选中事实的完整判断字段（正文/来源/证据/revision/docRevision/span/条件/例外/answersGap/生命周期）、两模式 reason、strict 决策与选中 id、checks（code+prompt）与 disagree；不覆盖纯展示字段。builder 为每条样本写 `rowDigest`，表单下载答案时一并写入；`score-coverage-review.mjs` 只接受 `answer.rowDigest === coverageRowDigest(row)` 的答案，缺失或不匹配计入 `staleAnswers`，不进入 30 条门槛。
- **回填**：新增 `eval/backfill-coverage-digests.mjs --prior <old sample> --current <new sample> --answers <legacy> --out <v2>`。只有旧/当前行摘要完全一致时才写入 digest；改变或缺失的行删除 digest。当前 40 行口径为 12 条有效、14 条 stale、14 条无有效答案；backfill 脚本按旧答案 id 统计时报告 12 stamped、13 stale、15 missing（15 指旧答案 id 已不在当前 sample，不等于当前行缺失）。不修改原始 `coverage-answers.human.json`。
- **结果**：`eval/review/coverage-answers.human.v2.json` 计分 `samplesReviewed=12`（不是 25），状态仍 pending-review；`eval/review/coverage-delta-form.html` 为 28 条未绑定/已变更样本（14 条当前行无有效答案 + 14 条 stale），每条带 `rowDigest`。coverage raw SHA256 `2ca692a3b795f0d43084bc6c10d7116ae45e903f2bb560edb9687f12a5cd347e`，corpus digest `2f90fdd9653f3413a9ca622472545a530cb012f8`。
- **测试**：`test/unit/coverage-review.test.mjs` 新增 3 条：缺 digest 不计、改正文后同一 id 不计、builder 摘要可复算、backfill 只 stamp 未变行。标准 602 tests / 584 pass / 18 skipped（`docs/evidence/tests-full-20261204af.txt`，45,732 B，SHA256 `8D160BF814AE3119D26D8E5CCC5A0F5EAA779626E1D1B7EC8E076E0B523D0F17`）；隔离 Fact API 1946 + live OpenViking 后 full live 602/602、0 skip（`docs/evidence/tests-live-20261204af.txt`，45,653 B，SHA256 `A7529B16FF6DEB15B3608FE664730300760A52DF72081B109AF06F7402D21A87`）。
- **限制**：摘要覆盖判断输入，不覆盖完整候选池正文；候选池变化但决策/选中事实未变时仍算同一行，检索遗漏判断可能略滞后。答案绑定依赖表单/脚本生成 digest；手工编辑答案需重新生成 digest，否则被拒。12 条不是 30 条，coverage-quality 仍 blocked；28 条增量（14 条无有效答案 + 14 条 stale）必须由人复核，不能用旧答案凑数。摘要包含完整上下文与选中事实元数据，可能比只看决策/事实 id 更容易判 stale；这是有意的，因为人审看到的就是这些字段。

## D-209：coverage 人审 35/30 通过，但注入适当性仅 5/10（2026-12-04）

- **操作**：LYM 对 28 条 delta 中可复核的 23 条逐条作答（5 条 REV-* 不纳入），答案写入 `eval/review/answers.coverage.delta.json`；与 D-208 的 12 条有效答案合并为 `eval/review/coverage-answers.merged.json`，逐条重算 `rowDigest`，保留备注。
- **门禁结果**：`samplesReviewed=35`（>=30）、`invalidSamples=0`、`staleAnswers=1`、`disagreements=0`、`status=reviewed`、`labelSource=human_review`、reviewer=LYM；`rawSha256=2ca692a3…347e`、`corpusDigest=2f90fdd9…2f8` 均匹配。实际注入 10 条，`decisionYes=23`、`decisionNo=7`、`retrievalMissYes=0`、`selectionMissYes=1`。
- **注入适当性**：**5/10**。P033（timeoutMs=30000）、P035（Ollama -np 2）、P043（max_input_tokens=4096）、P046（4096，复发再降 2048）、P049（node_limit=50000）适当；P036、P047、P048、P054、P056 不适当。失败模式：配置身份/时效混淆（P036 的 timeout 900→300 未证明所有者与时效、P047 把 Context Awareness 测试记录当 embedding 配置）、评测记录/具体测试构造冒充通用知识（P048 的 ExtractLoop max_iterations=3 未运行、P054 的单次 condition_missing 案例、P056 的 effectiveScopeUris 回退规则），以及 P059 正确事实进入候选池却被必要性门拒绝（选择遗漏）。
- **检索遗漏**：P034 的正确答案在 `dsh-plugin-config.md`，该 topic 未进入 5 个检索 Topic；高度疑似 Topic 级检索遗漏。但表单只展示 8 条候选预览，完整候选池未展示，因此不能排除选择层或等价事实，保留为疑似。
- **负控制**：N083/N087/N095/N099 是人工构造的未知实体，弃权正确；不得因实体不存在把样本判无效。
- **测试与证据**：标准 605 / 587 pass / 18 skipped（`docs/evidence/tests-full-20261204ah.txt`，45,972 B，SHA256 FA15B27D…CD5A6）；full live 605/605、0 skip（`docs/evidence/tests-live-20261204ah.txt`，45,878 B，SHA256 3FD24BE0…5B3F）。计分结果 `eval/results/coverage-review-score.json`（1,212 B，SHA256 aca95a8d…8769）；gate 输入 `eval/review/coverage-comparison.json`（739 B，SHA256 e65129c2…8d54）。
- **限制**：35/100 条、10 条注入，仍不是完整 100 条；"uncertain" 较多，且很多判断只基于 8 条候选预览；coverage-quality 是完整性与逐行一致性门禁，不是注入质量证明。5/10 说明覆盖判定质量仍弱，P034/P059 应作为下一轮检索/必要性修复输入。不能替代独立 100 条 human_review。D-208/D-209。

## D-210：Gate20 人审 20/20 通过，但保留 GPT 反向判断（2026-12-04）

- **问题**：human-review 门禁要求 ≥20 条非模型 `human_review`，此前为 0；coverage 的 35 条是不同门禁，不能替代。用户同时提供了人工答案与 ChatGPT 的独立 20 条答案，需要区分“门禁通过”与“注入质量已验收”。
- **操作**：人工答案保存为 `eval/review/answers.gate20.human.json`（7,249 B，SHA256 `9b644b73…3a6c0e`，`labelSource=human_review`、reviewer=LYM）；GPT 答案保存为 `eval/review/answers.gate20.gpt.json`（11,324 B，SHA256 `6145d406…9bf3`，`external_llm_review`）。两者都用 `eval/review/gate20-sample.json` 计分，分别写 `eval/results/review-answers.gate20.human.json`（1,945 B，SHA256 `ab994ac2…5431`）与 `review-answers.gate20.gpt.json`（1,985 B，SHA256 `d43eb068…b276`）。
- **人工结果**：reviewed=20、missing=0、malformed=0、invalid=0；10 条注入 `factCorrect=yes`、`factNecessary=yes`，`wrongInjectionRate=0`；10 条弃权 `correctRate=1.0`；与系统决策一致率 1.0（R-042 的 uncertain 不入分母）。但 `dependencyComplete` 为 5 yes / 1 no / 4 uncertain（0.833），问题有效性 14/1/5（0.933），`alreadyKnown` 10/10 uncertain。
- **GPT 对照**：reviewed=20；`wrongInjectionRate=0.20`（R-042/R-058 判应弃权）、`dependencyCompleteRate=0.50`、问题可回答率 0.563、与系统一致率 0.895。逐行对照 20 行没有一行在全部 8 个实质维度一致；差异计数：问题有效 10、依赖完整 9、可信度 6、决策效用 4、应弃权 3、事实正确 2、事实必要 1。
- **关键分歧**：R-058 人工接受注入，GPT 认为历史 `datetime is not JSON serializable` 不能证明当前根因；若人工有误，注入不适当率是 10% 而不是 0%。R-042 人工 `shouldAbstain=uncertain`、事实正确 yes，GPT 判 `yes`、事实正确 uncertain；R-054 双方都接受注入，但依赖完整性人工 yes、GPT no。
- **门禁**：`tools/release-check.mjs` 的 human-review 由 block 转 **pass**，只剩 shadow-window（0.01/14 天，当前指纹匹配）。这不是生产放行；14 天窗口未满，独立 100 条全量复核仍未完成，GPT 的反向判断必须保留在发布材料中。
- **证据**：对照 JSON `eval/results/gate20-human-vs-gpt.json`（15,201 B，SHA256 `263f7109…fb03`）/ Markdown `eval/results/gate20-human-vs-gpt.md`（5,475 B，SHA256 `74598d85…7274`）；评测报告 §2.112、证据索引 §173。
- **限制**：20/100 条、10 条注入；表单未展示完整候选池与完整 Agent 上下文；`alreadyKnown` 全部 uncertain；GPT 是外部模型对照，不是第二个人工。D-208/D-209/D-210。

## D-211：P0 有限收尾，身份与语义覆盖分离（2026-12-05）

- **背景**：m52311 接受 P0 为阶段性实现，但指出 statement 相同不代表条件、例外、证据性质或认识状态未变；`scopeUri` 不能冒充具体来源；SessionKnowledge 不能是唯一 Known 来源。
- **决定**：`canonicalSourceUri` 只接受显式来源，只有 scope 时保持 unbound；保留 canonical assertion key，revision 不进入 key；新增 `coverageSignature`/`compareCoverage`，条件变化返回 `condition_missing`、例外/适用范围返回 `partially_known`、建议值/假设/证据等级返回 `evidence_insufficient`、生命周期返回 `outdated`，不直接 `fully_known`。
- **上下文**：`assess` 接受确定性 `ContextKnowledge`；账本淘汰写有界 tombstone，压力只作为重新检查信号；上下文可恢复 known，也可用负状态覆盖账本正状态。
- **结果**：P0 16 项为 9 pass / 7 partial；新增 15 条语义覆盖测试。没有发现严重身份错误、跨 Session 污染或系统性错误抑制。
- **限制**：Unified Effective Context 完整选择路径仍依赖 `context.awareness.enabled`；事务 cancel/retry、请求截断、子 Agent 并发、显式撤销未完全覆盖。D-211 不把 P0 称为完整验收。

## D-212：P1 Initial Recall 与有限激活池默认关闭实现（2026-12-05）

- **背景**：m52311 有条件批准 P1，要求真实用户新输入后的首请求有界同步召回，以及独立于 Need 的有限动态激活池。
- **Initial Recall**：只对真实用户新 turn 的 R1/R7/R12/R14 生效；共享 `syncBudgetMs=800`、`syncBackendCalls=1`；池命中优先；超时丢弃未完成候选；不修改 `R1.blocking`；neutral 指令不投机预热。
- **激活池**：复用 P0 `candidateFactKey`；两 lane、TTL、soft/hard/bytes、tombstone、非 LRU 淘汰；`match` 不创建 Need、不写 Known；工具观察只提高 activation；同一 fact 每 step 只强化一次。
- **隔离实现**：`activationPool.enabled=false`、`initialRecall.enabled=false`；不启用生产 Active/Tier2/sessionDedup，不改 runtime、官方插件或知识库后端。
- **证据**：真实 DSH 隔离环境 5 场景 8 检查全 true；全量 657/639/18；I0–I3 消融未执行，`P1_EVALUATION.json` 标 `NOT_EXECUTED/NOT_MEASURED`。
- **限制**：`refresh.everySteps`、`shadowOnly`、`taskReserve`、`counterexampleReserve` 已进配置但未全部强制执行；池周期刷新与完整防自我强化留给 P2/P3。D-211/D-212。
