# Reflex 2.0 P0 差距分析

生成时间：2026-12-09
基线：joint/m14964-integration @ ae73018
关联文档：CONTINUOUS_MEMORY_ARCHITECTURE_AUDIT.md、CONTINUOUS_MEMORY_CURRENT_STATE.json
约束：不连接生产 1934/1939；不新增真实 completion/embedding；不启用生产 Active/Tier2/V4；不修改 autoCapture；保持 Shadow/Active 和 per-session ON/OFF。

## 0. 结论

当前系统与 Reflex 2.0 的差距不是“候选池少一个字段”，而是四个缺失的能力层：

1. **任务理解层缺失**：只有单消息 TaskFrame 和 3 条 observation 的 DecisionFrame，没有 SessionTaskModel。
2. **预测层缺失**：只有由既有候选池反推的 potential need，没有从目标、计划、实体和历史预测的 Predictive Need。
3. **候选生命周期缺失**：ActivationPool 是激活缓存，不是有 origin/status/epoch/subgoal 的 RollingCandidatePool。
4. **压缩知识状态缺失**：当前把真实压缩当成 surfaceOp 区间，且只做数值 markCompacted；没有 shadowedSeqs、摘要保留、条件/证据丢失判断和按需恢复。

这四个缺口必须按依赖顺序修，不能先做一个“更大的候选池”再补任务模型和压缩，否则会得到另一个高召回但不可解释的缓存。

## 1. 差距清单

| ID | 差距 | 现状 | 目标 | 优先级 | 映射 |
|---|---|---|---|---|---|
| G1 | SessionTaskModel | TaskFrame/DecisionFrame/tasks Map | 会话级 goal/subGoals/executionPlan/currentStep/entities/constraints/openQuestions/version/history | P0/P1 | P1 |
| G2 | Session 起始理解 | 首个 user message 抽取 | 结合已有 Session 历史、计划、历史相关 Session 建立初始画像 | P1 | P1 |
| G3 | Predictive Need | potential need 只从 pool.entries 反推 | 从目标、子任务、实体、计划、历史预测未来知识，不要求准确 | P1 | P1/P2 |
| G4 | Active/Recovery Need 统一 | 规则 R1-R15；R9 只是 compaction condition | 三类 Need 共存，带 source/priority/task link/status/merge 规则 | P1 | P1 |
| G5 | RollingCandidatePool | ActivationPool 有界激活缓存 | Session 级候选池：origin/subgoal/status/epoch/whyEntered/relevance history | P1 | P2 |
| G6 | 候选生命周期 | TTL/activation 衰减 | retrieved/qualified/selected/rejected/expired/superseded；去重、淘汰、上限 | P1 | P2 |
| G7 | 增量候选更新 | 任务边界重置、warm/discovery | 事件合并、有界刷新、计划变化/新实体/工具结果触发，不每步全量 Recall | P1 | P2 |
| G8 | 有效上下文增量选择 | 账本 + ContextKnowledge；压缩 bug | 当前步骤需要 + 上下文是否充分包含 + 条件/证据是否保留 | P0 | P3/P4 |
| G9 | 真实压缩接入 | 只认 surfaceOp replace；数值区间 | 消费 compaction/start|summary|end、compactionId、shadowedSeqs、sourceEventSeqs | P0 | P4 |
| G10 | 压缩保留评估 | summary -> visibility_unknown | retained/partial/condition_lost/evidence_lost/lost/unknown | P0 | P4 |
| G11 | 按需恢复 | recoverAfterCompaction 只建 constraint/recovery Need | 只恢复任务仍需要且已丢失/不完整的知识；不重复完整保留 | P0 | P4 |
| G12 | ContextEpoch 记录 | bumpEpoch 只清 candidates | Epoch 记录 compactionId、注入集、保留集、丢失集、恢复集 | P1 | P4 |
| G13 | 注入状态机 | 四阶段 | retrieved/qualified/selected/append_pending/injected/request_observed/retained/needs_reinjection/rejected/expired | P1 | P3 |
| G14 | 跨 Session 关联 | 无 session provenance | 只读 SessionArchive adapter，保留来源和权限，区分历史指令 | P2 | P6 |
| G15 | Memory OS 接口缺口 | Session 无 message history GET；Fact/Topic 无 session_id | adapter 通过 archives/fs/content 读取；不新建重复知识库 | P2 | P6 |
| G16 | Fact API v2 高级能力 | client 有 history/relations/risk/eligibility，但选择不消费 | 在生命周期/证据/关系判断中按需使用，不改变安全门 | P2 | P2/P4 |
| G17 | 候选池/Epoch 指标 | 只有局部 pool metrics | pool recall/precision/update latency/duplicate/stale/condition violation/token overhead | P2 | P5 |
| G18 | 零调用场景 harness | 现有测试是单元/集成片段 | A/B/C/D + OFF/Shadow/Active + Mock Provider 请求序列证据 | P1 | P5 |
| G19 | 任务级收益评价 | 无 | 独立于检索成功率的 Task Completion/Knowledge Utility 评价 | P3 | P7 |
| G20 | 真实压缩测试 | 合成 assistant/user replace | 真实 compaction/start|summary|end 事件序列测试 | P0 | P4 |

优先级说明：

- P0：阻断性，必须在任何“增量注入”之前修；否则系统会错误地认为知识仍然有效。
- P1：核心能力，P1-P3 必须完成。
- P2：跨 Session 和高级评价，可在核心链路稳定后做。
- P3：真实任务收益，必须等用户批准预算后做。

## 2. 关键差距详解

### G1/G2 SessionTaskModel 与会话起始理解

当前 TaskFrame 只从最后一条用户消息抽取，且是规则抽取；DecisionFrame 只看最近 3 条 observation。它们没有“整个 Session 正在做什么”的稳定表示。

需要的不是再增加一个 prompt，而是一个可增量更新的结构化状态：

    {
      sessionId, taskId, version,
      primaryGoal,
      subGoals: [{id, text, status, startedAt, completedAt}],
      executionPlan: [{step, status, evidence}],
      currentStep,
      entities: [],
      projects: [],
      constraints: [],
      openQuestions: [],
      knownRequirements: [],
      sourceEvents: [],
      updatedAt
    }

更新来源：

- 初始 user message；
- 后续 user message / 用户纠正；
- assistant 计划或计划变化（如果 DSH 暴露）；
- 工具调用与结果；
- 文件/文档读取；
- 任务转向；
- compaction summary。

硬要求：

- 不能每一个工具事件都调用大模型。优先用结构化事件和规则更新；语义分析必须是有预算、可关闭、可审计的。
- 工具失败只能更新“当前子任务/恢复状态”，不能把 primaryGoal 替换成错误恢复目标。
- Session 之间严格隔离；跨 Session 只作为候选来源，不作为当前指令。
- 必须有 version 和 sourceEvents，能回答“为什么当前 Task Model 是这样”。

验收：

- 同一 Session 的 20 个事件序列，Task Model 的 goal 不因一次普通工具失败而改变；
- 用户明确纠正目标时，primaryGoal 更新且保留旧版本；
- 两个 Session 并行时，taskId/sessionId/entities 不串；
- 不产生额外模型调用时也能建立初始画像。

### G3 Predictive Need

当前 discoverPotentialNeeds 只遍历已有 pool entries，从候选反推 Need。这不是预测，是候选池内循环。

目标：

- 任务开始时，根据 primaryGoal、entities、constraints、executionPlan 和历史相关 Session，生成一组“未来可能需要的知识” Need；
- 允许不准确，允许后续合并/失效；
- 预测 Need 只触发候选召回，不直接注入；
- 每个预测 Need 记录 reason/source/confidence/expiresAt；
- 与 Active/Recovery Need 共存，不互相覆盖。

例子（HI2821/TSCH）：

- 射频收发能力；
- RX/TX 切换时间；
- PLL 锁定时间；
- 时钟精度/漂移；
- SPI/中断接口；
- TSCH 时隙/Guard Time；
- 同步/调度能力。

验收：

- 无工具失败时也能生成至少一个 predictive Need；
- 预测 Need 的候选进入候选池，但不绕过安全门；
- 任务转向后旧预测 Need 可失效，不无限堆积；
- 不产生额外 completion 调用（规则/结构化优先）。

### G4 三类 Need 统一

现有 Need 规则有 kind（recovery/constraint/counterevidence/knowledge），但没有 source（predictive/active/recovery）与 task/subgoal 关联。

目标字段：

    {
      id, source: predictive|active|recovery,
      kind, gap, question, status,
      taskId, subGoalId,
      priority, confidence,
      reason, evidence,
      createdAt, expiresAt,
      mergedInto, supersedes
    }

规则：

- 三类可同时存在；
- 同一知识缺口可合并，但不能把 Recovery Need 合并成 Active Need 后丢失失败上下文；
- Routine 工具错误不产生 Recovery Need（现有 failureClass 过滤必须保留）；
- Need 失效/完成/取消要有转移规则；
- Need 与候选的对应关系要可追踪（relatedNeedIds）。

验收：

- 同一 Session 同时存在 predictive/active/recovery Need；
- 普通文件不存在不产生 Recovery Need；
- 同一失败重复出现不无限新建 Need；
- 任务目标变化后，旧 Need 可以 expired 而不是继续注入。

### G5/G6/G7 RollingCandidatePool

现有 ActivationPool 可复用：

- 有界容量和字节预算；
- lane/TTL/activation 衰减；
- lexical/entity 匹配；
- 与 shadow 分离。

必须新增：

- candidateId、sessionId、factUid、localFactId、topicUri、statement、evidence、conditions、lifecycle、origin、relatedNeedIds、relatedSubGoalIds、relevance、scope、status、retrievedAt、lastEvaluatedAt、contextEpoch、whyEntered。
- 状态：retrieved/qualified/selected/rejected/expired/superseded。
- 去重键：canonical assertion key（现有 canonicalFactKey），不能用 local F number 单独去重。
- 更新策略：事件合并、有界刷新、任务变化/新实体/工具结果触发；不能每步全量 Recall。
- 淘汰：容量/TTL/相关性/被替代/任务结束；不能无限增长。
- 快照：至少能在测试中导出 pool snapshot 和事件轨迹。

禁止：

- 把候选池当注入白名单；
- 用向量相似度直接注入；
- 每次候选变化回写生产 Memory OS；
- 把候选池做成“另一个 Recall Cache”，只有 fact+score。

验收：

- 同一 fact 从 predictive 和 active 两个来源进入，只保留一个候选但保留两个 origin/need 关系；
- 候选过 TTL 后 expired，不参与选择；
- 新事实 supersede 旧候选后，旧候选状态变 superseded；
- 任务转向后，旧子任务候选降权/淘汰，新候选进入；
- 池容量上限和字节上限有测试；
- shadow 池与 active 池隔离。

### G8/G9/G10/G11/G12 压缩与增量注入

这是最高优先级。

当前缺陷链：

1. app.mjs 只监听 surfaceOp=replace；
2. 用 start..end 数值区间；
3. 真实 shadowedRange 可反向；
4. 真实 shadowedSeqs 非连续；
5. 结果：markCompacted=0，旧注入仍 visible；
6. SessionKnowledge 仍 known=true；
7. 选择认为 already_injected/fully_known，抑制重新注入；
8. 压缩后知识实际丢失，但系统不知道。

目标链：

    compaction/start
      -> 记录 compactionId/turn
    compaction/summary
      -> 读取 shadowedSeqs、shadowedRange、summary、provider/model
      -> 对每条已注入 fact 评估：
         retained_full / retained_partial / condition_lost / evidence_lost / lost / unknown
    user/message checkpoint
      -> 记录 checkpoint seq / sourceEventSeqs / surfaceOp
    compaction/end
      -> 生成 EpochRecord
      -> 标记 needs_reinjection（仅任务仍需要且 lost/partial）
      -> 不重复注入 retained_full

注意：

- 不能用消息数量阈值冒充压缩事件；
- 不能因为 summary 文本提到 fact 就判定 fully_known；必须检查正文、条件、证据、例外；
- 不能伪造 retained/lost；无法判断时写 unknown；
- 不能压缩后清空注入记录并重注整个池；
- 不能降低原有的 lifecycle/evidence/entity/conditions/scope 门；
- 真实压缩事件是 log-only，必须从 session/event 读取，不依赖 surfaceOp。

验收（零调用）：

- 真实事件序列 compaction/start -> summary -> checkpoint -> end 被消费；
- 反向 shadowedRange + shadowedSeqs 非连续，仍能正确标记 shadowed；
- summary 完整保留 -> retained_full，不重注；
- summary 丢失条件 -> condition_lost，任务仍需要时重注完整条件；
- summary 完全丢失 -> lost，按需重注；
- 无法判断 -> unknown，保守处理且不伪造；
- EpochRecord 含 compactionId、shadowedSeqs、注入集、保留集、丢失集、恢复集；
- 压缩前状态可回放，测试可重复。

### G13 注入状态机

现有四阶段不足以区分：

- 检索到但未通过选择；
- 通过选择但未 append；
- append 成功但 provider 未收到；
- provider 收到但压缩后丢失；
- 仍需要但未重注。

目标状态（至少）：

    retrieved
    qualified
    selected
    append_pending
    injected_into_request
    request_observed
    retained_after_compaction
    needs_reinjection
    rejected
    expired

实现上不必把每个状态都做成 gate stage；可以拆成：

- candidate status（retrieved/qualified/selected/rejected/expired）；
- injection status（append_pending/injected/request_observed）；
- retention status（retained/partial/condition_lost/evidence_lost/lost/unknown）；
- recovery status（none/needs_reinjection/reinjected）。

关键：报告时不能把前三个冒充“真实注入”。只有实际序列化请求/ provider body 证据才能证明 request_observed。

验收：

- 选择拒绝 -> rejected，不进入 append；
- append 成功但请求序列化失败 -> append_pending，不标 injected；
- 请求体中出现 -> request_observed；
- 压缩后 -> retention status；
- 需要恢复 -> needs_reinjection；
- 报告能按状态计数，不混淆。

### G14/G15 跨 Session 关联

现状：

- Fact/Topic 无 session_id；
- Session 没有 GET messages/history；
- 只能通过已知 archive URI 读 archive，或 search/find 搜 Topic；
- 没有“当前任务 -> 相关历史 Session”的结构化映射。

目标：

- 新增只读 SessionArchiveAdapter：
  - 列出授权 Session；
  - 读取 context/archives；
  - 解析 archive 中的 user/assistant/tool 事件；
  - 保留 source sessionId/archive URI/seq；
  - 按 user scope 过滤；
  - 不把历史 user message 当当前指令。
- 新增 SessionTaskLink（可选、可解释）：
  - 用实体/项目/主题匹配当前 TaskModel 与历史 Session；
  - 只作为候选来源，不自动提升为事实；
  - 记录匹配理由和来源。

禁止：

- 用生产 1939 的旧快照做跨 Session 真相；
- 把历史实验观察自动升级为芯片规格；
- 跨用户读取；
- 新建一个重复知识库。

验收（隔离环境）：

- 两个 Session，A 的历史知识进入 B 的候选池，但 B 的当前指令不被 A 覆盖；
- 候选保留 source session/archive URI；
- 未授权 Session 不可读；
- 历史假设/观察/已确认事实有不同 evidence label；
- 不产生新的生产写。

### G16 Fact API v2 高级能力

已有 client 方法：

- assertionHistory；
- assertionRelations；
- assertionRisk；
- assertionEligibility。

现状：运行时只用 assertionCurrent 做 successor 解析；其他方法只在测试/探针中使用。

目标：

- 在 lifecycle/条件/证据/关系判断中按需使用；
- 不改变现有安全门；
- 对不可用/超时/缺字段保持 unknown，不伪造；
- 所有高级查询有预算和超时。

验收：

- 有 supersedes/relations 的事实时，选择能使用关系而不误判；
- 查询失败 -> unknown，不注入；
- 不增加无界请求；
- 不把 citation 当 SUPERSEDE 授权。

### G17 指标与 G18 零调用 harness

现有指标偏局部：poolMetrics、selection rejected、gate stages。

Reflex 2.0 至少需要：

- Initial Task Coverage；
- Predictive Recall Precision；
- Candidate Pool Recall；
- Candidate Update Latency；
- Injection Precision；
- Injection Recall；
- Duplicate Injection Rate；
- Stale Injection Rate；
- Condition Violation；
- Compaction Recovery Accuracy；
- Token Overhead；
- Task Completion。

必须独立评价：

1. 检索是否正确；
2. 候选池是否维护正确；
3. 选择是否正确；
4. 注入是否真实发生；
5. 注入是否改善任务结果。

零调用 harness 要覆盖：

- Test A：HI2821/SparkLink；
- Test B：FaNTaS/6TiSCH；
- Test C：无记忆需求控制；
- Test D：Context Compaction；
- OFF/Shadow/Active；
- Mock Provider 请求序列化证据；
- 多 Session 隔离；
- 候选池生命周期；
- 压缩恢复。

### G19 任务收益

代码和测试完成不等于任务质量提高。必须等用户批准真实模型预算后，做独立对照实验；不能沿用历史剩余额度，不能把 Mock 结果写成真实模型验证。

### G20 真实压缩测试

当前测试用合成 assistant/user replace，不能覆盖真实契约。

必须新增：

- 真实 compaction/start|summary|end 事件序列；
- shadowedRange 反向；
- shadowedSeqs 非连续；
- summary 保留/条件丢失/完全丢失；
- checkpoint 的 sourceEventSeqs；
- context epoch 与保留集；
- 不重复注入完整保留知识。

## 3. 依赖顺序

    P0 压缩契约修复 + 真实事件测试
      -> P1 SessionTaskModel + 三类 Need 数据结构
      -> P2 RollingCandidatePool（复用 ActivationPool）
      -> P3 Incremental Injection + 状态机
      -> P4 ContextEpoch + RetentionTracker + 按需恢复
      -> P5 零调用 harness + 报告
      -> 等待用户批准 -> P6 历史 Session + P7 真实任务

说明：

- 压缩契约必须先修，因为 P3/P4 都依赖“知识是否还在有效上下文”的正确判断。
- SessionTaskModel 必须先于 Predictive Need 和 RollingCandidatePool，否则候选没有任务归属。
- 不要先做“更大的召回”，再做任务模型；那会放大无关注入。
- 不要先做真实任务实验，再做压缩；真实任务很容易触发压缩，错误保留会导致假阴性/假阳性。

## 4. 风险与控制

| 风险 | 控制 |
|---|---|
| 预测召回放大无关候选 | 预测只进候选池，不绕过安全门；有界刷新；按需注入 |
| 任务画像错误固化 | version/sourceEvents；用户纠正可回滚；工具失败不改 primaryGoal |
| 候选池变另一个 Recall Cache | 强制 origin/subgoal/status/epoch/whyEntered；无这些字段的候选不进入池 |
| 压缩误判 retained | 无法判断写 unknown；不伪造；条件/证据单独检查 |
| 压缩后重复注入 | retained_full 不重注；只有 needs_reinjection 才恢复 |
| 跨 Session 污染 | 只读 adapter；source 保留；历史指令不作为当前指令；权限过滤 |
| 预算/延迟 | 结构化优先；语义分析有预算；不每步全量 Recall；Mock/零调用优先 |
| 生产误触碰 | 不连 1934/1939；不改配置；先在隔离 registry/provider 测试 |
| Shadow/Active 混淆 | 保留 gate；Shadow 不写真实请求；新 Session 默认 OFF |

## 5. P0 审计后的建议

1. 先修 G9/G20：真实 compaction 契约和测试。这个问题已经在零调用探针中复现。
2. 再实现 G1/G2/G3：SessionTaskModel 与预测 Need；先做规则/结构，不做额外模型调用。
3. 再做 G5/G6/G7：RollingCandidatePool；复用 ActivationPool 的容量/评分，不复制选择门。
4. 然后 G8/G13：增量选择和状态机；在现有 pre-step 路径扩展。
5. 最后 G10/G11/G12：保留评估和按需恢复；必须建立在真实压缩事件上。
6. G14/G15 跨 Session 放到核心链路稳定后；先做只读 adapter，不接生产。
7. 所有阶段先零调用；真实任务实验单独申请预算。

## 6. 当前不应做的事

- 不连接生产 1934/1939。
- 不恢复 1939，不删除/重放 pending。
- 不启用生产 Active/Tier2/L2/Canary/V4。
- 不修改生产 Schema/Policy/Embedding/索引。
- 不修改 autoCapture。
- 不重启用户正在运行的 DSH。
- 不为“提高召回”降低 lifecycle/evidence/entity/conditions/scope 门。
- 不把 Mock/单元测试写成真实模型验证。
- 不把 ActivationPool 直接改名为 RollingCandidatePool。
- 不把 surfaceOp=replace 继续当作压缩的充分条件。
