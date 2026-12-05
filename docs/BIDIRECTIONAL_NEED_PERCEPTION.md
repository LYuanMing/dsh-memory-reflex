# 双向认知需求感知（BIDIRECTIONAL_NEED_PERCEPTION）

- 文档版本：1.2（2026-12-05 Phase 1 契约冻结；v1.1 为 2026-12-04）
- 状态：设计，部分机制已有原型
- 关联：`REFLEX_COGNITIVE_ARCHITECTURE.md`、`ACTIVE_KNOWLEDGE_POOL_DESIGN.md`
- 核心命题：认知需求不是某种语言表达，而是“当前决策需要的知识”与“Agent 当前实际掌握的知识”之间的差距。


> **Phase 1 契约冻结（2026-12-05）**：依据用户 m51734 裁决，本文件纳入 v1.2 冻结契约。冻结的是设计契约，不是产品验收。P0 只实现 Session Knowledge State（隔离、默认关闭）；Initial Recall、Active Pool、Bidirectional Need、Knowledge Delta 仍属 P1-P3。生产 Active/Tier2、工具 suspend/resume、生产 DSH Runtime 修改、官方 OpenViking 插件修改继续禁止。冻结清单与文档哈希见 `PHASE1_CONTRACT_FREEZE.md`。


---

## 0. 结论

当前实现是**单向下行**：

```text
事件/规则 → Need → 检索 → 选择 → 注入
```

升级后保留这条路径作为高精度入口，并增加一条**上行**路径：

```text
激活候选 → 反查当前决策槽 → 发现可能被忽略的缺口 → 审慎准入
```

两条路径共享：

- 同一个 `DecisionFrame` / `NeedFrame`；
- 同一个候选池与选择门；
- 同一个 Known / Required / Available 语义；
- 同一个注入与反馈路径。

关键约束：

1. 不能因为“知识相关”就制造 Need。
2. 不能因为“工具参数出现关键词”就直接召回。
3. 不能因为“没有关键词”就否定需求存在。
4. 潜在 Need 必须说明具体决策、缺口、候选、影响和适用条件；否则只留在池中。
5. 任何 Need 都可以 abstain；潜在 Need 的准入必须有更充分的决策影响与错误引导风险证据。更严的证据要求不等于人为规定更低的注入比例；真实潜在需求在满足资格、资源和收益要求时应允许被发现。

---

## 1. 现状审计

### 1.1 现有显式入口

`core/need/detector.mjs:87-100`：

| 规则 | 触发 | kind | gap | blocking | 备注 |
| --- | --- | --- | --- | --- | --- |
| R1 | 用户消息含问句 | knowledge | definition | 否 | 排除非记忆查询/命令式检查 |
| R2 | 用户消息含约束 | constraint | condition | 是 | 先剥离已知从句 |
| R3 | 工具错误 | recovery | failure_cause | 是 | 主恢复入口 |
| R4 | 重复工具错误 | counterevidence | failure_cause | 是 | 有重复签名 |
| R5 | 工具开始且出现新标识符 | knowledge | definition | 否 | 只看 description/query/intent/reason/purpose 等自然语言意图 |
| R7 | 历史指代 | knowledge | definition | 否 | “之前/上次/历史上” |
| R9 | 上下文压缩 | recovery | condition | 否 | 条件恢复 |
| R10 | 空工具结果 | recovery | failure_cause | 是 | |
| R11 | 与已注入事实冲突 | counterevidence | counterexample | 否 | |
| R12 | 用户纠正 | counterevidence | counterexample | 否 | |
| R13 | 成功观察中的新标识符/绑定 | knowledge | definition/step | 否 | 默认 off；strict 才启用 |
| R14 | 默认参数询问 | knowledge | parameter | 是 | |

### 1.2 现有知识驱动原型

`core/need/provisional.mjs:17-74`：

- 前提：`config.provisional.enabled=true`（默认 false）；
- 只处理 `DecisionFrame.pendingDecision` 且 `missingKnowledge` 非空；
- 只查本地缓存（`view.facts`），不调用后端；
- 对缓存事实按 `rankFacts` 打分，取 top 3；
- 命中后创建 `confidence=0.35` 的 `provisional` need，仍走 `detector.admit` 和完整选择门；
- 同一 `decisionKey|entity|attribute` 在相同 `evidenceVersion/epoch` 下不重复。

这是“知识驱动 Need”的窄原型，但不是完整机制：

- 不能从候选本身反查决策；
- 不能跨任务/步骤持续激活；
- 不处理适用性/可靠性；
- 默认关闭，且只在已有 missingKnowledge 时工作。

### 1.3 当前缺口

1. **Known 不完整**：`DecisionFrame.knownKnowledge` 只来自注入记录；用户消息、工具结果、当前可见上下文未统一纳入（Context Awareness 可补但默认关闭）。
2. **Required 只来自 open needs**：`requiredKnowledgeFor(openNeeds)` 只遍历 open need；没有“即将发生的决策”本身产生的槽。
3. **Available 缺失**：没有池；`candidatesFor(need.id)` 只有 need 之后才有。
4. **行为意图缺失**：工具开始只用于 R5 的窄检测；没有“探索性 vs 执行性”分类，也没有“重复历史实验/重复源码分析”的识别。
5. **潜在 Need 缺失**：只有 provisional 原型；没有决策影响、适用条件、错误引导风险。
6. **assistant 公开计划不触发**：`app.mjs:1590-1595` 只记录 usage/feedback；不解析下一步动作。
7. **资源抑制不可解释**：Jaccard 0.55、`maxOpen=4`、每 turn 4、3 步去抖会抑制长尾需求；当前只记录拒绝原因，不记录“被抑制的需求后来是否关键”。

---

## 2. 统一认知状态

### 2.1 Known

Known 是“当前有效模型请求中可见的知识”，不是“系统曾经检索到的知识”。

来源：

- 真实用户消息（role=user 且 source.kind=user）；
- 工具结果/工具消息；
- 已注入且未被压缩的 memory-reflex 块；
- Native Auto Recall 消息（source.kind=plugin:openviking-memory；只证明消息在上下文，不证明模型采用）；
- 压缩摘要中仍可见的片段（visibility=summary）；
- 当前可见的 assistant 公开文本（只能证明“说过”，不能证明“知道”或“正确”）。

实现复用：

- `core/context/awareness.mjs` 的 `contextUnitsFromMessages` / `contextUnitsFromLog` / `classify`；
- `core/select/pipeline.mjs` 的 `isKnown`（按 factId/revision/factUid/native statement）；
- `core/runtime/app.mjs:1190-1214` 的 injectedFactIds/knownFactRevisions 构建。

限制：

- 部分提及不等于完整掌握；`classify` 已区分 `partially_known` / `condition_missing` / `evidence_insufficient`。
- 旧版本可见不等于当前适用；`outdated/conflicted` 必须保留。
- 可见性未知（压缩/日志缺失）必须标 `visibility_unknown`，不能默认 Known。

### 2.2 Required

Required 是“完成当前 pendingDecision 或即将执行动作所需的槽”。

来源：

1. 现有 open needs 的 `structure.focus/requiredAttribute/conditions/evidenceRequired`；
2. DecisionFrame 的 `pendingDecision` 推导出的槽（新增）；
3. 行为意图（工具调用/公开计划）推导出的槽（新增）；
4. 用户约束/任务目标隐含的槽（只在高置信时）。

槽的结构：

```json
{
  "slotId": "slot-...",
  "decisionKey": "df-...",
  "focus": "slot",
  "attribute": "parameter|condition|version|step|counterexample|failure_cause|definition",
  "conditions": ["单 cell"],
  "requiredFor": "decide|execute|recover",
  "confidence": 0.62,
  "basis": [
    {"type": "pending_decision", "ref": "df-..."},
    {"type": "tool_intent", "ref": "call-..."}
  ]
}
```

### 2.3 Available

Available = 激活池中通过初筛的候选 + 按需检索可返回的候选。

- 池中候选不等于可注入；仍需 validity/applicability/dependency/context/gain。
- Available 的计算不能依赖 Need 已存在；这正是“提前激活”的意义。
- 后端不可用时，Available 只包含池中已验证的引用；不得把未验证快照当可用。

### 2.4 Candidate

```text
Candidate = (Required - Known) ∩ Available
```

实现是语义覆盖，不是 ID 差集：

- 用 `necessity.answerShape/assessGapCoverage` 判断候选是否回答该 gap；
- 用 `context.awareness.classify` 判断 Known/partially_known；
- 用 `dependency.closeDependencies` 判断必要依赖；
- 用 `validity` 和 `applicability` 判断可用性。

### 2.5 Session 覆盖与去重边界

Known 必须是“当前 Session、当前有效上下文”的 Known，不是历史注入集合：

| 状态 | 是否阻止重复注入 | 说明 |
| --- | --- | --- |
| Activated | 否 | 只在池，未进入上下文 |
| Historically Injected | 否 | 账本有 persisted，但当前可能已压缩/截断 |
| Effectively Available | 否（需语义判断） | 当前可见，但不一定完整覆盖 |
| Semantically Covered | 是 | 命题、条件、否定、单位、版本完整 |

接口：

- 精确身份：factUid > (sourceUri, assertionId, revision) > (origin, nativeId, statementHash)；nativeId 不是全局身份。
- 语义覆盖：复用 Context Awareness；禁止只用 Jaccard/embedding。
- 部分覆盖：只补 Knowledge Delta，不判 fully_known。
- 压缩/截断后：visibility_unknown；先查有效上下文，不能永久抑制。
- 跨 turn 保留 Ledger；跨 Session 不继承 Known；子 Agent 以自身上下文为准。

潜在 Need 在准入前必须查这四态；若 Semantically Covered，直接关闭，不再制造 Need。

---

## 3. 行为意图感知

### 3.1 可用信号

只使用公开可观测信息：

| 信号 | 来源 | 能说明什么 | 不能说明什么 |
| --- | --- | --- | --- |
| 任务目标/约束 | TaskFrame | 长期方向 | 当前具体缺口 |
| pendingDecision | DecisionFrame | 当前决策 | 决策是否正确 |
| 工具名/参数 | tools/pre-execute | 即将执行的动作 | Agent 的隐藏意图 |
| 工具自然语言意图 | description/query/reason/purpose | 动作目的 | 完整推理 |
| 工具结果 | tools/result | 观察/错误/空/冲突 | 是否正确理解 |
| assistant 公开文本 | assistant/message | 公开计划/下一步动作/操作对象 | 私有 CoT 或未公开意图 |
| 重复调用历史 | state.execHistory | 重复探索/重复失败 | 为什么重复 |

不使用：

- 隐藏 reasoning/CoT；
- 模型内部概率；
- 未公开的草稿；
- 对 assistant 文本的“心理推断”。

### 3.2 探索性 vs 执行性

| 类型 | 例子 | 默认是否建 Need |
| --- | --- | --- |
| 探索性 | read/grep/search/diagnose/查看日志 | 通常不；除非重复历史探索、明确问句、失败/空结果 |
| 执行性 | write/apply_patch/run_code/flash/install/config | 仅当存在具体决策槽且缺知识时，才考虑潜在 Need |
| 恢复性 | 错误/失败/空结果 | 走 R3/R4/R10，已有路径 |
| 确认性 | 运行测试/验证实验 | 成功本身不建 Need（R13 off）；失败走恢复 |
| 决策性 | 选择方案/改参数/替换架构 | 高价值，优先潜在 Need |

规则：

- 疑惑词/“待验证”不是必要条件；没有这些词时，也能从公开计划、动作、对象、Tool Call 识别意图。
- 普通 read/write/apply_patch/run_code 本身不构成 Need。
- 工具参数出现关键词不等于需求；没有关键词也不等于没有需求。
- 执行性动作的价值来自“决策后果”，不是工具名。
- 探索性动作如果重复了历史已研究过的对象，可以构成“重复探索”缺口；但必须引用历史事实/实验记录，不能只凭相似。
- 成功工具结果可以更新 Context State/Available（新对象、条件变化、反证、新决策槽）；不能因为成功机械建 Need，也不能忽略它。

### 3.3 行为意图对象

```json
{
  "intentId": "intent-...",
  "kind": "explore|execute|recover|verify|decide",
  "tool": "run_code",
  "action": "修改 slot 配置并重跑实验",
  "target": {"entity": "slot", "attribute": "parameter"},
  "decisionKey": "df-...",
  "reversible": true,
  "cost": "medium",
  "basis": ["tool_intent", "task_frame", "recent_observation"],
  "confidence": 0.66
}
```

生成规则（确定性优先）：

1. 从工具名 + 自然语言意图 + 参数提取动作/对象；
2. 与 TaskFrame/DecisionFrame 对齐，得到 decisionKey；
3. 判定 explore/execute/recover/verify/decide；
4. 只对 execute/decide 且 reversible=false 或 cost>=medium 的动作，进入潜在 Need 候选；
5. 其他动作只更新池，不建 Need。

---

## 4. 显式 Need 与潜在 Need

### 4.1 Explicit Need

保留现有 R1–R14。特点：

- 有明确事件证据（用户问句、约束、错误、空结果、冲突、压缩）；
- 置信度较高；
- 可以直接进入现有 admission；
- 仍要经过完整选择门。

### 4.2 Potential Need

定义：

> 当前存在一个具体的 pendingDecision/即将执行动作；激活池中的候选表明该决策可能缺少一个会影响选择的知识槽；但 Agent 没有显式表达这个缺口。

必要证据（全部满足才可进入候选）：

1. **具体决策**：`decisionKey` 非空，且 `pendingDecision` 或执行性 intent 存在。
2. **具体槽**：`focus + requiredAttribute + conditions` 明确。
3. **候选覆盖**：至少一个池内候选能回答该槽（语义覆盖，不只是相似）。
4. **未知**：Known 未完全覆盖该槽（Context Awareness 不是 fully_known）。
5. **决策影响**：能说明该知识可能改变选择/行动；只“相关”不够。
6. **适用性可判断**：applicability 不是 not_applicable；unknown 需要标注。
7. **无误导风险**：不存在明显的反例/冲突被忽略，或已并列保留。
8. **去重前置**：Semantically Covered 直接关闭；partially_known 只允许 Delta；visibility_unknown 不得当 fully_known。

不满足任一条：只保留池条目/记录日志，不建 Need。

### 4.3 潜在 Need 的准入

比显式 Need 更严：

- `maxPotentialPerStep`：建议 1；
- `maxPotentialPerTurn`：建议 1–2，需实验校准；
- 必须与显式 Need 共享 `maxOpen` 和每 turn 节流，但可保留独立小配额；
- 同一 `decisionKey + focus + attribute` 去抖；
- 没有新证据不重复；
- 置信度低于阈值只记录，不注入；
- 默认 `shadowOnly=true`。

### 4.4 潜在 Need 的淘汰

- 决策结束/行动完成 → 关闭；
- 超过 TTL（建议 2–4 step）→ 过期；
- 新观察证明已知/不适用 → 取消；
- 候选被淘汰/失效 → 取消或降级为池提示；
- 同一决策已有显式 Need → 合并，不重复。

---

## 5. 分层判断

### 5.1 L0：轻量激活

- 语义/词法检索、实体关联、任务状态；
- 异步更新池；
- 不判断 Need。

### 5.2 L1：确定性认知差距检查

优先处理可可靠判断的情况：

| 检查 | 复用 |
| --- | --- |
| Known 覆盖 | `context.awareness.classify` |
| 明确约束冲突 | `validity/applicability/conflict` |
| 对象/版本变化 | `binding/versionOf/compareTemporal` |
| 必要依赖缺失 | `closeDependencies` |
| 历史失败方案重复 | `execHistory` + failureSignature/jaccard |
| 相同实验条件重复探索 | 任务/工具/参数签名 + 历史事实 |
| 条件/适用范围差异 | `checkApplicability` + conditions |

约束：

- 文本相似度/标识符匹配不是语义充分性证明；
- Jaccard 只能作为候选/重复信号，不能单独证明“已掌握”或“无需求”；
- 不确定时保留候选，不强行判定。

### 5.3 L2：按需语义判断

只在以下情况调用轻量语义模型：

- L1 无法判断，且；
- 决策价值高（execute/decide、不可逆、成本高），且；
- 候选数量小（例如 ≤3），且；
- 有明确输入/输出契约和预算。

输入：

- 当前 decision/action；
- 必要上下文（任务/约束/最近观察）；
- 少量候选事实；
- Known/Required/Unknown 状态；
- 可靠性与适用性摘要。

输出：

```json
{
  "needExists": true,
  "gap": {"focus": "slot", "attribute": "parameter", "conditions": ["单 cell"]},
  "candidateIds": ["cand-1"],
  "applicabilityConcern": "条件可能不满足",
  "misleadingRisk": "low|medium|high",
  "reason": "一句可审计的理由",
  "confidence": 0.0
}
```

约束：

- 不要求每 step/每候选调用；
- 不把模型输出当事实；
- 与现有 Tier2 的“候选覆盖判断”区分：Tier2 判断候选是否覆盖 gap，不判断 Need 是否存在；
- 当前 Tier2 保持关闭；语义实验需独立预算与授权。

---

## 6. 准入与注入策略

### 6.1 准入流水线

```text
signal/intent
  -> build slot
  -> pool match
  -> known check
  -> potential-need evidence check
  -> admission (dedupe/cap/throttle)
  -> selection gates
  -> injection or abstain
```

任何一步失败都记录原因：

- `no_decision`
- `no_slot`
- `no_candidate`
- `fully_known`
- `not_applicable`
- `low_decision_impact`
- `potential_cap`
- `debounced`
- `misleading_risk`
- `abstain_no_gap_coverage`

### 6.2 两种注入性质

| 性质 | 用于 | 语气 | 例子 |
| --- | --- | --- | --- |
| Knowledge Supplementation | 显式 Need | 事实补充 | “历史记录显示 slot 默认值为 1，条件是单 cell。” |
| Cognitive Cueing | 潜在 Need | 提示考虑 | “历史上 slot 配置错误曾导致发送失败；当前任务涉及 slot，尚未确认是否同一条件，可作为排查线索。” |

禁止：

- 把潜在 Need 写成行动指令；
- 把历史结论写成当前事实；
- 省略条件/日期/适用性；
- 用“应该修改 X”替代“历史记录显示 X”。

### 6.3 示例

错误：

```text
当前发送失败是 TXPD 链表配置错误导致的，应修改 TXPD。
```

正确：

```text
历史实验中，TXPD 链表配置错误曾导致发送失败。
当前任务涉及相同发送路径，但尚未确认是否具有相同触发条件。
该结论来自 2026-10 的一次静态代码核对，未在当前固件版本上复验。
可作为排查线索，不应替代当前日志与复现。
```

---

## 7. 与现有资源限制的关系

### 7.1 保留的限制

- `need.debounceSteps=3`；
- `need.maxOpen=4`；
- `budgets.needThrottlePerTurn=4`；
- `failureDedupeSteps=10`、`failureSimilarity=0.75`；
- `maxCandidates=64`；
- `maxTokensPerInjection=600`、`maxTokensPerTurn=1200`；
- `syncBudgetMs=800`、`syncBackendCalls=1`。

这些限制保护主 turn，不得直接放宽来“提高召回率”。

### 7.2 已知误抑制风险

| 机制 | 风险 | 处理 |
| --- | --- | --- |
| Jaccard 0.55 新颖性 | 同一配置的不同属性、同实体不同版本、同机制不同实验条件可能被判“已知” | 用结构化 focus/attribute/version 补充；文本相似只作初筛；记录被抑制项 |
| maxOpen=4 | 长任务关键 Need 被挤出 | 记录 cap 拒绝；评估“后来是否关键”；可配置按决策价值保留 |
| 每 turn 4 新 Need | 复杂任务前几步抑制 | 区分 blocking/非阻塞；只对低价值非阻塞节流 |
| 3 步去抖 | 新证据在窗口内被吞 | 新证据（entity/observation/conflict）应 bypass 或 bump evidenceVersion |
| R5 窄入口 | 无新标识符的真实需求漏检 | 仅作为高精度入口，不作为唯一入口；L1/L2 补充 |
| R13 默认 off | 成功观察中的关键新知识不触发 | 保持 off；用池/assistant 预测/显式 Need 替代，不直接放开 |
| 重复失败合并 | 不同根因被合并 | 保留 signature + 条件；相似度只合并，不删除原证据 |

### 7.3 抑制审计

每次拒绝记录：

```json
{
  "event": "need_suppressed",
  "reason": "cap|throttle|debounced|duplicate_failure|cap_priority",
  "needKind": "knowledge",
  "gap": "parameter",
  "decisionKey": "df-...",
  "decisionValue": "high|medium|low",
  "focus": "slot",
  "atStep": 34,
  "laterOutcome": null
}
```

后续任务结果（成功/失败/返工）应能关联到被抑制的 Need；这是“误抑制率”的证据，不能只统计拒绝次数。

---

## 8. 伪代码

```js
// 仅示意；不是现有 API
function perceive({ snapshot, pool, config }) {
  const explicit = detector.detectAndAdmit(snapshot.stimuli, snapshot);
  const potentials = [];
  if (!config.potentialNeed.enabled) return { explicit, potentials };

  for (const decision of deriveDecisions(snapshot)) {
    const slots = deriveRequiredSlots(decision, snapshot);
    for (const slot of slots) {
      const known = context.classifySlot(slot, snapshot.known);
      if (known.state === "fully_known") continue;
      const candidates = pool.match(slot);
      if (!candidates.length) continue;
      const evidence = assessPotentialNeed({ decision, slot, candidates, known, snapshot });
      if (!evidence.ok) {
        log("potential_need_rejected", evidence.reason);
        continue;
      }
      potentials.push(buildPotentialNeed({ decision, slot, candidates, evidence }));
    }
  }
  return { explicit, potentials: limit(potentials, config.potentialNeed) };
}
```

---

## 9. 配置（建议）

```yaml
potentialNeed:
  enabled: false
  shadowOnly: true
  maxPerStep: 1
  maxPerTurn: 2
  minConfidence: 0.6
  ttlSteps: 3
  requireDecisionImpact: true
  requireApplicabilityCheck: true
  requireCandidateCoverage: true
  forbidWhenKnown: true
  requireEffectiveContext: true
  requireLedgerCheck: true
  allowWithoutDoubtWords: true
  maxMisleadingRisk: medium
initialRecall:
  enabled: false
  useBoundedSync: true
  syncBudgetMs: 800
  poolWarmup: async
assistantPredictive:
  enabled: false
  shadowOnly: true
  minConfidence: 0.75
  maxPerTurn: 1
  ttlSteps: 2
  prefetchTimeoutMs: 2000
semanticNeed:
  enabled: false
  maxPerStep: 1
  maxPerTurn: 2
  timeoutMs: 1500
  minDecisionValue: medium
  maxCandidates: 3
```

所有默认关闭；开启必须经过 shadow 与隔离 active。

---

## 10. 评估

### 10.1 覆盖场景

- 明确知识需求（用户问句/约束）；
- 未显式表达疑惑的知识需求（准备改配置/重跑实验）；
- 探索性实验；
- 重复源码分析；
- 重复历史失败方案；
- 配置决策；
- 用户约束遗漏；
- 当前观察与历史知识冲突；
- 部分已知知识；
- 普通无需求工具操作（负控制）；
- 与任务相关但无决策价值的知识（负控制）；
- 没有可用长期知识的任务（应 abstain）。

### 10.2 指标

- Need precision / recall；
- 潜在 Need 发现率；
- 错误 Need 产生率；
- Context Awareness 误抑制率；
- 未发现的关键认知缺口；
- 正确 abstain；
- 无效召回；
- 每任务整体知识处理成本。

### 10.3 负控制

必须包含：

- 只有实体出现、没有决策槽的工具调用；
- 纯格式转换/文件读写；
- 已知事实重复出现；
- 无关历史知识但语义相似；
- 有候选但 applicability=not_applicable；
- 运行成功但没有新知识的工具结果。

负控制上的召回增长，视为失败，不是收益。

---

## 11. 失败模式

| 失败 | 处理 |
| --- | --- |
| 潜在 Need 泛滥 | 严格 cap/置信度/决策影响；默认 shadow |
| 相关但无用 | 需要 decisionImpact 证据；负控制评估 |
| 知识误导 | 只做 cueing；并列条件/反例；不写行动指令 |
| Known 误判 | 结构化槽 + Context Awareness；不只看文本相似 |
| 候选覆盖误判 | 复用 necessity 的 answerShape；L2 只做补充 |
| 决策 key 不稳定 | 复用 DecisionFrame 的 decisionKey 规则；任务/epoch 变化才换 |
| 任务切换残留 | 清 local lane；potentials 绑定 taskKey/decisionKey，过期关闭 |
| 语义模型失败 | 回退确定性；不放宽门；记录 failure |

---

## 12. 实施顺序

1. **N-A Known/Required 统一**：把 Context Awareness 的 Known 接入 DecisionFrame（默认 shadow）。
2. **N-B 槽推导**：从 pendingDecision/tool intent 推导 required slots；只记录。
3. **N-C 池反查**：用池候选匹配槽；只记录 potential 候选。
4. **N-D 准入影子**：创建 potential need，但不注入；记录误报/漏报。
5. **N-E 隔离 active**：只对测试任务启用 cueing。
6. **N-F 真实任务评估**：对照 B2/B4；未通过不进入生产。
7. **N-G assistant 预测**：单独开关；只预取，不注入；TTL 到期丢弃。

---

## 13. 验收门槛

1. 显式 Need 路径在开关关闭时与 B0 完全一致。
2. 潜在 Need 在负控制集上的误报率有上限，并由人工复核。
3. 每一个 potential need 都能输出决策、槽、候选、影响、适用性五元证据。
4. 不允许 potential need 绕过 validity/applicability/dependency。
5. 真实任务中至少有一组对照证明：潜在 Need 带来更早的知识支持或更少返工，而不是更多注入。
6. 若只增加召回/注入数量、没有决策收益，判定失败。
