# 尚依赖 Memory Ops 交付的接口清单

**状态**：Partially available in isolated KSC draft / production Open
**日期**：2026-11-30
**用途**：按 m23354 第 3、5、7 条，明确 Reflex 侧尚未获得正式实现、只能用固定 fixture 或隔离服务验证的接口；禁止把 mock 当真实集成结果。

## 1. 已可用（隔离/投影，不等于正式交付）

| 接口/字段 | 当前来源 | 验证方式 | 限制 |
|---|---|---|---|
| Fact API v1 health/search/resolve | 隔离 `memory_ops.fact_api` 127.0.0.1:1941/1945 | live 测试 6/6、KSC live 2/2 | 只读隔离 Registry，不是生产 1939 |
| Fact API v2 KSC 断言 | 隔离 127.0.0.1:1946，`fact-api-v2`，KSC 快照 `ksc-snapshot-1` | live 测试 4/4；12,257 assertions / 2,049 keys / 944 relations / 864 risks；generation `gen-d71ec77d894471682c7e4dbe` | Memory Ops KSC 状态 IN_PROGRESS；隔离，不是生产集成 |
| KSC lifecycle/eligibility/risk/successor | `/v2/assertions` 记录字段 | v2 live + 真机 Shadow（`asrt-3be237853d0e0d3e1808`，conditional） | 快照 `corpus_completeness=partial`；无生产 KSC 样本 |
| `semantics` 投影 | Fact API 记录 | `FACT-API-KSC-20261130.json` | subject/attribute/value/modality/owners/lifecycle，非完整 KSC |
| `source_fact_uid` | Fact API `fact_uid` | live 测试 | 与本地 F 号映射仍需权威说明 |
| Registry Generation | health `registry.generated_at` | generation 门禁测试 | 只是 generation，不是 Relation Revision |
| `local_fact_id` / `topic_uri` | Fact API 记录 | parser 身份测试 | 跨 Topic 唯一性由 Reflex 本地重写 |

## 2. 待交付接口

### 2.1 KSC 记录端点

- **状态**：Memory Ops KSC 代码已提供 `/v2/assertions` 等隔离端点（`fact-api-v2`，端口 1946）；Reflex 已接入并通过 `assertionToFact` 消费。
- **仍缺**：生产部署、正式版本兼容承诺、跨版本身份映射。
- **验收**：已在隔离服务上完成必填字段、lifecycle/eligibility/risk 的端到端测试；生产验收未完成。

### 2.2 Lifecycle / Supersession

- **现状**：v2 断言返回 `lifecycle_status`、`successor`、`source_revision`、`eligibility`；Reflex 已拒 superseded/retracted 并允许历史查询。
- **仍缺**：跨 Topic 真实取代链的端到端样本；`corpus_completeness=partial` 时 successor 不可用语义。
- **验收**：同一 knowledge_key 的旧/新断言均可隔离解析，旧断言当前问句被拒、历史问句允许；生产样本未完成。

### 2.3 Relation Revision

- **现状**：v2 health 返回 `relation_revision=1`；Reflex 记录并透传，候选 revision 不一致时判 `relation_revision_mismatch`。
- **仍缺**：真实关系变更事件、跨发布持久化、生产缓存失效演练。
- **验收**：relation revision 变化后旧候选在下一次 pre-step 被 `invalid`；未完成。

### 2.4 Index / Semantic Checkpoint

- **现状**：v2 health 返回 `semantic_checkpoint=9371af2c…`；Reflex 记录并随候选透传。
- **仍缺**：checkpoint 差异门禁；当前不会因 checkpoint 不同而拒绝候选。
- **验收**：checkpoint 不一致时候选拒绝或降级，不能静默复用；未完成。

### 2.5 Corpus Completeness

- **现状**：v2 health 返回 `corpus_completeness=partial`（3 个 topic 在 registry-3 构建后新增）；Reflex 记录并展示，不把它当失效依据。
- **仍缺**：missingSources/checkedAt 明细与生产完整性证明。
- **验收**：partial 时报告显式降级，不把空结果当“知识不存在”；已记录，未完成生产验收。

### 2.6 反馈写回端点

- **需要**：接收 `reflex-feedback-v1` 的 cited/applied/verified/corrected/contradicted/ignored/unknown。
- **当前替代**：本地审计 `memory_ops.feedback_audit`；未写 Memory Ops。
- **阻塞**：真实知识演进闭环。
- **验收**：一条 verified/corrected 反馈进入 Memory Ops 提案队列，并有幂等/去重/事务日志。

### 2.7 断言级向量索引与 BM25

- **需要**：Memory Ops 维护的统一索引与 RRF 检索。
- **当前替代**：Reflex 隔离 FactIndex（782 事实实验）。
- **阻塞**：生产事实级混合检索验收。
- **验收**：同一冻结语料上 Fact Recall@5/@64、MRR、延迟、索引成本由 Memory Ops 服务产生，Reflex 只消费。

### 2.8 跨项目 Scope 权威

- **需要**：项目根 URI、允许项目列表、跨项目授权依据。
- **当前替代**：Reflex 配置 `scope.projects` 白名单 + 8 项目矩阵。
- **阻塞**：生产多项目隔离的权威判定。
- **验收**：未授权项目不扩全库，越界请求可审计。

## 3. 固定 Fixture 与 Mock 的边界

已用 fixture 验证的消费逻辑：

- `test/unit/ksc-contract.test.mjs`：字段归一化、必填、枚举、投影来源。
- `test/unit/validity.test.mjs`：失效/历史/条件化规则。
- `test/unit/fact-api.test.mjs`：客户端解析、401、scope、freshness。
- `test/integration/fact-api-app.test.mjs`：双路召回与 generation 失效。

明确不允许：

- 把 fixture 结果写进 `docs/` 的生产集成结论。
- 把隔离 1945 的 `semantics` 或 1946 的 v2 断言说成 Memory Ops KSC 正式生产交付。
- 用 mock 的 `lifecycle=current` 证明生产事实当前有效。
- 把 `corpus_completeness=partial` 当作“知识不存在”。

## 4. 依赖解除后的接入顺序

1. 生产 KSC 记录端点 → 替换隔离 1946，保留 `kscFromFact` fallback。
2. Lifecycle/supersession → 用生产样本验证跨 Topic 取代链。
3. Relation Revision / Checkpoint → 完成 checkpoint 差异门禁。
4. 反馈写回 → 打开 handoff 的写入端（仍只读审计到确认）。
5. 统一索引 → 以 Memory Ops 检索为权威，Reflex 删除实验索引的生产化计划。

## 5. 当前发布影响

- 上述缺口阻塞 **生产 Active 的失效知识验证**，不阻塞 Reflex 其余开发与 Shadow。
- 生产 Active/Tier2 保持关闭；本清单不构成放行依据。
