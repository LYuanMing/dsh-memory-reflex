# Evaluation Report

> 状态：完成 1 个合成选择集基线 + 1 个真实 OpenViking 快照选择集；A–F 对照、消融、人审标注与 Task Success 仍未执行。本文不把离线选择结果当作生产能力。
> 采集时间：2026-11-28（Asia/Shanghai）。

## 1. synthetic-frozen-v1（合成，已冻结）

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

唯一失败：T010（期望 F003，实际 abstain，原因 gap_not_covered）。F003 是 topics 事实行格式，问题只给实体 topics F001 与 recovery 句式，字面相关性不足 0.25，被必要性门的低相关分支拒绝。这是合成任务措辞导致的拒绝，不能据此判断真实用户提问；它暴露了“实体够、问句短”时 lexical relevance 的脆弱性。

## 2. real-snapshot-machine-labelled-v1（真实快照，机器标签）

固定文件：

| 文件 | SHA256 | 说明 |
|---|---|---|
| eval/snapshot/facts.jsonl | f20d4487040aa67083c8f766452dc8be54b01e1255a35dff414b441e98922ccd | 从真实 OpenViking scope 解析的 782 条事实 |
| eval/snapshot/tasks.jsonl | c5c730e20c47da6fba392a4d50d006bf3f421eaf022e97ce8fac14384220bd03 | 100 任务：80 正例 + 20 负例 |
| eval/snapshot/manifest.json | 44530eeed6a1d68aa01c7fd26480b9a694740467bfa11567a2fc56e494906a60 | 14 个 topic、docRevision、facts/tasks SHA256 |
| eval/results/selection-real-snapshot.json | 3c192965146047f991be1123f361052175b778b1780a8cae94a3a0c0de62d88c | 逐任务结果 |

- scope：`viking://user/admin/memories/topics/openviking/`。
- 采集：`eval/build-live-dataset.mjs` 用真实 `find + content/read` 枚举 14 个 topic，解析 782 条事实；每个正例只从**自身声明了 answersGap** 的事实中抽 80 条，问句模板只给实体与 gap；负例为 20 个不存在的 ZZZ-UNKNOWN 实体。
- 候选池：期望事实 + 20 条轮换真实干扰事实（avgCandidates=20.8），比合成集更接近检索返回。
- 运行：`EVAL_DATASET_DIR=eval/snapshot EVAL_RESULT_NAME=selection-real-snapshot EVAL_DISTRACTORS=20 node eval/run-selection.mjs`。

| 指标 | 值 |
|---|---|
| tasks | 100（80 positive / 20 negative） |
| 平均候选数 | 20.8 |
| decision accuracy | **0.91** |
| expected-fact accuracy | **0.84** |
| injection precision | **1.00** |
| abstain accuracy | **1.00** |
| injected tokens（估算） | 11,446 |
| 失败 | 16 |

失败结构：9 个正例 abstain（多为问句模板只含泛化实体，如“LLM 的取值或限制是什么？”，字面相关性不足 0.25 或 gap 声明不匹配）；7 个正例注入了正确 gap 的其他事实而非期望事实。20 个负例全部正确弃权，注入精确率 1.00。

**限制**：标签由脚本从事实自身实体/gap 生成，不是人审；问句模板不自然，且“同 gap 的其他事实”可能同样正确，expected-fact accuracy 会低估实际可用性。该结果只证明选择流水线在真实数据上仍能保持弃权与精确注入，不证明真实用户任务成功。

## 3. 未完成

| 项 | 状态 | 原因 |
|---|---|---|
| 人审标注 / must_not_inject / 弃权正例 | pending | 两套任务都是脚本标签，没有人工复核 |
| A–F 对照 | pending | B 臂需要把官方 0.5.42 装进隔离 profile；D 臂需要独立预算隔离 |
| 消融 F−T2/−R/−C/−S/−I/−W/−A | pending | 需要可重复的真实快照 + 人审任务 |
| Task Success / Steps / Wrong-path | pending | 离线选择器不执行宿主任务，无法测任务结果 |
| Shadow 质量评估 | pending | 只有单次真机 shadow 轨迹，无人审抽样 |
| 受控 Active | blocked | G01/G03/G07/G08/G10 仍 partial |

## 4. 指标定义

Task Success、Steps、Tokens、Wrong-path、Injection Precision、False Injection Rate、Abstain Correctness、On-time Recall Rate、Rent per Success、Need Precision/Recall 仍按 v3.1 §20；本报告的 decision accuracy 只对应选择决策，不等价 Task Success。

core/observability/metrics.mjs 与 tools/metrics.mjs 可从 decisions.jsonl / injection-ledger.jsonl / feedback.jsonl 计算：admissions、injection/abstain rate、OTR（默认 2 步窗口）、committed tokens、feedback positive rate、suspected unused。真机探针运行过一次：`needsAdmitted=2`、`preSteps=2`、`injectionDecisions=1`、`abstainRate=0.5`、`OTR=0.5`、`committedTokens=252`、`uniqueFacts=1`；样本仅 1 个会话，不能外推。

## 5. 判定

- 0.99 只证明合成集上的选择行为；0.91/0.84 只证明真实快照、机器标签下的选择行为，两者都不是 Task Success。
- 生产 active 仍阻塞；不得把任一数据集写进上线放行结论。
- 下一步：人审 100 任务 → A–F 对照 → 消融 → Shadow 人审 → 隔离环境受控 Active。
