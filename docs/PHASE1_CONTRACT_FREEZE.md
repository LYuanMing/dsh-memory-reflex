# Phase 1 契约冻结（PHASE1_CONTRACT_FREEZE）

- 冻结日期：2026-12-05
- 依据：用户 m51734《Memory Reflex v1.1 架构裁决与 Phase 1 冻结、P0 实施授权》
- 基线：`2ad8d3e`；P0 提交：`598b993`
- 冻结性质：**设计契约冻结，不是产品验收**。生产仍 `mode=shadow`，P0 `sessionDedup` 默认关闭。

## 1. 裁决摘要

| 待裁决问题 | 冻结结论 |
| --- | --- |
| 普通首问是否允许同步召回 | 允许，但属 P1；按需、有界、共享预算，不因超时增加模型请求或工具调用 |
| `surface_inferred` 是否可作为送达证据上限 | 接受为生产运行边界；不得写成 verified；真实请求验证另做隔离实验 |
| 新架构是否强制 Context Awareness | 是；确定性上下文感知必须启用；复杂语义模型/Tier2 仍可关闭 |
| 真实请求证据 | 本轮不改生产 runtime；P0.6 只做可行性，未执行真实请求观测 |
| Shadow | 与真实 Known 隔离，只用于反事实，不得抑制真实 Need |

## 2. 冻结文档与哈希

以下七份文档为 v1.2 冻结版本。SHA256 为文件字节哈希。

| 文档 | 字节 | SHA256 |
| --- | ---: | --- |
| `REFLEX_COGNITIVE_ARCHITECTURE.md` | 54,369 | `D276FB14807BFF41BC0424A64AEA30EB07501E3FFC24859B44E368028F1A7577` |
| `ACTIVE_KNOWLEDGE_POOL_DESIGN.md` | 24,143 | `6245E394C083B8154A4E281C3AA2BDEFD249ABDBAFE32F543AE10801F7707CAF` |
| `BIDIRECTIONAL_NEED_PERCEPTION.md` | 24,366 | `2EDCFBFA314339F486AF235368C4FD2DD010F0385183C1E15C580520B37544B5` |
| `RUNTIME_TIMELINESS_AUDIT.md` | 20,776 | `EF69D3F29E93436EEBD55D433B08DE8451F4FEE78244337AE84096B6DE0F5014` |
| `RELIABILITY_AND_COGNITIVE_INDEPENDENCE.md` | 22,954 | `79C96CB4E38F2C492FA53CBF4205FEAC3CEC94849CF2528666459352AC4D2F0B` |
| `REFLEX_CAUSAL_EVALUATION_PLAN.md` | 18,568 | `3DBE34CB7F55CB0793BF6D34CC9F004750B4282FF6BCAF514C884DBBB1B2FA98` |
| `IMPLEMENTATION_ROADMAP.md` | 14,425 | `CB177FE7E7281329286E4180795B3E83A103C7F0F12029AE316B4017F05E3CBF` |

v1.1 的七个文件当时未提交，Git 没有可 diff 的基线对象。因此本冻结不伪造 unified diff，而用第 3 节的逐项修订清单作为可追溯差异记录；当前哈希是唯一正式冻结标识。

## 3. v1.1 → v1.2 必要修订

### 3.1 通用

1. 七份文档头改为 v1.2，并插入 Phase 1 冻结块。
2. 明确“冻结的是契约，不是验收”；P0 只实现 Session Knowledge State。
3. 生产边界固定：Active/Tier2、工具 suspend/resume、runtime 修改、官方插件修改均不批准。

### 3.2 逐文档

| 文档 | 修订 |
| --- | --- |
| `REFLEX_COGNITIVE_ARCHITECTURE.md` | coverage 与 requestEvidence 正交；surface_inferred 可支持运行时 fully_known 但只能是 inferred-T0；规范身份改为 assertionId > factUid > (sourceUri,nativeId,statementHash) 且绑定完整 sourceUri/statementHash；写入实际 Native Auto Recall 配置 |
| `RUNTIME_TIMELINESS_AUDIT.md` | surface_inferred 不再被错误排除出 fully_known；区分 inferred-T0 与 verified-T0；请求观测仍是运行时不支持项 |
| `REFLEX_CAUSAL_EVALUATION_PLAN.md` | requestEvidence 非 verified 时报告 inferred-T0/unknown；不可观测指标写 N/A/BLOCKED，不记零错误 |
| `BIDIRECTIONAL_NEED_PERCEPTION.md` | 潜在 Need 改为更严的证据/风险要求，不再把“更低注入比例”当成功标准 |
| `ACTIVE_KNOWLEDGE_POOL_DESIGN.md` | 明确 P0 Session Knowledge State 是独立 Known 索引；激活池是 P1，不能替代 Known |
| `RELIABILITY_AND_COGNITIVE_INDEPENDENCE.md` | 保持命题级可靠性；不新增固定证据来源排序；与 coverage/requestEvidence 正交 |
| `IMPLEMENTATION_ROADMAP.md` | Phase 0/1 标完成；P0 标已隔离实现；P1-P4 未开始；记录 620 测试 |

### 3.3 新增证据文档

| 文档 | 作用 |
| --- | --- |
| `B0_BASELINE_REPRODUCTION.md` | 605 基线复现与当前 620 测试结果 |
| `P0_SESSION_KNOWLEDGE_STATE_IMPLEMENTATION.md` | P0 设计、配置、接入点、测试、限制 |
| `P0_DEDUPLICATION_EVALUATION.json` | 14 项验收状态与 inferred/verified 标注 |
| `REQUEST_EVIDENCE_FEASIBILITY.md` | 真实请求观测可行性；当前 NOT MEASURED |
| `docs/evidence/P0_INDEX.md` | P0 测试日志索引与代码版本 |

## 4. 冻结契约

| 契约 | 冻结内容 | P0 状态 |
| --- | --- | --- |
| SessionLedgerRecord | 规范身份、版本、messageId/seq、contextEpoch、requestEvidence、事务状态 | 已实现紧凑索引 |
| ContextCoverage | fully_known / partially_known / condition_missing / conflicted / outdated / visibility_unknown / unknown | P0 实现 fully_known/visibility_unknown/partially_known 子集 |
| RequestEvidence | verified / surface_inferred / unverified，与 coverage 正交 | 生产只写 surface_inferred |
| ContextSnapshot | 当前 session/agent/epoch/可见上下文/覆盖证据 | P0 只保留覆盖所需最小字段 |
| InitialRecallPlan | 首问有界同步、共享预算、池优先、超时空注入 | P1，未实现 |
| ActivationCandidate | 池候选引用、版本、激活依据、lane、容量 | P1，未实现 |
| KnowledgeDelta | 以缺失命题/限定为单位，而非完整 Fact | P3，未实现 |
| KnowledgeAssessment | 可靠性、适用性、来源、认知独立性分离 | P3，未实现 |
| InjectionPlan | 选择、去重、预算、格式、事务、回滚 | P0 复用现有并加 canonical key |
| 统一身份/版本 | sourceUri + assertion + statementHash；revision 不入 key | 已实现 |
| 资源不变量 | 账本 256 条、池/余额有界、无无限增长 | P0 账本有界；池待 P1 |
| 失败降级/回滚 | 超时/后端失败/事务失败/压缩/竞态 | P0 复用现有，新增可见性降级 |
| 证据隔离 | Shadow 与真实 Known 分离；verified 仅隔离观测 | 已实现隔离；verified 未执行 |

## 5. 未冻结/未实现

- 首问同步预算的具体调度器、池实现、潜在 Need 准入算法；
- Knowledge Delta 的完整语义选择、边际 Gain、可靠性/适用性派生；
- 真实请求级 verified 观测、B0–B6 消融、真实任务收益；
- 生产 Active/Tier2 的任何启用；
- 跨插件同一步 listener 顺序的证明。

## 6. 变更控制

后续实现若发现契约缺陷，允许做**有记录的最小修订**：

1. 新增条目写明原因、影响文档、代码版本、测试证据；
2. 更新本文件哈希与修订记录；
3. 不借修订扩大架构范围；
4. 任何生产启用仍需独立授权。

## 7. 局部一致性修订记录

### 2026-12-05 · ACTIVE_KNOWLEDGE_POOL_DESIGN 身份规则对齐 P0

- 原因：冻结版 §2.2/§6.4 仍保留 `factUid` 单键合并与旧 `(sourceUri,assertionId,revision)` 规则，与 P0 已实现的“一个 Fact 可含多个 Assertion”及“revision 不入覆盖 key”冲突；P1 若照旧实现会重新引入错误合并。
- 修订：§2.2 去重改为 P0 `canonicalAssertionKey`（`sourceUri` + `assertionId` > `factUid` > `nativeId` > `id` + `statementHash`），明确同一 `factUid` 可多 Assertion；§6.4 精确身份复用同一规则，`scopeUri` 不替代具体来源，语义覆盖由 `coverageSignature` / `SessionKnowledge.assess` 判断。
- 影响范围：仅该文档身份规则，不扩大架构、不改其他冻结契约。
- 新哈希：24,143 B，`6245E394C083B8154A4E281C3AA2BDEFD249ABDBAFE32F543AE10801F7707CAF`。
