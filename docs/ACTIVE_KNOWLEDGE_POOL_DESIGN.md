# 有限动态知识激活池（ACTIVE_KNOWLEDGE_POOL_DESIGN）

- 文档版本：1.2（2026-12-05 Phase 1 契约冻结；v1.1 为 2026-12-04）
- 状态：设计，未实现
- 关联：`REFLEX_COGNITIVE_ARCHITECTURE.md`
- 目标：让长期知识在真实 Need 出现之前处于“已准备但未注入”的状态，同时保证容量、成本、作用域和权威性有界。


> **Phase 1 契约冻结（2026-12-05）**：依据用户 m51734 裁决，本文件纳入 v1.2 冻结契约。冻结的是设计契约，不是产品验收。P0 只实现 Session Knowledge State（隔离、默认关闭）；Initial Recall、Active Pool、Bidirectional Need、Knowledge Delta 仍属 P1-P3。生产 Active/Tier2、工具 suspend/resume、生产 DSH Runtime 修改、官方 OpenViking 插件修改继续禁止。冻结清单与文档哈希见 `PHASE1_CONTRACT_FREEZE.md`。


---

## 0. 设计结论

1. 激活池（Active Knowledge Pool, AKP）是**会话级、有界、临时的候选缓存**，不是知识库，不是 Known，不是注入队列。P0 已建立独立的 Session Knowledge State 作为 Known 的确定性索引；激活池属于 P1，不能替代 Known。
2. 池中只保存事实引用、最小快照、来源版本和激活依据；事实正文仍以 Topic/Fact API/Registry 为准。
3. 知识可以在 Need 出现前进入池；但**进入池不等于发现 Need，不等于注入，不等于 Agent 已掌握**。
4. Need 出现时先查池；池不足再按需检索。池不能成为全库检索的硬边界。
5. 池按任务级（task）与局部级（local）两个时间尺度管理，共享容量和去重。
6. 淘汰不是 FIFO/LRU；按激活度、决策价值、互补性、必要依赖和成本综合，且保留反例/限制槽位。
7. 所有使用前重新验证 scope、lifecycle、eligibility、revision、generation；缓存不得绕过资格门。
8. 空池合法；池不满不是缺陷。禁止为了“有候选”而填充低价值知识。

---

## 1. 现状：为什么现在没有“池”

当前实现只有 per-need candidate cache：

```js
// core/runtime/app.mjs:792-801
view.candidates.set(need.id, {
  needId: need.id,
  facts: merged,
  readyAt: Date.now(),
  createdAtStep: state.step,
  expiresAtStep: state.step + this.config.injection.pendingTtlSteps + 2,
  route: result.route,
  degraded: result.degraded,
  errors: result.errors
});
```

特点：

- 键是 `needId`，不是任务或决策；
- 生命周期绑定 need 与 step，默认 `pendingTtlSteps=2`；
- 没有激活分，没有 lane，没有共享淘汰；
- 只有 need 被 admit 之后才会调用 `scheduleRecall`（`app.mjs:1115`、`:1429`）；
- `provisional.mjs` 是一个窄原型：从 `DecisionFrame.missingKnowledge` 查本地缓存，默认关闭，不调用后端。

因此，现状是“Need → Retrieval → Candidate”，不是“Context → Activation → Pool → Need”。

---

## 2. 池的定位与不变量

### 2.1 定位

| 对象 | 是否权威 | 是否可见于模型 | 是否算 Known | 生命周期 |
| --- | --- | --- | --- | --- |
| 长期 Registry / Topic | 是 | 否 | 否 | 长期 |
| ActivationPool | 否（只读缓存） | 否 | 否 | 会话/任务 |
| Candidate（选择阶段） | 否 | 否 | 否 | 单次选择 |
| Injection block | 否 | 是 | 是（进入上下文后） | 上下文生命周期 |
| Feedback event | 否 | 否 | 否 | 审计 |

### 2.2 不变量

1. **权威性**：池内事实不得被当作当前有效知识；注入前必须重新验证。
2. **可见性**：池内事实不计入 Context Awareness 的 Known，不产生“已掌握”判断。
3. **预算**：池有软容量、硬容量、字节上限、单次更新上限、并发上限。
4. **作用域**：池条目绑定 `scopeUri`、`project`、`sessionId`、`taskKey`；不得跨作用域复用。
5. **版本**：绑定 `registryGeneration`、`sourceRevision`、`assertionRevision`；不匹配即失效。
6. **去重**：同一规范断言 key（`sourceUri` + `assertionId` > `factUid` > `nativeId` > `id` + `statementHash`）只保留一条；同一 `factUid` 可以对应多个不同 Assertion，不得按 `factUid` 合并；多来源证据合并为同一候选的 `evidenceRefs`。该 key 与 P0 `canonicalAssertionKey` 一致，revision 不进入覆盖 key。
7. **可解释**：每个候选保留进入池的原因（signals）和最近激活 step；淘汰必须可记录。
8. **非阻塞**：池刷新不得阻塞 pre-step 的关键路径；慢检索只能后台更新。
9. **可清空**：任务切换、子 Agent 切换、压缩、授权变化时可安全清空/隔离。
10. **空合法**：没有合格候选时池为空，选择门 abstain。
11. **共享路径**：Initial Recall 与 Runtime Recall 使用同一池、同一选择门、同一 Ledger/Delta。
12. **全局预算**：active entries 之外的 per-need/in-flight/未合并/墓碑/索引也计入资源上限。
13. **去重边界**：池只提供候选；是否已知由 Ledger + Effective Context + Context Awareness 判定。

---

## 3. 数据模型

### 3.1 ActivationCandidate

```json
{
  "candidateId": "cand-01J...",
  "factRef": {
    "origin": "topic",
    "id": "F012",
    "factUid": null,
    "sourceUri": "viking://user/admin/memories/topics/.../",
    "nativeId": "F012",
    "revision": "r3",
    "docRevision": "d7",
    "registryGeneration": "g-2026-12-04T...",
    "assertionRevision": null,
    "sourceRevision": null
  },
  "snapshot": {
    "statement": "slot 默认值为 1；仅在单 cell 配置下成立。",
    "conditions": ["单 cell 配置"],
    "exceptions": ["多 cell 时默认值不同"],
    "evidenceLevel": "static",
    "assertionType": "assertion",
    "observedAt": "2026-11-28"
  },
  "scopeUri": "viking://user/admin/memories/topics/.../",
  "lane": "task",
  "activation": 0.72,
  "signals": [
    {"type": "task_similarity", "value": 0.81, "basis": "objective/attribute"},
    {"type": "entity_match", "value": 1.0, "basis": "slot"},
    {"type": "decision_slot", "value": 0.6, "basis": "df-..."},
    {"type": "dependency", "value": 0.4, "basis": "F010 requires F012"}
  ],
  "knownPenalty": 0,
  "redundancy": 0.2,
  "firstActivatedStep": 30,
  "lastActivatedStep": 34,
  "expiresAtStep": 42,
  "status": "active",
  "eviction": null
}
```

字段说明：

- `signals` 是排序依据，不是真实性证明。
- `snapshot` 只用于展示/匹配；不能直接注入未经重新读取的旧快照。
- `knownPenalty` 来自 Context Awareness；完全已知的候选不应进入池（或保留但标记 `fully_known`，只用于反查）。
- `redundancy` 是本候选与同池高分候选的语义/事实重叠程度。
- `status`: `active | stale | evicted | invalidated | consumed`。

### 3.2 PoolState

```json
{
  "sessionId": "s-...",
  "taskKey": "task:df-...",
  "contextEpoch": 3,
  "generation": "g-...",
  "capacity": {
    "soft": 24,
    "hard": 48,
    "bytesSoft": 65536,
    "bytesHard": 131072
  },
  "usage": {"items": 18, "bytes": 41200, "taskLane": 8, "localLane": 10},
  "lastRefreshStep": 34,
  "lastRefreshDurationMs": 120,
  "degraded": false,
  "entries": ["cand-...", "cand-..."]
}
```

容量数值只是**配置占位**，不是本文的验收常数。初始值必须由已有 `limits.maxCandidates`、单条事实平均字节和内存测量决定；见第 7 节。

### 3.3 事实引用与快照分离

- `factRef` 是不可变身份；
- `snapshot` 是可失效派生；
- 真正的注入内容必须由 `resolve(factRef)` 当前读取，或经 `qualifySelectedFacts` / `validityGate` 重新验证。

---

## 4. 激活计算

### 4.1 增量公式

对候选 `i` 在 step `t`：

```text
A_i(t) = clamp( lambda * A_i(t-1) + (1 - lambda) * S_i(t), 0, 1 )
```

```text
S_i(t) =
    w_task     * sim(task, fact)
  + w_local    * sim(localObservation, fact)
  + w_entity   * entityMatch(fact, entities)
  + w_slot     * decisionSlotMatch(fact, decisionFrame)
  + w_dep      * dependencyLink(fact, openNeeds)
  - w_known    * knownCoverage(fact)
  - w_redund   * redundancy(fact, selected)
  - w_stale    * stalePenalty(fact)
```

约束：

- `lambda`、`w_*` 不得在本文写死为“已验证最优”；必须通过消融实验校准。
- 权重只在 `[0,1]`，且正向权重归一；惩罚项单独扣减。
- 相似度只用于**候选发现**，不能直接作为 Need 证据。
- 完全已知的候选 `knownCoverage=1`，保留用于“知识驱动反查”，但不得参与注入选择。
- `stalePenalty` 包含过期日期、旧版本、来源 revision 变化。

### 4.2 任务级与局部级

| lane | 内容 | 更新速度 | 容量建议 |
| --- | --- | --- | --- |
| task | 总体目标、用户约束、架构决策、历史结论、长期限制 | 慢（只在新任务/阶段变化时重算） | 占池约 1/2 |
| local | 最近工具观察、当前对象、当前技术问题、局部实验、即将发生的决策 | 快（每个 step/工具事件） | 占池约 1/2 |

共享：

- 同一候选只保留一条，`lane` 可由 task/local 得分高者决定；
- 去重、淘汰、预算共用；
- 不建两个独立长期知识库。

实现建议：

- `taskKey` 由 `DecisionFrame.taskId + objective hash + scopeUri` 组成；任务目标变化时 `taskKey` 变化，触发 task lane 重建（不是删除长期知识）。
- local lane 绑定 `evidenceVersion`；工具观察、错误、冲突、压缩会 bump。
- 不允许 local lane 完全挤占 task lane：给 task lane 保留最低配额，但配额待实验。

### 4.3 激活信号来源

| 信号 | 来源 | 备注 |
| --- | --- | --- |
| task_similarity | TaskFrame.objective/ask/constraints + FactIndex/Topic 检索 | 可用 embedding 或 BM25；默认 hybrid |
| local_similarity | 最近工具参数/结果、当前实体 | 只取最近窗口，避免“只追随最近几步” |
| entity_match | `state.entities`、`DecisionFrame.entities` | 精确标识符优先；不能仅凭实体出现建 Need |
| decision_slot | `DecisionFrame.missingKnowledge`、pendingDecision | 槽位匹配比泛化相似度高 |
| dependency | `closeDependencies` / graph | 必要依赖优先保留 |
| known | Context Awareness / injected facts | 完全已知降权，不重复注入 |
| redundancy | 与池内高分段落的语义/数值重叠 | 防止同类结论占满 |
| stale | lifecycle/validity/revision/日期 | 过期直接 invalidated，不只是降权 |

---

## 5. 容量与淘汰

### 5.1 容量层级

```text
soft capacity：正常运行时目标上限；超过后只允许“高价值替换”
hard capacity：绝对上限；达到后拒绝新候选，除非能淘汰低价值项
bytes soft/hard：按快照文本 + 元数据估算；防止大事实撑爆内存
per-lane cap：防止 local 挤占 task
per-entity/per-topic cap：防止单一主题垄断
```

### 5.2 淘汰分数

不能只用 LRU/FIFO。候选 `i` 的保留价值：

```text
Keep_i =
    a1 * A_i
  + a2 * DecisionValue_i
  + a3 * Complementarity_i
  + a4 * DependencyValue_i
  - a5 * Redundancy_i
  - a6 * Cost_i
  - a7 * Staleness_i
```

其中：

- `DecisionValue_i`：候选是否能填补当前 `missingKnowledge` 槽；有具体决策 > 仅相关。
- `Complementarity_i`：与已保留集合的互补性；覆盖不同属性/条件/反例的候选加分。
- `DependencyValue_i`：是其他高分候选的必要依赖时加分。
- `Cost_i`：字节、注入 token、验证成本。
- `Staleness_i`：过期/旧版本/来源不可达。

淘汰规则：

1. 先淘汰 `status=invalidated`、scope mismatch、generation mismatch。
2. 再淘汰 `fully_known` 且无潜在 Need 反查价值的候选。
3. 再按 `Keep` 从低到高淘汰；同分时优先保留 task lane、必要依赖、反例槽位。
4. 不允许一次刷新清空全部 local lane；至少保留最近一次高价值观察的引用。
5. 淘汰必须记录 `eviction.reason`、`score`、`atStep`，供评估“有价值知识提前淘汰率”。

### 5.3 反例/限制槽位

为了防止“相似结论占满池”，保留少量专用槽位：

- 反例/失败经验；
- 条件/限制；
- 未决冲突；
- 用户约束。

这些槽位可以由低激活但高决策价值的候选占用；不能用纯相似度排序把它们全部淘汰。

### 5.4 全局附属缓存预算

只限制 active entries 不够。以下对象必须共享同一全局预算：

- per-need candidate cache（现有 app.mjs:792-801）；
- in-flight recall（RecallScheduler 的 promise/回调）；
- 尚未合并的检索结果（Topic + FactIndex + Fact API 多路返回）；
- 淘汰墓碑（用于指标，不得无限保留）；
- 重排序临时对象/分组组合；
- Session 级实体索引、decision/need 索引；
- 待重新验证的旧候选。

约束：

- 每类都有软/硬上限和 TTL；硬上限触发拒绝新增，不静默丢弃审计；
- 墓碑只保留有界窗口（例如最近 N 次淘汰），不是永久历史；
- 异步结果返回时必须校验 sessionId、agentId、taskKey、scopeUri、contextEpoch 与 revision；不匹配直接丢弃，不进入池；
- 旧任务迟到的结果不能污染新任务的池；
- 池容量指标必须同时报告“active entries”和“附属对象总量”，不能只报前者。

### 5.5 空池

- 没有候选、全部 invalidated、预算为 0、后端不可用且无缓存 → 空池。
- 空池不触发“填充”逻辑；Need 出现时走按需检索。
- 空池不是错误，不得用低质量候选填充。

---

## 6. 生命周期与一致性

### 6.1 状态机

```text
discovered -> active -> (consumed | stale | evicted | invalidated)
                 ^          |
                 +---------- reactivated（新证据/新决策）
```

- `discovered`：刚由检索/依赖闭包加入，未完成初次验证。
- `active`：通过初筛，可用于匹配。
- `consumed`：被某次选择使用；不删除，降权并保留审计，直到过期。
- `stale`：版本/时间/来源可疑；仍可用于反查，但注入前必须重新验证。
- `evicted`：容量淘汰；保留墓碑用于指标。
- `invalidated`：资格/作用域/生命周期硬失败；不得再用。

### 6.2 失效触发

| 事件 | 动作 |
| --- | --- |
| registry generation 变化 | 全池标记 stale；重新验证；不匹配丢弃 |
| source/assertion revision 变化 | 对应候选 invalidated，重新读取 |
| scope/project/子 Agent 变化 | 隔离或清空不匹配条目 |
| 任务目标/决策 key 变化 | task lane 重建；local lane 衰减 |
| 压缩 `surfaceOp.replace` | bump epoch；可见性未知候选标记；保留引用 |
| 后端不可达 | 标记 degraded；不把旧快照当 current |
| 新冲突/反证 | 更新冲突标记；保留双方，不平均 |

### 6.3 使用前重新验证

池命中后，注入前必须执行与现有选择器相同的门：

1. `validityGate`（lifecycle/eligibility/risk/generation/revision/expired）；
2. `qualifySelectedFacts`（Topic/FactIndex 的 KSC 解析）；
3. `revalidateGroups`（最终注入前）；
4. `checkApplicability`（平台/版本/scope/条件）；
5. `contextKnowledge.classify`（Known/partial/conflict）。

任何一步失败：丢弃该候选，回退到池外按需检索或 abstain；不得用“池里已有”作为跳过验证的理由。

### 6.4 与 Session Ledger / Effective Context 的接口

池不判断“已经知道”，只提供候选。去重必须走：

1. 精确身份：复用 P0 `canonicalAssertionKey`，即 `sourceUri` + (`assertionId` > `factUid` > `nativeId` > `id`) + `statementHash`；`scopeUri` 不替代具体来源，缺少来源时保持 unbound。语义是否完整覆盖由 `coverageSignature` / `SessionKnowledge.assess` 判断，不由身份 key 单独判断。
2. Session Ledger：是否曾经 persisted；
3. Effective Context：当前上下文是否可见；
4. Context Awareness：是否语义完整覆盖；
5. Knowledge Delta：只补缺失限定。

池条目带 `knownState` 只作为**派生提示**，不得替代最终检查：

- `activated`：仅在池；
- `historically_injected`：账本有记录；
- `effectively_available`：当前可见；
- `semantically_covered`：完整覆盖；
- `visibility_unknown`：压缩/截断后不可证明。

规则：

- `semantically_covered` 的候选可以留在池中供“知识驱动反查”，但不得参与注入组；
- `historically_injected` 但 `visibility_unknown` 不能永久抑制，也不能直接重注入；先查有效上下文；
- `effectively_available` 但 `conditional/not_applicable` 仍可能需要补充适用性说明；
- 池淘汰不删除 Ledger 记录；Ledger 窗口截断必须标记 incomplete。

---

## 7. 刷新与检索

### 7.1 刷新时机

- 新任务/阶段变化：重建 task lane。
- 新工具观察/错误/冲突：增量更新 local lane。
- 新 Need admit：优先匹配池；不足时补充检索。
- 定时/step 节流：每 N step 最多一次低优先级刷新；不得每 step 全量检索。
- 压缩：标记并重建可见性。

### 7.2 刷新预算

复用 `RecallScheduler` 的并发/超时/取消：

- 每 session 最大 in-flight；
- 每次刷新最大新增候选；
- 每次刷新最大后端调用；
- 刷新超时直接返回已有池，不阻塞 pre-step；
- 慢结果晚到：只更新池，不追溯修改当前请求。

### 7.3 池优先匹配

```text
for need in openNeeds:
  poolHits = pool.match(need)           # 语义 + 实体 + 槽位 + 依赖
  candidates = poolHits
  if candidates insufficient:
     candidates += await candidatesFor(need)   # 现有路径，池外补充
  run selection gates
```

“insufficient”不能只看数量：

- 没有覆盖 `requiredAttribute`；
- 缺少必要依赖；
- 只有 fully_known；
- 只有冲突/过期候选；
- 预算不足。

### 7.4 池外补充成功率

必须记录：

- `pool_hit`：Need 时池内已有可用候选；
- `pool_miss_supplement_ok`：池空/不足但按需检索成功；
- `pool_miss_supplement_fail`：按需也失败；
- `pool_stale_drop`：池命中但验证失败。

---

### 7.5 Initial Recall 的初始池

真实用户新 turn 的 Initial Recall 与池初始化共享同一路径：

1. 用户输入更新 TaskFrame/scope；
2. 从已有池取合格候选；
3. 不足时在 bounded sync 预算内按需检索（当前 syncBudgetMs=800、syncBackendCalls=1）；
4. 首请求前只返回“已准备且已验证”的候选；
5. 同时异步发起 task lane 的扩展检索；
6. 暂不必要但可能相关的知识只进池，不注入；
7. 超时/无候选记录 `initial_recall_timeout` / `initial_recall_no_candidate`，不降低资格门。

边界：

- 初始召回不能等所有候选检索完；也不能因为池未 warm 就跳过初始召回；
- 初始召回的候选仍走完整选择门、Ledger、Effective Context、Delta；
- 普通问句（R1 非 blocking）不能被当作“无需初始召回”；是否注入仍由决策价值决定，但候选准备不应只发生在异步路径。

## 8. 配置（建议，默认关闭）

```yaml
activationPool:
  enabled: false
  shadowOnly: true
  lanes:
    taskReserveRatio: 0.25
    localTtlSteps: 6
    taskTtlSteps: 24
  capacity:
    soft: 24
    hard: 48
    bytesSoft: 65536
    bytesHard: 131072
  refresh:
    everySteps: 2
    maxNewPerRefresh: 8
    maxBackendCallsPerRefresh: 2
    timeoutMs: 1200
  activation:
    lambda: 0.8
    weights:
      task: 0.30
      local: 0.25
      entity: 0.20
      decisionSlot: 0.15
      dependency: 0.10
    knownPenalty: 0.40
    redundancyPenalty: 0.25
  eviction:
    minKeep: 0.15
    counterexampleReserve: 2
    logEvictions: true
  globalBudget:
    perNeedCaches: 64
    inFlight: 4
    unmergedResults: 128
    tombstones: 64
    sessionIndexEntries: 512
  initialPool:
    enabled: false
    useBoundedSync: true
    syncBudgetMs: 800
```

说明：

- 数值是**实验起点**，不是生产承诺；必须由第 10 节指标校准。
- `shadowOnly` 在 Phase 2 保持 true；只有隔离 active 测试才可改。
- 所有数值必须有 schema 范围校验；非法值 fail loud，不静默回退。

---

## 9. 失败模式

| 失败 | 处理 |
| --- | --- |
| 池刷新卡住 | 超时取消；保留旧池；记录 duration/error |
| 候选爆炸 | hard cap + 淘汰；拒绝新增；记录 `pool_hard_cap` |
| 单一主题垄断 | per-topic/per-entity cap；冗余惩罚；反例槽位 |
| 旧候选残留 | 任务 key/epoch/generation 变化时失效；注入前重验 |
| 跨作用域 | 按 scope 分区；不匹配直接 invalidated |
| 缓存与后端冲突 | 以后端当前值为准；旧快照标记 stale，不静默覆盖 |
| 低价值填充 | 空池允许；`minKeep` 以下不保留 |
| 预取拖慢主路径 | 后台任务；pre-step 只读快照；严格超时 |
| 误把池当 Known | 池不写 state.injections；Context Awareness 只认注入记录/可见单元 |
| 附属缓存增长 | 全局预算；墓碑窗口；in-flight 上限；定期审计 |
| 旧任务迟到结果 | 校验 session/agent/taskKey/scope/epoch；不匹配丢弃 |
| Ledger 截断 | 标记 incomplete；旧记录不当作仍 Known |

---

## 10. 评估指标

| 类别 | 指标 |
| --- | --- |
| 容量 | 最大 items、最大 bytes、长任务稳定性、hard cap 触发次数 |
| 成本 | 单次刷新耗时、后端调用数、重排序成本、验证成本 |
| 命中 | Need 时池内可用比例、池外补充成功率、池命中但验证失败率 |
| 质量 | 有价值知识提前淘汰率、无效预取比例、冗余度、互补性 |
| 一致性 | 任务切换后陈旧候选残留、generation 失效正确率、跨 scope 泄漏数 |
| 收益 | 重复工具调用减少、重复实验减少、T0/T1 比例、任务耗时/Token |

不以“缓存命中率”作为唯一目标；高命中但低价值是失败。

---

## 11. 实现顺序（仅池）

1. **P-A 只读影子池**：从现有 candidates/recall 结果构建池，不改选择路径；记录命中/淘汰。
2. **P-B 增量刷新**：任务/工具事件触发；严格预算；仍不注入。
3. **P-C 池优先匹配**：选择器先查池；验证门不变；shadow 对照。
4. **P-D 淘汰/失效**：generation/revision/scope/epoch；指标。
5. **P-E 隔离 active**：只对测试会话启用；真实任务小样本。
6. **P-F 生产 shadow**：真实流量；不注入。
7. **P-G 生产 active**：另行授权，不在本阶段。

每一步都必须有独立回滚开关；池关闭时行为与当前 B0 完全一致。

---

## 12. 与现有模块的接口（建议）

不要求新增包；在现有 `core/` 下增加：

```text
core/activation/pool.mjs        # 数据模型、容量、淘汰、lane
core/activation/score.mjs       # A_i(t)、Keep_i、信号归一
core/activation/scheduler.mjs   # 复用 RecallScheduler 的刷新编排
core/activation/validate.mjs    # 使用前重验适配器
core/activation/metrics.mjs     # 池指标
```

现有接口复用：

- `core/runtime/recall.mjs:21` `RecallScheduler`
- `core/retrieval/router.mjs:97` `recall`
- `core/retrieval/fact-index.mjs:118` `FactIndex`
- `core/retrieval/fact-api.mjs:276` `FactApiClient`
- `core/select/validity.mjs:68` `assessKnowledgeValidity`
- `core/select/qualify.mjs:20` `qualifySelectedFacts`
- `core/select/dependency.mjs:9` `closeDependencies`
- `core/context/awareness.mjs:273` `classify`

不得在池层复制这些门的逻辑；只调用同一实现。

---

## 13. 验收门槛（池单独）

1. 关闭池时，选择结果与 B0 逐条一致（确定性回放）。
2. 开启池但不注入时，池容量/字节不超硬上限；长任务 1,000 step 不单调增长。
3. 任务切换后，旧 scope 候选注入数为 0。
4. generation/revision 变化后，旧候选注入数为 0。
5. 所有池命中都经过与 B0 相同的 validity/applicability/dependency 门。
6. 池命中率、提前淘汰率、无效预取率有可复现报告；不以单一命中率验收。
7. 真实任务中重复工具调用/重复实验的减少必须有对照组，不以回放代替。
