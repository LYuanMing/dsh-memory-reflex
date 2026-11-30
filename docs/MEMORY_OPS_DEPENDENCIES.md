# 尚依赖 Memory Ops 交付的接口清单

**状态**：Open / Partially mocked
**日期**：2026-11-30
**用途**：按 m23354 第 3、5、7 条，明确 Reflex 侧尚未获得正式实现、只能用固定 fixture 或隔离服务验证的接口；禁止把 mock 当真实集成结果。

## 1. 已可用（隔离/投影，不等于正式交付）

| 接口/字段 | 当前来源 | 验证方式 | 限制 |
|---|---|---|---|
| Fact API health/search/resolve | 隔离 `memory_ops.fact_api` 127.0.0.1:1941/1945 | live 测试 6/6、KSC live 2/2 | 只读隔离 Registry，不是生产 1939 |
| `semantics` 投影 | Fact API 记录 | `FACT-API-KSC-20261130.json` | subject/attribute/value/modality/owners/lifecycle，非完整 KSC |
| `source_fact_uid` | Fact API `fact_uid` | live 测试 | 与本地 F 号映射仍需权威说明 |
| Registry Generation | health `registry.generated_at` | generation 门禁测试 | 只是 generation，不是 Relation Revision |
| `local_fact_id` / `topic_uri` | Fact API 记录 | parser 身份测试 | 跨 Topic 唯一性由 Reflex 本地重写 |

## 2. 待交付接口

### 2.1 KSC 记录端点

- **需要**：按 `source_fact_uid` / `knowledge_key` / `assertion_id` 返回官方 KSC 1.0 记录。
- **当前替代**：`kscFromFact` 本地投影；`fact.ksc` 字段从未由真实服务返回。
- **阻塞**：官方 lifecycle/supersession/eligibility/risk 的端到端验证。
- **验收**：固定 fixture 之外，至少一个真实服务返回必填六字段并通过 `validateKscRecord`。

### 2.2 Lifecycle / Supersession

- **需要**：`lifecycle.status`、`validFrom/validUntil`、`supersededBy/supersedes`、取代链解析。
- **当前替代**：本地事实字段；unit 用 fixture。
- **阻塞**：真实“旧值被新值取代”场景；跨 Topic 取代（旧 Topic SHA 不变）。
- **验收**：同一知识键的旧/新断言均可解析，旧断言在当前问句被拒、历史问句被允许。

### 2.3 Relation Revision

- **需要**：关系变更版本，用于使旧候选失效。
- **当前替代**：无；字段已定义但未参与门禁。
- **阻塞**：关系更新后的缓存失效。
- **验收**：relation revision 变化后，旧候选在下一次 pre-step 被 `invalid`。

### 2.4 Index / Semantic Checkpoint

- **需要**：`indexCheckpoint` / `semanticCheckpoint`，说明候选对应的索引/语义快照。
- **当前替代**：无。
- **阻塞**：跨发布缓存一致性、候选陈旧判定。
- **验收**：checkpoint 不一致时候选拒绝或降级，不能静默复用。

### 2.5 Corpus Completeness

- **需要**：机器可读的 `corpusCompleteness`（complete/partial、missingSources、checkedAt）。
- **当前替代**：health counts 与 stale_excluded；不是完整性证明。
- **阻塞**：区分“检索不到”与“语料不完整”。
- **验收**：partial 时报告显式降级，不把空结果当“知识不存在”。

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
- 把隔离 1945 的 `semantics` 说成 Memory Ops KSC 正式交付。
- 用 mock 的 `lifecycle=current` 证明生产事实当前有效。

## 4. 依赖解除后的接入顺序

1. KSC 记录端点 → 替换 `kscFromFact` 投影，保留 fallback。
2. Lifecycle/supersession → 打开真实 validity 规则。
3. Relation Revision / Checkpoint → 加入缓存失效。
4. 反馈写回 → 打开 handoff 的写入端（仍只读审计到确认）。
5. 统一索引 → 以 Memory Ops 检索为权威，Reflex 删除实验索引的生产化计划。

## 5. 当前发布影响

- 上述缺口阻塞 **生产 Active 的失效知识验证**，不阻塞 Reflex 其余开发与 Shadow。
- 生产 Active/Tier2 保持关闭；本清单不构成放行依据。
