# EVALUATION_ISOLATION_REPORT — 评测隔离、标签来源与冻结快照

状态：Implemented / Tested。生产 Active、Tier2 关闭。
生成时间：2026-11-30
代码：`eval/lib/corpus-filter.mjs`、`eval/compare-coverage.mjs`、`eval/freeze-snapshot.mjs`、`eval/build-verified-dataset.mjs`

## 1. 发现：评测产物进入长期记忆

2026-11-30 检查生产 topics 目录时发现两个由评测流程写入的 topic：

- `viking://user/admin/memories/topics/openviking/coverage-external-review.md`（6,973 B）
- `viking://user/admin/memories/topics/openviking/tier2-quality-eval.md`（4,731 B）

其中 `coverage-external-review.md` 已包含助手报告片段和 GPT 复核文本。它们不是用户知识，却被 OpenViking 的 topic 检索当作长期记忆返回。P055 的真实 `find` top5 中，`coverage-external-review.md` 排第 3，期望 topic `memory-reflex-plugin.md` 排第 6；这是评测污染直接改变检索结果的实证。

生产 topics 检查时为 396 个 markdown；内置排除列表覆盖评测报告、coverage comparison、review 表单/答案、tier2 质量评估等模式。

## 2. 隔离措施

`eval/lib/corpus-filter.mjs` 默认排除（大小写不敏感）：

- `/coverage-external-review/i`
- `/tier2-quality-eval/i`
- `/evaluation-report/i`
- `/coverage-comparison/i`
- `/coverage-review/i`
- `/review-score/i`
- `/answers\.(?:human|external|coverage)/i`

`compare-coverage.mjs` 在 `EVAL_EXCLUDE_EVAL_TOPICS` 默认开启时：先 `fetchLimit=maxTopics+8` 多取 topic，再排除匹配项，最后取前 5；每行记录 `excludedTopicUris` 和 `fetchedTopicCount`。

clean3 真实 100 任务中：118 次排除发生，唯一被排除的 topic 只有上述两个；0 个检索错误。

**边界**：这是评测侧的读取过滤，不等于清除了生产记忆。两个 topic 文件仍在生产目录；是否删除/归档需用户授权，本轮未动。

## 3. 标签来源

`eval/review-labels.mjs` 固定四级：

| 来源 | 含义 | 本数据集使用 |
|---|---|---|
| human_review | 本人逐条填写 | coverage 40 条（LYM 2026-11-30） |
| external_llm_review | 外部模型复核 | v2 的 20 条原复核（GPT 文本） |
| assistant_curated | 助手按锚定事实构造 | v2 的 40 条场景正例 |
| synthetic_control | 合成控制/硬负例 | v2 的 20 硬负例 + 20 未知控制 |

关键纠正：v2 的 `human-review-2026-11-28` 标签在 `review-labels.mjs` 中映射为 `external_llm_review`，不得计入 human_review；coverage 的 40 条是用户本人填写，标为 human_review，GPT 的 40 题文本另存为 external review，不计入门禁。

## 4. 冻结快照的哈希缺陷与修复

旧 `eval/snapshot-v2/manifest.json` 的 `factsSha256` / `tasksSha256` 是 `sha256(JSON.stringify(parsed array))`，不是文件字节哈希。实际文件哈希为：

- `facts.jsonl`: `f20d4487040aa67083c8f766452dc8be54b01e1255a35dff414b441e98922ccd`
- `tasks.jsonl`: `f3f31fa03a6c873fda2417f990c294381b7615c78bf73b5c8021023c51d769d4`

而 manifest 写的是 `ca11b2cd…` / `3ab4805…`（数组哈希）。这导致 `eval/frozen/hybrid-cases-all-100.json` 的 `tasksSha256` 与 manifest 看起来不一致。

修复：

- `eval/build-verified-dataset.mjs` 保留旧数组哈希，同时写 `factsFileSha256` / `tasksFileSha256`；
- 新增 `eval/freeze-snapshot.mjs`，对已有快照重算并校验计数，不改变旧字段；
- `eval/snapshot-v2/manifest.json` 已加入文件哈希与 `hashConvention`；
- `eval/build-hybrid-case-snapshot.mjs` 同时记录 `tasksFileSha256` 与 legacy `tasksSha256`；
- `test/unit/freeze-snapshot.test.mjs` 2 条：旧哈希不变 + 计数不一致拒绝。

## 5. 当前冻结身份

`eval/snapshot-v2/manifest.json`：

- tasks 100（41 正 / 59 负），facts 782；
- facts array sha `ca11b2cd…`，tasks array sha `3ab4805…`；
- facts file sha `f20d4487…`，tasks file sha `f3f31fa0…`；
- `frozenAt` 记录本次重冻结时间。

## 6. 仍然存在的评测风险

- v2 的 20 条 external_llm_review 不是人审；40 条 curated 场景是助手构造；20+20 是控制。100 条不能当独立盲测。
- 生产语料在并发增长，冻结快照只是 782 facts 的子集；Topic 语料变化不会自动反映到旧快照。
- clean3 的 14 注入与旧 18 注入不能全部归因于污染：绑定/owner 修复也改变了选择；报告分开陈述。
- 评测自生成 topic 仍存在；若用户授权，应归档到非检索目录并记录删除范围。
- 未做 Task Success、真实模型 A/B、跨项目盲测；release gate 仍 block。

## 7. 证据

- `eval/results/coverage-comparison-clean3.json`（0 errors，118 次排除）
- `eval/snapshot-v2/manifest.json`
- `eval/freeze-snapshot.mjs`
- `test/unit/freeze-snapshot.test.mjs`
- `docs/evaluation-report.md` §2.5/§2.24

## 8. 2026-12-03：task-performance-e7.md 与 KSC v2 交叉

- 真实 topics 下又发现一个评测自生成 topic：`topics/openviking/task-performance-e7.md`（12,789 B，mtime 2026-12-03 02:48），内容列出 held-out H1–H4 的期望值。
- KSC v2-only 的 E7 交叉（D-159）中，H1–H3 唯一注入的事实就来自该 topic；H4–H8 无注入。3/8 的成功因此是评测污染，不是权威配置事实召回。
- 修复：`eval/lib/corpus-filter.mjs` 的默认排除模式新增 `/task-performance-(?:e7|heldout)/` 与 `/(?:need|context|memory-gain|binding)-benchmark/`，新增 `test/unit/corpus-filter.test.mjs`（2 条）。该过滤器只影响评测 harness，不删除、不改写生产 topic。
- 限制：生产 topics 中的污染文件仍在；本仓库没有删除生产记忆的授权。隔离需要 Memory Ops/运维侧清理或迁出，不能由 Reflex 自行处理。
- 证据：`eval/results/task-performance-heldout-factapi-v2-20261203.json`（14,030 B，200f5ab6…92bfb）；D-159/D-160；evaluation §2.68/§2.69。