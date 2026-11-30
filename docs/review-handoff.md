# 人工复核交接（2026-11-28）

> 目标：把 `human_review` 从 0 条补到 ≥20 条，并给出 coverage 三模式的分歧复核。模型复核不能替代人工；`external_llm_review` 不计入门禁。

## 1. 当前事实

| 项 | 值 |
|---|---|
| 数据集 | verified-anchored-v2，100 条（41 正 / 59 负） |
| 已复核 | 20 条，标签 `external_llm_review`（不是人审） |
| 待复核 | 80 条 |
| 复核维度 | questionValid / factCorrect / factNecessary / alreadyKnown / dependencyComplete / decisionUtility / shouldAbstain / confidence（可选 uncertain、invalid_sample） |
| 隐藏内容 | 表单不显示机器期望的 `expectedDecision`/`expectedFacts`，避免锚定 |
| 观察窗 | 官方门禁窗口从 2026-11-29T11:12:08Z（codeVersion 4ecc01b）重新累计；更早窗口属于不同代码版本，不计入 14 天 |

## 2. 填表

1. 用浏览器打开 `eval/review/form-v2-remaining.html`（80 条）；需要看全部 100 条时用 `form-v2.html`。
2. 每条按 8 个维度选择 `yes` / `no` / `uncertain` / `not_applicable`；样本本身有问题就勾 `invalid_sample`。
3. 页面底部“下载 answers.human.json”，把文件保存到：

```text
D:/OpenVikingData/dsh-memory-reflex/eval/review/answers.human.json
```

4. 把 `reviewer` 改成你的名字或 `human:<alias>`，不要保留 `assistant`/`self`/`external-llm` 之类会被门禁拒绝的字符串。

## 3. 计分与门禁

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/score-review.mjs eval/review/answers.human.json

# 生成桌面 shadow 的观察窗（14 天从首次真实决策算起）
node tools/shadow-window.mjs D:/OpenVikingData/_work/reflex-shadow-window/audit --out eval/review/shadow-window.json

node tools/release-check.mjs
```

计分输出写到 `eval/results/review-answers.human.json`，`labelSource` 必须是 `human_review`。

## 4. Coverage 复核

`eval/review/coverage-comparison.json` 目前是 `reviewed`：LYM 于 2026-11-30 提交 39/40 完整答案（27 yes / 12 uncertain / 0 no，0 分歧，1 条 V2-P030 缺 factCorrect），来源是 `eval/compare-coverage.mjs` 的 100 条真实检索对照（2026-11-29 快照：inferred 与 strict 各注入 15 次、0 分歧）。这是覆盖判定的完整性门禁，不是质量证明；GPT 的 external_llm_review 不计入。复核包由 `node eval/build-coverage-review.mjs` 生成：固定 40 条（15 inject + 25 abstain），优先包含 8 条重点弃权 V2-P022/P025/P029/P037/P040/P045/P052/P057，以及专项 P030/P031/P035/P047/P036。

每条样本必须按页面展示的证据独立判断：

- 原始任务、实体、need/gap、认知上下文、已知知识；
- inferred 与 strict 的决策、原因、gate 覆盖/拒绝统计与组；
- 实际选中事实的完整正文、来源、证据等级、条件/例外、revision/docRevision、生命周期（未记录时明确 unknown）；
- 8 条候选预览（选中事实置顶；完整候选池在 raw 审计 JSON，不展开到页面）；
- 注入/弃权原因与 Tier2「未参与对照」标记。

表单维度：问题有效性、上下文充分性、决策适当性、事实正确性（inject）、事实必要性（inject）、事实充分性（inject）、**检索遗漏**、**选择遗漏**（两个独立入口）、时效性（仅 P036）、模式比较（仅分歧）、置信度。允许 `uncertain`；样本无效必须勾 `invalid_sample` 并写原因。外部模型复核默认 `external_llm_review`，不得改成 `human_review`。

门禁要求：

- `status: "reviewed"`；
- `labelSource: "human_review"`；
- `reviewer` 不是模型；
- `samples >= 30`；
- 有分歧时 `disagreementsReviewed >= 10`，无分歧时 `samplesReviewed >= 30`；
- 缺任一必填维度、invalid 样本无原因、或外部模型复核 → 仍 `pending-review`。

操作步骤：

1. 浏览器打开 `eval/review/coverage-form.html`（40 条，隐藏机器期望；11.4 MB，先等页面渲染完）。
2. 逐条填写上述维度；候选预览已含实际选中事实（选中置顶）。需要完整池时查 `eval/results/coverage-comparison-raw.json`。
3. 底部下载 `answers.coverage.json`，保存到 `eval/review/coverage-answers.human.json`；把 `reviewer` 改成真实姓名/`human:<alias>`，人工复核才选 `human_review`。
4. 计分：

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/score-coverage-review.mjs eval/review/coverage-answers.human.json
```

输出 `eval/review/coverage-comparison.json`（gate 输入）与 `eval/results/coverage-review-score.json`。当前结果：`reviewed`、`samplesReviewed=39`、`decisionAppropriate` yes 27 / uncertain 12 / no 0；D-097。

真实桌面 shadow 的分歧样本仍可用 `node tools/coverage-shadow.mjs D:/OpenVikingData/_work/reflex-shadow-window/audit eval/review/coverage-shadow.json` 聚合；当前窗口内为 0 分歧（tier2 仍未接端点）。

## 5. 不要做的事

- 不要把 `external_llm_review` 改名为 `human_review`；门禁会检查 reviewer 里的 `assistant|self|external-llm|model` 字样，且这属于伪造标签。
- 不要为了过 coverage 门禁把 `coverageMode` 改成 strict；m09221 明确按质量而非模式名裁决。
- 不要手工改 `shadow-window.json` 的时间戳；它只从日志的 `ts` 计算。
