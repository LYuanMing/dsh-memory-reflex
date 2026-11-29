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

`eval/review/coverage-comparison.json` 目前是 `pending-review`，来源是 `eval/compare-coverage.mjs` 的 100 条真实检索对照（2026-11-29 快照：inferred 与 strict 各注入 15 次、0 分歧）。复核包已由 `node eval/build-coverage-review.mjs` 生成：40 条样本（15 inject + 25 abstain，覆盖全部分歧）。门禁要求：

- `status: "reviewed"`；
- `labelSource: "human_review"`；
- `reviewer` 不是模型；
- `samples >= 30`；
- 有分歧时 `disagreementsReviewed >= 10`，无分歧时 `samplesReviewed >= 30`。

操作步骤：

1. 浏览器打开 `eval/review/coverage-form.html`（40 条，隐藏机器期望）。
2. 每条填 `decisionAppropriate`、`confidence`；inject 样本再填 `factsNecessary`、`factsSufficient`；分歧样本填 `modeChoice`；样本本身无效时勾 `invalid_sample`（仍计入 invalidSamples，不计入 reviewed）。
3. 底部下载 `answers.coverage.json`，保存到 `eval/review/answers.coverage.json`，把 `reviewer` 改成真实姓名/`human:<alias>`，`labelSource` 保持 `human_review`。
4. 计分：

```powershell
node eval/score-coverage-review.mjs eval/review/answers.coverage.json
```

输出 `eval/review/coverage-comparison.json`（gate 输入）与 `eval/results/coverage-review-score.json`。

真实桌面 shadow 的分歧样本仍可用 `node tools/coverage-shadow.mjs D:/OpenVikingData/_work/reflex-shadow-window/audit eval/review/coverage-shadow.json` 聚合；当前窗口内为 0 分歧（tier2 仍未接端点），所以本题用 100 条真实检索对照的 40 条样本。

## 5. 不要做的事

- 不要把 `external_llm_review` 改名为 `human_review`；门禁会检查 reviewer 里的 `assistant|self|external-llm|model` 字样，且这属于伪造标签。
- 不要为了过 coverage 门禁把 `coverageMode` 改成 strict；m09221 明确按质量而非模式名裁决。
- 不要手工改 `shadow-window.json` 的时间戳；它只从日志的 `ts` 计算。
