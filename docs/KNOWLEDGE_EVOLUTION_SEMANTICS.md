# 知识演进的四类语义与 Validity Gate 处置

**Status**: isolated evaluation, 2026-12-02. Reflex 侧实现与受控矩阵；不是 Memory Ops 语义演进验收，也不是 Task Success。
**Scope**: 生产 Active/Tier2/Fact API 配置不变；只读隔离 KSC v2 快照与隔离 Fact API 1946；不改 OpenViking 生产 Schema/Embedding/索引与官方 0.5.42 插件。

## 1. 问题

m35279 要求 Validity Gate 区分四件事，不能把后端返回的关系本身当作“旧知识失效”：

| 后端信号 | 语义 | 正确处置 |
|---|---|---|
| SUPERSEDE + 不同值 + 可验证提交 | 知识失效（被更正） | 当前问句不可用；历史问句可作为历史记录 |
| REFINE / DUPLICATE / 同值重述 | 表达整合 | 旧断言仍然为真，可用（标注“已整理为等价表述”） |
| 同值 + 更强证据 | 证据升级 | 旧断言仍然为真，可用（标注“同一结论已有更强证据”） |
| CONTRADICT 提案、未提交关系 | 未决冲突 | 两侧都可用，标注“存在未确认的冲突提案” |
| 关系存在但 basis 未提交 | 演进提案 | 旧知识可用，标注“后端仅提出演进提案且尚未提交” |
| 已提交替代但替代断言不可读 | 已知被替代 | 当前问句不可用（不能把旧值当 current，也不能伪装成“未验证的当前值”） |

依据是**可验证的生命周期 basis、作用域和证据状态**，不是关系类型本身。Memory Ops 的关系裁决尚未通过独立验收，所以 `proposed`/`confirmed_not_committed`/`derived_supported` 一律不作为失效依据。

## 2. 实现

新增 `core/select/evolution.mjs`：

- `classifyEvolution({ fact, successor, historical })` 返回 `none | knowledge_invalidation | expression_consolidation | evidence_upgrade | pending_evolution | unresolved_conflict | successor_unresolved`。
- 只有 basis 属于 `explicit_authoritative / relation_inferred / authoritative_transaction / isolated_authoritative_transaction / isolated_eval` 才视为可验证；其余（`confirmed_not_committed`、`derived_supported`、`unknown_not_recorded` 等）只产生 `pending_evolution`。
- `sameKnowledge(a,b)` 先规范化文本相等；否则要求数值集合相同且共享属性/组件词，避免把“900→300”误判成等价。
- `conflictStatus=suspected/unresolved` 产生 `unresolved_conflict`，两侧都保留。
- 记录自身的生命周期已写 `superseded/retired/outdated`、且没有任何 `supersededBy` 关系时，判 `successor_unresolved`：记录本身声明“不是当前值”，替代又不可见，因此当前问句不可用、历史问句保留。这与“SUPERSEDE 关系提案”不同——后者是关系主张，可能出错，只降为 conditional。

`core/select/validity.mjs` 接线：

- `knowledge_invalidation` → 当前问句 `invalid/superseded`，历史问句 `historical`。
- `pending_evolution` / `unresolved_conflict` → `conditional` + 明确 marker；`allowConditional=false` 时 `invalid`；历史问句且生命周期为已弃用 → `historical`。
- `expression_consolidation` / `evidence_upgrade` → `valid` + `annotation`，注入块输出“知识演进：…”。
- `successor_unresolved`（可验证提交但替代不可读）→ 当前问句 `invalid/successor_unresolved`，历史问句 `historical`。

`core/runtime/app.mjs` 把已解析的替代断言按 knowledge key 存入 `state.successorsByKey`，在 `runtimeFacts.successorsByKey` 传给选择与注入前复核；fact-api generation 变化时清空，避免跨代际复用替代关系。

## 3. 受控矩阵（正确知识后端）

`eval/run-evolution-semantics.mjs` 用生产 `assessKnowledgeValidity` 跑 7 个场景 × 当前/历史两种问句：

| 场景 | 当前问句 | 历史问句 |
|---|---|---|
| 已提交更正（900→300） | invalid / superseded | historical |
| 已提交同值重述 | valid（等价表述） | valid（等价表述） |
| 同值 + 更强证据 | valid（证据升级） | valid（证据升级） |
| 未提交 SUPERSEDE 提案 | conditional / pending_evolution | historical |
| 已提交但替代不可读 | invalid / successor_unresolved | historical |
| 未确认冲突提案 | conditional / unresolved_conflict | conditional |
| 生命周期自称 superseded、无替代关系 | invalid / successor_unresolved | historical |
| 无演进信号 | valid | valid |

**14/14 符合预期**。关键点：只有“已提交且值不同”才失效；“提案”和“未确认冲突”都保留为带标记的条件化参考。

首版实现对“生命周期自称 superseded、但没有任何 supersededBy 关系”的断言返回 `pending_evolution`（conditional），导致 E3 绑定基准的 3 条 `stale_abstain` 用例被注入（78/78 → 75/78，distractorHit 3）。加入上表最后一行规则后 E3 恢复 78/78（inject 60 / abstain 18 / distractor 0），E4 仍 80/80。这次回归说明“不信任关系提案”与“不把记录自称已被取代的旧值当当前值”是两条不同的规则，不能合并。

## 4. 真实 KSC 快照普查（真实知识后端）

同一快照 `_work/ksc-snapshot-1`：12,257 assertions、944 relations（641 CONTRADICT + 303 COEXIST，**全部 `proposed`**，0 条 committed）。

| 指标 | 数值 |
|---|---|
| `none` | 12,017 |
| `unresolved_conflict`（conflict_status=suspected） | 162 |
| `successor_unresolved`（explicit_authoritative superseded，替代未随候选解析） | 78 |
| 生产 gate：valid / conditional / invalid | 68 / 11,914 / 275 |
| “任何关系或旧生命周期即丢弃”的朴素策略会丢弃 | 348 |
| 其中 gate 不判 invalid（被朴素策略误删） | **73** |
| 被朴素策略误删的样本 | 未提交冲突/提案断言，gate 保留为 conditional |

结论：在这份真实快照上，如果按“后端返回 SUPERSEDE/CONTRADICT 即失效”，会多删 73 条本应保留的知识；本实现只对 78 条显式权威取代且替代不可读的断言 fail-closed，其余提案保持可见。

## 5. 与理想后端的对照

两组对照保持分开：

- 理想冻结事实（`eval/snapshot-v2` oracle）：本次改动后重跑 41 正例 + 59 负例，仍是 41 次正确注入 / 59 次正确弃权 / 0 failure，输出文件与 D-144 的 `selection-v2-20261201-version-proximity.json` **逐字节相同**（46,486 B，SHA256 9acd0d9356f9b232cf7cb83466d83211e207ea99060ac50d21c53d11a7e59d52），可确认理想路径未回归。
- 真实 KSC 检索 top64：本次 gate 改动后在同一快照（gen-d71ec77d894471682c7e4dbe）重跑 41 正例与 59 负例：期望事实进入候选 23/41、正确注入 18/41、选择漏 5、后端词项漏召回 18、错误 0；59 个负例 0 次误注入。与 D-144 的 2026-12-01 结果逐项相同，说明四类语义处置没有改变真实后端的可注入集合。
- 结果：`eval/results/ksc-search-evolution-20261202-pos.json`（11,818 B，SHA256 376766803bdfd14eba118e316b38c3fc36190495bbcc760a27985ebb335b4b3f）、`eval/results/ksc-search-evolution-20261202-neg.json`（14,915 B，SHA256 f7f33856462630f9317a0fc65b3ba8171c3accad90b68b14b608f552851fbf1a）。
- 这是真实后端路径，不与理想路径合并成单一准确率；23/41 中的 18 个后端漏召回不是 Validity Gate 造成的。

## 6. 回归检查

改动后重跑既有基准（离线、同一冻结数据）：E1 Need Detection 100/100（tp 50 / tn 50 / fp 0 / fn 0）、E3 绑定 78/78（inject 60 / abstain 18 / distractor 0）、E4 上下文 80/80（stateAccuracy 1.00、KnownSuppression 1.00、NovelRecall 1.00、FalseSuppression 0）、E5 Memory Gain 40/40（1,274 tokens）、冻结 v2 oracle 41 注入 / 59 弃权且输出与 D-144 逐字节相同。上述都是机制基准，不是人审或 Task Success。

## 7. 限制

- Memory Ops 的关系裁决仍未独立验收；本实现只是**不信任未提交提案**，不代表已提交关系一定正确。
- 78 条 `successor_unresolved` 来自标记型显式取代（`已取代；由 … 取代`），替代断言未随候选解析；gate 对当前问句 fail-closed，历史问句保留。
- `sameKnowledge` 是保守等价（规范化文本或数值集合 + 共享属性词），不覆盖跨语言改写；等价判断错误会导致“把更正误当整合”。
- 受控矩阵是 assistant_curated；真实普查只统计分类与 gate 状态，不测任务收益。
- 未验证 Memory Ops 未来把 REFINE/DUPLICATE 投影成 committed 后 gate 的行为；届时需要补充真实样本。
