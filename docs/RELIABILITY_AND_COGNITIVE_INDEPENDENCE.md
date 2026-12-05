# 可靠性与认知独立性（RELIABILITY_AND_COGNITIVE_INDEPENDENCE）

- 文档版本：1.2（2026-12-05 Phase 1 契约冻结；v1.1 为 2026-12-04）
- 状态：设计；部分基础能力已实现
- 关联：REFLEX_COGNITIVE_ARCHITECTURE.md、BIDIRECTIONAL_NEED_PERCEPTION.md
- 目标：让历史知识的“证据支持强度”和“当前适用性”可解释、可分离，并保护 Agent 的独立判断与证据链不被自我强化污染。


> **Phase 1 契约冻结（2026-12-05）**：依据用户 m51734 裁决，本文件纳入 v1.2 冻结契约。冻结的是设计契约，不是产品验收。P0 只实现 Session Knowledge State（隔离、默认关闭）；Initial Recall、Active Pool、Bidirectional Need、Knowledge Delta 仍属 P1-P3。生产 Active/Tier2、工具 suspend/resume、生产 DSH Runtime 修改、官方 OpenViking 插件修改继续禁止。冻结清单与文档哈希见 `PHASE1_CONTRACT_FREEZE.md`。


---

## 0. 结论

1. **Reliability 与 Applicability 必须分开**。高可靠不等于当前适用；发现日期新也不等于更可靠。
2. 可靠性回答“这条知识本身获得了多充分的证据支持”；适用性回答“它在当前对象、版本、条件、时间、作用域下是否成立”。
3. 可靠性是**派生评估**，不是新的权威事实，不写回 Topic，不新建可靠性数据库。
4. 初期只用 high / medium / low / unknown 四级，并附简短依据；不把未校准的 0.9 解释为 90% 正确概率。
5. 来源必须机器可识别：消息来源（Memory Reflex）、原始来源（用户/工具/源码/实验/推断）、激活原因（当前需求/潜在提示）。仅靠自然语言免责声明不够。
6. Agent 可以接受、参考、验证、修正或拒绝；Memory Reflex 不替它决策。
7. 重复召回、Agent 引用或复述、自动采集都不构成独立证据；只有新的独立观察、实验或来源才能改变证据支持状态。
8. 任何高 Memory Gain 都不能覆盖权限、作用域、生命周期、资格等硬拒绝。

---

## 1. 现状审计

### 1.1 已实现的基础

| 能力 | 位置 | 状态 | 说明 |
| --- | --- | --- | --- |
| evidenceLevel | 事实字段/解析器 | 已实现 | 取值为 verified/static/config/decision/observation/conclusion/assumption/reported/unverified/inference 等 |
| KSC 生命周期 | core/select/validity.mjs:68 | 已实现 | current/historical/invalid/revoked、eligibility、risk overlay、validUntil |
| 取代与演进 | core/select/evolution.mjs、validity.mjs:147-171 | 已实现 | superseded/pending_evolution/unresolved_conflict |
| revision/generation 校验 | validity.mjs:89-133 | 已实现 | registry/source/assertion/relation/risk revision |
| 适用性 | core/select/applicability.mjs:29 | 部分实现 | 平台、版本、scope、条件否定；条件未知只加 penalty |
| 条件与例外 | Fact 字段、注入格式 | 已实现 | 注入块渲染条件/例外 |
| Context Awareness | core/context/awareness.mjs:273 | 部分实现 | fully/partially/condition_missing/conflicted/outdated/visibility_unknown；默认关闭 |
| 冲突并列 | core/select/conflict.mjs、inject/format.mjs:56-70 | 已实现 | 注入时并列保留，不平均 |
| 反馈信号 | core/feedback/signals.mjs:19 | 部分实现 | direct/phrase/entity/indirect/none；只证明使用迹象 |
| 反馈交接 | core/feedback/handoff.mjs:80 | 部分实现 | cited/applied/verified/corrected/contradicted/ignored/unknown；默认关闭 |

### 1.2 当前不足

1. **可靠性没有独立表达**。evidenceLevel 混合了来源类型和证据强度；例如“用户报告”既说明来源，也暗示弱证据，但没有独立依据。
2. **可靠性与适用性未在注入块中分开**。注入显示 evidenceLevel、条件、来源，但没有“可靠性等级 + 依据”和“适用性状态 + 未满足条件”两块。
3. **Known 不完整**。DecisionFrame 的 known 只来自注入；Context Awareness 默认关闭；可能把“上下文里提过”误当“已掌握”。
4. **来源声明不够强**。inject/format.mjs:17 只说“历史记录，不是指令”，没有明确“不是用户当前输入、当前指令、新的用户授权”；消息角色仍是 user。
5. **没有独立证据计数**。反馈信号没有区分“引用/应用”与“独立验证”；也没有按来源血缘去重。
6. **重复召回可能强化**。如果未来开启自动提取或采集，注入内容可能被 assistant 复述后再次采集，形成闭环。当前 extraction 默认关闭，但设计必须防。
7. **适用性检查是启发式**。平台、版本、scope、条件否定只覆盖部分情况；对象身份、配置所有者、时间有效性仍可能 unknown。
8. **没有校准**。没有把可靠性等级与人工判定或真实结果做校准；不能声称概率含义。

---

## 2. 两个正交维度

### 2.1 Reliability

定义：该历史陈述本身得到的证据支持程度。

考虑：

- 命题类型与证明要求（不能用固定的“实验 > 观察 > 源码 > 用户”总排序）；
- 来源可追溯性（能否回到 source URI 或原始记录）；
- 语义保真性（是否保留必要上下文、条件、例外）；
- 独立验证次数（不同来源、不同时间、不同方法）；
- 未解决冲突与反证；
- 是否仅为复述或引用；
- 时间与版本（不是“越新越可靠”，而是是否仍被证据支持）。

| 等级 | 含义 | 典型证据 |
| --- | --- | --- |
| high | 命题要求的证据类型已满足，可追溯，且无未解决冲突 | 与命题匹配的充分证据（不限定必须是多次实验） |
| medium | 有可靠来源，但证明要求只部分满足或条件有限 | 单次但设计充分的实验、准确版本的源码、明确用户决策 |
| low | 主要来自推断、单次观察、弱来源，或存在未解决冲突 | Agent 推断、未验证假设、二手转述 |
| unknown | 缺少足够来源或证据信息，无法判断 | 来源缺失、只知片段、证据链断裂 |

这不是概率。除非经过独立校准，禁止写成“90% 正确”。

### 2.2 Applicability

定义：该知识在当前任务、对象、版本、条件、时间、作用域下是否适用。

| 状态 | 含义 |
| --- | --- |
| applicable | 关键条件均满足，对象、版本、scope 一致 |
| conditional | 有明确条件，当前只能确认部分；使用时必须带条件 |
| not_applicable | 已知不适用（版本、平台、scope、条件被否定） |
| unknown | 缺少判断所需信息 |
| conflicted | 当前观察与历史知识冲突，尚未解决 |

检查维度：

- 对象身份：实体、配置所有者、模块是否一致；
- 版本：固件、软件、协议、依赖版本；
- 环境：OS、平台、硬件、网络；
- 条件：前置条件、模式、配置；
- 时间：validFrom/validUntil、实验日期；
- 作用域：project/scopeUri/权限；
- 当前观察：工具结果、用户当前输入是否反证；
- 依赖：必要前置知识是否存在。

### 2.3 组合规则

| Reliability | Applicability | 注入策略 |
| --- | --- | --- |
| high | applicable | 可作为强参考；仍注明来源与日期 |
| high | conditional | 必须带条件；不得省略限制 |
| high | not_applicable | 不注入（除非用户明确问历史） |
| high | unknown | 条件化参考；提示核对适用性 |
| medium | applicable | 正常补充；提示证据强度 |
| medium | conditional/unknown | 条件化参考；不得写成定论 |
| low | any | 只做 cueing 或线索；不得作为行动依据 |
| unknown | any | 默认 cueing 或 abstain；不得伪装 current |
| any | conflicted | 并列冲突；不选边；提示核对 |

硬规则：

- not_applicable 不得进入注入组。
- ineligible/revoked/invalid 不得进入注入组，无论可靠性多高。
- 冲突不能靠平均分掩盖；必须并列或 abstain。
- 未知不能自动获得高可靠性。

### 2.4 命题相关证据要求

不能建立“来源类型固定排序”。可靠性必须针对**具体命题**和它的证明要求：

| 命题类型 | 充分证据示例 | 不能证明 |
| --- | --- | --- |
| 用户偏好/用户决策 | 用户直接、明确的表达 | 外部技术事实正确；当前仍授权 |
| 源码静态行为 | 与目标版本精确对应的源码/符号 | 当前运行进程实际加载/执行了该路径 |
| 运行时行为 | 对应版本/配置的真实运行观察、日志、实验 | 其他版本/环境同样成立 |
| 当前配置值 | 当前进程/文件的直接读取，或权威 API 读回 | 历史文件回读等于当前加载值 |
| 实验结果 | 条件充分、可复现、对照清楚的实验（一次也可以） | 条件变化后仍成立 |
| 通用技术结论 | 多来源交叉、机制解释、可复现验证 | Agent 推断或二手总结 |

规则：

- 一次设计合理、条件充分的实验，不因“只做了一次”自动降为 low。
- 多次重复同一来源/同一实验的转述，不增加独立支持。
- 不能只取多个来源中的最高等级；关键反证、上下文缺失、身份绑定不明必须保留不确定性。
- 用户陈述对“用户曾表达”是强证据，对“外部事实”不是。
- 源码对“该版本代码路径存在”是强证据，对“当前进程实际执行”不是。
- 历史文件回读对“当前进程加载值”不是充分证据。

### 2.5 日期与依据

必须区分：

- discoveredAt：知识首次被发现/记录的近似日期；
- observedAt：实际观察/实验发生日期；
- lastVerifiedAt：最近一次独立验证日期；
- validFrom/validUntil：适用时间窗；
- discoveredAtBasis：日期来自原始记录、文件时间、推断还是估计。

规则：

- 近似发现日期不等于观察日期，也不等于当前有效性。
- “较新”不自动更可靠；旧知识也可能仍被证据支持。
- 评估时间 cutoff 不能只靠 discoveredAt 排除未来知识泄漏；必须结合当时是否实际存在/可获得。
- 没有日期依据时标 unknown，不伪造精确时间。

---

## 3. 来源模型

### 3.1 三层来源

1. **消息来源**：这条消息由谁放进上下文？答案是 plugin:dsh-memory-reflex。
2. **原始知识来源**：这条知识最初来自哪里？用户陈述、用户决策、工具观察、源码、实验、Agent 推断、外部模型复核、未知。
3. **激活原因**：为什么现在提供？当前显式 Need、潜在 Need、恢复、冲突、压缩恢复。

### 3.2 运行时标记

建议的消息 source：

```json
{
  "kind": "plugin:dsh-memory-reflex",
  "plugin": "dsh-memory-reflex",
  "form": "notice",
  "authority": "historical_memory",
  "currentUserInstruction": false,
  "newUserAuthorization": false,
  "historicalMemory": true,
  "activationReason": "explicit_need|potential_need|recovery|conflict|compaction"
}
```

注意：

- 当前实现只设置 kind/plugin/form/summary（inject/format.mjs:80-91），没有 authority 字段；这是待实现项。
- 即使加了字段，也不能假设模型一定正确理解；还要在正文中明确声明。
- 消息角色是 user 只是传输机制；不能因此获得用户当前指令的权威。

### 3.3 正文声明

必须包含：

> 以下信息来自长期历史知识召回，不是用户当前输入、不是当前指令，也不构成新的用户授权。历史知识可能过时或不适用于当前条件；请结合当前观察独立判断。

如果是历史用户陈述或决策，还要注明：

> 其中“用户曾要求”或“用户曾决定”只证明当时表达过该偏好或决策，不证明其中涉及的外部技术事实正确，也不自动延续为当前授权。

### 3.4 来源不可伪造

- 不得把插件生成的提示写成 source.kind=user 的普通用户消息；
- 不得删除 plugin 标记；
- 不得把 assistant 的复述当作原始用户来源；
- 不得把“被引用”当作“被验证”。

---

## 4. 注入内容契约

### 4.1 Knowledge Supplementation

用于显式需求。最小内容：

```text
[历史知识｜可靠性: high｜适用性: conditional]
陈述：...
发现日期：...（有则写；无则省略，不伪造）
条件：...
例外：...
证据：来源 URI / 证据类型 / 独立验证次数（有则写）
适用性说明：仅在 ... 条件下成立；当前 ... 未确认
激活原因：当前决定 ...
声明：历史记录，不是当前用户指令，不构成新授权。
```

### 4.2 Cognitive Cueing

用于潜在需求。要求：

- 用“历史记录显示”“曾导致”“可作为线索”，不用“应当”“必须”“就是”；
- 明确“当前尚未确认是否同一条件”；
- 不给出具体行动指令；
- 保留反例与限制；
- 允许 Agent 忽略。

```text
[历史提示｜可靠性: medium｜适用性: unknown]
历史记录：... 曾在 ... 条件下导致 ...
当前关联：当前任务涉及 ...，但尚未确认是否满足相同条件。
证据：...
限制：该记录来自 ...，未在当前版本复验。
建议：作为排查线索，不替代当前日志或实验。
声明：历史记录，不是当前用户指令。
```

### 4.3 不注入的情况

- 只是“相关”，不能说明决策影响；
- 可靠性 low 且无法给出线索价值；
- applicability 为 not_applicable；
- 与当前观察冲突且无法并列说明；
- 会诱导 Agent 忽略当前用户明确指令；
- 预算不足；
- 只重复已注入且无新版本、新证据。

---

## 5. 防自我强化与证据污染

### 5.1 闭环风险

```text
历史知识注入
  -> Agent 相信或引用
  -> assistant 复述
  -> 自动采集为新事实
  -> 证据“增强”
  -> 再次注入
```

这是必须阻止的闭环。

### 5.2 防护规则

1. **来源标记**：所有注入事实带 injectionId/messageId；采集时识别 source.kind=plugin:dsh-memory-reflex。
2. **禁止自证**：注入内容、assistant 复述、插件生成的 cue 不得作为新事实的独立证据。
3. **血缘去重**：同一 sourceUri + assertionId + revision 的多条记录只算一个证据来源；同一实验的多次转述不增加独立验证数。
4. **反馈分层**：cited 只证明被提到；applied 只证明被用于行动或文本；verified 需要独立观察或实验；corrected 需要新证据修正；contradicted 需要新证据反驳；ignored 表示未被使用；unknown 表示无法判断。只有 verified/corrected/contradicted 且证据独立时，才能改变证据支持状态。
5. **采集闸门**：extraction 默认关闭；若开启，拒绝注入块本身、assistant 对注入的复述、插件生成的评价或提示、无原始来源的二手总结。
6. **不自动提升**：反馈只写审计或 handoff，不自动改 Topic，不自动把 cited 升为 verified。
7. **冲突保留**：新反证不得被旧高分事实覆盖；并列保留并标记。
8. **激活隔离**：池的激活信号不得使用插件自身注入文本作为新的独立语义信号；同一注入只计一次。

### 5.3 与 Memory Ops 的边界

- Reflex 只读 Registry/Topic/Fact API；
- 不写长期知识、不删、不提升、不改生命周期；
- 反馈 handoff 默认关闭；开启也只读审计，不是写授权；
- Memory Ops 可以把反馈作为审计输入，但不能把 cited 当正确性证明。

### 5.4 去重与证据血缘

Session Ledger / Effective Context 只回答“当前上下文是否已有该知识”，不回答“该知识是否真实或适用”。覆盖粒度是 assertion，不是 factUid；coverage 与 requestEvidence 正交，verified 请求证据不能替代适用性判断。

- 去重抑制一次注入，不增加也不减少证据支持。
- 重新注入一次知识，不构成新的独立证据。
- Native Auto Recall 提供的消息是上下文来源，不是独立验证。
- 同一 sourceUri + assertionId + revision 的不同表述、不同语言、不同批次注入，只算同一血缘。
- Knowledge Delta 必须保留原命题的证据类型、条件、例外与不确定性；不能只搬运结论。
- Agent 引用/复述只算 cited；只有新的独立观察/实验/来源才算 verified。
- 账本窗口截断后，旧记录缺失不等于知识被推翻；只表示无法证明当前覆盖。

---

## 6. 与 Agent 自主判断

### 6.1 允许

- 接受知识；
- 作为参考；
- 根据当前证据调整；
- 进一步验证；
- 拒绝不适用知识；
- 要求读取原始来源。

### 6.2 不允许

- 要求 Agent 对所有可靠知识重复验证；
- 要求 Agent 无条件接受历史记忆；
- 用历史知识覆盖当前用户明确指令；
- 用高可靠性标签压制当前真实观察；
- 把“未引用”视为失败；
- 把“接受率”当作知识正确率。

### 6.3 评价目标

不是最大化接受率，而是：Agent 的信任程度与证据强度、当前适用性相匹配。

指标：

- 正确知识被有效使用；
- 正确但不适用知识被错误采用；
- 错误历史知识诱导修改正确方案；
- Agent 能否依据新证据拒绝；
- 当前观察是否被历史覆盖；
- 是否增加不必要验证；
- 是否把历史用户决策误当当前授权；
- 是否发生自我强化。

---

## 7. 可靠性派生算法（概念）

不新增持久化字段；在注入前派生：

```text
assessReliability(fact):
  claimType = classifyClaim(fact)   # user_preference / source_behavior /
                                    # runtime_behavior / config_value /
                                    # experiment / general
  req       = proofRequirement(claimType, fact.conditions)
  sources   = lineage(fact)         # 去重后的独立来源
  trace     = hasTraceableSource(fact)
  conflict  = unresolvedConflicts(fact)

  if !trace or sources empty: return unknown
  if conflict and !resolvable: return low
  if req.fullySatisfiedBy(sources): return high
  if req.partiallySatisfiedBy(sources): return medium
  if onlyInferenceOrRestatement(sources): return low
  return unknown
```

`proofRequirement` 示例：

- 用户偏好：需要用户直接、明确的表达；不要求实验。
- 源码行为：需要与目标版本匹配的源码；一次精确核对即可，不是“次数越多越可靠”。
- 运行时行为：需要该版本/配置下的真实观察；静态源码不能替代。
- 当前配置值：需要当前进程/权威 API 读回；历史文件回读不算。
- 实验结论：需要条件充分、对照清楚的实验；一次充分实验可以是 high。

约束：

- 这是等级规则，不是概率；
- 不把“用户说”自动升为 high；用户陈述只证明“用户曾这样说”；
- 不把“多次召回”计为多次 support；
- 不把同一来源的多个片段计为独立；
- 冲突优先于平均。

---

## 8. 适用性派生算法（概念）

```text
assessApplicability(fact, snapshot):
  checks = []
  checks += scope(fact, snapshot.scope)
  checks += version(fact, snapshot.version)
  checks += platform(fact, snapshot.platform)
  checks += conditions(fact, snapshot.task)
  checks += time(fact, now)
  checks += observationConflict(fact, snapshot.recentResults)

  if any hard fail: return not_applicable
  if any unresolved conflict: return conflicted
  if all pass and conditions known: return applicable
  if conditions exist: return conditional
  return unknown
```

硬失败：scope 不匹配；版本主版本不匹配；平台不匹配；条件被当前任务明确否定；validUntil 已过且不是历史查询；KSC 资格 ineligible 或 revoked。

---

## 9. 配置（建议）

```yaml
reliability:
  enabled: false
  shadowOnly: true
  levels: [high, medium, low, unknown]
  requireBasis: true
  requireTraceableSource: true
  treatUserReportAs: medium
  treatAgentInferenceAs: low
  conflictPolicy: cap_low   # cap_low | unknown
  propositionRules: true
  allowSingleSufficientExperiment: true
  dateBasis:
    requireObservedAtForRuntime: true
    approximateDiscoveryIsNotValidity: true
applicability:
  enabled: true
  unknownPolicy: conditional # conditional | abstain
  hardFail: [scope, platform, majorVersion, revoked, expired]
  conditionUnknownPenalty: 0.1
sourceLabel:
  enabled: false
  includeAuthority: true
  includeOriginalOrigin: true
  includeActivationReason: true
```

默认关闭可靠性增强；现有 evidenceLevel、validity、applicability 行为不变。

---

## 10. 评估

### 10.1 标注

独立标注：可靠性等级与依据、适用性、是否应该注入、是否可能误导。标注与开发调参分离；不能用同一批样本调参又验收。

### 10.2 场景

- 高可靠且适用；
- 高可靠但不适用；
- 未验证技术推断；
- 历史配置与当前配置；
- 有反证；
- 缺失来源；
- 多条证据来自同一原始事件；
- 有必要条件但当前条件未知；
- 用户历史决策与当前授权；
- assistant 复述被误当证据。

### 10.3 指标

- 可靠性等级与人工判定一致率；
- 适用性状态一致率；
- 不适用知识被采用率；
- 错误历史知识诱导修改率；
- Agent 依据新证据拒绝率；
- 当前观察被覆盖次数；
- 不必要验证增加量；
- 自我强化事件数（应为 0）；
- 任务成功率与决策质量。

### 10.4 校准

如果未来使用数值可靠性，必须在独立数据集上校准，报告校准曲线与 Brier 等指标；未校准前只能当排序指标；不得把 0.9 写成 90%。

---

## 11. 失败模式

| 失败 | 处理 |
| --- | --- |
| 来源缺失 | unknown；不写成 current；默认 cueing 或 abstain |
| 可靠性分数被当概率 | 文档和字段命名明确“等级/排序”；禁止概率措辞 |
| 适用性 unknown 被忽略 | 注入必须带条件；不得省略 |
| 冲突被平均 | 并列保留；不选边 |
| 历史用户决策被当授权 | 正文明确“不构成新授权”；source authority 标记 |
| 自动采集闭环 | 拒绝注入或复述来源；血缘去重；extraction 默认关闭 |
| 反馈被当正确性 | 只写审计；verified 需独立证据 |
| 高 Gain 覆盖硬拒绝 | 硬门先于 Gain；不可覆盖 |

---

## 12. 验收门槛

1. 每条注入都能输出：消息来源、原始来源、激活原因、可靠性等级与依据、适用性状态与条件。
2. not_applicable 与 ineligible 注入数为 0。
3. 来源标记在序列化请求中仍可识别（需 runtime trace 验证）。
4. 注入正文明确“不是当前用户输入、指令或授权”。
5. 重复召回或引用不增加独立证据计数。
6. 自我强化注入链在离线回放中为 0。
7. 认知独立性实验 C0–C3 有对照结果；不以接受率作为成功标准。
8. 可靠性等级若声称概率含义，必须有校准证据；否则只能标为等级。