# Evaluation Report

> 状态：**只完成 1 个合成选择集基线**；A–F 对照、真实检索快照、人审标注与消融仍未执行。本文不把合成结果当作生产能力。
> 采集时间：2026-11-28（Asia/Shanghai）。

## 1. 已完成：synthetic-frozen-v1 选择集

固定文件：

| 文件 | SHA256 | 说明 |
|---|---|---|
| eval/dataset/facts.jsonl | d7a70c06833b9d9834cd5e0eb59075ed2a70e9c403debdd196ed0aeb32fd7f8e | 20 条手工冻结事实，带 answersGap/evidence/entities |
| eval/dataset/tasks.jsonl | fca60cc5441235a27de5c07fec07708ce798a54b3072c79187a485047dbf793f | 100 任务：80 正例 + 20 负例 |
| eval/results/selection-baseline.json | f70d142a2d2337c7bc4e03d4306f4d1c3635331d5a257a23d4bcec42ad091bf9 | 逐任务结果 |

数据构造：eval/build-dataset.mjs。每个正例问题只给实体和问句（不复制事实原文），候选池为期望事实加 5 条轮换干扰项；负例无可覆盖候选。运行：npm run eval。

| 指标 | 值 |
|---|---|
| tasks | 100（80 positive / 20 negative） |
| 平均候选数 | 5.8 |
| decision accuracy | **0.99** |
| expected-fact accuracy | **0.99** |
| injection precision | **1.00** |
| abstain accuracy | **1.00** |
| injected tokens（估算） | 3,926 |
| 失败 | 1 |

唯一失败：T010（期望 F003，实际 abstain，原因 gap_not_covered）。F003 是 topics 事实行格式，问题只给实体 topics F001 与 recovery 句式，字面相关性不足 0.25，被必要性门的低相关分支拒绝。这是**合成任务措辞**导致的拒绝，不能据此判断真实用户提问；但它暴露了“实体够、问句短”时 lexical relevance 的脆弱性。

## 2. 未完成

| 项 | 状态 | 原因 |
|---|---|---|
| 真实记忆快照（scope + docRevision + SHA256 清单） | pending | 只冻结了 20 条手工事实，不是 OpenViking 生产快照 |
| 人审标注 / must_not_inject / 弃权正例 | pending | 任务由脚本生成，标签是构造标签 |
| A–F 对照 | pending | B 臂需要把官方 0.5.42 装进隔离 profile；D 臂需要独立预算隔离 |
| 消融 F−T2/−R/−C/−S/−I/−W/−A | pending | 需要可重复的 100 任务真实快照 |
| Shadow 质量评估 | pending | 只有单次真机 shadow 轨迹，无人审抽样 |
| 受控 Active | blocked | G01/G03/G07/G08/G10 仍 partial |

## 3. 指标定义

Task Success、Steps、Tokens、Wrong-path、Injection Precision、False Injection Rate、Abstain Correctness、On-time Recall Rate、Rent per Success、Need Precision/Recall 仍按 v3.1 §20；本报告的 decision accuracy 只对应选择决策，不等价 Task Success。

core/observability/metrics.mjs 与 tools/metrics.mjs 可从 decisions.jsonl / injection-ledger.jsonl / feedback.jsonl 计算：admissions、injection/abstain rate、OTR（默认 2 步窗口）、committed tokens、feedback positive rate、suspected unused。真机探针运行过一次：`needsAdmitted=2`、`preSteps=2`、`injectionDecisions=1`、`abstainRate=0.5`、`OTR=0.5`、`committedTokens=252`、`uniqueFacts=1`；样本仅 1 个会话，不能外推。

## 4. 判定

- 本文的 99% 只证明**选择流水线在合成固定快照上按预期工作**，不证明真实检索、任务成功或生产安全。
- 生产 active 仍阻塞；不得把 synthetic-frozen-v1 写进上线放行结论。
- 下一步：固定真实快照 → 人审 100 任务 → 安装官方插件跑 B 臂 → 先 20 条校准再全量。
