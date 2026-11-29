# Memory Reflex 检索归因诊断（m13860）

生成时间：2026-11-29（Asia/Shanghai）
诊断对象：D:/OpenVikingData/dsh-memory-reflex，冻结基线 v3.1
知识快照：eval/snapshot-v2，41 条正例 / 59 条负例，scope viking://user/admin/memories/topics/openviking/
生产状态：未改生产阈值、未换生产 Embedding、未开 Active、未改总体架构。

## 0. 结论

当前 Recall 的主要损失不在 Memory Gain 公式，也不在 Embedding 模型本身，而在 **topic 级索引与检索**。

- 五层链路：41 条期望事实 -> topic top5 命中 18 条 -> fact ranking top64 仍 18 条（本层 0 额外损失）-> 最终精确选中 12 条。
- 29 条最终遗漏中，23 条（79.3%）在 topic 检索层已经丢失；6 条（20.7%）发生在最终选择。
- 23 条 topic miss 里，18 条的目标 topic 排名在 6–10 名，属于边界排序；只有 5 条排在 10 名以后。没有“目标 topic 完全不存在”的情况。
- 同模型、同查询、同 41 条问题，把索引对象从整篇 topic 换成 782 条原子事实后，BGE-M3 的 recall@5 从 0.439 升到 0.7805，recall@64 升到 0.9756。粒度是最大变量。
- Query 构造在 topic 级只把 recall@5 从 0.3659 提到 0.4390，且 build 与 entity-only 完全相同；在 fact 级从 0.6829 提到 0.7805。Query 有影响，但不是主因。
- 换 qwen3-embedding:0.6b 做 topic 检索，recall@5 从 0.5122 升到 0.5854，但 MRR 从 0.3284 降到 0.2879；做 fact 检索反而从 0.7805 降到 0.6585。没有证据支持“换 Embedding 模型”是主要修复。
- 6 条最终精确遗漏经逐条人工式核对，6 条的数值都相同：5 条是同一答案的等价/更直接版本，1 条证据较弱且两者都引用了旧值；没有发现选了错误数值。另有 1 条 false injection（V2-P021）是 topic miss 后选中了“评论里提到 topK=5”的元事实，属于 grounding 的语义边界，不是 Memory Gain 公式。
- 评分项消融：去掉 blocking/evidence/uniqueness/gap 任一权重、去掉租金、去掉去重、把 seedCap 调到 4，在真实候选池上的精确结果几乎不变；唯一显著变化是 seedCap=4 把精确命中从 11 提到 16，但事实数从 19 增到 30、token 从 1,706 增到 2,392。原因是当前单 need 路径先按 confidence/句长取 seed，再由依赖闭包和预算装配，V 公式并不参与“选哪一条 seed”。
- 硬门不是这 6 条遗漏的原因：6 条期望事实都通过了 grounding/gate。去掉 grounding 反而把 false injection 从 0 提到 12，精确命中从 0.70 降到 0.55。

一句话：**先把 topic 级索引/检索修好，再谈 Recall 上层；现在调 minRelevance、scoreThreshold、Memory Gain 权重或换 Embedding，都是在错误层修补。**

## 1. 固定条件与证据边界

- 数据集：eval/snapshot-v2，tasks 100 条（41 正例、59 负例），facts 782 条。
- 正例标签：20 条 external_llm_review、其余 assistant_curated；负例为 synthetic_control。不是人工金标准，也不是 Task Success。
- 知识范围：viking://user/admin/memories/topics/openviking/，17 个 L2 topic 文档。
- 生产 OpenViking 0.5.3：http://127.0.0.1:1934；本地 collection=context，index=default，dimension=1024，vector_count=16150，distance_metric=cosine。
- Embedding：bge-m3-8k，1024 维，Ollama OpenAI 兼容端点 http://127.0.0.1:11434/v1；ov.conf 中 embedding.max_concurrent=2；没有 rerank 配置。
- 快照生成后，5 个目标 topic 的当前 content/read 文本与快照时不同：memory-reflex-plugin、topic-memory-schema、context-notes、dsh-plugin-config、topic-recall-capacity。41 条期望事实的 id 仍全部能在当前文档中按规范化陈述匹配到（expected-fact-map.json: same_id=41），id 不漂移；但文档正文可能已变化。
- 本报告中的“人工式核对”是 assistant 对原始事实的逐条阅读，不是 human_review。需要人工确认的结论会明确标注。

## 2. OpenViking 实际检索链

### 2.1 配置与索引对象

| 项 | 实测值 | 证据 |
|---|---|---|
| 向量后端 | local flat index | GET /api/v1/observer/vikingdb?format=json |
| collection / index | context / default | 同上 |
| 维度 / 距离 | 1024 / cosine | 同上 |
| 向量数 | 16,150 | 同上 |
| 分数刻度 | cosine_affine_0_1 | pure_dense_score_scale |
| Embedding | bge-m3-8k | /api/v1/observer/models?format=json |
| Rerank | 无，rerank=[]，rerank_used=0 | 同上 + /api/v1/observer/retrieval |
| Topic 向量文本 | L2 topic 的 abstract，前面拼 YAML frontmatter（只保留 directory 白名单） | openviking/storage/abstract_overview.py:456-480；openviking/utils/embedding_utils.py:432-460 |
| 文本截断 | max_input_tokens=4096；topic 实测只有前约 4.1k 字符影响向量 | embedding_utils.py:658-685；本报告 §5 |
| Fact 级索引 | 不存在；OpenViking 只索引 topic 级对象 | observer + 源码 |

### 2.2 实际评分公式

源码路径：D:/OpenVikingData/venv/Lib/site-packages/openviking/retrieve/hierarchical_retriever.py:180-350。

- 查询先向量化，调用 vector_proxy.search_in_tenant。
- 如果启用 rerank，候选数乘以 RERANK_CANDIDATE_MULTIPLIER，否则就是 limit。
- 按 URI 去重，保留最高 _score。
- 可选 rerank 用 candidate.abstract；当前 rerank=[]，不会走。
- 阈值在 rerank 后过滤；最终 score = _final_score，即向量分或 rerank 分。
- 没有 Python 层的 entity/keyword/path/parent/reweight 复合公式；origin_score 只在 rerank 或 time-decay 时输出。
- find 走 viking_fs.find -> HierarchicalRetriever QUICK；没有 LLM query rewrite 或 query plan（openviking/service/search_service.py:209；openviking/storage/viking_fs/_semantic.py）。

实测 find 的 score 与 (cosine+1)/2 一致；外部 Ollama 重算的查询向量与 OpenViking 内部向量有约 1e-3 差异，导致 7/41 的 rank 差 1–2 名。因此 topic rank 以 find 返回为准，外部重算只用于诊断。

**结论：** OpenViking 当前没有“综合排序公式”，topic 召回就是单向量 cosine 排序。所谓“OpenViking 排序公式问题”在本机上应表述为“topic 级单向量表示 + 4k 前缀截断 + 同实体多文档竞争”，不是隐藏加权。

## 3. 23 个 topic miss

数据：query-variants.json（41 条正例，buildQuery，find，top5）。

| id | gap | 目标 topic | rank | score | 与 top5 边界差 |
|---|---|---|---:|---:|---:|
| V2-P032 | parameter | dsh-plugin-config.md | 6 | 0.7768 | -0.0031 |
| V2-P054 | condition | memory-reflex-plugin.md | 6 | 0.7087 | -0.0061 |
| V2-P021 | parameter | memory-reflex-plugin.md | 7 | 0.7862 | -0.0017 |
| V2-P023 | parameter | memory-reflex-plugin.md | 7 | 0.7843 | -0.0039 |
| V2-P026 | parameter | memory-reflex-plugin.md | 7 | 0.7674 | -0.0020 |
| V2-P034 | parameter | dsh-plugin-config.md | 7 | 0.7859 | -0.0010 |
| V2-P039 | parameter | topic-memory-schema.md | 8 | 0.7693 | -0.0058 |
| V2-P040 | parameter | topic-memory-schema.md | 8 | 0.7602 | -0.0033 |
| V2-P041 | parameter | topic-memory-schema.md | 8 | 0.7415 | -0.0050 |
| V2-P045 | parameter | memory-reflex-plugin.md | 8 | 0.7437 | -0.0072 |
| V2-P058 | failure_cause | context-notes.md | 8 | 0.7521 | -0.0083 |
| V2-P025 | parameter | memory-reflex-plugin.md | 9 | 0.7414 | -0.0073 |
| V2-P029 | parameter | legacy-events-20261127.md | 9 | 0.7773 | -0.0043 |
| V2-P037 | parameter | topic-memory-schema.md | 9 | 0.7613 | -0.0058 |
| V2-P022 | parameter | memory-reflex-plugin.md | 10 | 0.7381 | -0.0110 |
| V2-P042 | parameter | dsh-plugin-config.md | 10 | 0.7460 | -0.0025 |
| V2-P038 | parameter | topic-memory-schema.md | 11 | 0.7411 | -0.0111 |
| V2-P056 | condition | memory-reflex-plugin.md | 13 | 0.7224 | -0.0128 |
| V2-P060 | counterexample | memory-reflex-plugin.md | 13 | 0.7161 | -0.0263 |
| V2-P027 | parameter | memory-reflex-plugin.md | 14 | 0.7092 | -0.0265 |
| REV-005 | version | memory-reflex-plugin.md | 15 | 0.7175 | -0.0318 |
| V2-P052 | definition | memory-reflex-plugin.md | 16 | 0.6760 | -0.0199 |
| V2-P057 | version | memory-reflex-plugin.md | 17 | 0.7073 | -0.0352 |

汇总：

- 命中 18/41，recall@5=0.4390；recall@1=0.1463；recall@3=0.3171；recall@8=0.7073；recall@10=0.8293；recall@14=0.9268；recall@17=1.0。
- 23 条 miss 的平均 rank=9.83，平均 score=0.7448，距 top5 平均差=-0.0105。
- 18 条 hit 的平均 rank=2.56，平均 score=0.7657，边界差=+0.0118。
- 23 条中 18 条 rank 在 6–10；只有 5 条 rank>10（P027=14、P052=16、P056=13、P057=17、REV-005=15）。这说明多数 miss 不是“完全找不到”，而是“差一点被挤出前五”。
- 目标 topic 分布：memory-reflex-plugin 17 条、dsh-plugin-config 7 条、topic-memory-schema 6 条、legacy-events 5 条、context-notes 4 条、service-and-tooling 2 条。

### 3.1 与文档变化的关系（相关，不是因果）

按目标文档是否在快照后变化分组：

| 组 | 任务数 | 生产 topic@5 | 当前文本 BGE topic@5 | 当前文本 Qwen topic@5 |
|---|---:|---:|---:|---:|
| 变化的 5 个文档 | 34 | 12/34 = 0.353 | 15/34 = 0.441 | 19/34 = 0.559 |
| 未变化的 8 个文档 | 7 | 6/7 = 0.857 | 6/7 = 0.857 | 5/7 = 0.714 |

变化的文档命中率明显更低；但这里同时混有“文档更长、事实更多、同实体竞争更强”等因素，不能把差异全部归因于索引陈旧。可以确定的是：**topic 向量只覆盖 abstract 的前约 4.1k 字符，而 content/read 全文远长于它；索引对象与当前正文不是同一段文本。** 这是结构性风险，不只是模型问题。

## 4. Query 隔离

同一批 41 条正例、同一知识快照、同一候选范围，只换查询文本。

### 4.1 Topic 级（find 权威）

| 查询 | recall@5 | MRR | 平均 rank |
|---|---:|---:|---:|
| raw（原问题） | 0.3659 | 0.3103 | 6.51 |
| build（生产 buildQuery） | 0.4390 | 0.3061 | 6.63 |
| structured（focus + gapType） | 0.3659 | 0.2455 | 7.07 |
| entity（focus only） | 0.4390 | 0.2498 | 7.20 |

解读：

- build 比 raw 多 3 条命中（+7.3pp），但 build 与 entity-only 的 recall@5 完全相同；多出来的问题词、gap 词没有提升 topic 召回。
- structured 反而降到 raw 水平；说明把查询压成“实体+类型”并不适合 topic 级向量。
- topic 级的 query 影响是小幅的，不是 23 条损失的主因。

### 4.2 Fact 级（782 条事实，BGE-M3 重算）

| 查询 | recall@5 | recall@64 | MRR | 平均 rank |
|---|---:|---:|---:|---:|
| raw | 0.6829 | 1.0000 | 0.5746 | 7.32 |
| build | 0.7805 | 0.9756 | 0.5677 | 5.20 |
| structured | 0.5610 | 0.9024 | 0.4405 | 31.24 |
| entity | 0.5610 | 0.9024 | 0.4183 | 28.73 |

解读：

- build 在 fact 级有 +9.8pp 的 recall@5，但 MRR 反而略低于 raw；说明它把更多期望事实带进前五，但没有把第一条排得更准。
- structured/entity 在 fact 级明显更差；用“实体+类型”做查询会丢掉属性词和上下文。
- Query 不是主因，但“build 在 topic 级几乎等于 entity”说明当前 buildQuery 的附加词对 topic 向量没有贡献；这是一个可优化点，不是主修复点。

## 5. 粒度与 Embedding 模型控制变量

### 5.1 A–F 表

| 组 | 索引对象 | 模型 | recall@5 | recall@64 | MRR | 说明 |
|---|---|---|---:|---:|---:|---|
| A | topic（生产存储向量） | BGE-M3 | 0.4390 (18/41) | 41/41 found | 0.3061 | 当前生产 |
| A' | topic（当前文本前 4,120 字符） | BGE-M3 | 0.5122 (21/41) | 41/41 found | 0.3284 | 排除生产索引文本差异 |
| B | atomic fact（782 条） | BGE-M3 | 0.7805 (32/41) | 0.9756 (40/41) | 0.5677 | 反事实：若事实级索引 |
| C | topic（当前文本前 4,120 字符） | qwen3-embedding:0.6b | 0.5854 (24/41) | 1.0 | 0.2879 | 换模型，同粒度 |
| D | atomic fact（782 条） | qwen3-embedding:0.6b | 0.6585 (27/41) | 0.9512 (39/41) | 0.5350 | 换模型，同粒度 |
| E | atomic fact（782 条） | BM25 | 0.8780 (36/41) | 0.9756 | 0.6527 | 词面检索 |
| F | atomic fact（782 条） | BGE-M3 + BM25 RRF | 0.9512 (39/41) | 1.0000 (41/41) | 0.7983 | 混合检索 |

说明：

- A 是生产现状；A' 用当前 content/read 文本重算，仅用于隔离“生产索引文本 vs 当前文本”。A 与 A' 的差异不能全部归因于模型。
- B/D/E/F 都是**事实级反事实**，不是生产 OpenViking 的能力；它们说明“如果索引粒度变成事实”会怎样，不代表可以直接上线。
- C/D 用同一个 qwen3-embedding:0.6b 模型；C 的 topic top5 比 A' 高 3 条（+7.3pp），但 MRR 更低；D 的 fact top5 比 B 低 5 条（-12.2pp）。模型效果方向不一致，不能据此换生产模型。
- E/F 的 fact 级 BM25/hybrid 结果明显最好，说明这个技术语料里精确标识符（timeoutMs、max_concurrent、F 编号）很强；但这需要事实级索引或混合检索后端，属于索引架构变化，需单独裁决。
- B 的 @64=40/41，唯一掉出的是 V2-P048（问 schema 生成最多迭代次数 max_iterations，rank 67）；D 的 @64=39/41；E 的 @64=40/41；F 的 @64=41/41。

### 5.2 粒度结论

同模型、同查询，topic -> fact 的 recall@5 提升：

- BGE：0.4390 -> 0.7805，+34.1pp；@64 0.9756（对比 topic 的 18/41 命中，提升更大）。
- Qwen：0.5854 -> 0.6585，+7.3pp；@64 0.9512。
- BM25：fact @5 0.8780；hybrid 0.9512。

这不是“Embedding 模型不行”，而是“一个 topic 一条向量”把几十条事实压成一个语义点，具体配置值被稀释；4k 前缀截断又让后半篇事实根本进不了向量。事实级索引能把“哪条事实”从 topic 排序里解耦出来，收益最大。

## 6. 最终选择的 6 条精确遗漏

数据：selection-miss-trace.json（五层链路 top5 候选池，665 条候选量级）。

| task | gap | 期望事实 | 被选事实 | seed rank（期望/被选） | 核对结论 |
|---|---|---|---|---:|---|
| V2-P028 | parameter | F8bf8b47c85: captureTimeoutMs=60000 | F41849f5df6: captureTimeoutMs=60000 | 2 / 1 | 同一答案的两种写法，Jaccard 0.875；选中的更短，属等价替代 |
| V2-P033 | parameter | F3e8b92eae4: timeoutMs=30000 | F33e407bf0b: 重启后确认 30000ms | 2 / 1 | 同一数值；被选事实标为“待解问题/部分进展”，证据较弱但答案在 |
| V2-P035 | parameter | Faf71fab7a3: 长观察，含 max_concurrent=2 | Fcf1685def1: max_concurrent=2 | 4 / 1 | 被选事实更直接，答案正确 |
| V2-P036 | parameter | Faf71fab7a3: timeout=900 | Fa25c513d9e: timeout=900 | 2 / 1 | 同一数值；两者都是旧值，F059 记录后续 900 -> 300，见下 |
| V2-P046 | parameter | Fe73434b8b8: max_input_tokens=4096 | F422bee4f72: max_input_tokens=4096 | 2 / 1 | 同一答案的两种写法，等价 |
| V2-P047 | parameter | Ff985a79734: max_concurrent=2 | Fcf1685def1: max_concurrent=2 | 3 / 1 | 同一答案；被选事实更直接 |

逐条判断：

- P028/P046：同一事实的重复版本（不同 topic、不同 revision），选哪个都不影响答案。精确 fact id 指标把它们算成 miss，是标签/指标问题。
- P035/P047：期望事实是一段长观察，答案埋在句中；被选事实是短配置结论。按“最小必要事实”原则，被选事实更好，不应算错。
- P033：被选事实是“待解问题/部分进展”，证据等级低于期望的 observation；数值 30000 正确，但证据状态更弱。可算“答案正确、证据质量下降”，不宜算硬错误。
- P036：期望 F024 说 timeout=900；被选 Fa25 也说 timeout=900（配置回读行）。同文档 F059 明确记录“timeout 900 -> 300，重试 1 -> 2”，说明两者都引用了旧值；选择器没有改错数值，但标签本身已过时。
- 因此 6 条里没有发现“选了错误数值”的案例；数值错误 0 条。若把 P033 的证据质量下降算一条，则只有 1 条“弱证据替代”，不是数值错误。
- 但 6 条都不能证明精确 fact 指标是可靠的 Task Success；它只衡量“是否选中指定 id”，会系统性低估等价/更新事实。

### 6.1 额外的 false injection：V2-P021

最新真实候选池跑出的 18 次注入里，有 1 条不属于上述 6 条：

- 问题：调整 recall 候选数量时，topK 应设为多少？
- 期望事实：F5509240b09，明确 topK=5。
- 目标 topic memory-reflex-plugin.md 的 rank=7，未进 top5；候选池里出现 memory-consistency-observability.md 的 F22b709db0f。
- F22b 的原文是：“抽查关键样本：S03/S08 中 F051 ... S05 中 F010（topK=5）在 full scope 且 gate 判 WOULD COVER 但不在 top5 ... F010 为早期设计建议可能已过时”。
- 选择器看到实体 topK + 数字 5，grounding 通过，于是注入了这条“评论里提到 topK=5”的元事实，而不是配置事实。

这条是真实的 false injection，根因是 **topic miss + grounding 无法区分“元讨论/引用”与“事实本身”**，不是 Memory Gain 权重。它说明：topic 丢失不仅造成漏召回，还会让候选池里的次优/元事实被选中。修复方向应是事实类型/来源质量/引用剥离，而不是调 minRelevance 或租金。

## 7. 评分项与硬门消融

数据：arms-selection-ablation-live.json，100 任务，每条任务只发一次真实 OpenViking find（top5、read_content），同一候选池上跑不同选择配置。E 为生产配置。

表中 expected-fact 是 100 条任务上的 exact-fact accuracy（59 条负例也算正确），不是 41 条正例的召回；E 的正例精确命中是 11/41（0.2683），G 是 16/41。

| 臂 | decision | expected-fact | fact precision | false inject | injection rate | facts | tokens |
|---|---:|---:|---:|---:|---:|---:|---:|
| E_reflex（生产） | 0.77 | 0.70 | 0.5789 | 0 | 0.18 | 19 | 1,706 |
| G_seed4 | 0.76 | 0.75 | 0.5333 | 0 | 0.17 | 30 | 2,392 |
| H_no_rent | 0.77 | 0.70 | 0.5789 | 0 | 0.18 | 19 | 1,706 |
| E_no_grounding | 0.67 | 0.55 | 0.2500 | 12 | 0.32 | 32 | 2,497 |
| E_no_relevance | 0.79 | 0.70 | 0.5238 | 0 | 0.20 | 21 | 2,313 |
| E_no_gap_conf | 0.77 | 0.70 | 0.5789 | 0 | 0.18 | 19 | 1,706 |
| E_no_dedupe | 0.77 | 0.70 | 0.5789 | 0 | 0.18 | 19 | 1,706 |
| E_seed4_no_dedupe | 0.76 | 0.75 | 0.5333 | 0 | 0.17 | 30 | 2,392 |
| E_blocking0 | 0.77 | 0.70 | 0.5789 | 0 | 0.18 | 19 | 1,706 |
| E_evidence0 | 0.77 | 0.70 | 0.5789 | 0 | 0.18 | 19 | 1,706 |
| E_uniqueness0 | 0.77 | 0.70 | 0.5789 | 0 | 0.18 | 19 | 1,706 |
| E_gap0 | 0.77 | 0.70 | 0.5789 | 0 | 0.18 | 19 | 1,706 |
| E_weights_half | 0.77 | 0.70 | 0.5789 | 0 | 0.18 | 19 | 1,706 |

解读：

- **硬门是保护精度的，不是这 6 条遗漏的原因。** 去掉 grounding 后 expected-fact 0.70 -> 0.55，false injection 0 -> 12，fact precision 0.5789 -> 0.25。6 条期望事实在基线里都通过了 gate；它们没有被硬门拒绝。
- **relevance 门主要影响最小性，不影响这组正例的精确命中。** 去掉后 expected-fact 仍 0.70、false 仍 0，但注入 21 条（+2）、token 2,313（+607）。它过滤的是“相关但不够必要”的事实，不是导致期望事实丢失的主因。
- **gap confidence 门在真实候选池上没有额外作用。** 去掉后结果完全相同；说明 grounding + relevance 已经先做了主要过滤。
- **去重/去冗余在这组数据上没有改变结果。** E_no_dedupe 与 E 完全相同，seed4_no_dedupe 与 G 完全相同；6 条精确遗漏不是“被去重删掉”造成的。
- **seedCap=4 能提高精确命中，但代价是更多事实/token。** 11/41 -> 16/41 精确（+5），但 19 -> 30 条事实、1,706 -> 2,392 token，fact precision 0.5789 -> 0.5333。它不是免费的；不能据此把生产 seedCap 改成 4。
- **所有评分权重、租金、decisionFactor 相关的消融结果完全相同。** 这不是因为权重“正确”，而是因为当前单 need 路径先按 confidence/句长取 seed，再走依赖闭包和预算装配；当每个 need 只有一个 group、预算不紧时，V 只影响“是否注入”，不影响“选哪条”。V 公式在当前数据上**没有被真正检验**。
- H_no_rent 与 E 完全相同，说明租金不是当前选择的瓶颈；与 H_no_rent 历史实验一致。

## 8. 公式、量纲与重复加权审查

### 8.1 scoreGroup（V 公式）

源码：core/select/value.mjs。

- B = blocking*0.35 + evidence*0.25 + uniqueness*0.20 + gapCoverage*0.20。
- 四项权重和正好 1.0，每项在 [0,1]；B 在 [0,1]。
- decisionFactor = 0.85 + 0.15*utility，范围 [0.85,1]；只乘 B，不乘 rent/risk。
- rent = tokens * remainingRequests(10) * 0.25 * lambdaToken(0.0002) = tokens * 0.0005。
- risk = applicability penalties + incomplete*0.1；通常 <=0.15。
- V = B*decisionFactor - rent - risk；空集 V=0。

量纲观察：

- 79 token 的 group：rent=0.0395，B=0.905，V=0.8655；租金约占 B 的 4.4%。
- 300 token：rent=0.15，约占 B 的 16.6%；仍小于 B 的典型差距。
- rent 里的 0.25 是一个未解释的常数；remainingRequests=10 也是固定估计，不是真实剩余请求数。它们没有导致当前损失，但属于不可解释的标定。
- B 的权重和是 1，但没有按 need 归一化；不同 need 的 B 绝对值可直接比较，这是有意的“绝对收益”设计。问题在于 seed 选择发生在 V 之前，所以 B 的绝对值只在 pack 阶段用到。

### 8.2 rankFact（排序分，不是 V）

源码：core/retrieval/rank.mjs。

- entity 0.35 + attribute 0.18 + gap 0.12 + relatedGap 0.06 + grounded 0.12 + lexical 0.15 + decision 0.10 + evidence 0.05 + version 0.05 + condition 0.05 - negation 0.03 / version -0.20。
- 权重和约 1.23，**没有归一化**；它是 ordinal score，不是概率。
- entity 与 grounded 有重叠：grounded 本身要求实体/属性/scope；同一事实会同时拿 entity 0.35 和 grounded 0.12。gap 与 relatedGap 也可能同时命中。
- 本次 top64 排序没有造成额外期望事实损失（18/18 进入 top64 的期望事实仍在 top64；全 fact 级 @64 40/41），所以它不是当前瓶颈；但若未来要用它做阈值/跨查询比较，需要归一化并去掉重叠项。

### 8.3 重复加权/重复惩罚

- evidence 同时出现在 rankFact（0.05）和 scoreGroup（0.25）：前者决定是否进 top64，后者决定 group 价值。属于“漏斗 + 价值”两阶段，不是同一阶段的重复惩罚；但 evidence 的影响被放大了一次。
- gapCoverage 同时出现在 necessity gate 和 scoreGroup（0.20）：gate 决定 K=0，score 决定净收益。逻辑上合理，但同一信号用两次。
- uniqueness 是 0/1，不是连续冗余度；冲突/冗余在 resolveConflict 里先删，再在 V 里加 uniqueness。没有“重复扣租金”或“同一事实多次计费”的证据；租金按 group 只收一次。
- token 估算 CJK*1.1 + other/4 + 4，不是模型 tokenizer；预算和租金都用这个估算，不承诺与模型分词一致。
- 4,096 是 max_input_tokens，实测 topic 只取约 4,120 字符；中文场景下“token 上限”和“字符上限”不是同一量纲，索引截断点会随语言/标点变化。

## 9. 归因结论

| 环节 | 证据 | 对 41 条正例的影响 | 对 29 条最终遗漏的占比 | 判断 |
|---|---|---|---:|---|
| Topic 级索引/检索 | 18/41 命中；23 条 miss；BGE fact @5 0.7805 | -23 条 | 23/29 = 79.3% | 主因 |
| 最终选择 | 6 条精确 miss；逐条核对 6 条数值一致（5 条等价/更直接，1 条弱证据） | -6 条精确 | 6/29 = 20.7% | 指标/标签问题为主，数值错误 0 条 |
| Query 构造 | topic +7.3pp，fact +9.8pp；build≈entity | 不独立成项 | 次要 | 不是主因 |
| Embedding 模型 | qwen topic +7.3pp 但 MRR 降；qwen fact -12.2pp | 方向不一致 | 次要 | 不能据此换模型 |
| 排序公式 | OpenViking 无复合；top64 无额外损失 | 0 | 0 | 不是当前瓶颈 |
| 硬门（grounding/gap） | 6 条全部通过；去 grounding false 0->12 | 保护精度 | 0 | 不是遗漏原因 |
| Memory Gain / 租金 | 权重/租金消融结果相同；seed 先于 V | 0 | 0 | 当前未被检验，不是已证瓶颈 |

结论的比例表述：

- 以 29 条最终遗漏为分母：**约 79% 是 topic 级检索/索引损失，约 21% 是最终精确 fact 指标下的选择差异；后者 6 条数值全部一致，主要是等价/旧标签，不是数值错误。**
- 以 41 条正例为分母：topic 命中 18 条（43.9%），最终精确 12 条（29.3%，五层口径；最新实跑 11 条，差 1 条是 P021 的 topic 排名变化）。最终选择相对 topic 命中的条件损失是 6/18 = 33.3% 精确，但语义损失接近 0。
- 如果把“答案正确”而不是“精确 fact id”作为口径，当前证据只能支持“topic 层损失 23 条是主要损失；选择层的 6 条需要人工确认，不能直接算成 6 条算法错误”。

## 10. 建议与未决

1. **不要调 minRelevance/scoreThreshold，不要换生产 Embedding，不要开 Active。** 这些动作都不能修 topic 级表示损失；换 qwen 还会在 fact 级变差。
2. **优先做事实级/混合检索的隔离实验。** 在独立索引或离线副本上比较 topic / fact / BM25 / hybrid，保持同一快照、同一查询、同一标签。若 fact 级或 hybrid 稳定优于 topic，再讨论是否改生产索引；这是架构变化，需单独裁决。
3. **把 topic 索引的“abstract + 4k 截断”作为明确问题记录。** 需要回答：是否应索引全文、是否应提高 max_input_tokens、是否应把长 topic 切 chunk、是否应在文档更新后重建向量。当前不修改生产配置，只登记。
4. **修评估标签，不修选择器。** 对 6 条精确遗漏做 answer-level 标注：答案是否正确、是否有多个可接受事实、期望事实是否过时。当前 6 条数值全部一致：5 条是等价/更直接，1 条证据较弱且标签为旧值；这比继续调权重更有价值。
5. **为 P021 类元事实加防护。** grounding 需要识别“引用/评论/历史分析中提到某事实”与“事实本身”；这是语义/来源类型问题，不能靠提高 minRelevance 解决。
6. **重新设计 V 公式的验证方式。** 当前单 need、单 group、预算不紧时，seed 由 confidence/句长先选，V 权重根本不参与；要验证权重，需要多 need、多 group、预算紧张的离线场景，或在 seed 选择阶段就使用 V。不要在当前数据上得出“权重已调好”的结论。
7. **保留未决：** 文档变化与索引陈旧的因果、fact-level/hybrid 的生产可行性、qwen 在中文技术语料上的稳定性、P033 的证据质量下降是否可接受、P036 的 900/300 版本标签最终裁决。

## 11. 复现

前置：

- OpenViking 0.5.3 在 http://127.0.0.1:1934，ovcli.conf 的 api_key 可用。
- Ollama 在 http://127.0.0.1:11434，已有 bge-m3-8k 与 qwen3-embedding:0.6b。
- Node 通过 ELECTRON_RUN_AS_NODE=1 运行（本机 DSH 的 Node 是 Electron）。

命令：

~~~text
cd D:/OpenVikingData/dsh-memory-reflex

# 1) OpenViking 检索链与现状
node eval/diagnose-retrieval-attribution.mjs
node eval/diagnose-query-variants.mjs
node eval/diagnose-index-granularity.mjs

# 2) 6 条选择遗漏的逐阶段 trace
node eval/diagnose-selection-misses.mjs

# 3) 粒度与模型对照
node eval/diagnose-embedding-models.mjs
node eval/diagnose-topic-embedding-current.mjs

# 4) 真实候选池上的选择消融（18 臂）
EVAL_ABLATION=1 EVAL_RESULT_NAME=arms-selection-ablation-live node eval/run-retrieval-arms.mjs

# 5) 期望事实 id 与当前文档的映射
node eval/map-expected-facts.mjs
~~~

结果文件与 SHA256（本次生成）：

| 文件 | 字节 | SHA256 |
|---|---:|---|
| eval/results/query-variants.json | 190,694 | 06f4f95b51ac1e85ce0d9c7c640fef7f5f57402a3b98783efcd9fba651396c44 |
| eval/results/retrieval-attribution.json | 98,771 | 8f1e9d3a9f05eb40cfbc1270860fb6d222ad20b9ccfb84b1e0a78898d11b28e9 |
| eval/results/index-granularity.json | 70,852 | 1b2af22cb2de6638209e97891f831bb979ded4c5ec74858720662eeb79198971 |
| eval/results/selection-miss-trace.json | 43,151 | 2725e61d2cc41fd575543e33e4bdf2a440db8fabf270606fd527b94335e2dfb3 |
| eval/results/embedding-model-comparison.json | 17,657 | d69276db28202f88ed3aad936d98cc2b66f5a802c96d0a2837e6aa177407eb53 |
| eval/results/embedding-topic-current.json | 9,464 | 7aa2b2e246db24c9cb87cf6a80e04a7ce300409936b4ad7eda9ec60cecc69ea5 |
| eval/results/expected-fact-map.json | 82,716 | e846fedc186c3830518b700d190973d58c8bab5e8cb048abe7b85758446d6989 |
| eval/results/arms-selection-ablation-live.json | 1,847,678 | c45d7b5d98657ff07ec4cf4a686f5af666acebe966ea3093dbfff51869869a55 |


## 12. 限制

- 41 条正例不是人工金标准；20 条 external_llm_review，其余 assistant_curated；59 条负例是合成控制。所有指标只表示与 v2 标签的一致率，不是 Task Success。
- “6 条选择遗漏”的逐条核对是 assistant 阅读，不是 human_review；P033 的证据质量、P036 的旧值标签需要人确认。
- fact-level / BM25 / hybrid 是离线反事实，不是生产 OpenViking 能力；不要把 B/E/F 的数字当成已上线结果。
- Embedding 对照用当前 content/read 文本前 4,120 字符，未复刻 OpenViking 的 frontmatter/directory 拼接；A 与 A' 的差异混有文本构造差异。
- 文档在快照后发生变化；changed/unchanged 分组是相关观察，不是因果实验。
- 检索排序有轻微非确定性；7/41 的 topic rank 在外部重算与 find 之间差 1–2 名；本报告以 find 为准。
- 未修改生产代码、生产配置、生产索引、生产 Embedding；未开 Active。
