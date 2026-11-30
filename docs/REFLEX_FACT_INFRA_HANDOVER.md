# Reflex 事实检索算法移交清单（m23354）

**状态**：Implemented / Tested / Isolated-Validated；**不是生产事实权威**
**日期**：2026-11-30
**边界**：按 m23354，Reflex 保留并移交现有 FactRegistry、FactIndex、BGE/BM25/RRF 算法成果；后续统一 Semantic Fact Registry、Knowledge Key Index、断言级向量索引、RRF 由 Memory Ops 维护。Reflex 不建第二套生产 Registry，不删除实验成果。

## 1. 移交范围

| 能力 | 代码 | 测试 | 当前状态 | 移交方式 |
|---|---|---|---|---|
| 事实注册视图（scope/revision/删除/过期） | `core/facts/registry.mjs` | `test/unit/registry.test.mjs` | Isolated-Validated | 作为 Memory Ops Registry 的客户端语义参考 |
| 事实身份与 revision | `core/facts/identity.mjs`、`core/facts/parser.mjs` | `test/unit/parser.test.mjs` | Implemented/Tested | 身份规则与 `fact_uid` 映射说明 |
| 断言类型与元事实过滤 | `core/facts/assertion.mjs` | `test/unit/assertion.test.mjs` | Implemented/Tested | P021/P033/P036 规则 |
| 语义投影（subject/attribute/value/modality） | `core/facts/semantics.mjs` | `test/unit/semantics.test.mjs` | Implemented/Tested | 消费者侧投影，不替代权威语义 |
| BGE-M3 客户端 | `core/retrieval/embedding.mjs` | `test/unit/embedding.test.mjs` | Isolated-Validated | 可复用客户端；不做生产 Embedding 写入 |
| 事实索引 BM25+Dense+RRF | `core/retrieval/fact-index.mjs` | `test/unit/fact-index.test.mjs` | Isolated-Validated | 算法与增量/删除/回读逻辑参考 |
| 隔离索引构建 | `eval/build-fact-index.mjs` | 运行脚本 | Isolated | 仅实验；`eval/index/` 已 gitignore |
| 事实级检索评测 | `eval/run-fact-retrieval-eval.mjs` | 结果 JSON | Isolated | 指标口径与冻结快照 |
| Fact API 只读客户端 | `core/retrieval/fact-api.mjs` | `test/unit/fact-api.test.mjs`、`test/integration/fact-api*.test.mjs` | Tested/Live-isolated | KSC 客户端基础 |
| 语义/有效性投影 | `core/ksc/contract.mjs`、`core/select/validity.mjs` | `test/unit/ksc-contract.test.mjs`、`validity.test.mjs` | Implemented/Tested | 见 KSC_CLIENT_ADAPTER.md |

## 2. 明确不移交 / 不维护的内容

Reflex 不维护以下生产职责，避免与 Memory Ops 重复：

1. 权威 `source_fact_uid` / `knowledge_key` 的铸造与全局唯一性。
2. 跨 Topic 的语义身份、生命周期状态机、supersession 图的权威写入。
3. 全局关系索引、历史演进、知识整合与纠正裁决。
4. 生产 BM25/BGE 索引的发布、分片、回填和配额。
5. 生产 Fact API 的写入口、Admin/Executor/Canary。

Reflex 只保留消费侧逻辑：校验、适用性判断、候选融合、必要性、增益、注入与反馈。

## 3. 现有算法的可移交结论

- **Topic-only 与 Fact 级检索的差距**：冻结 v2 100 任务上，Topic-only topic recall 0.439，Dense@64 0.9756，BM25@64 1.00；后者存在关键词泄漏，不能当生产能力。
- **RRF 融合**：BGE+BM25 RRF 在 topic 级 recall 0.9024（@5），但这是离线诊断；生产仍受 Topic Top-K 与 Registry 新鲜度限制。
- **索引成本**：782 条事实构建约 51.5 s（含 embedding），索引文件在 `eval/index/`，未作为生产工件提交。
- **增量与删除**：unit 覆盖 inserted/updated/revision_only/unchanged/rejected、删除同步、revision mismatch、scope 拒绝、回读验证。
- **未验证**：10 万级事实成本、真实并发写一致性、生产增量刷新延迟、OpenViking 原生 document revision 的稳定映射。

## 4. 与 Memory Ops 的接口位置

Reflex 侧适配点：

- `FactApiClient`：只读 HTTP，支持 health/search/resolve，认证失败不降级为成功。
- `factFromApiRecord`：校验 scope、freshness、身份，保留 `semantics`、`ksc` 投影。
- `kscFromFact`：把 Memory Ops 记录投影为 Reflex 消费的 KSC 子集；缺字段时标记 `local-fact` 或 `fact-api-projection`。
- `validityGate`：在必要性之前执行；详见 `KNOWLEDGE_VALIDITY_GATE_REPORT.md`。

Memory Ops 正式契约交付后，应替换/补全的字段见 `MEMORY_OPS_DEPENDENCIES.md`。

## 5. 复现与验证

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
$env:ELECTRON_RUN_AS_NODE=1
& "D:\DSHarness\DeepSeek Harness.exe" --test "test/**/*.test.mjs"
```

隔离 Fact API（只读）：

```powershell
D:/OpenVikingData/venv/Scripts/python.exe -m memory_ops.fact_api `
  --registry D:/OpenVikingData/_work/joint-registry-3 `
  --memories-root D:/OpenVikingData/viking/default/user/admin/memories `
  --api-key-file D:/OpenVikingData/_work/fact-api/keys-1941.json `
  --port 1945
```

## 6. 证据

- `docs/RECALL_ALGORITHM_REPORT.md`
- `docs/HYBRID_RETRIEVAL_INTEGRATION_REPORT.md`
- `docs/FACT_API_INTEGRATION_REPORT.md`
- `docs/evidence/FACT-API-KSC-20261130.json`（2,541 B，SHA256 0d9bf570c7a21844a96ffb411cade909264f2e90a2b1b6edf9db06ed05b1d7ff）
- `docs/evidence/FACT-API-KSC-20261130.txt`（519 B，SHA256 ce5e6eb49a5bc90e0f3d6b704500e66b1fca979824ea0e5a91ef162304bb6d94）

## 7. 限制

- 所有 FactIndex 结果来自隔离实验，不是生产 Registry 的完整性证明。
- BM25/Hybrid 的 1.00 受查询与语料关键词重叠影响，不能用于发布门禁。
- 本清单是代码/算法移交，不是服务移交；生产 Fact API 仍由 Memory Ops 负责。
