# P1 Initial Recall 实现（P1_INITIAL_RECALL_IMPLEMENTATION）

- 日期：2026-12-05
- 仓库：`D:/OpenVikingData/dsh-memory-reflex`
- 状态：隔离实现完成，默认关闭；生产仍 `mode=shadow`
- 依据：用户 m52311 §8、§10、§11

## 1. 目标与非目标

Initial Recall 只解决一个问题：**真实用户新输入后的第一次模型请求之前，是否需要用一次有界同步召回，把当前任务真正需要的知识准备好。**

它不是“每条用户消息都必须检索”，也不是把所有候选提前注入。进入候选池不等于 Known；候选仍要经过 validity、necessity、coverage、qualification、预算和事务路径。

不包含：

- 生产 Active；
- 每个 Need 独立预算；
- 无上限的同步等待；
- 用 Initial Recall 绕过 `R1.blocking` 或资格门；
- P2 双向潜在 Need、P3 Knowledge Delta。

## 2. 入口

`core/runtime/app.mjs` 的 `onPreStep` 中：

```text
newUserTurn = payload.turn !== state.turn
real user message = role=user 且 source.kind=user
```

只有同时满足以下条件才进入 Initial Recall 同步路径：

1. 是本 turn 的第一次 pre-step（`newUserTurn`）。
2. 真实用户消息，不是 checkpoint、delegation、插件消息或内部机器信封。
3. `initialRecall.enabled=true`。
4. `initialRecall.answerQuestions=true`。
5. Need 规则是 `R1 / R7 / R12 / R14` 之一，且不是已被池命中的 Need。
6. 该 Need 当前没有候选。

`R2` 约束、`R3/R4` 工具错误等 blocking Need 仍走原有的 blocking 同步路径；Initial Recall 不改变它们的 `blocking` 字段。

## 3. 预算与超时

配置默认：

```yaml
initialRecall:
  enabled: false
  useBoundedSync: true
  answerQuestions: true
  asyncPoolWarm: true
  syncBudgetMs: 800
  syncBackendCalls: 1
  maxSyncNeeds: 1
```

- 预算是整个 Initial Recall 关键路径共享的上限，不是每个 Need 或每个后端独享。
- `budget.reserveSync(..., syncLimit)` 的 cap 为 `min(initialRecall.syncBackendCalls, budgets.syncBackendCalls)`。
- `recallFor({sync:true,budgetMs})` 使用该预算；router、FactIndex、Fact API 都检查 deadline。
- 超过 deadline 时，结果被丢弃，`items/documents` 清空，加 `sync_deadline_elapsed`，标记 `degraded/timedOut`；不会把未完成候选注入首请求。
- 超时后的异步结果不得强制产生新 step 或工具操作。
- 没有合格候选时正常继续模型请求；允许“准备了但选择 abstain”。

`800ms` 是初始实验值，不是经过真实测量后的最优值。当前没有生产延迟数据。

## 4. 流程

```text
onPreStep
  → 识别真实用户新 turn
  → Need Detector / admission
  → 先查 ActivationPool.match(need)
      命中：直接把池候选放入该 Need 的候选，跳过同步后端
      未命中：initialQuestion 且无候选 → syncNeeds
  → 共享预算 reserveSync
  → recallFor(sync_initial, budgetMs=800)
  → 候选合并 / FactIndex / Fact API / 统一 selection
  → validity → necessity → coverage → qualification → revalidate
  → 事务 / 注入
  → 异步 noteActivation 更新池
```

关键行为：

- 池命中优先于后端；命中不会创建 Need，也不会写 Known。
- 同 turn 后续 step 不再重复花 Initial Recall 预算。
- 如果池命中，`initialRecallRan` 不被置为 true，但该 Need 已有候选，不会再次同步；池的异步预热由 `stimulusNeedCount===0` 条件避免与 Need 召回重复。
- `warmActivationPool` 只在 `decisionFrame.missing >= 1` 时投机预热；neutral 指令不产生后端调用。
- `initialRecall.enabled=true` 在配置层要求 `activationPool.enabled=true` 且 `useBoundedSync=true`。
- 所有功能默认关闭；关闭时 B0 路径不变。

## 5. 测试

`test/integration/initial-recall.test.mjs` 8 条，全部通过：

1. 新 turn 非 blocking R1 在首请求前恰好一次同步召回。
2. neutral 新 turn 无知识缺口不预热池。
3. 同一 fact 同一步的重复激活不叠加。
4. 同 turn 后续 step 不再花预算。
5. 池命中零后端调用，仍经过选择后注入。
6. 同步超过 deadline 时丢弃，不注入。
7. Initial Recall 关闭时 R1 仍异步，不使用 sync 预算。
8. 真实工具观察提高匹配池条目的 activation，但不注入。

相关全量：标准 657 / 639 pass / 18 skipped；full live 657/657、0 skip；证据 `docs/evidence/tests-p0p1-20261205.txt`、`docs/evidence/tests-live-p0p1-20261205.txt`。

## 6. 真实 DSH 观测

`eval/dsh-request-observation.mjs` 使用隔离 DSH headless profile、真实 Agent Loop、真实 Session、本地 OpenAI-compatible Provider 和本地 OpenViking mock，捕获实际序列化请求：

| 场景 | 结果 |
| --- | --- |
| first-user-turn | 首请求含 1 个 Reflex 块，F001 commitTokenThreshold=12000；OV 1 次 |
| resume-same-session | 无新增块，复用历史块；OV 0 次 |
| new-session-same-question | 新 Session 重新注入；OV 1 次 |
| tool-error-next-step | R3 触发 1 次有界召回，候选 3，选择 abstain；无错误注入 |
| unrelated-new-session | 0 注入，0 后端调用 |

证据：`docs/evidence/dsh-request-observation-20261205.json`、`.md`。

这证明真实 DSH 的请求构造、注入时序、跨 turn 去重和 Session 隔离；不证明模型认知收益，也不证明生产请求覆盖。Provider 捕获的是实际 HTTP 请求体，不是插件自造的 mock request。

## 7. 已知限制

1. 只有 `R1/R7/R12/R14` 新 turn 进入 Initial Recall；其他规则依赖原有 blocking 或异步路径。
2. `maxSyncNeeds` 当前实际只选一个 Need 进入同步，配置值保留。
3. 延迟、首请求候选准备率、真实必要知识错误抑制率尚未做 I0–I3 消融；P1_EVALUATION.json 中相关项为 `NOT_MEASURED`。
4. 生产 `requestEvidence` 仍是 `surface_inferred`；隔离观测不能升级为生产 verified。
5. `context.awareness` 默认关闭，Initial Recall 的 Known 判断在 `sessionDedup.enabled=false` 时仍走旧 known 路径；两者同时开启才是完整新架构路径。
6. 不修改 `R1.blocking`，也不修改 DSH runtime。
