# E2 Fact Retrieval Benchmark（2026-12-01）

状态：**已测（Isolated-Validated，带限制）**。数据集是 2026-11-29 冻结的 `eval/snapshot-v2`（782 facts / 14 topics / 100 tasks），以及今天对真实 OpenViking 0.5.3 的 topic 深度复测和 138 条绑定事实的检索压力测试。生产 Active/Tier2 未放行。

## 1. 口径

- **Topic5**：真实 `POST /api/v1/search/find`（`read_content:true`，limit 5），解析返回 topic 的 F 行；候选池不回填 expected fact。
- **Dense / BM25 / Hybrid**：实验 FactIndex（BGE-M3 1024 维 + BM25 + RRF，k1=1.2、b=0.75、rrfK=60）在 782 条冻结事实上检索；`@5` 与 `@64` 分别取前 5 / 前 64。
- **Topic5+Hybrid64**：真实 topic 候选与 hybrid 候选合并，去重后交给生产选择器。
- **Recall**：41 条正例中，expected facts 全部出现在 top-k 的比例；MRR 按 expected fact 的最早排名。负例不进入 recall 分子。
- **答案级**：选中事实的正文包含 task.answer 的比例；`acceptableSelectionRate` 要求选中集合全部属于 `acceptableFactIds`（本快照只有单事实集合）。
- 不把 BM25 的 1.00 当生产能力：查询与事实共享大量词面，存在关键词泄漏。

## 2. 六种检索模式（冻结快照，100 tasks / 41 positives）

| 模式 | Recall@5 | Recall@64 | MRR | decision | expected-fact | 注入任务 | tokens | 候选均值 | p50/p95 ms | 答案级 |
|---|---|---|---|---|---|---|---|---|---|---|
| topic5 | —（topic recall 0.439） | — | 0.0036 | 0.78 | 0.72 | 19 | 1,900 | 505.33 | 100 / 124 | 0.45 |
| dense5 | 0.7805 | 0.7805 | 0.5463 | 0.93 | 0.87 | 34 | 3,643 | 5 | 2 / 3 | 0.80 |
| dense64 | 0.7805 | 0.9756 | 0.5674 | 0.99 | 0.90 | 40 | 4,290 | 64 | 2 / 2 | 0.925 |
| bm25_5 | 1.00* | 1.00* | 0.7793 | 1.00 | 0.91 | 41 | 4,560 | 5 | 0 / 1 | 0.95 |
| bm25_64 | 1.00* | 1.00* | 0.7793 | 1.00 | 0.91 | 41 | 4,567 | 61.68 | 0 / 1 | 0.95 |
| hybrid5 | 0.9512 | 0.9512 | 0.7955 | 0.99 | 0.91 | 40 | 4,379 | 5 | 2 / 3 | 0.925 |
| hybrid64 | 0.9512 | 1.00 | 0.8008 | 1.00 | 0.91 | 41 | 4,567 | 64 | 2 / 2 | 0.95 |
| topic5+hybrid64 | 0.9512 | 1.00 | 0.8008 | 1.00 | 0.91 | 41 | 4,567 | 544.62 | 101 / 126 | 0.95 |

\* BM25 的 1.00 是关键词泄漏，不作为生产能力；Dense 的 0.9756@64 更接近真实语义召回。Hybrid 在 @64 补回 dense 的 1 条 miss，@5 与 dense 相同。

**来源**：`eval/results/fact-retrieval-v1.json`（3,285,563 B，SHA256 A74910D6C1ECCC46095FDEC5B5011346F979A9CD0B369B49196575488724C64D），`eval/run-fact-retrieval-eval.mjs`；索引 `eval/index/fact-index.json`（10,924,323 B，782 facts，build 51,520 ms）。

## 3. 真实 Topic 深度复测（今天，当前生产 topics）

同一 100 tasks，对当前真实 OpenViking 0.5.3 做 limit 5/8/14：

| depth | topic recall | expected-fact recall | topic MRR | avg topics | avg parsed facts | avg payload chars | p50/p95 ms |
|---|---|---|---|---|---|---|---|
| 5 | 0.2927 | 0.2927 | 0.1585 | 4.97 | 322.7 | 61,480 | 76 / 99 |
| 8 | 0.3659 | 0.3659 | 0.1691 | 7.96 | 526.9 | 101,074 | 90 / 111 |
| 14 | 0.6341 | 0.6341 | 0.1956 | 13.94 | 879.9 | 170,448 | 109 / 138 |

- 深度从 5 提到 14，topic recall 从 0.2927 升到 0.6341，但每次请求正文从 61k 字符升到 170k 字符（约 2.8×），解析候选从 323 升到 880 条；延迟仍低（109 ms p50），但 token/上下文成本显著。
- 这与 2026-11-29 的 topic5 0.439 不同：当时 topic 集是 14 个、782 facts 的冻结快照；今天生产 topics 已增长，同样 top5 能覆盖的期望 topic 更少。这是**快照漂移**，不是检索算法退化。
- 结论支持 P029/P042 的“Topic Top5 遗漏”：期望 topic 大多排在 6–14 名；提高深度有效但成本高，因此需要事实级检索/混合检索作为补充，而不是无限加大 topic 深度。

**来源**：`eval/results/topic-depth-20261201.json`（118,240 B，SHA256 37b23753…）、`eval/run-topic-depth-eval.mjs`；错误 0。

## 4. 绑定事实检索压力测试

用 E3 的 78 条绑定案例中的 138 条唯一事实建独立 FactIndex（同 BGE-M3/BM25/RRF），对 60 条应注入案例检索 top5：

| 模式 | Recall@1 | Recall@3 | Recall@5 | MRR | missed | 同属性干扰排在期望前 |
|---|---|---|---|---|---|---|
| dense | 0.6667 | 0.9167 | 0.9833 | 0.8102 | 1 | 20 / 60 |
| bm25 | 0.6833 | 0.9833 | 1.00 | 0.8339 | 0 | 19 / 60 |
| hybrid | 0.6500 | 0.9500 | 0.9833 | 0.8155 | 1 | 21 / 60 |

- 检索层能把期望事实放进 top5（0.98–1.00），但**约 1/3 的案例中同属性干扰事实排在期望事实之前**；这说明 E3 的 78/78 不是检索单独做到的，必须靠 grounding/owner/单位/版本/条件选择层。
- 这是合成绑定池（138 facts），不是生产语料；不测 Task Success。

**来源**：`eval/results/binding-retrieval-20261201.json`（50,134 B，SHA256 cb64fe56…）、`eval/run-binding-retrieval-eval.mjs`。

## 4.5 语义充分集检索（dependency/citation closure）

E2 原先缺“语义充分事实集”指标：v2 快照没有 dependency 边，expected 是单事实。本轮从真实生产 topics 抽取可解析的引用闭包补测：

- 423 个真实 topic 中 11,279 条事实，`见 Fxxx` / `见 Fxxx–Fyyy` 形式的 `supporting_evidence` 引用 59 条，其中 58 条能在同一 topic 内解析到被引用事实；取前 40 条作为案例（`eval/sufficiency-cases.json`）。
- 每个案例的“充分集”= seed 事实 + 被引用事实。检索必须同时返回两者才算 `setHit`；只返回 seed 记 `seedOnly`（有断言、无支撑证据）。
- 两种查询：`claim` 用去掉引用后的断言句 + “的依据是什么？”（claim-anchored，接近“给定结论找证据”）；`entity` 只用抽取的实体 + “的依据是什么？”（更接近用户问句，信息更少）。
- 语料：40 个案例 topic + 每个项目 2 个干扰 topic，共 33 docs / 1,963 facts（不是全量 11,279）；FactIndex 用 BGE-M3 + BM25 + RRF，检索 top64；topic 路径用真实 OpenViking `find`（项目 scope、top5）。
- 这不是 Task Success，也不是人审：案例由引用关系自动生成，labelSource=assistant_curated。

| 查询 | 模式 | seed recall | evidence recall | **set recall** | seedOnly | evidence MRR | p50 ms |
|---|---|---|---|---|---|---|---|
| claim | topic5 | 0.425 | 0.425 | 0.425 | 0 | 0.425 | 67 |
| claim | bm25@64 | 1.00 | 0.85 | 0.85 | 0.15 | 0.331 | 1 |
| claim | dense@64 | 1.00 | 0.925 | 0.925 | 0.075 | 0.326 | 59 |
| claim | hybrid@64 | 1.00 | 0.95 | **0.95** | 0.05 | 0.342 | 5 |
| claim | topic5+hybrid64 | 1.00 | 0.975 | **0.975** | 0 | 0.975 | 72 |
| entity | topic5 | 0.40 | 0.40 | 0.40 | 0 | 0.40 | 56 |
| entity | bm25@64 | 1.00 | 0.55 | 0.55 | 0.45 | 0.152 | 0 |
| entity | dense@64 | 0.975 | 0.525 | 0.525 | 0.45 | 0.115 | 50 |
| entity | hybrid@64 | 1.00 | 0.65 | **0.65** | 0.35 | 0.163 | 4 |
| entity | topic5+hybrid64 | 1.00 | 0.775 | **0.775** | 0 | 0.775 | 61 |

- **事实级检索能找回 seed，但不一定带回支撑证据**：claim 查询 hybrid set recall 0.95，仍有 2/40 只返回 seed；entity 查询只有 0.65，14/40 缺支撑。
- Topic5 单独只有 0.4125（claim）/0.40（entity）的充分集召回；hybrid 补到 0.95/0.65，两者并集 0.975/0.775。
- 生产选择器对 `supporting_evidence` 缺失只标 `complete=false`（不整组拒绝），所以缺证据不会让注入失败，但会让注入块缺少依据；如果是 `required_condition` 缺失则整组拒绝。本轮只覆盖 `supporting_evidence`，required_condition 样本不足（56 条 `required_condition` 中同 topic 可解析的为 0）。
- 两个 miss 暴露引用关系不总是“证据”：SUF-015 的 `见 F023` 指向的是下一轮记录，不是支撑；SUF-005 的引用事实在另一段叙述。因此 0.95/0.65 是**引用闭包召回**，不是严格语义证据召回；不能把 `见 Fxxx` 自动当充分集真值。

**来源**：`eval/sufficiency-cases.json`（58,210 B，SHA256 54836a7e…ff82）、`eval/results/sufficiency-20261201.json`（125,646 B，SHA256 6d4cdaf7…d0d2）、`eval/build-sufficiency-cases.mjs`、`eval/run-sufficiency-eval.mjs`、`eval/lib/sufficiency.mjs`；测试 `test/unit/sufficiency.test.mjs` 2/2。

## 5. 索引成本与更新成本

| 指标 | 值 |
|---|---|
| 索引文件 | 10,924,323 B（10.4 MiB） |
| facts / sources | 782 / 14 |
| vector bytes / statement bytes | 6,406,144 / 210,848 |
| 全量 build（含 BGE-M3 embedding） | 51,520 ms |
| load | 97 ms |
| 更新 10 条事实（含重新 embedding） | 593 ms（embedding 591 ms） |
| 更新后 save 增量 | +45,006 B（约 4.5 KB/fact，向量以 JSON 数组存储） |
| 删除 10 条事实（sync） | 8 ms |

- 增量更新可行，但每条事实的 embedding 与 JSON 向量存储是主要成本；生产应复用 Memory Ops 的统一索引，而不是让 Reflex 再建一个。
- 以上为实验索引；Reflex 不把 FactIndex 当生产权威。

**来源**：`eval/results/fact-index-update-cost-20261201.json`（2,487 B，SHA256 25092ca3…）、`eval/measure-index-update.mjs`。

## 6. 未完成项（诚实声明）

- **语义充分集只覆盖 citation 闭包**：40 条案例来自 `见 Fxxx` 引用，不是人审的 required_condition 充分集；required_condition 同 topic 可解析样本为 0。0.95/0.65 是引用闭包召回，不是严格证据召回，且语料是 33 docs 子集。
- **没有 held-out 改写集**：v2 问句是机器模板，BM25 1.00 有泄漏；跨语言/同义改写召回未测。
- **没有真实 Agent 任务收益**：E2 只测检索/选择，不测 Task Success。
- Topic 深度复测使用当前生产 topics，与冻结快照的 topic5 0.439 不可直接相减；差异主要来自快照漂移。

## 7. 结论

1. 事实级检索明显优于 Topic5：dense64 0.9756、hybrid64 1.00，topic5 在当前生产快照只有 0.2927。
2. 提高 topic 深度能补回一部分（14 层 0.6341），但正文成本约 2.8×；因此 Topic+Fact 混合路径是必要的，而不是把 topic 深度当唯一手段。
3. 检索不是全部：绑定压力测试中约 1/3 的同属性干扰排在期望前，选择层的 grounding/owner/单位/版本/条件仍是必要环节。
4. BM25 的 1.00 不能当生产能力；索引更新成本可接受，但生产应复用统一 Registry/Fact API，不另建生产索引。
5. 语义充分集：claim 查询 hybrid set recall 0.95、entity 查询 0.65；Topic5 仅 0.41/0.40。事实级检索能补回 topic 遗漏，但“带回支撑证据”仍是缺口（entity 查询 35% 只返回 seed），且 `见 Fxxx` 不等于语义证据。

## 8. 证据

- 冻结快照：`eval/snapshot-v2/facts.jsonl`（SHA256 f20d4487…）、`tasks.jsonl`（f3f31fa0…）。
- 六模式：`eval/results/fact-retrieval-v1.json`；索引构建 `eval/index/manifest.json`。
- Topic 深度：`eval/results/topic-depth-20261201.json`。
- 绑定检索：`eval/results/binding-retrieval-20261201.json`。
- 索引成本：`eval/results/fact-index-update-cost-20261201.json`。
- 语义充分集：`eval/sufficiency-cases.json`、`eval/results/sufficiency-20261201.json`。
- 脚本：`eval/run-topic-depth-eval.mjs`、`eval/run-binding-retrieval-eval.mjs`、`eval/measure-index-update.mjs`、`eval/analyze-retrieval-sufficiency.mjs`、`eval/build-sufficiency-cases.mjs`、`eval/run-sufficiency-eval.mjs`。
