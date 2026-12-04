# BINDING_AND_TEMPORAL_SEMANTICS_REPORT — 实体/属性绑定与时效语义

状态：Implemented / Tested / Isolated-Validated。生产 Active、Tier2 关闭。
生成时间：2026-11-30
代码：`core/facts/semantics.mjs`、`core/select/binding.mjs`、`core/select/grounding.mjs`、`core/select/groups.mjs`

## 1. 问题

旧选择器把“实体出现”近似为“知识适用”。P035/P047 暴露了三个不同概念被同一个数值混淆：

- Ollama 服务端 `parallel_slots` / `-np 2`（运行时能力）；
- OpenViking `embedding.max_concurrent`（配置项）；
- `vlm.max_concurrent`（另一组件）。

P036 暴露了时效问题：`timeout` 已从 900 改为 300，但旧事实仍可被选中。只加 `bindingWeight` 不能修复，必须显式表示 owner、attribute、value、modality、lifecycle 和 revision。

## 2. 语义投影

`factSemantics(fact)` 从事实文本与结构化字段派生：

```text
subject / component / owners / ownerAmbiguous / attribute / attributes
value / unit / modality / lifecycle / evidence / sourceRevision
conditions / knownFields
```

`needSemantics(need)` 派生问题侧目标；`ownerRelation` 返回 `unknown_need | unknown_fact | match | ambiguous | mismatch`。

规则边界：

- owner 只从组件名、`-config` / `-service` 后缀和已知服务名识别；
- `bge-m3`、`qwen` 等模型名不作为 owner；
- 无法确定 owner 时返回 unknown，不猜；
- 事实与问题 owner 明确不同时，`grounding` 以 `owner_mismatch` 硬拒绝；
- `modality` 区分 observed / configured / recommended / decided；问题含“应设/应该/推荐/设为”时，组排序优先 recommended，但不修改事实 score；
- 组最终排序：modalityMatch → update → ownerMatch → rank → tokens。

语义投影是**可追溯派生视图**，不写回 Topic，也不替代 Topic 权威存储。

## 3. 真实覆盖复评

冻结任务 `eval/snapshot-v2`，100 任务；真实 OpenViking 0.5.3 `find` + `read_content`，top5，排除评测自生成 topic：

`eval/results/coverage-comparison-clean3.json`：

- samples 100，inferred/strict 各 14 注入，0 分歧，0 检索错误；
- 注入精确率未在此文件单独计算；选择器未注入人工未确认无关事实。

重点案例：

| 案例 | 旧结果 | clean3 结果 | 判断 |
|---|---|---|---|
| P035 | `Fcf1685def1`（混合 max_concurrent/max_tokens/timeout） | `Faf71fab7a3`（Ollama `-np 2` 运行时事实） | 绑定改善，但问题本身有歧义，仍不能算完全正确 |
| P036 | `Fa25c513d9e`（旧 timeout=900 配置回读） | `F66425e094a`（`timeout` 900 → 300） | 找到新值；owner、单位、lifecycle 仍为 unknown |
| P047 | `Fcf1685def1` | `F3feeeb9ea8`（embedding `max_concurrent=2`） | 属性归属正确；服务端当前值仍需独立核验 |
| P055 | 弃权 | 弃权 | 不是绑定问题，是 Topic top5 检索遗漏 |

P036 选中事实的 `lifecycleStatus` 为 `unknown_not_recorded`：它说明“旧值→新值”，但没有明确 owner（哪个配置项）、单位和生效条件。因此只完成了“找到新值”，没有完成“确认当前有效”。

P047 选中事实的自动否定标记为 true（文本含“不变”）。语义上这是确认而非否定；该标记未阻止选择，但说明否定检测仍是词面规则，需要后续区分“否定断言”和“保持不变”。本报告不把它当作已解决。

## 4. 测试

- `test/unit/semantics.test.mjs` 7 条：owner 区分、owner 未知、模型名不当 owner、modality、lifecycle/knownFields。
- `test/unit/binding.test.mjs`：ownerMatch / update / modality 排序。
- `test/unit/grounding.test.mjs`：owner_mismatch 硬门。
- 全量：标准 366 tests（357 pass + 9 skipped），live 366/366；证据 `docs/evidence/tests-full-20261130bb.txt`、`bc.txt`（本报告生成后重跑）。

## 5. 没有证明的事

- P035 的问题有效性存疑：用户问题没有明确“哪个组件的 max_concurrent”，系统不应假装唯一解释；保留多解释或弃权仍是正确方向。
- P036 的 owner/单位/lifecycle 未解决；不能宣称“时效语义已完成”。
- P047 的生产配置当前值未独立核验。
- 100 条标签是机器/助手构造 + 20 条 external_llm_review，不是人审金标准。
- 语义投影未接入 Memory Ops 的生产 Registry 发布流程；Fact API 只做只读派生。

## 6. 证据

- `eval/results/coverage-comparison-clean3.json`
- `eval/results/coverage-comparison-clean2.json`
- `core/facts/semantics.mjs`
- `docs/evidence/HYBRID-FACT-INDEX-20261130.json`（P055 另见混合检索报告）

## 7. E3 端到端：检索排序下的绑定诊断（2026-12-03）

- 方法：把 78 条绑定案例的 138 条事实合并为同一事实池，建 BGE-M3 dense + BM25 + RRF 的 FactIndex（benchmark 索引，不是生产索引），每个案例用生产 `buildQuery`/`select`，取 top8。两种候选池：`item` 只保留该案例自己的事实（测排序影响），`corpus` 用全局 top8（测跨文档近重复）。
- item 池：**78/78 严格正确**，60 注入 / 18 弃权，0 检索漏，0 非期望事实。说明检索排序在预期候选池内不会破坏选择。
- corpus 池：检索命中 78/78（0 漏召回），但严格 32/78、按取值正确 43/78、按决策正确 60/78；78/78 全部注入（18 个应弃权控制全被注入），46 条选中非期望事实。`same_entity_diff_attribute` 的 8 条问句选取了同键不同值的兄弟事实（例：问 timeout=100，选中另一文档 timeout=207），见 §7.1 的标签审计。
- 根因：跨文档的同名属性不同取值、同值不同 ID 的近重复事实；选择器没有取值冲突检测/标注，按种子顺序静默保留一个；应弃权的控制也能被其他文档的事实满足。KSC 的 lifecycle/conflict 元数据只存在于 Fact API v2 路径，Topic-only 与实验索引路径没有。§7.1 进一步表明，其中 8 条同实体同属性问句在 corpus 中本身不可判定。
- 结论：E3 的 78/78 是“每案例候选池内”的结果，corpus 级近重复会破坏它；不能外推为生产鲁棒性。下一步需要同名属性取值冲突守卫（标注或弃权），并在真实语料上用 KSC 元数据验证。
- 证据：`eval/results/binding-end-to-end-item-pool.json`（44,957 B，38241F0F…27D2）、`binding-end-to-end.json`（53,609 B，4E8B6365…BDF4）；脚本 `eval/run-binding-end-to-end.mjs`。D-156。
- 限制：benchmark 事实与索引均为合成，不是生产 Topic/检索；标签 assistant_curated；top8；未做人审或任务收益。

### 7.1 corpus 严格标签审计（2026-12-03）

- 对 78 条案例中可被 `X 的 Y 为 Z` 单键模式解析的 **19 条**做键级审计：按 `owner|attribute` 聚合 138 条事实的取值。
- **8 条 `same_entity_diff_attribute` 的键全部是多值**（如 `OpenViking|timeout` 同时有 100 与 207，`OpenViking|max_concurrent` 有 10/101/200）。8/8 选中了同键不同值的兄弟事实，且 8/8 有冲突标注；0 条选中期望值。期望值只是合并 78 个 item 池后任意保留的一个，问句本身无法区分，故 **0/8 不是选择错误**。
- 同批 8 条 `same_name_diff_entity` 的键都是单值，8/8 选中期望值。另有 3 条 `current_vs_recommended` 单键案例：键单值、0/3 选中期望值，这是真实的模态（当前 vs 建议）选择问题，不能归因于歧义。
- 因此 **corpus 32/78 不能当作选择准确率**；它只说明跨案例合并产生了同键冲突，选择器选了其中一个并标注。E3 的绑定指标仍以 item 池 **78/78** 为准，corpus 只用于观察冲突处理。
- 脚本 `eval/analyze-binding-corpus-ambiguity.mjs`；结果 `eval/results/binding-corpus-ambiguity.json`（16,260 B，SHA256 `2d90a399428ab3bac7e2f164ec0360b37380233066c812b56e2b5b3f6a955bd2`）；D-171。
- 限制：只审计 19 条可严格解析的单键事实；46 条 distractor hit 中的多键/散文事实未逐条归因；标签仍是 assistant_curated，不是人审或盲测。

## 8. 同名属性取值冲突的候选级标注（2026-12-03）

- 组内去重层看不到未入选的候选，因此冲突守卫必须放在候选级：`core/select/conflict.mjs` 新增 `crossCandidateConflicts`，只对问题实际询问的属性（`attributeTokens(need)`）比较数值绑定，选中的事实与其它已 grounding 候选同属性不同值时，把冲突挂到组的 `valueConflicts`，由注入块输出“同一属性在候选事实中存在不同取值（…）；已注入其中一个，另一个未注入，请核对来源与适用条件”。
- 不否决、不改选择：标注是透明化，不是裁决。§7.1 的审计表明 `same_entity_diff_attribute` 的 8 条问句在合并语料中本身是多值歧义；8/8 选中同键兄弟并标注，因此不能用 0/8 声称“选择错误”，也不能声称“已能选对”。
- 覆盖：corpus 池 78 例中 33 例出现标注；`same_entity_diff_attribute` 8/8 全部标注（例：`timeout: S16-B=207 vs S9-A=100`），`version_current_vs_old` 7/8，`current_vs_recommended` 6/6，`same_name_diff_entity` 仅 1/8（不同实体不应大量标注）。
- 回归：item 池仍 78/78、60 注入/18 弃权；E4 80/80、E5 40/40 未变。v2 oracle 在 HEAD 8a43e3a 复跑为 **0.99**（5,282 tokens，唯一失败 V2-N071）；D-207 的 step guard 修复后回到 **1.00 / 5,111 tokens**，见 §9。此前写的 1.00 在 HEAD 本身不复现，不能当成未修复状态的现状。
- 证据：`eval/results/binding-end-to-end.json`（70,147 B，SHA256 `38aa3e4d…4e8e`，含 `valueConflictAnnotated=33`）、`binding-end-to-end-item-pool.json`（50,431 B，`ed39e7f8…15c8`）；D-158。
- 限制：标注只覆盖带数值绑定的属性；同实体不同属性/不同实体的边界仍靠 grounding；标注会增加注入 token，极端预算下可能触发整组拒绝；仍未验证生产语料。

## 9. yes/no 提案的 deontic 绑定（2026-12-04）

- 问题：E3 的 item 池 78/78 没有覆盖“当前值恰好等于提案值”的陷阱。旧 `parameterSupport` 对 yes/no 问句只要实体和数值绑定就放行，因此更短的“X 当前值为 7”会在价值/租金排序中压过“X 不应设为 7”。E3 corpus 的六条 `negation_answer` 是候选池合并问题，不是 item 池失败；不能拿它证明 yes/no 已解决。
- 先冻结数据：`eval/yesno-proposal-cases.json`（16 条，8 否定 + 8 肯定；owner/attribute 与 E3 B-055..B-060 不重叠；每条 A=deontic 答案、B=“可以设为”的许可、C=当前值等于提案值；写入时间 2026-12-04T03:20:00Z，SHA256 `41564C61…587E`）。
- 规则：仅当问句是 yes/no 且能抽出数值提案时，候选子句必须在提案值附近（前 28 / 后 18 字符）出现 deontic 标记（不应/应/必须/建议/不得/…）；`可以` 是许可，不是 deontic；纯当前值、纯观察被拒；无提案的 yes/no 问句走原逻辑。规则是词面门，不按案例 ID 特判。
- 基线：`eval/results/yesno-proposal-baseline.json`（SHA256 `D3CA4FE8…F0F2`）0/16；16/16 都选中 C（expectedHit 0、distractorHit 16）。
- 修复后：`eval/results/yesno-proposal-after.json`（SHA256 `EAF6DAB4…D537`）16/16；expectedHit 16、distractorHit 0。
- 回归：E3 item 池 78/78 不变；E4 80/80、E5 40/40 不变。
- 同时收紧 `stepSupport` 的 labeledProcedure 旁路：事实可以把实体放在前一句、把步骤放在后一句，但后一句必须出现实际命令/操作词（--flag、执行、运行、调用、命令、步骤、流程、安装、配置、重启、烧录、刷写、启动、停止、关闭、打开、设置）；只有“先验证…再开…”的配置建议不再算作该成员的步骤。新增 `test/unit/grounding.test.mjs` 回归 1 条。
- v2：HEAD 8a43e3a 为 0.99（`selection-v2-head-baseline-20261204.json`，SHA256 `84611130…0199`）；加入 deontic 门后仍 0.99；加入 step guard 后 `selection-v2-stepguard-20261204.json`（SHA256 `9acd0d93…9d52`）为 **1.00 / expected 1.00 / precision 1.00 / abstain 1.00 / 5,111 tokens**。V2-N071 的 `F5509240b09` 是配置清单，问题问 topK 步骤，step guard 使其弃权。
- 测试：599 tests / 581 pass / 18 skipped；新增 `test/unit/yesno.test.mjs` 5 条与 grounding 1 条。标准证据 `docs/evidence/tests-full-20261204ad.txt`（SHA256 `27A3117F…DB3C`）；启动隔离 Fact API v1/v2 后 full live 599/599（0 skip），证据 `docs/evidence/tests-live-20261204ad.txt`（SHA256 `EBB03115…19E2`）。
- 限制：16 条为 assistant_curated 合成集，非人审、非盲测；只覆盖数值提案；deontic 是词面规则，嵌套否定/条件可能欺骗；step guard 的动作词表是启发式；没有生产语料或任务收益验证。

## 10. 结论与下一步

- yes/no 的数值提案现在有独立的 deontic 门；这只是“当前值不能冒充政策答案”的必要条件，不是完整答案正确性。
- step guard 修复了 V2-N071，使 v2 回到 1.00；但这是在一个 100 条机器标签集上，不是任务成功率。
- 下一步：把 deontic 门扩展到非数值提案前，先在新冻结集上验证；不要围绕现有问句继续加阈值或特判。
