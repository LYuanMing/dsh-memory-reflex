# Reflex 2.0 P0 架构审计

生成时间：2026-12-09
仓库：D:/OpenVikingData/dsh-memory-reflex
分支：joint/m14964-integration
审计基线：ae73018
审计模式：静态源码审计 + 零调用探针；未连接生产 1934/1939；未调用任何真实模型或 embedding。

## 0. 审计结论

**结论：P0 审计完成；现有 Reflex 状态为 PARTIAL，不是 Reflex 2.0。**

现有系统已经是一条可运行的请求边界注入链：Need 生成、OpenViking/ Fact 检索、确定性选择、格式化、InjectionController 追加、下一次真实请求。它也已经有 per-session ON/OFF、Shadow/Active、注入账本、四阶段可观测性和“有效上下文已知”去重。这些能力在之前的 COM15、R4711A 隔离运行中已经真实出现过。

但是，它仍然主要是一个 **Need 驱动的、单次请求前的 Fact 注入器**，不是“会话级持续理解 + 预测召回 + 滚动候选池 + 上下文感知增量注入”：

1. 没有 SessionTaskModel。TaskFrame 只从一条用户消息抽取；DecisionFrame 只看最近 3 条 observation；state.tasks 是工作记忆节点，不是任务模型。
2. 没有真正的 Predictive Need。所谓 predictive potential need 只从已经存在的 ActivationPool 条目反推，不从目标、子任务、执行计划或历史会话预测。
3. 没有 RollingCandidatePool。ActivationPool 是有界激活缓存，缺少 origin、subgoal、status、contextEpoch、why-entered、relevance history 和跨阶段生命周期。
4. 没有消费 DSH 的真实压缩生命周期。当前代码只把任意 surfaceOp=replace 当成压缩，用数值区间 markCompacted；真实的 compaction/start|summary|end、shadowedSeqs、sourceEventSeqs、compactionId 都没有进入决策。
5. 没有压缩后的知识保留判断。当前 SessionKnowledge 只能回答“注入记录是否仍可见”；它没有 retained/partial/condition_lost/evidence_lost/lost/unknown 的分类，也没有“哪些知识需要恢复”的决策。
6. 没有结构化跨 Session 知识关联。Fact/Topic 没有 session provenance；只能凭已知 URI 读 archive，不能按 Session 建候选。
7. 注入状态仍只有四阶段。没有 retrieved/qualified/selected/append_pending/injected_into_request/retained_after_compaction/needs_reinjection/rejected/expired 的完整状态机。
8. 评价指标仍以检索、选择和单次注入为主；没有任务覆盖率、候选池召回、重复注入率、过期注入率、条件违反率、压缩恢复正确率、Token 开销和任务完成度的独立测量。

因此，P1-P5 不是给现有候选池“加一个池子”，而是需要新增 SessionTaskModel、三类 Need、RollingCandidatePool、ContextEpoch/RetentionTracker 四个核心模块，并修正现有压缩路径和有效上下文判定。

## 1. 审计范围与证据

本审计只读取本地源码、测试和离线 registry，不连接生产服务。

主要证据：

- index.mjs：DSH 生命周期 hook 注册。
- core/runtime/app.mjs：pre-step、tool result、session event、compaction、注入主路径。
- core/need/task-frame.mjs、decision-frame.mjs、detector.mjs：任务帧、决策帧、Need 规则。
- core/activation/pool.mjs：候选激活缓存。
- core/select/pipeline.mjs：八步选择与已知去重。
- core/inject/controller.mjs、format.mjs、ledger.mjs：注入事务与账本。
- core/runtime/injection-gate.mjs：per-session 开关和四阶段。
- core/state/session-knowledge.mjs、core/context/awareness.mjs：有效上下文已知判定。
- core/state/working-memory.mjs、store.mjs：注入去重与 epoch。
- D:/OpenVikingData/_work/dsh-core-src/dsh/node_modules/@deepseek-ai/dsh-compaction/src/types.ts 与 dsh-compaction-basic/src/region.ts：真实压缩契约。
- D:/OpenVikingData/_work/p510-cas/src/openviking/server/routers：Session/Search/FS/Content 只读接口。
- D:/OpenVikingData/memory_ops/fact_api.py、D:/OpenVikingData/memory_ops/ksc/http_api.py：Fact API v1/v2。
- 零调用探针：docs/joint/j2/reflex2/probes/COMPACTION_CONTRACT_PROBE.json。

能力状态使用以下五类，避免把“有代码”误写成“已验证”：

- IMPLEMENTED_RUNTIME_VERIFIED：代码存在，且此前的隔离真实运行或真实请求证据支持。
- IMPLEMENTED_TESTED：代码存在，测试覆盖，但没有独立的真实运行证据。
- PARTIAL：主路径存在，但关键契约或边界不完整。
- DESIGN_ONLY：只有设计或文档，没有可执行实现。
- MISSING：没有实现。

## 2. 当前真实链路

当前 pre-step 主路径（行号来自 core/runtime/app.mjs）：

    agent/pre-step
      -> gate.beginAttempt                         1653
      -> mode off early return                     1668
      -> 用户消息 TaskFrame 抽取                    1724-1746
      -> 任务边界重置候选池                          1752-1778
      -> NeedDetector.detect                       1782
      -> initial recall / scheduleRecall           1797-1805
      -> sync recall                               1859-1897
      -> ActivationPool warm                       1905-1907
      -> discoverActivation                        1913-1919
      -> validity gate                             1921
      -> runtime OFF return                        1931-1940
      -> semantic assessment                       1942
      -> build ContextKnowledge                    1964-1971
      -> discoverPotentialNeeds                    1974
      -> runtimeFacts                              1977-2029
      -> select                                    2030-2037
      -> Fact API qualification                    2047-2078
      -> revalidate                                2082-2093
      -> post-gate supplement                      2099-2175
      -> markPassed                                2179
      -> controller.attempt                        2235
      -> shadow return                             2253-2275
      -> markInjected + append message             2277-2304
      -> 下一次真实 provider request

session/event 路径：

    request/header -> requestSeq                    2530
    injection user/message -> ledger + epoch       2536-2562
    assistant/tool feedback                        2564-2573
    surfaceOp.op === 'replace' -> compaction 处理   2575-2616
    recoverAfterCompaction                         2630-2676

关键事实：

- 注入不是在请求发出后修改请求，而是在 pre-step 返回新的 messages 数组，附加上一条 user-role 的 memory-reflex 消息。
- Shadow 模式会走完检索、选择、格式化和 controller.attempt，但不把消息返回给 Agent。
- OFF 模式仍更新 Need/TaskFrame，但跳过检索和注入。
- 当前“已知”去重不是简单的“曾经注入过”。SessionKnowledge.isKnown 会结合注入账本和 ContextKnowledge；负向上下文判断优先于账本。这一点是现有实现中比较正确的部分，必须保留。
- 但 ContextKnowledge 的输入是 session log + 当前 messages；它依赖 surfaceOp 计算 removed。真实压缩的 shadowedRange 可能反向，shadowedSeqs 才是权威集合，当前代码没有使用。

## 3. 分段审计

### 3.1 Session 开始与任务理解

现状：

- 第一个 user message 进入 pre-step 时，extractTaskFrame 从这一条消息抽取 goal/ask/question/constraints/deliverable/checkpoint/delegated/knowledgeGaps（core/need/task-frame.mjs:32-72）。
- DecisionFrame 由最近 3 条 observation、TaskFrame、open Needs、最多 8 条 known facts、最多 12 个 entities 组成（core/need/decision-frame.mjs:115-170）。
- state.tasks 由 ensureTask 创建，状态是 scheduled/running/ready/consumed 等工作记忆状态（core/state/working-memory.mjs:43-48）。

不足：

- 没有在 Session 开始时读取整个已有 Session 历史、Agent 计划或历史相关 Session。
- 没有 primaryGoal / subGoals / executionPlan / currentStep / openQuestions / task phases / version history。
- 没有“用户修正目标”对任务画像的版本化更新；DecisionFrame 是覆盖式重建。
- 没有把工具结果作为任务状态更新，只作为 observation；工具失败很容易变成一个 recovery Need，但不会更新“当前处于哪个子任务”。
- 没有把 compaction summary 作为任务理解输入。

判定：SessionTaskModel = MISSING；现有 TaskFrame/DecisionFrame 可复用为初稿，但不能直接冒充。

### 3.2 Need 生成

规则（core/need/detector.mjs:89-101）：

- R3/R4/R10：工具错误、重复错误、空结果 -> recovery Need；failureClass=routine 时被过滤。
- R2：用户约束 -> condition Need。
- R12：用户纠正 -> counterexample Need。
- R7：历史指代 -> definition Need。
- R1：用户问题 -> definition Need。
- R14：使用默认参数 -> parameter Need。
- R5：工具开始出现新实体 -> definition Need。
- R11：工具结果与已注入知识冲突 -> counterexample Need。
- R9：compaction -> condition Need。
- R13：工具成功的新观察/绑定 -> definition Need。

优点：

- 已经有 routine failure 过滤，不会把普通路径错误都变成长期知识需求。
- 已经有失败签名去重和 failureSimilarity，可避免同一个错误每一步都新建 Need。

不足：

- 没有 Predictive Need。任务开始时不会主动预测“HI2821 的 RF 时序、时钟、TSCH 时隙”等未来知识。
- discoverPotentialNeeds 只遍历 pool.entries 反推 potential need（core/runtime/app.mjs:1210-1306），所以它不能发现池外知识。
- 没有 Need 与 subGoal 的关联，也没有 Need 的优先级、失效、合并规则（除 failure 去重）。
- Active Need 与 Recovery Need 没有统一的任务阶段上下文；R9 只是 compaction 触发的 condition Need，不是保留/恢复判断。
- 没有 Need 的 source 字段区分 predictive/active/recovery 的完整语义；现有 kind 更接近规则类别。

判定：Active/Recovery Need = PARTIAL；Predictive Need = MISSING。

### 3.3 候选池

ActivationPool 的真实能力（core/activation/pool.mjs）：

- 有界：soft 24 / hard 48 / maxBytes 65536 / maxBytesHard 131072。
- lane：taskReserve .25、localTtl 6、taskTtl 24。
- activation 权重：task .30、local .25、entity .20、decision .15、dependency .10；lambda .8；eviction minKeep .15。
- 条目字段：key/fact/lane/activation/signal/decisionValue/complement/dependency/cost/pinned/createdAtStep/lastTouchedStep/expiresAtStep/entities/sources/sourceClasses/evidenceIds/independentEvidence/counterexample/needIds/publishedAt。
- match() 做 lexical/entity/activation 评分，支持 LRU/TTL/字节预算淘汰。

不足：

- 没有 origin（predictive/active/recovery）、subGoalId、status、contextEpoch、whyEntered、lastEvaluatedEpoch、relevance history。
- 没有“候选为什么进入、与哪个任务目标有关、什么时候不再相关”的完整记录。
- 没有按任务阶段重新评估相关性；只有 activation 衰减和 TTL。
- 没有候选被新事实替代/失效/过期的显式状态。
- 没有候选池快照和事件轨迹。
- 任务边界会重置池（app.mjs:1752-1778），但 epoch bump 只清 state.candidates，不清 ActivationPool；这两套结构没有统一的 pool epoch。
- 候选池不是注入白名单，这点现有选择门做得对；但不能因此把 ActivationPool 当成 RollingCandidatePool。

判定：RollingCandidatePool = MISSING；ActivationPool 可作为底层存储/评分组件复用，但不能直接扩展成“另一个 Recall Cache”。

### 3.4 选择与有效上下文

现有选择（core/select/pipeline.mjs:55-130）：

1. validityGate：生命周期、条件、证据、scope 等。
2. necessityGate：知识缺口覆盖。
3. isKnown：SessionKnowledge + ContextKnowledge。
4. group generation：依赖闭包、条件、实体、属性 grounding。
5. packGroups：token 预算、组选择。

有效上下文去重（core/runtime/app.mjs:1977-1998；core/state/session-knowledge.mjs:183-269）：

- 注入账本记录 seq/contextEpoch/requestEvidence/visible/compacted/coverage。
- ContextKnowledge 从 session log + payload.messages 构建可见单元。
- 负向 verdict（conflicted/outdated/condition_missing/evidence_insufficient/partially_known）优先于账本。
- 这是正确的方向：不能只按“本 Session 曾注入”去重。

不足：

- ContextKnowledge 只判断“当前可见文本是否覆盖这条 assertion”；它没有判断“压缩摘要是否保留了正文、条件、证据、例外”。
- 对 summary 单元，classify 直接返回 visibility_unknown（awareness.mjs:381-385），不会区分“摘要完整保留”与“摘要丢失关键条件”。
- 没有按 fact 记录 retained/partially_retained/condition_lost/evidence_lost/lost/unknown。
- 没有“仍需要但已丢失 -> 重新注入”的显式决策；当前只能靠下一次普通 Need 重新检索，可能被“已知”误抑制。
- 没有 Context Epoch 记录和 per-epoch injection set。

判定：有效上下文去重 = PARTIAL；压缩后增量注入 = MISSING。

### 3.5 注入状态与账本

RuntimeInjectionGate（core/runtime/injection-gate.mjs:17-23）只有：

    0 idle
    1 retrieval_triggered
    2 candidates_found
    3 passed_filter
    4 injected_into_request

InjectionLedger 记录 txnId/sessionId/needId/needIds/messageId/seq/contextEpoch/requestEvidence/tokens/estimated/facts/turn/step/at。

不足：

- 没有 retrieved/qualified/selected/append_pending/injected_into_request/request_observed/retained_after_compaction/needs_reinjection/rejected/expired 的完整状态机。
- stage 4 只能证明“消息 append 成功”，不能单独证明“provider 实际收到”；真实 provider body 证据仍是另一层。
- 没有 per-Epoch 注入账本和 retention 记录。
- 没有 candidate 级状态（retrieved/qualified/selected/rejected/expired）。
- 没有把“候选池状态”和“注入状态”分开；用户明确要求区分。

判定：注入主路径 = IMPLEMENTED_RUNTIME_VERIFIED；状态机 = PARTIAL。

### 3.6 真实压缩契约与当前实现

DSH 的真实契约（已核对源码，不是设计猜测）：

- dsh-compaction/src/types.ts:17-90：
  - compaction/start { compactionId, sourceCommandId?, turn }
  - compaction/summary { compactionId, summary: ContentBlock[], shadowedRange: {start,end}, shadowedSeqs: SessionSeq[], shadowedTokenCount, provider, model, ... }
  - compaction/end { compactionId, error? }
  - compaction/prune { shadowedRange, shadowedSeqs, shadowedTokenCount }
- 这些是 log-only 事件，没有 surfaceOp。
- dsh-compaction-basic/src/region.ts:471-521：
  - 先 append compaction/start；
  - 再 append compaction/summary；
  - 再 append user/message checkpoint，带 surfaceOp {op:'replace', startSeq, endSeq} 和 sourceEventSeqs [startEvent.seq, summaryEvent.seq, ...shadowedSeqs]；
  - 最后 append compaction/end。
- shadowedRange 的端点是 surface position，不保证 start <= end；文档明确说 start 可以大于 end（types.ts:107-113）。
- shadowedSeqs 才是权威被压缩消息集合。
- dsh-agent-loop/src/runtime-context.ts:116-120 还会 append system/message，带单 seq 的 replace；所以 surfaceOp=replace 不是压缩专属。

当前实现（core/runtime/app.mjs:2575-2616）：

- 只要 event.surfaceOp.op === 'replace' 就进入压缩处理。
- 用 startSeq/endSeq 数值区间调用 markCompacted。
- markCompacted（core/state/working-memory.mjs:56-67）遍历 injectedSeqs，要求 seq >= start && seq <= end；反向区间直接 0；非连续 shadowed seq 漏掉。
- 只有 compacted > 0 才 bumpEpoch；bumpEpoch 只清 state.candidates，不清 ActivationPool。
- 没有读取 compactionId、summary、shadowedSeqs、shadowedTokenCount、sourceEventSeqs。
- ContextKnowledge 的 removed 集合同样是 start..end 循环（awareness.mjs:72-79）；反向区间什么都不移除。
- 对 summary 单元只返回 visibility_unknown，不做内容保留判断。

零调用探针已经证明：

- 输入 shadowedRange {start:20,end:10}，shadowedSeqs [6,15]：
  - markCompacted 返回 0；
  - seq 15 仍在 injectedSeqs；
  - record 15 的 compacted=false；
  - seq 6/15 的 context unit 仍然 visible；
  - SessionKnowledge.isKnown 仍然返回 true，coverage=fully_known；
  - 即：真实压缩后，系统会误以为知识仍在有效上下文，从而抑制重新注入。
- 非连续区间 [5,12] 与 shadowed seq 15：15 被漏掉，同样 visible。

这是 P5 必须优先修复的契约错配，不是“保守一点”的问题。

判定：真实压缩接入 = PARTIAL_INCORRECT；压缩保留/恢复 = MISSING。

### 3.7 跨 Session 检索

Memory OS 只读接口现状：

- Session：POST /api/v1/sessions；GET /api/v1/sessions；GET /{id}；GET /{id}/context；GET /{id}/archives/{archive_id}；GET /{id}/tool-results；POST /{id}/commit；POST /{id}/messages。没有 GET messages/history。
- Search：POST /api/v1/search/find、/search、/grep、/glob；支持 target_uri/uris 限定。
- FS/Content：/api/v1/fs/ls、/tree、/stat；/api/v1/content/read、/read_snapshot、/abstract。
- Fact API v1/v2：见 CURRENT_STATE.json。
- Fact/Topic 记录没有 session_id 或 session provenance；只有 source_revision.topic_uri 和文本。
- 历史 Session 内容需要先知道 archive URI，再 list/read；没有“按 Session 查 Fact”的接口。

不足：

- 没有 read-only SessionArchive adapter。
- 没有“当前任务 -> 相关历史 Session -> 候选 Topic/Fact”的映射。
- 没有区分历史 Session 的指令与当前 Session 指令；直接拼接会有跨 Session 污染风险。
- 没有权限范围过滤的显式 adapter；只能依赖现有 target_uri/scope，但需要额外校验。

判定：跨 Session 关联 = MISSING；只能复用原始 topic/archive 读取，不应新建重复知识库。

### 3.8 Memory OS 与 Reflex 的边界

当前边界基本正确：

- Reflex 通过只读 search/find、Fact API、content/read 消费知识。
- Reflex 不直接写 Topic/Fact；注入账本只在本地。
- Capture/Commit/Worker 属于 Memory OS，不应被 OFF 开关关闭。

需要保持的边界：

- 候选池只属于 Session 运行时，不回写生产 Memory OS。
- 历史 Session 知识必须保留来源，不能升级成当前 Session 的用户指令。
- 任何跨 Session 候选仍要通过 lifecycle/evidence/entity/attribute/conditions/scope/gap 门。
- 生产 1934/1939 不连接；所有新 adapter 先隔离测试。

## 4. 能力矩阵

| 能力 | 状态 | 证据/限制 |
|---|---|---|
| pre-step Need -> Recall -> Select -> Format -> Append | IMPLEMENTED_RUNTIME_VERIFIED | COM15、R4711A 隔离运行；真实请求中出现 memory-reflex |
| per-session ON/OFF | IMPLEMENTED_RUNTIME_VERIFIED | C/D 真实 UI 切换；OFF 后不再注入 |
| Shadow/Active | IMPLEMENTED_RUNTIME_VERIFIED | gate effective/status；Shadow 返回 no message |
| Need detector + routine filter | IMPLEMENTED_RUNTIME_VERIFIED | R3/R4/R10 failureClass != routine |
| TaskFrame | IMPLEMENTED_TESTED | 单条用户消息，抽取式 |
| DecisionFrame | IMPLEMENTED_TESTED | 最近 3 条 observation |
| SessionTaskModel | MISSING | 无 goal/subgoals/plan/currentStep/history |
| Predictive Need | MISSING | potential need 只从已有 pool 反推 |
| Active/Recovery Need | PARTIAL | 规则存在，无任务阶段统一 |
| ActivationPool | IMPLEMENTED_TESTED | 有界激活缓存，不是 RollingCandidatePool |
| RollingCandidatePool | MISSING | 无 origin/status/epoch/subgoal |
| validity/necessity/grounding gates | IMPLEMENTED_RUNTIME_VERIFIED | 既有测试与运行 |
| effective-context dedup | PARTIAL | 账本 + ContextKnowledge；压缩契约错配 |
| InjectionController + ledger | IMPLEMENTED_RUNTIME_VERIFIED | 真实请求证据 |
| four-stage gate | IMPLEMENTED_RUNTIME_VERIFIED | 仅有四阶段 |
| real compaction lifecycle | PARTIAL_INCORRECT | 只认 surfaceOp replace；忽略 shadowedSeqs |
| retention/reinjection | MISSING | 无 retained/condition_lost/lost 分类 |
| ContextEpoch records | PARTIAL | 只 bump epoch、清 candidates |
| cross-session association | MISSING | 无 session provenance |
| Fact API v2 advanced | IMPLEMENTED_CLIENT_TEST_ONLY | history/relations/risk/eligibility 未被选择消费 |
| zero-call A/B/C/D harness | MISSING | 现有测试不是 Reflex 2.0 场景 |
| task-level metrics | MISSING | 只有检索/选择/注入局部指标 |

## 5. 关键设计含义

### 5.1 不要另建一套注入入口

现有 agent/pre-step -> controller.attempt -> append 是正确的位置。P4 的 Incremental Injection 应扩展这条路径，不应新建竞争入口。

### 5.2 不要另建一个 Recall Cache

RollingCandidatePool 必须记录“为什么进入、关联哪个目标、当前状态、上次评估的 Epoch、被哪条 Need/Task 使用”。只缓存 Fact 和相似度分数的池子会退化成另一个 ActivationPool。

### 5.3 压缩是知识状态问题，不是数值区间问题

正确的输入是 compaction/summary 的 shadowedSeqs + summary 内容 + 之前注入记录。正确的输出是每条已注入知识的保留状态和下一步动作，而不是“把 seq 从 Map 删除”。

### 5.4 任务理解不能每步调用大模型

优先消费 DSH 已有的 user message、assistant plan、tool 事件和 compaction summary；只有在预算允许时才做有界语义分析。现有代码没有额外任务分析模型调用，这一点必须保持。

### 5.5 安全门不因预测而放松

预测召回只增加候选，不增加注入权限。候选仍要通过 lifecycle/evidence/entity/attribute/conditions/scope/gap 门。

## 6. 建议的 P1-P5 边界

P1：SessionTaskModel + 三类 Need 的会话级状态，不改变实际注入。

P2：RollingCandidatePool，复用 ActivationPool 的存储/评分能力，但新增 origin/status/epoch/subgoal/dedupe/eviction 和候选事件轨迹。

P3：Incremental Injection，在现有 pre-step 路径上增加“当前步骤需要 + 有效上下文保留 + 增量”的判断；状态机扩展。

P4：ContextEpoch + CompactionRetentionTracker，消费真实 compaction 生命周期；先修数值区间错配，再做保留分类和按需恢复。

P5：零调用场景 harness 和报告，覆盖 A/B/C/D 与 OFF/Shadow/Active；不新增真实模型/embedding 调用。

## 7. 审计判定

- P0 审计：PASS_WITH_LIMITATIONS（源码证据完整；未做生产运行，符合约束）。
- 当前 Reflex 作为“请求边界 Fact 注入器”：PASS_WITH_LIMITATIONS。
- 当前 Reflex 作为“Session-aware Continuous Memory”：PARTIAL，不能宣称已实现。
- 生产状态：未连接、未修改、未部署；保持 Shadow / 默认 OFF。
- 预算：0 真实 completion，0 真实 embedding。

下一步必须先修正压缩契约和 SessionTaskModel 的数据结构，再进入 P2/P3；否则候选池和增量注入会建立在错误的“已知/丢失”判断上。
