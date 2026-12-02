# KSC 理想知识后端与真实后端的 Reflex 归因

**Status**: isolated evaluation, 2026-12-01. Not a production quality report and not Task Success.
**Scope**: 100 v2 tasks (41 inject / 59 abstain), real read-only OpenViking Topic corpus, isolated KSC v2 Fact API (generation `gen-d71ec77d894471682c7e4dbe`, 11,432 assertions, corpus_completeness=partial, read_only=true). Production `factApi`, Active and Tier2 remain disabled.

## 1. 三条路径分开报告

| 路径 | 候选来源 | 注入任务 | 命中期望事实 | 说明 |
|---|---|---|---|---|
| 理想冻结事实 | `eval/snapshot-v2` 的期望事实（oracle 候选池） | 41/41 | 41/41 | 仅验证 Reflex 在正确候选上的必要性/选择，不测检索 |
| KSC 精确解析 | 按 `sourceUri+nativeId` 调 `/v2/assertions/resolve` | 35/41 | 35/37 已解析 | 隔离检索质量，只测后端身份/语义与 Reflex 门禁 |
| KSC 真实检索（旧客户端） | `/v2/assertions?q=...&status=current` top64 | 1/41 | 1/41 | 客户端把 `status=current` 写死在检索里，unknown/conditional 断言在进入候选前就被过滤 |
| KSC 真实检索（修复后） | `/v2/assertions?q=...` top64（不过滤 lifecycle） | 23/41 | 18/41 | 23 个期望事实进入候选；其中 18 个被正确选中，5 个选择漏；18 个仍是后端词项漏召回 |

理想路径与真实路径不能合并成一个“Recall 准确率”。旧客户端的 1/41 不是纯检索质量：它同时包含客户端 `status=current` 的过滤缺陷。移除该过滤后候选召回从 1/41 升到 23/41；剩余 18/41 才是后端词项检索漏召回，另有 5 个已进入候选但未被选中。

## 2. 精确解析路径的失败归因

| 结果 | 数量 | 归因 |
|---|---|---|
| 正确注入 | 35 | KSC 断言为 unknown/conditional，但非当前状态问句可按条件化参考注入 |
| 后端身份缺失，404 | 4（V2-P028/P029/P043/P048） | KSC 快照不含 `legacy-events-20261127.md` 或 `context-notes.md` 的对应 local fact；属于后端语料/Generation 不完整，不是 Reflex 选择失败 |
| 后端语义错误，grounding 拒绝 | 2（V2-P056/P060） | 原文是“决策”事实，但 KSC `assertion_type=hypothesis`；`assessGrounding` 返回 `non_assertion_fact`。同一条事实在冻结快照中按 assertion 处理并可注入，属于 KSC 断言分类/投影错误 |
| Reflex 有效性拒绝 | 0 | 37 条已解析断言全部为 conditional（unknown 36、current 1），无 invalid |

## 3. 真实检索路径的失败结构

旧客户端把 `status=current` 固定进 `/v2/assertions` 查询；真实 KSC 快照的断言以 unknown/conditional 为主，因此 41 个正例中只有 1 个期望事实进入 top64。这不是后端检索质量的完整测量，而是**客户端过滤缺陷 + 词项检索**的合成结果。

移除 lifecycle 过滤后（同一 generation、同一 top64、同一生产 select）：

| 结果 | 数量 | 归因 |
|---|---|---|
| 期望事实进入候选 | 23/41 | 后端词项检索召回 |
| 候选内正确选中 | 18/41 | 其中 18/23 被选中 |
| 进入候选但选择漏 | 5/41 | Reflex 选择层，不是检索 |
| 期望事实未进候选 | 18/41 | 后端词项检索漏召回 |
| 检索错误 | 0 | 无 HTTP/解析失败 |

负例在旧客户端路径下 0 次误注入；其中 52 次“后端返回空所以弃权”不能计为 Reflex 正确弃权。负例在**不过滤**路径下的误注入率需要单独重测（见 §3.1），不能沿用旧数字。

### 3.1 负例与误注入

不过滤 lifecycle 的 top64 候选池让 59/59 个 abstain 任务都有候选；第一次复测得 2 次误注入（REV-003、V2-N061），都选中同一长句中的其它组件版本。版本距离修复后，59/59 个负例在有候选的情况下全部正确弃权，误注入 0。

- 第一次：`eval/results/ksc-search-nofilter-negatives-20261201.json`（14,999 B，SHA256 c75bbe40…a70f），2/59 误注入。
- 版本修复后定向复测：`ksc-search-nofilter-negatives-fixed-20261201.json`（1,690 B，SHA256 f4b79fbd…1a7d），0/2。
- 全量复测：`ksc-search-nofilter-negatives-final-20261201.json`（14,915 B，SHA256 0d4d112e…6a1d），0/59，59/59 候选非空且正确弃权。
- 版本正例 REV-005、V2-P051、V2-P057 仍全部命中（`ksc-search-version-positives-fixed-20261201.json`，2,042 B，d3c5720c…1869）；冻结 v2 oracle 仍 1.00（`selection-v2-20261201-version-proximity.json`，46,486 B，9acd0d93…9d52），E3 78/78。

这改善的是“候选可见性 + 版本绑定”，不改变 18/41 词项漏召回和 5 个选择漏；不能把 0/59 当作生产误注入率。

### 3.2 演进语义改动后的复测（2026-12-02）

Knowledge Validity Gate 改为区分知识失效/表达整合/证据升级/未决冲突（D-145）后，在同一快照 gen-d71ec77d894471682c7e4dbe 用同一 top64 与生产 select 复跑两组对照：

| 指标 | 2026-12-01（D-144） | 2026-12-02（D-145 后） |
|---|---|---|
| 期望事实进入候选 | 23/41 | 23/41 |
| 正确注入 | 18/41 | 18/41 |
| 选择漏 | 5 | 5 |
| 后端词项漏召回 | 18 | 18 |
| 负例误注入 | 0/59 | 0/59 |
| 错误 | 0 | 0 |

逐项相同，说明“未提交提案不参与失效判定”没有把本应保留的断言删掉，也没有让旧值重新进入当前问句。结果：`eval/results/ksc-search-evolution-20261202-pos.json`（11,818 B，SHA256 376766803bdfd14eba118e316b38c3fc36190495bbcc760a27985ebb335b4b3f）、`eval/results/ksc-search-evolution-20261202-neg.json`（14,915 B，SHA256 f7f33856462630f9317a0fc65b3ba8171c3accad90b68b14b608f552851fbf1a）。

这只说明两组对照未回归；它不证明真实快照里存在正确的演进关系（该快照 944 条关系全部 proposed、0 committed），也不改变 18/41 的后端漏召回。

## 4. 未知生命周期与用途化资格

已解析的 37 条正例断言：

| 维度 | 分布 |
|---|---|
| lifecycle | unknown 36 / current 1 |
| eligibility | conditional 36 / eligible 1 |
| resolution | conditions_unknown 25 / registry_incomplete 11 / resolved 1 |

- 35 条 conditional 断言在原始任务问句下可以注入；选择结果将其资格标为 conditional，没有升为 valid/current 确定值。条件化 marker 由既有格式化逻辑输出，另有单测覆盖；本次归因只记录资格状态与决策。
- 用同一批 37 条断言分别构造“当前状态 / 操作步骤 / 历史旧值 / 定义”四种问句，资格矩阵全部为 conditional：unknown 未升级为 valid；历史问句没有把 unknown 当 current。
- 单独的目的化策略矩阵（8 状态 × 4 用途 = 32 例）修复后 32/32：unknown 永不 valid；superseded/expired 只在历史问句为 historical；ineligible/risk-blocked 对所有用途 invalid；eligible current 为 valid；source-backed current 在当前状态问句为 conditional，在非当前问句可作为有效参考。

## 5. 本轮修复

- `core/ksc/contract.mjs` 的 `kscFromFact` 未把局部 fact 的 `eligibilityStatus` 投影到 KSC record。没有 `fact.ksc` 的 fact 即使带 `eligibilityStatus=ineligible`，`assessKnowledgeValidity` 也把它当 valid。修复后目的化矩阵从 28/32 → 32/32；新增 `test/unit/validity.test.mjs` 用例（22/22）。
- 该缺陷只影响无 `ksc` 对象的局部/Topic 投影；Fact API v2 事实带完整 `fact.ksc`，受影响较小，但它证明资格字段不能只在客户端某一形状上生效。
- `core/retrieval/fact-api.mjs` 的 v2 search 不再发送 `status=current`。真实快照以 unknown/conditional 为主，旧过滤让 22 个本可召回的期望事实在进入 Knowledge Validity Gate 之前消失；候选可见性从 1/41 升到 23/41。资格判定仍在 validity gate，不在检索层。
- `core/select/grounding.mjs` 的 `versionSupport` 要求版本字面量距离实体 ≤24 字符。移除过滤后暴露的 2 个误注入（REV-003、V2-N061）均来自同一长句里其它组件的版本；修复后 59/59 负例在有候选时正确弃权。
- 测试：`test/unit/fact-api-v2.test.mjs` 14/14；`test/unit/grounding.test.mjs` 38/38；标准 490 / 472 pass + 18 skipped；full live 490/490。

## 6. 与理想冻结后端的机制验证关系

理想冻结事实上的既有结果仍按各自报告使用：E1 合成 100/100、E1 真实 60 点 10 正例 0 FP/FN、E3 绑定 78/78、E4 八态 80/80、E5 Memory Gain 40/40、E6 Runtime Delivery（shadow candidate OTR 0.275/eventually 0.875；active 0.426/0.852）、E7 严格可比 6 任务 B 5/6。它们验证 Reflex 机制，不验证 KSC 后端检索质量；标签多为 assistant_curated，不是人审或 Task Success。

## 7. 证据与限制

- `eval/results/ksc-attribution-20261201.json`（336,154 B，SHA256 db71f73e69671aa10648009b0bb6b14b79a1628c7972565050dd609003c675f5）
- `eval/results/purpose-eligibility-20261201.json`（11,132 B，SHA256 4b4da7dc6b0cb652b6006434fa8ea662b7a0ca4ab7e90d6154a4baa146d3a526）
- 生成脚本：`eval/run-ksc-attribution.mjs`、`eval/run-purpose-eligibility.mjs`
- 测试：标准 490 tests / 472 pass + 18 skipped（`docs/evidence/tests-full-20261201cc.txt`，36,801 B，SHA256 889df49a…40a0），full live 490/490（`tests-full-20261201cd.txt`，36,701 B，c82bad0f…5a37）。
- 本轮检索/负例/版本正例结果：`eval/results/ksc-search-nofilter-20261201.json`（1b603c43…213d）、`ksc-search-nofilter-hits-20261201.json`（9eb9a32d…f4b7）、`ksc-search-nofilter-negatives-final-20261201.json`（0d4d112e…6a1d）、`ksc-search-version-positives-fixed-20261201.json`（d3c5720c…1869）、`selection-v2-20261201-version-proximity.json`（9acd0d93…9d52）.
- 限制：v2 任务标签为 assistant_curated；KSC 快照 `corpus_completeness=partial`；search 是词项检索；精确解析是 oracle 身份路径，不是生产能力；隔离 Fact API + 生产只读 Topic，不是 Task Success。
