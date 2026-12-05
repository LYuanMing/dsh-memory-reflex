# 人工复核交接（2026-11-28）

> 状态（2026-12-04 晚）：gate20 的 20 条门禁样本已由 LYM 以 `human_review` 完成（20/20、missing 0、wrong-injection 0），human-review 门禁转 pass；coverage 三模式复核已 35/30 通过。100 条 v2 全量已有 LYM 在 ChatGPT 预填基础上逐条确认并作为最终判断，保存为 `answers.human.v2.ai-assisted.json`（`reviewMode=ai_assisted_confirmation`、`assistance=ai_prefill`、`independent=false`），**不是独立盲审**；独立 100 条仍为 0。模型复核不能替代人工；`external_llm_review` 不计入门禁。

## 1. 当前事实

| 项 | 值 |
|---|---|
| 数据集 | verified-anchored-v2，100 条（41 正 / 59 负） |
| 已复核 | gate20 20 条 `human_review`（LYM，2026-12-04）；100 条 `human_review` 但为 AI 辅助确认（LYM，2026-12-04，`independent=false`）；旧 20 条为 `external_llm_review`（不计门禁） |
| 待复核 | 独立盲审 100 条仍为 0；gate20 只覆盖固定 20 条，AI 辅助确认不能替代独立盲审 |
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

## 2.1 发布门禁 20 条快速路径

门禁要求的是 ≥20 条有效人工复核，不要求先把 100 条全部填完。为免把“20 条门禁样本”和“100 条全量研究复核”混在一起，单独生成一个固定分层样本：

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/build-gate-review.mjs
```

它从当前 `eval/results/selection-v2-stepguard-20261204.json` 的 100 条结果中，按 10 注入 / 10 弃权确定性地抽 20 条，写 `eval/review/gate20-sample.json`、`gate20-form.html`、`gate20-template.json`。LYM 已完成并保存为 `eval/review/answers.gate20.human.json`（`human_review`，SHA256 `9b644b73…3a6c0e`）；复跑时填 `gate20-form.html`，下载答案并把 reviewer 改成真实姓名，再计分：

```powershell
node eval/score-review.mjs eval/review/answers.gate20.human.json eval/review/gate20-sample.json
```

输出 `eval/results/review-answers.gate20.human.json`：当前 reviewed=20、missing=0、malformed=0、wrongInjectionRate=0、agreement=1.0，已满足 human-review 门禁。它**不是** 100 条全量复核，不替代 §2 的剩余样本；换结果集或换代码后必须重跑 builder，旧答案不能悄悄复用。GPT 对照见 `eval/results/gate20-human-vs-gpt.md`（R-042/R-058 仍判应弃权，不能把人工 0% 当成独立验证）。

## 2.2 100 条 AI 辅助确认（2026-12-04，非独立）

LYM 收到 ChatGPT 预填的 100 条答案后逐条确认，并明确“这就是我的最终判断，我对此没有异议”。因此这 100 条按 LYM 的最终判断记为 `human_review`，但必须同时保留“AI 预填”来源，**不得表述为独立人工复核或独立盲审**。

| 项 | 值 |
|---|---|
| 正式答案 | `eval/review/answers.human.v2.ai-assisted.json`（56,511 B，100 answers） |
| 原始 final | `eval/review/answers.review.raw.json`（55,854 B） |
| ChatGPT 预填 | `eval/review/answers.review.draft.json`（50,791 B，`external_llm_review`） |
| 复核方式 | `reviewMode=ai_assisted_confirmation`；`assistance=ai_prefill`；`independent=false`；`assistedBy=ChatGPT` |
| 计分输出 | `eval/results/review-answers.human.v2.ai-assisted.json` / `.md` |

计分：

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/score-review.mjs eval/review/answers.human.v2.ai-assisted.json
```

当前结果：reviewed=100、missing=0、malformed=0、invalidSamples=0；questionValidity 0.6907、utility 0.9892、agreement 0.9485、injected factCorrect 0.973、necessary 0.975、dependencyComplete 0.7778、wrongInjection 0.122、abstainCorrect 1、alreadyKnownRate=null（41 inject / 59 abstain）。这些是离线抽样复核，不是 Task Success，也不是独立质量证明。

关键边界：

- final 与 draft 的 100 个答案值完全相同（valueDiffs=0），只有 `labelSource`、`reviewer`、`reviewedAt` 和 note 被改；final 的每条 note 都追加“AI 辅助预填；本人确认，非独立盲审”。
- 因此它是“人确认的 AI 预填答案”，不是“人独立作答”。`review-score.mjs` 现在会把 `reviewMode/assistance/independent/reviewProvenance` 带进计分输出，并在 `independent=false` 时打印警告。
- 若要做真正的独立 100 条复核：使用 `eval/review/form-v2.html`（或 `form-v2-remaining.html` 的 80 条空白题），不要给复核者看 ChatGPT 预填答案；答案另存为 `eval/review/answers.human.json`，再按 §3 计分。当前该路径仍为空。
- 这份 AI 辅助确认不改变 release-check：human-review 门禁仍由 gate20 20/20 通过；独立 100 条仍为 0；生产 Active/Tier2 继续 blocked。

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

`eval/review/coverage-comparison.json` 当前是 **`reviewed`**：LYM 于 2026-12-04 复核 23 条 delta，与既有 12 条有效答案合并为 **35/30**，0 分歧，`rawSha256`/`corpusDigest` 均匹配。历史：2026-11-30 的 39/40 只对应旧 raw（D-097）；D-208 逐行绑定后 12 条有效、14 条 stale、14 条无有效答案，28 条 delta 已由 LYM 全部处理（去掉 5 条 REV-* 后为 23 条答案）。这些答案不能替代独立 100 条 human-review；GPT 的 external_llm_review 不计入。复核包由 `node eval/build-coverage-review.mjs` 生成：固定 40 条（当前快照 14 inject + 26 abstain；本轮 delta 为 10 inject），优先包含 8 条重点弃权 V2-P022/P025/P029/P037/P040/P045/P052/P057，以及专项 P030/P031/P035/P047/P036。

每条样本必须按页面展示的证据独立判断：

- 原始任务、实体、need/gap、认知上下文、已知知识；
- inferred 与 strict 的决策、原因、gate 覆盖/拒绝统计与组；
- 实际选中事实的完整正文、来源、证据等级、条件/例外、revision/docRevision、生命周期（未记录时明确 unknown）；
- 8 条候选预览（选中事实置顶；完整候选池在 raw 审计 JSON，不展开到页面）；
- 注入/弃权原因与 Tier2「未参与对照」标记。

**2026-12-04 补充**：`coverage-comparison-raw.json` 已绑定 `rawSha256` 与知识快照 `corpusDigest`（`sourceUri + revision` 的 sha1）。生产 topics 不是冻结快照：11-30 的 raw 是 14 次注入，12-04 重跑同一 100 题是 10 次注入；旧 40 条人审包不能直接用于新 raw。复核前必须重新生成 raw 与 sample，并让 reviewer 对同一 `corpusDigest` 作答；`score-coverage-review` 在 digest 不一致时会写 `stale-review`/`pending-review`。分歧门槛已改为 `min(10, disagreements)`。

表单维度：问题有效性、上下文充分性、决策适当性、事实正确性（inject）、事实必要性（inject）、事实充分性（inject）、**检索遗漏**、**选择遗漏**（两个独立入口）、时效性（仅 P036）、模式比较（仅分歧）、置信度。允许 `uncertain`；样本无效必须勾 `invalid_sample` 并写原因。外部模型复核默认 `external_llm_review`，不得改成 `human_review`。

门禁要求：

- `status: "reviewed"`；
- `labelSource: "human_review"`；
- `reviewer` 不是模型；
- `samples >= 30`；
- 有分歧时 `disagreementsReviewed >= 10`，无分歧时 `samplesReviewed >= 30`；
- 缺任一必填维度、invalid 样本无原因、或外部模型复核 → 仍 `pending-review`。

操作步骤：

1. 浏览器打开 `eval/review/coverage-delta-form.html`（28 条未绑定/已变更样本；每条带 `rowDigest`）。2026-12-04 已完成 23 条（5 条 REV-* 不计）；如需复跑，按当前 `rowDigest` 重新生成，不要按模型结论挑选，`invalid_sample` 必须写原因。
2. 逐条填写上述维度；候选预览已含实际选中事实（选中置顶）。需要完整池时查 `eval/results/coverage-comparison-raw.json`。
3. 底部下载 `answers.coverage.delta.json`；把 `reviewer` 改成真实姓名/`human:<alias>`，人工复核才选 `human_review`。
4. 合并并计分：

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/merge-coverage-answers.mjs eval/review/coverage-answers.human.v2.json eval/review/answers.coverage.delta.json eval/review/coverage-answers.merged.json
node eval/score-coverage-review.mjs eval/review/coverage-answers.merged.json
```

输出 `eval/review/coverage-comparison.json`（gate 输入）与 `eval/results/coverage-review-score.json`。当前 `samplesReviewed=35`、`status=reviewed`（D-208 只承认逐行 `rowDigest` 匹配的答案）；10 条注入中 5 条适当。D-097 的 reviewed 结果对应旧 raw，D-099/D-202 只绑定 corpus/raw，D-208 才绑定到行，均不得直接复用。

### 4.1 逐行摘要与回填

旧答案没有 `rowDigest`。先回填：

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/backfill-coverage-digests.mjs `
  --prior eval/review/coverage-sample-20261130.json `
  --current eval/review/coverage-sample.json `
  --answers eval/review/coverage-answers.human.json `
  --out eval/review/coverage-answers.human.v2.json
node eval/score-coverage-review.mjs eval/review/coverage-answers.human.v2.json
```

只对旧/当前行摘要完全一致的答案写入 digest；改变或缺失的行不写。当前 40 行口径为 12 条旧有效 + 23 条 delta = 35 条；5 条 REV-* 未纳入。合并脚本只替换 delta 中出现的样本，其余答案逐字保留；`score-coverage-review` 会拒绝错误/过期的 `rawSha256` 和不匹配的 `rowDigest`。若某条被勾为 `invalid_sample`，必须写原因，不能为了凑 30 条把它标无效。

真实桌面 shadow 的分歧样本仍可用 `node tools/coverage-shadow.mjs D:/OpenVikingData/_work/reflex-shadow-window/audit eval/review/coverage-shadow.json` 聚合；当前窗口内为 0 分歧（tier2 仍未接端点）。

## 5. 不要做的事

- 不要把 `external_llm_review` 改名为 `human_review`；门禁会检查 reviewer 里的 `assistant|self|external-llm|model` 字样，且这属于伪造标签。
- 不要为了过 coverage 门禁把 `coverageMode` 改成 strict；m09221 明确按质量而非模式名裁决。
- 不要手工改 `shadow-window.json` 的时间戳；它只从日志的 `ts` 计算。
