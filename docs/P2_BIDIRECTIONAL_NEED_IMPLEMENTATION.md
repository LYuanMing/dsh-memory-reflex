# P2 双向认知需求感知实现报告

生成日期：2026-12-05  
代码基线：`9f3090f`；本轮实现见 `git log` 当前提交  
实现范围：知识驱动的**潜在 Need proposal**，不是 Need，不是注入，不是工具阻断。

## 1. 目标与边界

P2 要解决的不是“再召回一次”，而是：

> 已经激活的知识，能否反过来指出当前任务遗漏了什么约束、历史失败、前提、冲突或反例？

这就是 Knowledge-driven Need Discovery。它与 Need-driven Recall 方向相反：

- Need-driven Recall：当前 Need → 检索知识；
- Knowledge-driven Need：已激活知识 → 发现当前任务没问、但可能影响决策的缺口 → 形成 proposal。

硬边界：

- 只允许 `agent/pre-step` 注入；本轮 proposal 没有注入权。
- 不阻塞工具，不强制新请求，不读取私有 CoT。
- proposal 不写入 `state.needs`，不进入 `admitNeed`，不改变 `messages`。
- 复杂语义保留 `potential/unknown`，不把词法缺失当成确定事实。
- 生产 Active/Tier2/sessionDedup 仍关闭。

## 2. 数据流

```text
当前任务/决策
  + 已激活事实（Activation Pool）
  + 可见上下文（contextKnowledge）
  + 行为意图（inferBehaviorIntent）
        ↓
derivePotentialNeeds
        ↓
proposal: {status:"proposal", authority:"proposal_only", reason, binding, provenance, impact, uncertainty, risk}
        ↓
state.potentialNeeds / potentialFacts
        ↓
（P3 才决定是否变成 Need；本轮到此为止）
```

代码入口：

- `core/need/bidirectional.mjs`：`inferBehaviorIntent`、`derivePotentialNeeds`、`summarizePotential`。
- `core/runtime/app.mjs`：在 `contextKnowledge` 之后调用；只有任务绑定、候选、缺口三者同时存在才产生 proposal。
- `core/activation/pool.mjs`：提供已激活事实，不参与“是否值得问”的最终判断。

## 3. 什么算潜在 Need

每个 proposal 必须同时具备：

1. **当前决策/行动绑定**：来自 `decisionFrame.objective/decisionKey`，或当前任务文本；没有绑定直接拒绝。
2. **具体缺口**：条件、例外、依赖、冲突、失败之一。
3. **候选来源**：来自 Activation Pool 的已激活事实，带 `factId/factKey/nativeId/sourceUri/activation`。
4. **决策影响**：说明如果不处理，可能影响哪一步。
5. **适用性与不确定性**：proposal 明确标注未验证、仅是线索。
6. **误提示风险**：proposal 不是建议，不自动渲染；P3 之前无注入权。

普通 `read`、`write`、`apply_patch`、`run_code` 本身不构成需求。只有工具结果带来新实体、冲突、成功绑定或披露，才可能触发观察型 discovery；潜在 Need 仍需要任务绑定。

## 4. 缺口分类

`derivePotentialNeeds` 按固定优先级给出 reason：

| reason | 触发 | 例子 |
| --- | --- | --- |
| `condition_gap` | 已激活事实有 `conditions`，当前上下文/任务没有覆盖 | “DAO 注册必须先确认 ACK 门控” |
| `exception_gap` | 事实有 `exceptions`，当前任务没有提到 | “无 ACK 时不得注册” |
| `dependency_gap` | 事实 `dependsOn` 未被确认 | “路由表版本依赖 registry generation” |
| `conflict_gap` | 可见上下文与事实冲突 | 当前值 5000，历史值 3000 |
| `failure_gap` | 行为意图是 implementing/recovering，事实描述历史失败 | “上次实现出现 NO_ROUTE” |
| 无 | 事实相关但没有缺口/冲突/失败 | 只记录激活，不提案 |

行为意图由公开任务文本、工具名、错误、重复与新颖度推断：

- `recovering`：错误/失败/重试；
- `repeating`：同一对象重复出现；
- `implementing`：实现/新增/接入；
- `modifying`：修改/替换；
- `searching`：查找/确认；
- `verifying`：验证/测试；
- `none`：没有足够信号。

意图只是 proposal 的一个输入，不是对用户心理的断言。

## 5. 去重与预算

- 同一 fact 在一个 turn 只提一次（`potentialFacts`）。
- 每个 turn 最多 `potentialNeed.maxPerTurn`，默认 2。
- 已由 open Need 覆盖的 fact 不再提案。
- `minRelevance` 默认 0.25；实体命中可降低词法要求。
- `minActivation` 默认 0，避免低激活但真缺条件的候选被误杀；是否值得进入 P3 由后续可靠性门决定。
- proposal 不占注入预算，不写 injection ledger。

## 6. 运行时保证

`discoverPotentialNeeds` 只写：

- `state.potentialNeeds`；
- `state.potentialFacts`；
- `state.potentialThisTurn`。

它不调用：

- `detectAndAdmit`；
- `state.needs.set`；
- `formatInjection`；
- `agent.inject`；
- 任何工具执行路径。

因此 proposal 对模型不可见，除非未来 P3 显式接入。测试 `potential-need.test.mjs` 第 1 条直接断言 `d.messages.length===1`、`state.injections.size===0`，且 `state.needs` 中不存在 `ruleId="P-KNOWLEDGE"` 的 Need。

## 7. 评测结果

`eval/p2-need-perception.mjs` 使用确定性事实和决策帧，不调用模型、不访问网络、不写生产状态。

结果：**11/11 pass；5 个 proposal，6 个弃权**。

| 用例 | 期望 | 实际 |
| --- | --- | --- |
| 任务相关事实缺条件 | condition_gap | condition_gap |
| 条件已在可见上下文 | none | none |
| 历史例外 | exception_gap | exception_gap |
| 未确认依赖 | dependency_gap | dependency_gap |
| 实时冲突 | conflict_gap | conflict_gap |
| 重复失败 | failure_gap | failure_gap |
| open Need 已覆盖 | none | none |
| 无任务/决策绑定 | none | none |
| 中性事实无缺口 | none | none |
| 无激活候选 | none | none |
| potentialNeed 关闭 | none | none |

输出：`docs/P2_NEED_PERCEPTION_EVALUATION.json`。

## 8. 未解决语义案例

这三类保留为 `unresolved`，不强行判定：

1. **“ACK 门控已确认”是什么**
   - 可能是任务前置条件、实现细节、或已经满足的环境事实；
   - 字符串缺失不能证明它未满足；
   - 当前只在没有可见覆盖时提出 condition_gap proposal。

2. **“NO_ROUTE”是失败还是控制流**
   - 同一错误码可能是错误路径，也可能是协议预期分支；
   - 当前只作为 failure_gap 线索，不判定根因。

3. **同对象新增条件是替代还是补充**
   - 新条件可能 supersede 旧范围，也可能只是新增适用条件；
   - 当前 proposal 不决定 supersede/add，交给 P3 的版本与适用范围门。

## 9. 与 P1 的关系

- P1 的 Activation Pool 提供“已激活事实”；
- P2 只从这些事实中找缺口，不自行检索新知识；
- 如果池里没有候选，P2 弃权，不做无候选的猜测；
- 如果 P1 discovery 没命中，P2 不会凭空产生 proposal。

这保证 P2 不绕过 P1 的来源与激活边界。

## 10. 测试与证据

- `test/integration/potential-need.test.mjs`：7/7。
  - proposal only、不注入、不 admit；
  - 条件已覆盖不提案；
  - 例外、neutral、同 fact 去重、maxPerTurn=1；
  - 直接 derive 的 binding/gap/open-need 拒绝。
- `eval/p2-need-perception.mjs`：11/11，输出 `docs/P2_NEED_PERCEPTION_EVALUATION.json`。
- 标准全量：678 tests / 660 pass / 0 fail / 18 skipped，`docs/evidence/tests-p1p2-20261205.txt`。

## 11. 未完成 / 下一步

1. P3 之前 proposal 没有注入权；不能把“已提案”说成“已帮助”。
2. 语义判断仍是词法/实体/覆盖规则，不是模型语义；复杂同义、反讽、跨语言可能漏报或误报。
3. 没有长期误报率、用户采纳率、任务成功率。
4. 没有把 proposal 与真实失败轨迹做因果对照。
5. 生产开关仍关闭；full live 已随本轮 678/678 跑过，但不等于 P2 的语义 proposal 已被真实模型使用或采纳。

## 12. 验收口径

可声明：

- P2 的知识驱动潜在 Need 已在隔离路径实现；
- proposal 的绑定、来源、缺口、影响、不确定性、风险字段齐全；
- proposal 不注入、不 admit、不阻塞工具、不读私有 CoT；
- 11 个确定性语义用例全部符合预期；
- 678 项工程测试通过。

不可声明：

- P2 已提升任务成功率；
- proposal 的语义判断已达到生产可靠性；
- 可以把 proposal 直接注入；
- 生产 Active 可以开启。
