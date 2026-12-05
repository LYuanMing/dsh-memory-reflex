# Memory Reflex 认知架构（REFLEX_COGNITIVE_ARCHITECTURE）

- 文档版本：1.2（2026-12-05 Phase 1 契约冻结；依据 m51734 裁决）
- 日期：2026-12-05（v1.1 为 2026-12-04）
- 仓库：`D:/OpenVikingData/dsh-memory-reflex`
- 适用代码：分支 `joint/m14964-integration`，HEAD `2ad8d3e`
- 文档性质：**架构设计与现状审计**。本文不表示下列能力已经实现；实现状态见第 2 节和每节的状态标记。
- 关联文档：`ACTIVE_KNOWLEDGE_POOL_DESIGN.md`、`BIDIRECTIONAL_NEED_PERCEPTION.md`、`RUNTIME_TIMELINESS_AUDIT.md`、`RELIABILITY_AND_COGNITIVE_INDEPENDENCE.md`、`REFLEX_CAUSAL_EVALUATION_PLAN.md`、`IMPLEMENTATION_ROADMAP.md`

## v1.1 修订摘要（2026-12-04，未冻结）

本轮根据架构审查新增两项基础能力，不改变已接受的总体方向：

1. **Initial Recall**：真实用户输入后的初始召回有显式入口、时延预算和首个请求前降级规则；不再只依赖 blocking Need 的 bounded sync。
2. **Session Injection Ledger + Effective Context**：区分 Activated、Historically Injected、Effectively Available、Semantically Covered；去重以当前有效上下文为准，不以历史 Fact ID 永久抑制。
3. **Knowledge Delta**：最终注入以“当前决策仍缺的命题与限定信息”为单位，而不是永远重发完整 Fact。
4. **Request Evidence**：区分事务 persisted 与实际请求包含。coverage 与 requestEvidence 正交：surface_inferred 可以支持 fully_known 的运行时去重，但只能报告 inferred-T0；verified 仅由隔离请求观测产生；unverified 不计 fully_known，也不计 T0。
5. **Context Awareness 基础依赖**：新架构开启时必须有确定性 Effective Context；B0 兼容配置仍可关闭。
6. **去重先于潜在 Need 与 Memory Gain**：先判断已获得什么，再判断还缺什么；避免用高 Gain 绕过去重。

v1.1 仍是设计修订，不表示上述能力已实现；生产仍为 mode=shadow、tier2.enabled=false。

本文使用统一的状态词：

| 状态 | 含义 |
| --- | --- |
| 已实现 | 当前仓库有代码，且已有真实运行时或集成测试证据 |
| 部分实现 | 有代码，但只覆盖本文目标的一部分，或默认关闭，或只有隔离测试 |
| 未实现 | 只有设计，没有对应产品路径 |
| 运行时约束 | 真实 DSH/Cordis 契约不支持，不能通过插件侧绕过 |
| 未验证 | 设计成立但尚未取得可复现实验证据 |


> **Phase 1 契约冻结（2026-12-05）**：依据用户 m51734 裁决，本文件纳入 v1.2 冻结契约。冻结的是设计契约，不是产品验收。P0 只实现 Session Knowledge State（隔离、默认关闭）；Initial Recall、Active Pool、Bidirectional Need、Knowledge Delta 仍属 P1-P3。生产 Active/Tier2、工具 suspend/resume、生产 DSH Runtime 修改、官方 OpenViking 插件修改继续禁止。冻结清单与文档哈希见 `PHASE1_CONTRACT_FREEZE.md`。


---

## 0. 结论摘要

现有 Memory Reflex 的主路径是：

```text
观测事件 → 规则发现 Need → 异步检索 → 事实级选择门 → pre-step 注入 → 反馈
```

这条路径解决的是“已经发现知识缺口之后，如何取到并注入最小事实”。它不解决五个更靠前的问题：

1. 知识在 Need 出现之前是否可以处于“已准备但未注入”的状态。
2. 真实用户输入后的首轮知识，能否在第一个模型请求前准备好。
3. 当前 Session 已经获得的 knowledge 是否还在有效上下文，是否应该重复注入。
4. Agent 没有显式表达疑惑时，系统能否发现一个真实的认知缺口。
5. 历史知识进入上下文后，Agent 能否区分它当前是否适用、是否可靠、是否只是提示。

本次升级保留现有 Memory Gain、Context Awareness、知识资格验证、pre-step 注入和反馈机制，在其前后增加五个基础能力：

- **Initial Recall**：真实用户新 turn 的初始召回，首个请求前有界返回。
- **有限动态知识激活池**：提前准备候选，但不把候选当作已注入知识。
- **Session Knowledge State**：Ledger + Effective Context + Knowledge Delta，避免重复注入和永久抑制。
- **双向认知需求感知**：既从 Need 找知识，也从已激活知识反查潜在 Need。
- **可信认知支持**：把可靠性、适用性、来源和激活原因分开表达，并保护 Agent 的独立判断。

不新增独立 Memory Agent，不新增第二套权威知识库，不把插件的认知提示写回长期事实。

---

## 1. 设计目标与非目标

### 1.1 目标

1. **连续感知**：用公开任务、公开计划、工具调用、工具观察和当前有效上下文增量更新认知状态，而不是每个 step 全量分析历史。
2. **提前准备**：在真实决策发生前，把可能相关的长期知识放入有界激活池；Need 出现时先查池，再查后端。
3. **双向发现**：既支持 Need-driven Recall，也支持 Knowledge-driven Need Discovery；后者必须说明“当前哪个决策缺少什么知识”，不能因为“知识相关”就制造 Need。
4. **最小充分注入**：只注入能填补当前决策缺口的最小事实集合，允许空集。
5. **及时**：以知识是否进入真实模型请求、是否改变了后续决策/行动为评价标准，而不是以检索完成时间为标准。
6. **可信**：可靠性（Reliability）与当前适用性（Applicability）分离；来源、日期、条件、证据和激活原因可追溯。
7. **自主**：Memory Reflex 提供认知支持，不替 Agent 决策；Agent 可以接受、验证、修正或拒绝。
8. **有界**：池容量、缓存字节、并发、延迟、成本均有硬上限；空池是合法状态。

### 1.2 非目标

- 不读取或依赖私有 CoT。没有 CoT 时，系统仍能靠公开消息、工具参数、工具结果和任务状态工作。
- 不把“上下文中出现某个名词/参数/标识符”直接等同于认知需求。
- 不把向量相似度当作知识真实性、适用性或必要性的证明。
- 不要求 Agent 必须调用 `memory_probe` 之类的显式工具。
- 不对每个 step 调用 LLM 重新判断全部上下文和全部候选。
- 不建立独立可靠性数据库，不新增大量固定 Fact Schema 字段。
- 不修改生产 Topic、不自动清理长期知识、不改变生产检索后端。
- 不通过 fallback 绕过知识资格、权限或作用域检查。
- 不伪造工具成功/失败，不修改工具参数，不破坏并行工具批次。
- 不在当前 runtime 不支持的情况下实现“暂停工具执行并让 Agent 重新决策”。

---

## 2. 与现有机制的关系（现状审计）

### 2.1 已有基础

| 能力 | 现有位置 | 状态 | 说明 |
| --- | --- | --- | --- |
| TaskFrame | `core/need/task-frame.mjs:32` | 已实现 | 从用户文本提取 goal/ask/question/constraints；`isCheckpointMessage`、`isDelegatedMessage` 用于抑制机器信封 |
| DecisionFrame | `core/need/decision-frame.mjs:102` | 部分实现 | 维护 objective、pendingDecision、knownKnowledge、requiredKnowledge、missingKnowledge、entities；`known` 只来自已注入事实，不含完整可见上下文 |
| NeedFrame | `core/need/model.mjs:7` | 已实现 | need kind/gap/blocking/confidence/ruleId/structure/decision |
| Need 规则 | `core/need/detector.mjs:87-100` | 已实现 | R1–R14；R13 默认关闭；R5 只看工具自然语言意图 |
| 异步召回 | `core/runtime/app.mjs:819`、`core/runtime/recall.mjs:21` | 已实现 | per-session/per-need 并发、partial/ready、超时、取消、补充召回 |
| 候选缓存 | `core/runtime/app.mjs:789-801`、`:896-899` | 部分实现 | 按 need 存放候选，`expiresAtStep = step + pendingTtlSteps + 2`；不是共享激活池 |
| 预取 | `core/runtime/app.mjs:1429` | 部分实现 | 仅在 R5 工具开始触发后异步检索；不是任务级持续激活 |
| 缓存探针 | `core/need/provisional.mjs:17` | 部分实现 | 从 DecisionFrame 的 missingKnowledge 反查本地缓存；默认关闭，只查缓存，不调用后端 |
| 选择门 | `core/select/pipeline.mjs:46` | 已实现 | validity → necessity → already-known → group generation → dependency → applicability → conflict → gain → pack |
| Context Awareness | `core/context/awareness.mjs:216` | 部分实现 | 能判断 fully_known/partially_known/condition_missing/conflicted/outdated/visibility_unknown；默认关闭 |
| Memory Gain | `core/select/value.mjs:13` | 已实现 | `V = B - rent - risk`；`B` 含 blocking/evidence/uniqueness/gap/binding/decision factor |
| 知识资格 | `core/select/validity.mjs:68` | 已实现 | KSC 生命周期、资格、风险、generation/revision/source revision、过期、取代 |
| 注入 | `core/inject/format.mjs:13` | 已实现 | 生成 `<memory-reflex>` 用户消息，带 `source.kind=plugin:dsh-memory-reflex` |
| 反馈 | `core/feedback/signals.mjs:19` | 部分实现 | 区分 direct/phrase/entity/indirect/none；只证明“被引用/疑似使用”，不证明正确 |
| 反馈交接 | `core/feedback/handoff.mjs:80` | 部分实现 | 只读 JSONL handoff，默认关闭；信号含 cited/applied/verified/corrected/contradicted/ignored/unknown |

### 2.2 当前缺口

1. **没有共享激活池**。候选只存在于某个 need 的槽位里；need 关闭、过期或 step 前进后，候选很快失效。没有“任务级持续激活”的对象。
2. **激活是 Need 的副产品**。没有 Need 就不会检索；R5 只是工具开始时的窄入口，assistant 的公开计划/疑惑不触发检测。
3. **Known 不完整**。DecisionFrame 的 `knownKnowledge` 只收集注入记录（`:111`），没有把当前有效上下文中的用户陈述、工具结果纳入统一 Known；Context Awareness 可以补，但默认关闭。
4. **Available 不存在**。决策时只有 `candidatesFor(needId)`，没有“当前任务已激活的候选集合”这个概念。
5. **知识驱动 Need 很窄**。`probeProvisional` 只在 `pendingDecision` 和 `missingKnowledge` 同时存在、且缓存有命中时工作，默认关闭；不会从候选反推新的决策缺口。
6. **可靠性只有离散 evidenceLevel**。没有独立、可解释的 ReliabilityProfile；也没有把“证据支持强度”和“当前适用性”分开表达。
7. **来源声明不够强**。注入文本说“历史记录，不是指令”，但没有明确“不是用户当前输入、不是新的用户授权”；模型仍可能把 user 角色当成当前指令。
8. **没有真实决策级的 timeliness 记录**。现有 OTR 主要看请求级/步骤级，不足以证明 T0/T1/T2/T3。
9. **执行前干预没有合法契约**。`tools/pre-execute` 只能 allow/deny/cancel/ask，不能“暂缓后恢复并让 Agent 重新决策”。详见 `RUNTIME_TIMELINESS_AUDIT.md`。

---

## 3. 总体逻辑架构

```text
User Input（仅 source.kind=user）
        │
        v
Initial Recall（bounded sync + 异步池预热）
        │
        v
Agent Execution Context（任务目标 / 公开计划 / 工具调用 / 观察）
        │
        v
Context State Representation（TaskFrame / DecisionFrame / NeedFrame / ContextKnowledge）
        │
        ├──────────────────────────────┐
        v                              v
┌───────────────────────┐   ┌───────────────────────┐
│ Knowledge Activation  │   │ Need Perception       │
│ 异步、增量、有界       │   │ 显式 + 潜在           │
└───────────┬───────────┘   └───────────┬───────────┘
            │                           │
            v                           v
┌──────────────────────────────────────────────────────┐
│ Bounded Active Pool（双向：池帮助发现缺口）           │
└──────────────────────────┬───────────────────────────┘
        │
        v
Candidate Matching（池优先，池外按需检索）
        │
        v
Eligibility / Validity → Necessity → Reliability / Applicability
        │
        v
Session Injection Ledger → Effective Context Awareness
        │
        v
Knowledge Delta（只补缺失条件/例外/版本/反证）
        │
        v
Dependency Closure → Marginal Memory Gain
        │
        v
Minimal Sufficient Selection
        │
        v
Final Revalidation（版本 / 权限 / 覆盖 / 去重）
        │
        v
Injection Transaction（仅 agent/pre-step）
        │
        v
Actual Request Evidence（verified / surface_inferred / unverified）
        │
        v
Ledger / Feedback Update（来源标注、防自我强化）
```

Initial Recall 只对真实用户新 turn 执行；两条通路不是两个 Agent，也不是两套知识库。它们共享同一个 `ContextSnapshot`、同一个 Registry、同一个候选对象和同一个选择门。

### 3.1 修订后的统一流水线

```text
User Input（仅 source.kind=user）
  -> Initial Recall（bounded sync + pool init）
  -> Agent Execution Context（公开计划/工具/观察）
  -> Context State Representation
       -> Activation Pool（异步、增量、有界）
       -> Need Perception（显式/潜在，双向）
  -> Candidate Matching（池优先，池外补充）
  -> Eligibility / Validity
  -> Necessity
  -> Reliability / Applicability
  -> Session Injection Ledger（历史注入）
  -> Effective Context Awareness（当前可见）
  -> Knowledge Delta（只补缺失限定）
  -> Dependency Closure
  -> Marginal Memory Gain（只算新增知识）
  -> Minimal Sufficient Selection
  -> Final Revalidation（版本/权限/覆盖/去重）
  -> Injection Transaction
  -> Actual Request Evidence（能证明则 verified，否则 unverified）
  -> Ledger / Feedback Update
```

Initial Recall 与 Runtime Recall 共享上述选择、去重、注入路径；两者只在触发时机、预算和候选预热上不同，不维护两套状态。


---

## 4. 状态模型

### 4.1 ContextSnapshot（逻辑对象）

每个 step/事件后增量更新，不要求持久化全部字段：

```json
{
  "sessionId": "s-...",
  "agentId": "a-...",
  "turn": 12,
  "step": 34,
  "task": {
    "objective": "为 BS21e 选择并验证低功耗调度参数",
    "ask": "当前配置是否满足 14 天目标",
    "constraints": ["不要修改生产配置", "必须保留回滚路径"],
    "phase": "experiment"
  },
  "decision": {
    "decisionKey": "df-...",
    "pendingDecision": "决定是否把 slot 数从 1 改为 2",
    "status": "uncertain",
    "confidence": 0.55
  },
  "observations": [
    {"kind": "tool-result", "tool": "run_code", "isError": false, "summary": "..."}
  ],
  "entities": ["BS21e", "slot", "6TiSCH"],
  "known": {
    "injectedFactIds": ["..."],
    "visibleContextUnits": ["..."],
    "contextEpoch": 3,
    "sessionKnowledgeRef": "session-state"
  },
  "required": [
    {"needId": "n-...", "focus": "slot", "attribute": "parameter", "conditions": []}
  ],
  "scope": {"scopeUri": "viking://user/admin/memories/topics/.../", "project": "..."}
}
```

约束：

- 只使用公开事件和运行时可见状态；不读取隐藏推理。
- `phase` 是可选派生值，不是新的持久化事实字段。
- `known.visibleContextUnits` 由 Context Awareness 生成；未启用时只保留注入记录，并显式标记覆盖不完整。
- `known` 必须引用 §4.4 的 Session Knowledge State；不得只靠 `injectedFactIds` 推断当前已知。
- 状态更新必须带 `evidenceVersion` 或 `contextEpoch`，用于缓存失效。

### 4.2 Known / Required / Available

| 概念 | 定义 | 不能等同于 |
| --- | --- | --- |
| Known | 当前有效模型请求中可见的知识（用户消息、工具结果、已注入事实、摘要中可恢复的内容） | 曾经检索到、缓存中存在、Agent 曾引用 |
| Required | 完成当前 pendingDecision 或即将执行动作所需的知识槽 | 所有相关话题、所有历史知识 |
| Available | 激活池中已准备且通过初筛的候选，加上按需检索能提供的候选 | 已注入、已被 Agent 掌握 |

候选的语义表达：

```text
Candidate = (Required − Known) ∩ Available
```

这是**语义覆盖**关系，不是 Fact ID 差集。同一知识可能以不同语言、不同措辞、不同工具结果出现；部分已知不等于完全掌握。实现上必须复用：

- `core/context/awareness.mjs` 的 `classify/annotate`；
- `core/select/necessity.mjs` 的 gap coverage；
- `core/select/dependency.mjs` 的必要依赖闭包；
- `core/select/validity.mjs` 的 lifecycle/eligibility。

### 4.3 CognitiveGap

显式 Need 与潜在 Need 共用同一结构，用 `kind` 区分：

```json
{
  "id": "gap-...",
  "kind": "explicit",
  "decisionKey": "df-...",
  "focus": "slot",
  "requiredAttribute": "parameter",
  "conditions": ["单 cell 场景"],
  "knownBasis": [
    {"type": "injected_fact", "ref": "F012", "covers": ["上限"]}
  ],
  "requiredBasis": [
    {"type": "pending_decision", "ref": "df-...", "slot": "slot 的默认值与上限"}
  ],
  "availableCandidates": ["cand-1", "cand-2"],
  "evidence": [
    {"type": "tool_call", "ref": "call-...", "summary": "准备修改 slot"}
  ],
  "confidence": 0.62,
  "decisionImpact": {
    "decision": "是否把 slot 从 1 改为 2",
    "action": "write_config",
    "reversible": true,
    "errorCost": "medium"
  },
  "createdAtStep": 34,
  "expiresAtStep": 38
}
```

硬约束：

- `kind=potential` 必须有 `decisionKey`、具体 `focus/attribute`、至少一个 `decisionImpact` 证据；否则只能留在池中，不能建 Need。
- 候选知识自身的存在不是 Need 必要性的充分证据。
- 任何 Need 在注入前仍要通过完整选择门；Need 成立不等于注入。

### 4.4 Session Knowledge State（v1.1 新增）

Session 去重的基础不是“某个 Fact ID 曾出现过”，而是四个不同状态：

| 状态 | 定义 | 不能推出 |
| --- | --- | --- |
| A. Activated | 已进入激活池，但尚未提供给 Agent | 已注入、已掌握、可计为收益 |
| B. Historically Injected | 当前 Session 中曾发生实际注入事务 | 当前仍可见、语义仍完整、仍适用 |
| C. Effectively Available | 当前有效上下文中仍能看到该知识（消息、工具结果、摘要、Native Auto Recall） | 条件/否定/例外都完整 |
| D. Semantically Covered | 当前上下文已覆盖目标决策所需的命题与必要限定 | 长期事实为真、当前版本适用 |

关系：

- B 不蕴含 C：注入消息可能被压缩、截断或已不在有效请求中。
- C 不蕴含 D：文本仍可见，不代表条件、单位、否定、版本、证据强度都完整。
- D 不蕴含 B：用户消息、工具观察、Native Auto Recall 也可能提供完整覆盖。
- 只有 D 可以阻止“同一命题”的重复注入；B/C 只能作为判断输入。

逻辑对象（复用现有 ledger/transaction，不新建持久化库）：

```json
{
  "sessionId": "s-...",
  "agentId": "a-...",
  "epoch": 3,
  "facts": {
    "F012": {
      "factRef": {"origin": "topic|fact-index|fact-api|native", "factUid": "...", "assertionId": "...", "revision": "r3"},
      "historical": {"txnId": "txn-...", "messageId": "m-...", "seq": 41, "at": "..."},
      "effective": {"visibility": "visible|summary|unknown|unavailable", "evidence": "surface|tool|user|native|summary", "seqs": [41]},
      "covered": {"state": "fully_known|partially_known|condition_missing|evidence_insufficient|conflicted|outdated|visibility_unknown", "missing": ["condition"], "basis": ["ctx-41"]}
    }
  },
  "requestEvidence": {"status": "verified|surface_inferred|unverified", "requestId": null, "reason": "runtime has no final-request message hook"}
}
```

约束：

- historical 是事实，不是当前认知；不得仅凭 historical 永久抑制。
- effective 必须来自当前 surface/log/claimed messages；不能用“曾经注入”代替。
- covered 只描述系统可观察的上下文覆盖，不推断 Agent 私有认知。
- 状态必须带 epoch/seq；压缩、替换、截断后旧状态失效或降为 unknown。

---

## 5. 组件与职责

| 组件 | 职责 | 复用/新增 | 当前状态 |
| --- | --- | --- | --- |
| ContextState | 维护 TaskFrame/DecisionFrame/NeedFrame/ContextKnowledge，增量更新 | 复用并扩展 | 部分实现 |
| ActivationPool | 有界候选引用、激活分、任务级/局部级 lane、淘汰、失效 | 新增 | 未实现 |
| ActivationScheduler | 异步增量检索、并发/预算、版本检查 | 复用 `RecallScheduler` | 部分实现 |
| NeedDetector | 高精度规则入口 R1–R14 | 复用 | 已实现 |
| PotentialNeedPerceiver | 从激活候选与决策槽反查潜在缺口 | 新增 | 未实现（provisional 是窄原型） |
| CandidateMatcher | 池优先匹配，池外补充 | 新增 | 未实现 |
| Eligibility/Validity | KSC 生命周期、资格、风险、revision | 复用 | 已实现 |
| ReliabilityAssessor | 派生可靠性等级与依据 | 新增（只读派生） | 未实现 |
| ApplicabilityChecker | 对象/版本/条件/作用域/时间适用性 | 复用并扩展 | 部分实现 |
| ContextAwareness | Known/partially_known/conflict/outdated | 复用 | 部分实现，默认关闭 |
| DependencyClosure | 必要依赖闭包 | 复用 | 已实现 |
| MemoryGain | 价值与成本比较 | 复用并扩展 | 已实现（基础式） |
| Selector/Packer | 最小充分组、预算背包 | 复用 | 已实现 |
| Injector | 来源标注、两种注入性质、事务/预算 | 复用并扩展 | 部分实现 |
| Feedback | cited/applied/verified/...、防污染 | 复用并扩展 | 部分实现 |
| Metrics | 激活、及时性、决策收益 | 新增/扩展 | 部分实现（shadow/OTR） |
| InitialRecallController | 真实用户输入后的初始召回、首请求预算、池初始化 | 新增（复用 sync/bounded 路径） | 未实现（只有 blocking sync） |
| InjectionLedger | 复用事务/账本，提供 Session 历史注入与消息/seq/epoch 索引 | 复用并扩展 | 部分实现 |
| EffectiveContext | 当前可见知识与语义覆盖判定 | 复用 Context Awareness | 部分实现、默认关闭 |
| DeltaPlanner | 计算 Knowledge Delta，只补缺失限定 | 新增 | 未实现 |
| RequestEvidence | persisted 与真实请求包含的区分 | 新增（受 runtime 限制） | 未实现 |

### 5.1 不新增的组件

- 不新增独立 Memory Agent。
- 不新增第二套 Registry 或“可靠性数据库”。
- 不新增生产写路径；ActivationPool 只缓存引用和派生状态。
- 不新增固定 Fact Schema 字段；可靠性/适用性是**评估结果**，可随注入块渲染，但不回写 Fact。

### 5.2 共享路径约束

- Initial Recall 与 Runtime Recall 必须进入同一个 CandidateMatcher、Ledger、EffectiveContext 和选择门；不能各自维护候选或已知状态。
- Initial Recall 只改变触发时机和预算，不改变资格、可靠性、适用性、依赖、去重和注入事务。
- 激活池只能提供候选，不能把候选写入 Ledger，也不能把候选计为 Known。
- Native Auto Recall 是另一个消息来源，不是 Reflex 的账本；只能通过实际消息/上下文识别，不能假设其内部状态。


---

## 6. 数据流与时序

### 6.0 Initial Recall（v1.1 新增）

#### 触发与职责

只在 **真实用户输入进入新 turn** 时触发；机器信封（checkpoint、delegation、插件消息、内部唤醒）不算。

1. 更新 TaskFrame、目标、约束、项目 scope、实体。
2. 从用户输入整体语义识别即时知识需求；问句不是唯一入口，约束、默认参数、历史指代、任务目标都可产生需求。
3. 先查激活池中已合格的候选；不足时在 Initial Recall 预算内做有界补充检索。
4. 只把“填补当前决策所需”的最小事实集送入后续选择门；暂不必要但相关的知识只进池，不注入。
5. 在首个有效模型请求前返回结果；超时则返回已合格子集并记录降级，不无限等待。
6. 异步初始化/更新任务级激活池，不阻塞首个请求。

没有实际知识需求时允许 abstain；不要求每条用户消息都检索。

#### 时延预算

- Initial Recall 的必要检索使用现有 bounded sync 契约（当前 syncBudgetMs=800、syncBackendCalls=1），不另起一条无限等待的同步路径。
- 预算从真实用户消息进入 pre-step 开始计时，到 pre-step 返回 decision 为止；超时必须返回已有结果，不能把首请求无限期挂起。
- 池刷新、FactIndex/Fact API 扩展、未来知识预取全部异步；它们不阻塞首请求，也不能因为尚未完成而让 Initial Recall 永久缺失。
- 首个请求没有合格知识时，允许空注入；记录 initial_recall_no_candidate 或 initial_recall_timeout，而不是降低资格门。

#### 当前真实路径（审计结论）

- 没有独立 InitialRecall 模块。真实用户消息在 core/runtime/app.mjs:1082 被筛出，1108 转成 Need。
- R1 问句 blocking=false（core/need/detector.mjs:93），只走 scheduleRecall 异步（app.mjs:1115），不等待首请求。
- 只有 R2 constraint、R3/R4 recovery、R10 empty、R14 default parameter 等 blocking Need 进入 1166-1175 的 bounded sync，并在首请求前尝试召回。
- 所以当前“Initial Recall”只覆盖 blocking Need；普通初始问句不保证首请求前送达。这是 v1.1 要补的契约，不是已有能力。

#### 与 Native Auto Recall 的关系

- 桌面 profile 的 package.json:6,25 启用了 @openviking/dsh-memory-plugin 1.0.1；其 schema 默认 autoRecall=true（shared/config-schema.mjs:73-79）。但实际生效配置 C:/Users/LYM/.openviking/ovcli.conf:16 为 autoRecall=false，环境变量 OPENVIKING_AUTO_RECALL 为空。当前配置层证据是“关闭”，不能拿 schema 默认值宣称已启用。
- 官方插件在 agent/pre-step 追加 source.kind=plugin:openviking-memory 的 user 角色消息（host.mjs:38-44、index.mjs:69-79），Reflex 不会把它当真实用户输入。
- 它能被 Context Awareness 在后续 step 作为 context 看到；但同一步是否能看见取决于 waterfall listener 顺序，当前不能证明。
- 因此：当前配置层为 disabled；进程内实际加载状态仍未观测。若 profile 改为启用，能在当前 messages/log 中识别时做精确/语义去重；不能识别时标记 native_recall_visibility=unknown，不宣称跨插件完全去重，也不修改官方插件。

---
### 6.1 pre-step（唯一注入点）

```text
1. 读取 claimed messages，筛出真实用户消息（role=user && source.kind=user）
2. 若是新 turn 的真实用户输入：执行 Initial Recall（bounded sync + 异步池初始化）
3. 增量更新 TaskFrame / ContextSnapshot / Effective Context
4. 非阻塞刷新 ActivationPool（读取已有候选，必要时后台检索；不等待慢后端）
5. 运行 NeedDetector（R1–R14）与有速率限制的潜在 Need 感知
6. 对每个 open need：
   a. 先查 ActivationPool
   b. 不足时走 candidatesFor / 后端补充
   c. Candidate Matching
7. 对候选执行 Eligibility/Validity -> Necessity -> Reliability/Applicability
8. 查 Session Injection Ledger，计算 Effective Context 覆盖
9. 生成 Knowledge Delta；只对新增知识计算边际 Gain
10. Dependency Closure -> Minimal Sufficient Selection
11. Final Revalidation（版本/权限/覆盖/去重）-> Injection Transaction
12. 返回 decision.messages 追加；失败时保持原 decision
```

注意：payload.messages 是 pre-step 的 claimed inbox，不是最终序列化请求；不能把它当作完整请求覆盖证据。

当前代码对应：`core/runtime/app.mjs:1045`（onPreStep）、`:1082`（真实用户过滤）、`:1108`（need 检测）、`:1245`（select）、`:1337`（controller.attempt）、`:1366-1375`（追加消息）。

### 6.2 assistant/message（只预取，不注入）

当前 `:1590-1595` 只做 provider usage 与反馈，不运行 detector。升级后：

```text
assistant/message
  → 读取公开计划/下一步动作/操作对象/已发出的 Tool Call
  → 结合 TaskFrame/DecisionFrame 判断 explore/execute/recover/verify/decide 意图
  → 若存在具体决策槽与候选知识，构造 predictive cue（不是 Need）
  → scheduleRecall 异步预取到池
  → 不修改当前请求
  → 下一 pre-step 再由完整选择门决定是否注入
```

边界：

- assistant/message 在工具调用提取和 `tools.execute` 之前 append（`agent.ts:581-600`），所以异步预取可与工具并行。
- 但 pre-step 注入只能发生在**下一次模型请求**；不能抢在同一条 assistant 消息里的工具调用之前。
- 若该响应没有工具调用且 turn 结束，则没有下一次 pre-step，预取只能留到下一次用户输入，不能声称“已及时支持”。
- 疑惑词/“待验证”不是必要条件：没有这些词时，也可从公开计划、任务目标、操作对象和真实工具行为发现潜在需求。
- 成功工具结果可以更新 Context State 与激活池（新对象、条件变化、反证、新决策槽），但不能因为“成功”机械创建 Need；R13 默认关闭不等于忽略所有成功观察。

### 6.3 tools/pre-execute 与 tools/result

- `tools/pre-execute` 只用于观测和记录；不得把长期知识当作 deny 理由。
- `tools/result` 维持 R3/R4/R10/R11；普通成功输出默认不触发（R13 off）。
- `tools/post-execute` 的 `additionalContexts` 只进入**下一次**请求的 inbox（`agent.ts:601-603`），不是当前请求。
- 执行前干预在当前 runtime **不支持**：`PreToolDecision` 没有 suspend/resume；deny/cancel 会直接产生错误/取消结果，违反“不得伪造、不得擅自阻塞”。详见运行时审计文档。

### 6.4 压缩

- `surfaceOp.replace` 时标记被压缩注入、bump epoch、恢复 constraint/recovery 条件（`app.mjs:1601-1633`）。
- 激活池必须监听 epoch/compaction：清空可见性未知的本地候选，保留引用并标记 `visibility_unknown`；下一次使用时重新验证来源与版本。

---

## 7. 关键契约

以下为逻辑契约，最终实现可用 JSDoc/JSON Schema，不必新建持久化表。

### 7.1 ActivationCandidate

```json
{
  "candidateId": "cand-...",
  "factRef": {
    "origin": "topic|fact-index|fact-api",
    "id": "F012",
    "factUid": null,
    "sourceUri": "viking://...",
    "nativeId": "F012",
    "revision": "r3",
    "registryGeneration": "g-...",
    "assertionRevision": "a-..."
  },
  "snapshot": {
    "statement": "...",
    "conditions": ["..."],
    "exceptions": ["..."],
    "evidenceLevel": "verified|static|config|decision|observation|conclusion|assumption|reported|unverified|inference",
    "observedAt": "2026-12-01T..."
  },
  "scopeUri": "viking://...",
  "lane": "task|local",
  "activation": 0.72,
  "signals": [
    {"type": "task_similarity", "value": 0.8},
    {"type": "entity_match", "value": 1.0},
    {"type": "decision_slot", "value": 0.6}
  ],
  "firstActivatedStep": 30,
  "lastActivatedStep": 34,
  "expiresAtStep": 42,
  "status": "active|stale|evicted|invalidated"
}
```

候选不是权威事实。`snapshot` 只用于排序和展示；注入前必须重新读取/验证当前来源。

### 7.2 KnowledgeAssessment

```json
{
  "eligibility": {"status": "eligible|conditional|ineligible", "reason": "..."},
  "reliability": {
    "level": "high|medium|low|unknown",
    "basis": [{"kind": "independent_experiment|user_statement|static_code|tool_observation|agent_inference", "ref": "...", "independent": true}],
    "conflicts": ["..."]
  },
  "applicability": {
    "state": "applicable|conditional|not_applicable|unknown|conflicted",
    "checks": [{"kind": "version|platform|scope|condition|time", "result": "pass|fail|unknown", "detail": "..."}]
  }
}
```

### 7.3 InjectionPlan

```json
{
  "mode": "supplementation|cueing",
  "needId": "n-...",
  "decisionKey": "df-...",
  "facts": [
    {
      "id": "F012",
      "statement": "...",
      "origin": "topic",
      "discoveredAt": "2026-11-20",
      "reliability": {"level": "medium", "basis": "一次静态代码核对"},
      "applicability": {"state": "conditional", "reason": "仅单 cell 配置"},
      "activationReason": "当前决定是否修改 slot 默认值"
    }
  ],
  "authority": {
    "sourceKind": "plugin:dsh-memory-reflex",
    "historicalMemory": true,
    "currentUserInstruction": false,
    "newUserAuthorization": false
  },
  "tokens": 240,
  "expiresAtStep": 38
}
```

### 7.4 价值模型扩展（概念，不先定权重）

保留现有 `V = B - rent - risk`（`core/select/value.mjs:13`），不另建一套独立评分系统。扩展只把当前遗漏的成本显式化：

```text
V = E[决策改善]
    - 上下文成本
    - 检索成本
    - 延迟成本
    - 错误知识风险
    - 错误适用性风险
    - 认知偏差成本
```

潜在 Need 额外乘以两个概率并扣除误报成本：

```text
V_potential = P(need 真实) * P(知识影响该决策) * E[决策改善]
              - P(错误提示改变正确决策) * 误判成本
              - 额外验证成本
              - 其余成本
```

执行前干预（仅当 runtime 支持合法 suspend/resume 时）：

```text
V_preaction = 可能避免的操作成本
              - 重新决策成本
              - 暂缓造成的延迟
              - 错误阻止必要操作的风险
```

约束：

- 可靠性、适用性、权限、资格是硬门，不能被高 V 覆盖。
- 这些是解释性成本项，不是已校准的权重；Phase 2 只记录各项观测值，Phase 4 再用实验拟合或阈值化。
- 不把多项成本压成一个不可解释的分数；必须能回答“为什么这次注入/弃权”。
- 空集 V=0，是合法结果；不得为了正收益强行注入。

### 7.5 不变量

1. 只有 `agent/pre-step` 能改变模型请求的 messages；其他 hook 不得声称已注入。
2. `source.kind` 必须保留；渲染层不能把历史知识变成普通用户输入。
3. `eligibility=ineligible` 或 `applicability=not_applicable` 的知识不得进入注入组。
4. 可靠性/适用性不能覆盖权限、作用域、生命周期的硬拒绝。
5. 激活池候选在注入前必须重新验证 revision/generation/scope。
6. 任何 Need 都可以 abstain；不允许为了“有输出”而降级注入。
7. 同一事实在同一组只渲染一次；重复召回不构成新证据。
8. 所有新增缓存必须有软/硬上限和过期策略；不得无限增长。
9. 任务/子 Agent/授权作用域切换后，旧候选不得跨作用域使用。
10. 失败必须 fail loud 到日志/指标，但对主 turn 保持非阻塞降级。
11. Initial Recall 与 Runtime Recall 必须共享候选匹配、去重、选择和注入路径，不能各维护一套状态。
12. 只有 Semantically Covered 可以阻止重复注入；Historically Injected 和 Effectively Available 只能作为输入。
13. Request Evidence 的 verified/surface_inferred/unverified 必须分开记录；unverified 不得计入 fully_known 或 T0。
14. Injection Ledger 不随激活池淘汰而丢失；但受持久化窗口限制时必须显式标记不完整。
15. 跨 Session 不继承有效 Known；子 Agent 以自身可见上下文与授权为准。

---

## 8. Session 注入去重（v1.1 强制契约）

目标：当前 Session 已完整获得且仍在有效上下文中的知识不重复注入；但不能永久禁止曾经注入过的事实再次进入上下文。

### 8.1 四种状态

| 状态 | 判定依据 | 作用 |
| --- | --- | --- |
| Activated | 激活池条目 | 只是候选，不计 Known、不计注入、不计收益 |
| Historically Injected | 事务/账本中的 persisted 记录 | 说明曾发生注入，不证明当前可见 |
| Effectively Available | 当前 surface/log/claimed messages 中可见 | 说明当前可能可用，不证明语义完整 |
| Semantically Covered | Context Awareness 判定命题与限定完整 | 可以阻止重复注入；不证明长期事实为真或适用 |

只有 Semantically Covered 可以产生“无需注入”的决定；Historically Injected 和 Effectively Available 只能作为输入。

### 8.2 复用现有账本

现有实现：

- core/inject/transaction.mjs：prepared -> submitted -> persisted；persisted 记录 seq，只有它触发 budget/ledger commit。
- core/inject/ledger.mjs：commit 记录 txnId/sessionId/needId/needIds/messageId/seq/tokens/facts/turn/step/at；wasInjected 只按局部 fact.id。
- core/inject/controller.mjs：按 f.id 去重；shadow 不写真实账本；active 才 prepare/reserve/commit。
- core/state/persistence.mjs：最近 256 条 injections/ledger；恢复 facts/injections/injectedSeqs。

这些是复用基础，不新建独立注入账本。逻辑记录至少需要：

```json
{
  "txnId": "txn-...",
  "sessionId": "s-...",
  "agentId": "a-...",
  "needIds": ["n-..."],
  "facts": [{
    "origin": "topic|fact-index|fact-api",
    "id": "F012",
    "factUid": "uid-...",
    "assertionId": "asrt-...",
    "nativeId": "F012",
    "revision": "r3",
    "statementHash": "sha256:...",
    "sourceUri": "viking://...",
    "scopeUri": "viking://..."
  }],
  "messageId": "m-...",
  "seq": 41,
  "contextEpoch": 3,
  "state": "prepared|submitted|persisted",
  "requestEvidence": {
    "status": "verified|surface_inferred|unverified",
    "requestId": null,
    "reason": "no final-request message hook"
  },
  "at": "2026-12-04T..."
}
```

字段可复用现有 transaction/persistence；不要求全部新增。关键是保留规范身份、版本、实际注入文本、消息/seq、epoch 和请求覆盖状态。

### 8.3 事务提交不等于请求送达

必须区分：

1. 候选准备完成；
2. 选择注入；
3. 事务 prepared；
4. 事务 submitted；
5. 消息 persisted；
6. 实际模型请求包含该知识；
7. 当前请求仍能访问该知识。

当前可观察：1-5。6-7 没有运行时钩子：agent/request 只解析请求配置（dsh-agent-loop/src/agent.ts:619-660），buildRequest 之后的 boundaryMessages 不暴露给插件；pre-step 的 payload.messages 是 claimed inbox，不是序列化请求。

因此：

- persisted 只能记 surface_inferred，不能记 verified；
- 有当前 surface 依据时记 surface_inferred，可支持 fully_known 的运行时去重，但只能作为 inferred-T0；没有当前可见性依据时记 unverified，不得计入 fully_known，也不得作为 T0 证据；
- 不确定时不要盲目追加重复消息；优先查 Effective Context，无法解决才按未覆盖处理；
- 不新增“请求已送达”假状态，也不修改 runtime。

### 8.4 两级去重

第一级：精确去重。

- 规范身份优先级：assertionId > factUid > (sourceUri, nativeId, statementHash)。所有这些身份都必须绑定完整 canonical sourceUri 与命题摘要；revision 只作版本证据，不进入覆盖 key。
- 一个 factUid 可以覆盖多个 assertion；factUid 相同不足以证明其中每个命题都已注入。
- nativeId 只在同一 origin/scope 内有意义；F001 不是全局身份，跨 Topic 同 nativeId 不能直接抑制。
- Registry Generation 变化不等于内容变化；generation 只用于失效检查，不单独触发重注入。
- 同时核对历史 messageId/seq 与当前 surface 可见性。

第二级：语义去重。

- 复用 Context Awareness 的 classify，不以 Jaccard 或 embedding 相似度单独证明覆盖。
- 必须同时考虑：主体、属性、取值、单位、条件、例外、版本、否定、认识状态（假设/已验证/决策）、证据强度。
- 来源包括：真实用户消息、工具观察、Reflex 历史注入、Native Auto Recall、压缩摘要、其他有效上下文。
- 部分覆盖只产生 Knowledge Delta，不直接 fully_known。

### 8.5 已知状态与行为

| 状态 | 行为 |
| --- | --- |
| fully_known | 禁止重复注入；除非有新版本/新反证/新决策需要 |
| partially_known | 计算 Delta，只补缺失限定 |
| condition_missing | 补条件；不得只补结论 |
| evidence_insufficient | 只有新增证据能改变决策时才补 |
| outdated | 提供合法的新知识或变化说明；不重发旧结论 |
| conflicted | 并列保留反证与冲突，不用去重隐藏 |
| visibility_unknown | 先查有效上下文；无法证明时审慎处理，不永久抑制 |

Known 只描述上下文覆盖，不等于 Reliability 或 Applicability；已可见的旧知识仍可能不适用。

### 8.6 Knowledge Delta

最终选择不以完整 Fact 为唯一单位。当前上下文已覆盖部分命题时，只补：

- 必要条件、例外、单位、对象/环境限定；
- 新版本变化、纠正、撤销；
- 独立验证证据或新反证；
- 必要依赖。

约束：

- 增量必须语义完整；脱离原命题无法理解时，保留简短父命题引用。
- Delta 是当前请求的派生结果，不修改长期 Fact，不新增权威事实表。
- 不能为了零文本重复而产生错误片段；宁可多带一句上下文。

### 8.7 版本、纠正与压缩

版本四类：

| 变化 | 行为 |
| --- | --- |
| Generation 变、内容未变 | 不重复注入 |
| 文档修改/格式/迁移、语义未变 | 不重复注入 |
| 新实质命题/条件/范围 | 按需注入 Delta |
| 旧知识被纠正/失效/撤销 | 若仍影响当前决策，提供修正或冲突提示；不假设旧消息已消失 |

压缩：

- 监听 surfaceOp.replace、截断、epoch 变化；保留历史 Ledger。
- 检查摘要是否保留完整命题、条件、否定、证据性质与例外。
- 不因压缩清空全部 Known；也不因历史 Ledger 永久认定仍 Known。
- 只有真实需求再次出现且覆盖不足时，才允许重注入；不自动重放全部历史知识。

### 8.8 Session、Turn、Agent 边界

- 同一 Session 跨 turn 保留历史注入记录。
- 新 turn、新 step、新 Need ID、新 DecisionFrame、池淘汰/重激活、再次检索到同一事实，都不自动解除去重。
- 任务变化后重新判断语义覆盖与适用性；不能拿旧任务的 Known 直接抑制新任务。
- 跨 Session 不继承有效 Known；子 Agent 以自身可见上下文与授权为准，不能默认继承父 Agent 的 Known。

### 8.9 流水线与并发

修订后的最终流水线：

```text
Candidate Matching
  -> Eligibility / Validity
  -> Necessity
  -> Reliability / Applicability
  -> Session Injection Ledger
  -> Effective Context Awareness
  -> Knowledge Delta
  -> Dependency Closure
  -> Marginal Memory Gain
  -> Minimal Sufficient Selection
  -> Final Revalidation
  -> Injection Transaction
  -> Actual Request Evidence
  -> Ledger / Feedback Update
```

- 同一 pre-step 的多个 Need 共用一个原子 reservation；同一知识只渲染一次，但保留多 Need 归属。
- 异步检索返回前，若用户/工具/其他 Need/Native Auto Recall 已补齐，取消冗余注入。
- 已完全覆盖的知识不能用高 Gain 绕过去重；Gain 只对 Delta 计算边际收益。
- 依赖闭包中已在当前上下文且适用的依赖，不要求重新注入。

### 8.10 资源

- Ledger 是历史事件，不随池淘汰丢失；池是有界候选，不承担审计。
- 运行时只维护紧凑索引：sessionId/agentId -> fact key -> 最近 txn/message/seq/epoch/visibility。
- 原始正文不重复保存；复用 Session 事件与持久化记录。
- 恢复与扫描增量进行，不每个 step 全量扫描增长历史。
- 当前 persistence 只保留最近 256 条，长 Session 会丢旧记录；这是已识别限制，不能宣称完整历史去重。

### 8.11 Session 去重专项缺口

| 缺口 | 现状 | 影响 |
| --- | --- | --- |
| 无请求送达证据 | 只有 persisted，无 requestId/hash | 无法区分 persisted 与真实请求包含 |
| 局部身份 | wasInjected 按 fact.id；nativeId 可跨 Topic 冲突 | 可能错误抑制或重复 |
| 无 epoch/visibility 索引 | 记录无 contextEpoch/消息可见性 | 压缩后仍可能当 Known |
| CA 默认关闭 | known 只来自注入记录 | 重复注入或永久抑制 |
| 无 Delta | 以完整 Fact 为组单位 | 只补条件/例外/新版本做不到 |
| 多 Need 去重局部 | claimed + controller uniqueFacts | 跨异步/Native 不完整 |
| shadow 不持久化 | shadowInjections 不写 snapshot | 重启后 known 丢失 |
| 压缩摘要不校验 | 只标 compacted | 摘要缺条件仍被当覆盖 |
| assistant 不触发 | 只记 feedback/usage | 公开计划不能驱动潜在需求 |
| 来源 authority 缺失 | 注入仍是 user 角色 | 模型可能误当当前指令 |

---
## 9. 失败模式与降级

| 失败 | 行为 |
| --- | --- |
| OpenViking 超时/不可用 | 保留池中已有候选；按需路径降级；不注入未验证的缓存；记录 `activation_backend_failed` |
| 候选版本/generation 变化 | 标记 stale，注入前重新验证；不匹配则丢弃 |
| 任务切换 | 清空 local lane；task lane 衰减；旧 scope 候选隔离 |
| 子 Agent | 默认 `childMode=disabled`；不得继承父会话注入权限 |
| 压缩 | bump epoch；可见性未知候选重新验证；恢复条件/证据而不是重复结论 |
| 预算耗尽 | 跳过非阻塞注入；阻塞 need 只做 bounded sync；记录 `budget_rejected` |
| 语义模型不可用 | 回退到确定性规则；不因 LLM 失败放宽门 |
| 候选冲突 | 并列保留冲突标记；不平均、不静默择一 |
| 发现潜在 Need 但无法说明决策 | 只留在池中，不建 Need |
| pre-step 注入事务失败 | 不追加消息；释放预算；下一 step 重试或放弃 |
| Initial Recall 超时 | 返回已有候选；记录 initial_recall_timeout；不降低资格门 |
| 请求送达不可验证 | requestEvidence=surface_inferred/unverified；surface_inferred 可支持运行时 fully_known，但只能报告 inferred-T0，不能报告 verified-T0 |
| 账本被持久化窗口截断 | 标记 ledger_incomplete；旧记录不当作仍然 Known |
| Native Auto Recall 同一步不可见 | 记录 native_recall_visibility=unknown；不宣称跨插件完全去重 |
| Knowledge Delta 语义不完整 | 附带父命题引用；宁可多带上下文，不输出错误片段 |

---

## 10. 模式与发布边界

沿用现有 `mode: off | shadow | active`，但新增能力必须有独立开关，默认关闭：

```yaml
activationPool:
  enabled: false
  shadowOnly: true
potentialNeed:
  enabled: false
  shadowOnly: true
assistantPredictive:
  enabled: false
reliability:
  enabled: false
cognitiveCueing:
  enabled: false
initialRecall:
  enabled: false
  useBoundedSync: true
  syncBudgetMs: 800
  poolWarmup: async
sessionDedup:
  enabled: false
  requireEffectiveContext: true
  requestEvidence: surface_inferred
  ledgerWindow: 256
knowledgeDelta:
  enabled: false
  requireSemanticCompleteness: true
```

发布顺序：

1. **off**：代码存在但不运行。
2. **shadow**：完整计算、记录决策，不注入、不改请求。
3. **active（隔离）**：只在隔离 profile/测试会话启用。
4. **生产 shadow**：真实流量观察，仍不注入。
5. **生产 active**：需另行授权；本文不授权。

生产边界：

- 当前生产桌面仍是 `mode=shadow`，`tier2.enabled=false`。
- 不修改生产 Topic、不启用工具阻塞、不改变检索后端。
- 14 天 Shadow 窗口与人工复核要求继续有效；新架构不能继承旧窗口作为验收证据。

---

## 11. 与七份文档的对应

| 文档 | 回答的问题 |
| --- | --- |
| 本文 | 总体架构、状态模型、组件边界、数据流、不变量、Initial Recall、Session 去重（§8） |
| `ACTIVE_KNOWLEDGE_POOL_DESIGN.md` | 池如何有界、如何激活/淘汰/失效/切换任务 |
| `BIDIRECTIONAL_NEED_PERCEPTION.md` | 显式/潜在 Need、行为意图、分层判断、准入 |
| `RUNTIME_TIMELINESS_AUDIT.md` | 真实 runtime 时序、可注入点、执行前干预可行性 |
| `RELIABILITY_AND_COGNITIVE_INDEPENDENCE.md` | 可靠性/适用性/来源/提示/自主判断/防自我强化 |
| `REFLEX_CAUSAL_EVALUATION_PLAN.md` | 消融、池、Need、及时性、可靠性、独立性实验 |
| `IMPLEMENTATION_ROADMAP.md` | 复用、改动、顺序、依赖、验收、风险 |

---

---

## 附录 A：当前实现证据索引

- 真实 runtime 顺序：`D:/OpenVikingData/_work/asar-src/dsh-agent-loop/src/agent.ts:290-324`、`:351-408`、`:470-486`、`:581-604`
- 工具决策契约：`D:/OpenVikingData/_work/asar-src/dsh-tools/src/contracts.ts:377-391`
- pre-execute：`D:/OpenVikingData/_work/asar-src/dsh-tools/src/pipeline.ts:200-232`
- post-execute：`D:/OpenVikingData/_work/asar-src/dsh-tools/src/pipeline.ts:496-535`
- 并行批次：`D:/OpenVikingData/_work/asar-src/dsh-tools/src/batch.ts:77-93`、`:204-206`
- 插件 hook：`core/runtime/app.mjs:1045`、`:1389`、`:1432`、`:1524`、`:1564`
- 配置默认值：`core/config/schema.mjs:4-308`

## 附录 B：术语

- **Need**：当前决策所需知识与已掌握知识之间的差距。
- **Explicit Need**：有明确用户问题、约束、错误、冲突或压缩证据的缺口。
- **Potential Need**：由激活知识与当前决策槽推断出的可能缺口，证据更弱、准入更严。
- **Activation**：候选在当前任务中的可用性/相关性排序，不代表真实性或必要性。
- **Known**：当前有效模型请求中可见的知识。
- **Supplementation**：满足明确需求的事实补充。
- **Cueing**：提醒 Agent 考虑可能被忽略的知识，不给出行动指令。
- **T0–T4**：知识相对于目标决策/行动的时间位置，见运行时审计文档。

## 附录 C：新增要求与实现位置/覆盖状态

状态口径：已有基础（代码存在且行为可观察）、部分（有零件但契约不完整）、未实现（无代码或仅有窄原型）、运行时不支持（接口缺失）。本表是设计审计，不是产品验收。

| 新增要求 | 现有能力/位置 | 状态 | 缺口或动作 |
| --- | --- | --- | --- |
| Initial Recall | app.mjs:1082/1108/1166-1175；只有 blocking Need 走 bounded sync | 部分 | 新增 InitialRecallController；真实用户新 turn 触发；同步预算内返回；普通问句不再只异步 |
| 官方 Auto Recall 去重 | 官方插件 1.0.1；source.kind=plugin:openviking-memory；autoRecall 默认 true | 部分 | 识别已注入消息；同一步可见性未知；不宣称完全去重；不改官方插件 |
| Injection Ledger | transaction.mjs/ledger.mjs/controller.mjs/persistence.mjs | 部分 | 增加规范身份、contextEpoch、message/seq、requestEvidence；复用现有状态机 |
| 请求送达证据 | agent/request 不暴露 messages；boundaryMessages 在 agent.ts:735 之后 | 运行时不支持 | 记录 surface_inferred/unverified；不新增假 verified；需未来 runtime hook |
| 精确去重 | pipeline.mjs:16 isKnown；ledger.wasInjected；injectedFactIds/knownFactRevisions | 部分 | 身份优先级 factUid > source+assertion+revision > origin+nativeId+statementHash；nativeId 非全局 |
| 语义去重/Effective Context | context/awareness.mjs:273 classify；默认关闭 | 部分 | 新架构开启时作为基础依赖；增加单位/否定/认识状态/证据强度；禁止只靠相似度 |
| Knowledge Delta | 无字段级 Delta；groups.mjs 只有 context increment 权重 | 未实现 | 新增 DeltaPlanner；补条件/例外/版本/反证；保证语义完整 |
| 多 Need 原子 reservation | select/pipeline 的 claimed；controller uniqueFacts | 部分 | 同一 pre-step 统一 reservation；同知识只渲染一次；保留 needIds 归属 |
| 压缩后可见性 | app.mjs:1601-1633 markCompacted/bumpEpoch/recover | 部分 | 检查摘要是否保留命题/条件/否定/证据；不自动重放；不永久抑制 |
| Session/Agent 边界 | 现有 sessionId 作用域；multiAgent.childMode=disabled | 部分 | 跨 turn 保留；跨 Session 不继承；子 Agent 以自身可见上下文为准 |
| Ledger 资源 | persistence 最近 256 条；无增量索引 | 部分 | 紧凑索引；增量扫描；窗口截断显式标记 incomplete |
| 来源 authority | inject/format.mjs:80-91 只有 kind/plugin/form/summary | 未实现 | 增加 authority/currentUserInstruction/newUserAuthorization；真实请求验证 |
| 行为意图 | assistant/message 只做 feedback/usage（app.mjs:1590-1595） | 未实现 | 从公开计划/动作/对象/Tool Call 识别 explore/execute/recover/verify/decide；不以疑惑词为必要条件 |
| 成功工具结果 | R13 默认 off（schema.mjs） | 部分 | 允许更新 Context/Pool；不机械建 Need；需区分状态变化与决策影响 |
| 池全局资源 | 无共享池；per-need 候选缓存 | 未实现 | 池+per-need+in-flight+未合并结果+tombstone+排序临时对象统一预算 |
| 可靠性命题化 | evidenceLevel、validity、applicability | 部分 | 按命题与证明要求评价，不做来源类型固定排序；保留关键反证与身份不确定性 |
| 日期依据 | discoveredAt/observedAt 字段 | 部分 | 区分发现日期、观察日期、最近验证日期、当前有效性；近似日期不作未来泄漏唯一依据 |
| Context Awareness 基础依赖 | awareness.mjs 实现但默认关闭 | 部分 | 新架构开启时强制 Effective Context；B0 兼容可关闭；复杂语义仍按需 L2 |

约束：以上“部分/已有基础”不等于已达到验收；`请求送达证据` 在当前 runtime 不能实现 verified，只能保留不确定状态。

---
