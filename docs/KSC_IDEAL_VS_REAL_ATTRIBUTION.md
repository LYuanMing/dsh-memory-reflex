# KSC 理想知识后端与真实后端的 Reflex 归因

**Status**: isolated evaluation, 2026-12-01. Not a production quality report and not Task Success.
**Scope**: 100 v2 tasks (41 inject / 59 abstain), real read-only OpenViking Topic corpus, isolated KSC v2 Fact API (generation `gen-d71ec77d894471682c7e4dbe`, 11,432 assertions, corpus_completeness=partial, read_only=true). Production `factApi`, Active and Tier2 remain disabled.

## 1. 三条路径分开报告

| 路径 | 候选来源 | 注入任务 | 命中期望事实 | 说明 |
|---|---|---|---|---|
| 理想冻结事实 | `eval/snapshot-v2` 的期望事实（oracle 候选池） | 41/41 | 41/41 | 仅验证 Reflex 在正确候选上的必要性/选择，不测检索 |
| KSC 精确解析 | 按 `sourceUri+nativeId` 调 `/v2/assertions/resolve` | 35/41 | 35/37 已解析 | 隔离检索质量，只测后端身份/语义与 Reflex 门禁 |
| KSC 真实检索 | `/v2/assertions?q=...` top64 | 1/41 | 1/41 | 真实词项检索；40 个正例期望事实未进候选 |

理想路径与真实路径不能合并成一个“Recall 准确率”。真实检索的 40 个正例失败全部发生在候选进入 Reflex 之前。

## 2. 精确解析路径的失败归因

| 结果 | 数量 | 归因 |
|---|---|---|
| 正确注入 | 35 | KSC 断言为 unknown/conditional，但非当前状态问句可按条件化参考注入 |
| 后端身份缺失，404 | 4（V2-P028/P029/P043/P048） | KSC 快照不含 `legacy-events-20261127.md` 或 `context-notes.md` 的对应 local fact；属于后端语料/Generation 不完整，不是 Reflex 选择失败 |
| 后端语义错误，grounding 拒绝 | 2（V2-P056/P060） | 原文是“决策”事实，但 KSC `assertion_type=hypothesis`；`assessGrounding` 返回 `non_assertion_fact`。同一条事实在冻结快照中按 assertion 处理并可注入，属于 KSC 断言分类/投影错误 |
| Reflex 有效性拒绝 | 0 | 37 条已解析断言全部为 conditional（unknown 36、current 1），无 invalid |

## 3. 真实检索路径的失败结构

- 正例 41：期望事实进入 top64 的只有 1 个（V2-P046），并正确注入；其余 40 个是后端检索漏召回。
- 负例 59：0 次误注入；其中 7 次“候选非空但正确弃权”，52 次“后端返回空所以弃权”。
- 因此不能把 52 次空候选弃权计为 Reflex 的正确弃权率。Reflex 在**有候选**的负例上 7/7 正确，但这只是很小样本。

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

## 6. 与理想冻结后端的机制验证关系

理想冻结事实上的既有结果仍按各自报告使用：E1 合成 100/100、E1 真实 60 点 10 正例 0 FP/FN、E3 绑定 78/78、E4 八态 80/80、E5 Memory Gain 40/40、E6 Runtime Delivery（shadow candidate OTR 0.275/eventually 0.875；active 0.426/0.852）、E7 严格可比 6 任务 B 5/6。它们验证 Reflex 机制，不验证 KSC 后端检索质量；标签多为 assistant_curated，不是人审或 Task Success。

## 7. 证据与限制

- `eval/results/ksc-attribution-20261201.json`（336,154 B，SHA256 db71f73e69671aa10648009b0bb6b14b79a1628c7972565050dd609003c675f5）
- `eval/results/purpose-eligibility-20261201.json`（11,132 B，SHA256 4b4da7dc6b0cb652b6006434fa8ea662b7a0ca4ab7e90d6154a4baa146d3a526）
- 生成脚本：`eval/run-ksc-attribution.mjs`、`eval/run-purpose-eligibility.mjs`
- 测试：标准 485 tests / 467 pass + 18 skipped（`tests-full-20261201bx.txt`），full live 485/485（`tests-full-20261201by.txt`）。
- 限制：v2 任务标签为 assistant_curated；KSC 快照 `corpus_completeness=partial`；search 是词项检索；精确解析是 oracle 身份路径，不是生产能力；隔离 Fact API + 生产只读 Topic，不是 Task Success。
