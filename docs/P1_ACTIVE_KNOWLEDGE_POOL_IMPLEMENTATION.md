# P1 有限动态知识激活池实现（P1_ACTIVE_KNOWLEDGE_POOL_IMPLEMENTATION）

- 日期：2026-12-05
- 仓库：`D:/OpenVikingData/dsh-memory-reflex`
- 状态：隔离实现完成，默认关闭；生产仍 `mode=shadow`
- 依据：用户 m52311 §9、§11；冻结文档 `ACTIVE_KNOWLEDGE_POOL_DESIGN.md`（局部身份规则已对齐 P0）

## 1. 池的边界

`core/activation/pool.mjs` 的 `ActivationPool` 是**会话级有界候选缓存**，不是：

- 知识库；
- Known 索引；
- Need；
- 注入队列；
- 长期检索的硬边界。

进入池不等于 Agent 已经掌握知识，也不写 `SessionKnowledge`。池命中后仍必须重新执行：

1. 来源与 scope 校验；
2. Registry Generation / Assertion Revision / Source Revision 校验；
3. lifecycle / validity / 权限；
4. semantic coverage 与必要性；
5. 预算、选择、事务与最终去重。

缓存命中不能绕过任何资格门。空池和未填满的池都是合法状态。

## 2. 统一身份

池不重新定义身份，直接复用 P0：

```text
candidateFactKey(fact)
  = canonicalAssertionKey
  = sourceUri + (assertionId > factUid > nativeId > id) + statementHash
```

- 无具体 `sourceUri` 的事实（unbound）不进入池。
- 同一 `factUid` 的不同 Assertion 是两个 key，不合并。
- 同一局部 `F001` 在不同 Topic、不同 source 下不合并。
- revision 不进入 key；语义覆盖由 `coverageSignature` / `SessionKnowledge.assess` 判断。

## 3. 结构与容量

两个逻辑 lane 共享容量：

| lane | 默认 TTL | 用途 |
| --- | --- | --- |
| task | 24 steps | 当前任务语义、决策槽、必要依赖 |
| local | 6 steps | 当前操作对象、工具观察、局部上下文 |

默认配置：

```yaml
activationPool:
  enabled: false
  shadowOnly: true
  capacity: { soft: 24, hard: 48, maxBytes: 65536, maxBytesHard: 131072 }
  lanes: { taskReserve: 0.25, localTtlSteps: 6, taskTtlSteps: 24 }
  refresh: { everySteps: 2, maxNewPerRefresh: 8, maxBackendCallsPerRefresh: 2, timeoutMs: 1200 }
  activation:
    lambda: 0.8
    weights: { task: 0.30, local: 0.25, entity: 0.20, decision: 0.15, dependency: 0.10 }
    knownPenalty: 0.40
    redundancyPenalty: 0.25
  eviction: { minKeep: 0.15, counterexampleReserve: 2 }
  limits: { perNeed: 64, inFlight: 4, unmerged: 128, tombstones: 64, sessionIndex: 512 }
```

有界对象：

- active entries（soft/hard 与 bytes）；
- tombstones（64）；
- `byNeed` 索引（512）；
- 同一 fact 每 step 只激活一次（`activationSeen` 上限 512）；
- 调度器的 per-need、in-flight、unmerged 上限由配置声明，队列本身仍由现有 recall scheduler 持有。

## 4. 激活公式

```text
S = 0.30*task + 0.25*local + 0.20*entity + 0.15*decision + 0.10*dependency
    - 0.40*known - 0.25*redundancy - 0.15*stale
A(t) = 0.8*A(t-1) + 0.2*S
```

信号来源：

- task：当前任务文本与事实的 bigram containment；
- local：最近工具观察/最后观察；
- entity：事实实体与当前实体集合命中；
- decision：Need 的 decision id 与 DecisionFrame 一致；
- dependency：事实有 `dependsOn`；
- known：`SessionKnowledge.isKnown(fact)`；
- redundancy/stale：配置与生命周期预留，当前主要由 key 去重和 TTL 处理。

同一 fact 在同一 step 只允许一次 `noteActivation`。召回、选择和重复异步回调不会把同一信号叠加成更高激活；这是 P1 的“明显重复信号过滤”，不是完整的防自我强化评价。

## 5. 淘汰

`_enforce(step)`：

1. 先过期：TTL 到期的条目写 tombstone，不静默刷新。
2. soft 超限或 bytes 超限时，按 keep 选最低：
   ```text
   keep = 0.55*activation + 0.20*decisionValue + 0.10*complement
        + 0.10*dependency - 0.20*staleness - 0.05*cost
        + 0.35*pinned
   ```
3. 不是 FIFO/LRU；优先保留高激活、决策价值、互补性和依赖。
4. pinned（反例/限制）可超过 soft，但不能超过 hard；全部 pinned 时按最旧时间兜底。
5. tombstone 有界；淘汰后同一事实可因新证据重新入池，不会被永久禁止。

## 6. 匹配与接入

`match(need,{step,limit})`：

- 只读池，不创建 Need，不写 Known。
- 用问题文本 bigram containment、实体命中、decisionValue 计算 relevance。
- relevance < 0.25 不返回。
- score = 0.55*activationNorm + 0.35*relevance + 0.10*complement。
- 返回 top-N；不改变 Need 状态。

`app.onPreStep` 的顺序：

1. Detector 产生 Need。
2. 先 `matchActivationPool`；命中则把候选放进该 Need 的 `view.candidates`，跳过同步后端。
3. 未命中且符合 Initial Recall 条件，才走有界同步。
4. 所有候选仍走 `select` 的 validity → necessity → coverage → qualification → revalidate。
5. 注入成功后 `noteActivation` 更新池，但不把注入当成唯一信号。

`onToolResult` 在提取前调用 `observeActivationPool`：只对与工具结果文本/实体匹配的池条目提高 local activation，不创建 Need、不注入。`warmActivationPool` 只在 `decisionFrame.missing>=1` 时投机预热，neutral 指令不检索。

## 7. 测试

`test/unit/activation-pool.test.mjs` 11 条，全部通过：

1. 空池合法，match 不创建 Need。
2. unbound 事实不以局部 id 入池。
3. 相关候选返回且不写 Known。
4. local lane 过期，task lane 保留。
5. 淘汰按 activation 而非插入顺序。
6. pinned 不因 soft cap 被删。
7. 字节上限也触发淘汰。
8. 同一 canonical 断言跨 revision 只有一条。
9. 同 source/statement、不同 local id 保留两条。
10. known/redundant 降 activation。
11. invalidate/clear 清理有界状态。

集成测试 `test/integration/initial-recall.test.mjs` 覆盖池命中零后端、池观察不注入、重复激活不叠加。

全量：标准 657 / 639 pass / 18 skipped；full live 657/657、0 skip；证据 `docs/evidence/tests-p0p1-20261205.txt`、`docs/evidence/tests-live-p0p1-20261205.txt`。

## 8. 已知限制

1. `refresh.everySteps/maxNewPerRefresh/maxBackendCallsPerRefresh` 已进入配置与校验，但当前没有独立的周期刷新循环；池通过 Initial Recall、异步召回、选择回写和工具观察增量更新。周期刷新留给 P1 后续或 P2。
2. `shadowOnly` 已配置和校验，但当前没有独立的 shadow-only 池副本；shadow 模式仍更新同一个会话池，只是不注入。生产默认关闭，未启用。
3. `lanes.taskReserve`、`eviction.counterexampleReserve` 已保留在配置中，尚未作为硬性容量保留策略执行。
4. `redundancy/stale` 主要是预留信号；P1 只做 key 去重、TTL 和 known penalty，不做完整可靠性/认知偏差评价。
5. 池不替代长期检索；pool miss 必须继续走后端补充检索。
6. 没有 I0–I3 消融和峰值内存实测；`P1_EVALUATION.json` 中相关项为 `NOT_MEASURED`。
