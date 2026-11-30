# RECALL_ALGORITHM_REPORT — m14558 事实级混合检索与事实正确性

状态：Implemented / Tested / Isolated-Validated。未 Released，未接入生产 Active。
生成时间：2026-11-29T15:50+08:00
仓库：D:/OpenVikingData/dsh-memory-reflex
基线：v3.1（冻结 SHA256 c49dbee76a532ee45ed7bb1f02f9d381b5a4c22e7aef2d7640ede1f1c889ca2e）

## 1. 交付内容

| 模块 | 路径 | 作用 |
|---|---|---|
| Fact Registry | core/facts/registry.mjs | 项目级事实权威视图；revision 校验、revision-only 更新、删除同步、过期、scope 拒绝 |
| BGE-M3 客户端 | core/retrieval/embedding.mjs | Ollama /api/embed，失败回退 /api/embeddings；缓存与批量 |
| 事实索引 | core/retrieval/fact-index.mjs | BM25 + dense + RRF；增量 upsert/sync；回读 verify；save/load |
| 断言类型 | core/facts/assertion.mjs | 断言/历史提问/引述/评论/计划/假设/过时；P021 与 P036 |
| 解析器改动 | core/facts/parser.mjs | 输出 assertionType、sourceOrder、nativeId；F 号按 scope+uri 重写身份 |
| 选择器改动 | core/select/grounding.mjs、necessity.mjs | 非可用断言不进入硬门；Tier2 不能绕过实体/scope |
| 运行时接入 | core/runtime/app.mjs | 可选 factIndex：召回后 upsert/dense 检索/mergeRanked；索引持久化 load/save；默认关闭 |

生产 OpenViking 的 Schema、Embedding、原生索引、quota、scoreThreshold 未修改。

## 2. 冻结评测

- 数据集：eval/snapshot-v2（100 tasks；41 正 / 59 负）。facts SHA256 f20d4487040aa67083c8f766452dc8be54b01e1255a35dff414b441e98922ccd；tasks SHA256 f3f31fa03a6c873fda2417f990c294381b7615c78bf73b5c8021023c51d769d4。
- 标签：20 条 external_llm_review、60 条 assistant_curated、20 条 synthetic_control；不是人工金标，不是 Task Success。
- 索引：782 facts / bge-m3:latest / 1024 维 / 6,406,144 vector bytes / 10,879,898 B JSON；SHA256 b34f021c0e3b23a1c13f957708a9f167190e0d4fdc1c08cdd01f56f6a7e788ed；构建 51.5 s。
- 查询：同一 buildQuery(need)、同一 query vector；topic 模式为真实 OpenViking 0.5.3 find top5 + read_content；事实模式只读本地派生索引，不回填 expected fact。

## 3. 结果（100 任务）

| 模式 | 召回@5 | 召回@64 | decision | expected-fact | 注入任务 | tokens | 候选均值 | p50 检索 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Topic-only | 0.4390 (topic) | — | 0.78 | 0.72 | 19 | 1,900 | 505.33 | 100 ms |
| Dense fact @5 | 0.7805 | — | 0.93 | 0.87 | 34 | 3,643 | 5 | 2 ms |
| Dense fact @64 | 0.7805 | 0.9756 | 0.99 | 0.90 | 40 | 4,290 | 64 | 2 ms |
| BM25 fact @5 | 1.0000 | — | 1.00 | 0.91 | 41 | 4,560 | 5 | <1 ms |
| BM25 fact @64 | 1.0000 | 1.0000 | 1.00 | 0.91 | 41 | 4,567 | 61.68 | <1 ms |
| Hybrid @5 | 0.9512 | — | 0.99 | 0.91 | 40 | 4,379 | 5 | 2 ms |
| Hybrid @64 | 0.9512 | 1.0000 | 1.00 | 0.91 | 41 | 4,567 | 64 | 2 ms |
| Topic + Hybrid@64 | — | 1.0000 | 1.00 | 0.91 | 41 | 4,567 | 544.62 | 101 ms |

答案级与证据级补充：

| 模式 | 答案正确率（40 条有 answer） | 可接受集合选择率 | 选中事实平均证据分 |
|---|---:|---:|---:|
| Topic-only | 0.4500 | 0.6842 | 0.7184 |
| Dense @5 | 0.8000 | 0.8235 | 0.7353 |
| Hybrid @64 | 0.9500 | 0.7805 | 0.7329 |
| BM25 @5 | 0.9500 | 0.7805 | 0.7329 |

关键解释：
- BM25 的 1.00 不是生产能力。v2 问句由事实锚定生成，关键词高度重叠；它证明标识符检索路径有效，不证明真实工作负载召回。
- Topic-only 的 0.439 与旧 retrieval-attribution 报告一致；事实索引把未进入 Topic top5 的事实找回来，但增加了索引维护与新鲜度问题。
- Topic + Hybrid 的 1.00 只说明候选池足够大；代价是 544 个候选、101 ms。生产默认仍 top5，不因该离线结果改配置。
- answer-level 指标由答案字符串匹配计算，仍不是独立语义判定；acceptable 只覆盖 expected/acceptable 集合。

结果文件：eval/results/fact-retrieval-v1.json，SHA256 A74910D6C1ECCC46095FDEC5B5011346F979A9CD0B369B49196575488724C64D。

## 4. 事实正确性

- P021：core/facts/assertion.mjs 将“抽查/提到/问题「…」/F010”类元讨论归为 comment/quote，不进入可注入断言；P021 单测与 v2 回归均通过。
- P036：旧值/新值按版本与 sourceOrder 排序；上下文含更新版本时旧事实为 outdated、increment 0；历史问题才允许旧值。单测 “P036 old and new values are ordered by version and source order” 通过。
- 证据质量：选择器保留 evidenceScore，选中事实平均证据分见上表；低证据事实不因“相关”自动准入。
- 抽取仍受 D-003 五项验证约束；本报告不宣称抽取准确率已解决。

## 5. 索引维护与限制

已实现并测试：upsert 的 inserted/updated/revision_only/unchanged/rejected；删除同步；revision mismatch 拒绝；scope 拒绝；read-back verify；save/load 回环；BM25 删除；RRF 融合。
未验证：生产增量刷新延迟、并发写下的索引一致性、10 万级事实的构建成本、真实 OpenViking 文档 revision 的稳定映射。
因此本模块标记 Isolated-Validated，不作为生产权威 Registry。

## 6. 复现

    cd D:/OpenVikingData/dsh-memory-reflex
    ELECTRON_RUN_AS_NODE=1 "D:/DSHarness/DeepSeek Harness.exe" eval/build-fact-index.mjs
    ELECTRON_RUN_AS_NODE=1 "D:/DSHarness/DeepSeek Harness.exe" eval/run-fact-retrieval-eval.mjs
    ELECTRON_RUN_AS_NODE=1 "D:/DSHarness/DeepSeek Harness.exe" --test test/unit/fact-index.test.mjs test/unit/assertion.test.mjs

## 7. 结论

事实级 Dense/BM25/RRF 检索在冻结快照上显著改善 Topic-only 的候选缺失；索引与断言过滤是可复用算法成果。当前结果只能支持“进入 memory_ops 统一 Fact Registry 的候选算法”，不能支持生产 Active、生产索引或“召回能力已验收”。


## 8. m23354 职责调整后的定位（2026-11-30）

- Reflex 继续保留并维护 `core/facts/registry.mjs`、`core/retrieval/fact-index.mjs`、BGE/BM25/RRF 作为**隔离实验算法**；不升级为生产事实权威。
- 现有算法移交清单见 `docs/REFLEX_FACT_INFRA_HANDOVER.md`；后续统一 Semantic Fact Registry、断言级 BGE/BM25/RRF 索引由 Memory Ops 维护。
- 事实级检索结果只能作为算法验证与开发诊断；生产事实检索验收需由 Memory Ops 统一 Registry 产生。
- KSC 1.0 客户端与 Knowledge Validity Gate 已接入 Reflex 消费侧，见 `docs/KSC_CLIENT_ADAPTER.md`、`docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md`。
- 本报告的 100 任务数字仍为离线/隔离结果，不是 Task Success，也不用于生产 Active 放行。
