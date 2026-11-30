# HYBRID_RETRIEVAL_INTEGRATION_REPORT — 事实级混合检索接线

状态：Implemented / Tested / Isolated-Validated。生产 Active、Tier2 关闭；FactIndex 不是生产权威。
生成时间：2026-11-30
代码：`core/retrieval/fact-index.mjs`、`core/retrieval/embedding.mjs`、`core/retrieval/rank.mjs`、`core/runtime/app.mjs`、`core/retrieval/fact-api.mjs`

## 1. 结论

事实级检索已作为独立候选源接入同步与异步召回，能把 Topic top5 漏掉的事实带回候选池。P055 是最直接的案例：Topic top5 不含 `memory-reflex-plugin.md`，FactIndex 将事实 `F31e3cf0ad0` 排到第 4，最终 Shadow 选择 1 条 162 fact-token 事实。

但这不是生产能力声明：默认 `retrieval.factRanking` 与 FactIndex 仍需显式配置；100 条任务上 fact64 的"期望 Fact ID"命中率是 0.8049，仍有 8 条失败；v2 标签不是人审金标准。

## 2. 架构与边界

- Topic 检索：真实 OpenViking `POST /api/v1/search/find`，`target_uri` 限定 scope，`read_content` 取全文；单独一路。
- FactIndex：BGE-M3 dense + BM25 sparse + RRF；事实粒度，独立于 Topic top-K；默认从 Topic 解析结果构建，可增量 sync。
- Fact API：独立的只读事实服务（隔离 1944，registry `_work/joint-registry-3`，10,429 facts / 381 topics），按 generation 固定，不复用 Topic 排名。
- 融合：两路候选先做 scope/revision/grounding/owner 校验，再进入同一选择流水线；检索分数只决定候选优先级，不直接决定注入。
- 降级：FactIndex/Fact API 失败或未就绪时只记失败并回落 Topic；401/403 不当作空结果；scope 不通过的事实丢弃。

## 3. P055 失败链路

问题：“在什么条件下事实集合值得注入？”

- 修复前：`extractEntities` 把整个分句“条件下事实集合值得注入”当成实体，focus 错误；异步路径只查 Topic + Fact API，没有查 FactIndex；64 个 Topic 候选不含目标事实，`gap_not_covered` 弃权。
- 修复：`extractQuestionEntities` 剥离疑问/条件前缀并在谓词处截断；事实实体上限 20→36；`FactIndex.load` 重新派生实体；异步 `extraSources` 增加 factIndex。
- 修复后 Shadow session `session-76984bd3-643f-4bdd-b1e2-9949db2e05c4`：`fact_index_query returned 64`，`async_recall_ready facts=162`，候选 209；`F31e3cf0ad0` rank 4、score 0.821564、grounded 1；`shadow_decision` 注入 1 条事实，274 framed tokens / 162 fact tokens，来源 `memory-reflex-plugin.md`。

证据：`docs/evidence/HYBRID-FACT-INDEX-20261130.json`、`.txt`、`G16-hybrid-fact-index-decisions.jsonl`（SHA256 `dcb71555dd91ccf05d6aa9dcfd9bad06b354b6caa899fc5e906d5e2296a5cc09`）。

## 4. 100 任务仲裁

快照：`eval/frozen/hybrid-cases-all-100.json`，100 行；Topic 候选为每任务一次真实 `find`（top5、`read_content`、排除评测自生成 topic），Fact 候选为同一冻结 FactIndex top64。三臂在同一候选池上运行生产选择器：

| 臂 | 注入任务 | expected Fact ID | answerHit | precision | fact tokens | 平均候选 |
|---|---:|---:|---:|---:|---:|---:|
| topic5 | 15 | 9/41 = 0.2195 | 15 | 1.00 | 1,653 | 461.25 |
| fact64 | 41 | 33/41 = 0.8049 | 38 | 1.00 | 5,115 | 64 |
| topic5+fact64 | 41 | 32/41 = 0.7805 | 38 | 1.00 | 5,083 | 199.99 |

结果：`eval/results/hybrid-cases-all-100-arbitration.json`，SHA256 `1f15ec544a041ea1b3f694e20718a907072038105ecc2cbc6c4c1c4627ba10e5`。

重点 10 案例（P022/P025/P029/P037/P040/P042/P045/P052/P055/P057）：topic5 全弃权；fact64 10/10 注入、9/10 expected、10/10 answer、1,230 tokens。唯一 expected ID miss 是 P029：期望 `F8bf8b47c85`，实际 `F41849f5df6`，但两者都含 `recallCompressTimeoutMs=110000`，answerHit 仍为 true；属于 fact-ID 标签过严。结果 SHA256 `b6f0638825141e73e7bcdc0644ee63191989809315d14bf4eaf53aa27739275a`。

## 5. 成本与质量

- 索引：782 facts，BGE-M3 1024 维；首次构建约 51.5 s；FactIndex 文件不入库生产权威。
- 检索：Fact64 平均候选 64，显著少于 Topic5 的 461；但 fact64 注入 41 任务、5,115 tokens，低于 topic5 的 1,653 tokens；token 增加是注入更多任务/事实的代价，不是同一任务更省。
- 精度：三臂注入精确率均为 1.00，说明混合检索没有把明显无关事实带进注入；但这只代表本数据集与当前规则，不代表任务成功率。
- 召回：fact64 expected 0.8049 仍低于 topic14 的 0.9024（早前结果，候选约 829）；混合检索不是免费提升，需在真实任务与预算下比较。

## 6. 限制

- v2 标签是 20 条 external_llm_review + 40 条 assistant_curated + 40 条硬负例/控制，不是独立人审或 Task Success。
- BM25 在早期 100 条上 1.00 属于关键词泄漏，已明确不当作生产能力；混合结果不能只看离线数字。
- FactIndex 由 Topic 解析构建，Topic 截断、长文档和 topic 级排序错误仍会传导。
- Fact API 1944 是隔离服务，不是生产 Registry；未切换生产 1939（仍 332/9409）。
- 未完成真实模型 A/B、Task Success、跨项目盲测；生产 Active 不放行。

## 7. 证据

- `eval/frozen/hybrid-cases-all-100.json`
- `eval/results/hybrid-cases-all-100-arbitration.json`
- `eval/results/hybrid-cases-arbitration.json`
- `eval/build-hybrid-case-snapshot.mjs`、`eval/run-hybrid-cases.mjs`
- `docs/evidence/HYBRID-FACT-INDEX-20261130.*`、`G16-hybrid-fact-index-decisions.jsonl`
## 8. KSC v2 Fact API 检索实测（2026-11-30）

隔离 Fact API v2（1946，`gen-d71ec77d894471682c7e4dbe`，11,432 assertions / 381 topics，`corpus_completeness=partial`）在 `eval/snapshot-v2` 100 条任务上实测：

| 检索器 | limit | 正例召回 | 平均返回 | p50/p95 |
|---|---:|---:|---:|---:|
| KSC v2 lexical | 5 | 1/41 = 0.0244 | 0.22 | 226/459 ms |
| KSC v2 lexical | 64 | 1/41 = 0.0244 | 0.23 | 213/385 ms |
| KSC v2 lexical | 200 | 1/41 = 0.0244 | 0.26 | 229/400 ms |
| FactIndex hybrid（对照） | 64 | 33/41 = 0.8049 | 64 | — |

41 条正例中 37 条可通过 `/v2/assertions/resolve` 找到断言，说明差距主要在搜索层，不是快照缺事实。KSC 词项索引只索引 claim/knowledge_key/assertion_type/topic_uri/conditions，不索引 source fact 原文；中文自然语言问句与短 claim/数值 quote 不重合。

结论：**不把 KSC v2 当候选召回器**；v2 继续承担断言身份、revision、lifecycle、eligibility、risk、relations 与有效性门禁。候选召回仍由 Topic 检索与 FactIndex hybrid 承担，v2 为空时 fail-open 到 Topic。该负结果也说明“接上 KSC 就会提升召回”的说法不成立，必须分层报告。

证据：`eval/results/ksc-v2-retrieval-20261130.json`（SHA256 `6faf9b486e7b23c9038492aaeb173eee96a282da93570e551138afb7504beb0e`）、`eval/results/ksc-v2-query-variants-20261130.json`（SHA256 `0b181faf1bfb7c9d9dd110da274bd46e567997c7191abad83bcd08814a73f900`）。

限制：v2 100 条为机器/assistant 标签；FactIndex 对照来自同一 100 条冻结集，不是同一候选池的在线融合；生产 Active/Tier2 仍关闭。
