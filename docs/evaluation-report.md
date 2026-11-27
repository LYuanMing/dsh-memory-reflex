# Evaluation Report

> 状态：完成 1 个合成选择集基线 + 1 个真实 OpenViking 快照选择集 + A–F 离线对照 + 两个机制消融 + 一轮离线策略校准；人审标注、Task Success、Shadow 质量评估仍未执行。本文不把离线选择结果当作生产能力。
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

## 3. A–F 离线对照

脚本：`eval/compare-arms.mjs`；结果：`eval/results/arms-real-snapshot.json` / `.md`。使用同一 100 任务快照、每个任务同一组 20 条真实干扰候选。

| 臂 | 定义 | decision | expected-fact | fact precision | fact recall | injection rate | abstain | facts | tokens |
|---|---|---|---|---|---|---|---|---|---|
| A_none | 无记忆，始终弃权 | 0.20 | 0.20 | – | 0 | 0 | 1.00 | 0 | 0 |
| B_native_top1 | 原生召回近似：字面 top1，无 gap 门 | 0.84 | 0.66 | 0.6795 | 0.6625 | 0.78 | 0.65 | 78 | 10,989 |
| C_native_top3 | 原生召回近似：字面 top3 | 0.84 | 0.78 | 0.3736 | 0.8125 | 0.78 | 0.65 | 174 | 24,543 |
| D_indiscriminate | 每任务注入全部候选，无预算 | 0.80 | 0.80 | 0.0385 | 1.00 | 1.00 | 0 | 2,080 | 202,534 |
| E_reflex | 完整八步选择 | **0.91** | **0.84** | **0.9014** | 0.80 | 0.71 | **1.00** | 71 | **9,874** |
| F_reflex_no_gap | 去掉 K=0 门，Reflex 弃权时取字面 top1 | 0.84 | 0.77 | 0.8205 | 0.80 | 0.78 | 0.65 | 78 | 11,164 |

解释：

- E 比 B/C 少注入（71 vs 78/174 条）、少花 token（9,874 vs 10,989/24,543），同时 decision 与 expected-fact 更高；代价是 fact recall 低于 C（0.80 vs 0.8125）。
- B/C 的 abstain 只有 0.65：20 个负例里有 7 个被字面 top1/top3 强行注入。E 的 abstain 1.00。
- D 覆盖全部期望事实（recall 1.00），但 precision 0.0385、202,534 tokens，是“检索积极、注入不克制”的对照下界。
- F 证明 K=0 门不是装饰：去掉后 decision 从 0.91 降到 0.84，abstain 从 1.00 降到 0.65，token 增加 13%。

**限制**：B/C 是字面 top-k 的近似，不是官方 0.5.42 插件的真机行为；D 没有真实预算隔离；所有臂都不执行宿主任务。因此这些数字只支持“选择器相对基线更克制且更准”，不支持 Task Success 或上线放行。

## 4. 机制消融（诊断用，非生产配置）

在 E 基础上单改一个机制；同一数据与候选池。

| 变体 | 改动 | decision | expected-fact | fact precision | facts | tokens | 结论 |
|---|---|---|---|---|---|---|---|
| E_reflex | 完整 | 0.91 | 0.84 | 0.9014 | 71 | 9,874 | 基线 |
| G_seed4 | `select.seedCap=4`，放宽“每需求 1 条种子” | 0.89 | **0.89** | 0.7188 | 96 | 13,760 | 多注入能补 expected-fact（+0.05），但 precision −0.18、token +39%；最小种子是精度/成本的主要来源 |
| H_no_rent | `select.lambdaToken=0`，不计永久租金 | 0.91 | 0.84 | 0.9014 | 71 | 9,874 | 本数据集每个任务只有 1 个 need 且预算不紧，租金项不改变结果；不能据此说租金无效，只说明此快照缺少组间竞争 |

`seedCap` 是仅在配置层暴露的诊断旋钮（默认 1，范围 1–8），不是生产调参入口；G_seed4 的精度下降说明“多召回”不等于“更必要”。

## 5. 离线策略校准（policy-v1）

- 脚本：`eval/calibrate-policy.mjs`；按任务 ID 稳定切成 train 60 / validation 20 / test 20。
- 只在前 4 个价值权重与 `maxTokensPerInjection` 上搜索；`seedCap` 固定为 1，因为它是内部诊断旋钮、不在 policy 可应用字段内。网格 486 组。
- 目标函数是代理值：`decisionAcc + expectedFactAcc − 0.5×误注入率 − 0.00002×平均 tokens`；不是 Task Success，也不是人审净效用。
- 只按 validation 选型，test 只报一次；不更新生产策略、不做在线 bandit。

| split | tasks | decision | expected-fact | precision | abstain | false injections | tokens |
|---|---|---|---|---|---|---|---|
| train | 60 | 0.8667 | 0.85 | 1.00 | 1.00 | 0 | 8,953 |
| validation | 20 | **0.95** | 0.80 | 1.00 | 1.00 | 0 | 2,180 |
| test | 20 | **1.00** | 0.90 | 1.00 | 1.00 | 0 | 2,538 |

产出：`eval/policy-v1.json`（SHA256 ec63e823…）、`eval/results/policy-calibration.json`、`.md`。选定权重 `blocking 0.3333 / evidence 0.2667 / uniqueness 0.1333 / gap 0.2667`，`maxTokensPerInjection=400`。

限制：test 只有 20 个机器标签任务，1.00 不能外推；`maxTokensPerInjection=400` 只在这个快照上更省 token，不代表真实会话更优；仍需人审与多轮任务验证后才可替换默认 600。

## 6. 未完成

| 项 | 状态 | 原因 |
|---|---|---|
| 人审标注 / must_not_inject / 弃权正例 | pending | 两套任务都是脚本标签，没有人工复核 |
| A–F 真机对照 | partial | B/C 仍是字面近似；G03 已有官方 0.5.42 契约测试，但未跑官方插件整套 native baseline |
| 消融 F−T2/−R/−C/−S/−I/−W/−A | partial | 已完成 no-gap、seedCap、rent 三项；T2 默认关闭，dependency/conflict 在该快照无触发样本，working-memory/applicability 需多轮会话 |
| Task Success / Steps / Wrong-path | pending | 离线选择器不执行宿主任务，无法测任务结果 |
| Shadow 质量评估 | pending | 只有单次真机 shadow 轨迹，无人审抽样 |
| 受控 Active | probe-only | G01–G10 均有通过证据；真机 active 仅在隔离 scope + mock LLM 下运行，生产 active 仍需发布检查 |

## 7. 指标定义

Task Success、Steps、Tokens、Wrong-path、Injection Precision、False Injection Rate、Abstain Correctness、On-time Recall Rate、Rent per Success、Need Precision/Recall 仍按 v3.1 §20；本报告的 decision accuracy 只对应选择决策，不等价 Task Success。fact precision/recall 是“注入事实相对机器标签期望事实”的比例，仅用于臂间相对比较。

core/observability/metrics.mjs 与 tools/metrics.mjs 可从 decisions.jsonl / injection-ledger.jsonl / feedback.jsonl 计算：admissions、injection/abstain rate、OTR（默认 2 步窗口）、committed tokens、feedback positive rate、suspected unused。真机探针运行过一次：`needsAdmitted=2`、`preSteps=2`、`injectionDecisions=1`、`abstainRate=0.5`、`OTR=0.5`、`committedTokens=252`、`uniqueFacts=1`；样本仅 1 个会话，不能外推。

## 8. 判定

- 0.99 只证明合成集上的选择行为；0.91/0.84 只证明真实快照、机器标签下的选择行为；A–F 只证明相对离线基线的克制与精度，均不是 Task Success。
- 生产 active 仍需发布检查；不得把任一数据集写进上线放行结论。
- 下一步：人审 100 任务 → 官方插件整套 native baseline → 多轮会话消融 → Shadow 人审 → 生产发布检查。
