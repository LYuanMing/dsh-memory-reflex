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
