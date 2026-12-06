# Evaluation Report

> 状态：完成 1 个合成选择集基线 + 1 个真实 OpenViking 快照选择集 + 1 个 20 条外部模型复核集（external_llm_review，非人审） + 1 个 100 条 verified-anchored-v2 选择集 + 5 个真实运行时轨迹 pilot + A–F 离线对照 + 两个机制消融 + 一轮离线策略校准 + 20 条 assistant 自审 + strict 覆盖诊断 + 1 个真实检索端到端对照（top3/5/8/14）+ 1 个真实检索候选池上的 A–F/G/H 对照 + 1 个 m11422 修复前后的同条件 24 会话回放 + 1 个 Recall 核心复核（F064/R13/五层召回）+ 1 组同 24 会话机制消融。Task Success 与独立盲审轨迹仍未执行（gate20 20/20 与 100 条 AI 辅助确认见 §2.112/§2.113）；pilot 只记录运行时观察，不是 gold；v2 的 1.00 是 oracle 候选池分数；回放是 current-memory counterfactual。本文不把离线选择结果当作生产能力。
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

### 2.1 问句有效性缺陷（2026-11-28 抽查）

机器问句模板不保证问句可被该事实回答。抽查到的反例：

| 任务 | 机器问句 | 机器期望事实正文 | 问题 |
|---|---|---|---|
| R001 | Agent 的操作步骤是什么？ | 用户指出缺口：现有 Agent 能存储与检索知识，但缺少执行任务过程中主动唤醒相关知识的机制 | 正文没有操作步骤 |
| R003 | 在什么条件下 Entity 成立？ | 用户建议第一版实现六种记忆刺激：Entity、Error、Repetition、Transition、Conflict、Recovery | 正文列举六种刺激，不是“Entity 成立条件” |
| R004 | Tier 的取值或限制是什么？ | 用户建议三级触发机制：Tier 0 规则检测、Tier 1 Embedding、Tier 2 LLM | 正文描述三级机制，不是“Tier 的取值/限制” |

因此 0.91（inferred）与 0.52（strict）都只是“与机器标签的一致率”，不是语义正确率；两者都不能作为 active 放行依据。要得到语义指标，必须换成人审问句或可回答性过滤后的数据集（见 §6、§7）。

### 2.2 真实运行时轨迹 pilot（2026-11-28）

固定文件：

| 文件 | SHA256 | 说明 |
|---|---|---|
| eval/traces/real-runtime-20261128.json | 485c6ef977cf3ddcffca5f89ff9291805e71161bad05d86dc618e4af8fd3870b | 5 个真实 headless 会话的输入、候选、已知事实与观察结果 |
| eval/snapshot-traces/facts.jsonl | f20d4487040aa67083c8f766452dc8be54b01e1255a35dff414b441e98922ccd | 复用 782 条真实快照事实 |
| eval/snapshot-traces/tasks.jsonl | 14f1b61839987dbc84d9cd93256f1a20dd0b38df44d5cbeab4f2d12278c309fb | 5 个轨迹任务 |
| eval/snapshot-traces/manifest.json | 85001173e2bafa42719604efa335fb1d5342358a431bbde21ad29c1bc0664777 | 来源、会话数、realToolTraces=1 |
| eval/results/selection-real-traces.json | 99ec2c412ce12c3bfd7d8d851c59e94ae77c5977ce2f4aa7e49251b64cf36704 | 当前选择与观察的逐任务比较 |

- **TRACE-001**：`session-67e93a15-d7be-47e1-9a82-d50a67ad4c90`，真实 active 会话，问句“必须按 topics 记忆类型职责边界处理，具体是什么？”。运行时观察为注入 `Fb201c2d390`，252 tokens，`user/message` seq=12；来源 `docs/evidence/active-decisions.jsonl`。
- **TRACE-002**：`session-03d41261-79ed-45e4-ba59-bf99c9b21fbd`，真实 `pwsh` 工具执行，问句“用 pwsh 执行 echo probe-ok”。该会话使用 G01 探针插件而不是 Reflex，因此没有 Reflex 决策；把它作为检索负控制，并在任务中明确标注，不能算真实插件的 abstain 记录。
- **TRACE-003**：`session-09d23ed9-a62c-4b07-859c-96f97da4e61d`，真实 active 会话，问句“recall 的 topK 应设为多少？”，需求为 knowledge/parameter。第 1 步无候选（`no_candidates`），第 2、3 步在 64 个候选上弃权（`gap_not_covered`），无注入；来源 `docs/evidence/active-abstain-decisions.jsonl`。审计日志只记录候选数、没有记录候选 fact id，所以离线比较只能复现决策形状，不能复现 64 条候选池。
- **TRACE-004**：`session-e3e99efe-596b-4515-9b2c-139597b9f411`，同问句的真实 active 复跑；审计日志已扩展记录候选 id，携带完整 64 条候选池。离线比较以同一候选池弃权（`gap_not_covered`），与记录一致；来源 `docs/evidence/active-abstain-candidates-decisions.jsonl`。
- **TRACE-005**：`session-76e2092c-3e82-4323-a6ab-c3d1895742c6`，真实 active 会话，问句“captureToolMaxChars 默认值和上限是多少？”，knowledge/parameter；57 个候选，选中 `F54971e3e0d`，真实注入 228 tokens，`user/message` seq=23；来源 `docs/evidence/active-injection-candidates-decisions.jsonl`。离线在同一候选池上选中同一事实，decision/fact 均与记录一致。
- 当前选择器对 TRACE-001 弃权（`gap_not_covered`），对 TRACE-002、003、004 弃权，对 TRACE-005 注入同一事实。**decision agreement 0.8、fact agreement 0.8**；TRACE-003 的离线原因 `no_candidates` 与记录的 `gap_not_covered` 不同，差异来自候选 id 未记录；TRACE-004 连原因与候选数都一致，TRACE-005 连事实与候选数都一致。

解释：TRACE-001 是 grounding 收紧后的行为漂移——旧 active 记录发生在 `assessGrounding` 之前，当前同一问句无法通过实体/同子句 gap 硬门；这是“当前系统比旧记录更克制”的证据，不是对旧观察的正确性判决。TRACE-003/004 是当前版本的真实弃权；004 证明该弃权不是离线简化造成的。由于观察结果不是独立 gold，这些数字只能说明与运行时记录的漂移，不能称为 accuracy，也不能替代人审。

限制：只有 5 个任务、1 条真实工具轨迹；`knownFactIds` 为空、`nextDecision` 来自会话上下文，acceptable fact 集合尚未人工标注；TRACE-003 候选 id 缺失；没有执行 Task Success。

### 2.3 真实检索 + 选择端到端（2026-11-28）

v2 的 1.00 是"期望事实已经在候选池"的选择结果，没有测试检索能否把期望事实取回来。为补这一层，新增 `eval/run-retrieval-eval.mjs`：对 v2 的 100 条问题逐条调用真实 OpenViking 0.5.3 `POST /api/v1/search/find`，`target_uri` 限定 `viking://user/admin/memories/topics/openviking/`，`read_content:true`；候选池只来自返回 topic 正文解析出的 F 行，**不把 expected fact 回填候选池**；查询使用生产 `buildQuery(need)`；选择器与生产配置一致。

```bash
$env:OPENVIKING_API_KEY=(Get-Content $HOME/.openviking/ovcli.conf | ConvertFrom-Json).api_key
$env:EVAL_MAX_TOPICS=5; node eval/run-retrieval-eval.mjs
```

| topics limit | retrieval recall | decision | expected-fact | precision | abstain | avg candidates | tokens |
|---|---|---|---|---|---|---|---|
| 3（旧默认） | 0.3171 | 0.73 | 0.67 | 1.00 | 1.00 | 252.01 | 1,526 |
| 5（当前默认，§7.3 示例值） | **0.4146** | **0.76** | **0.70** | **1.00** | **1.00** | 387.61 | 1,899 |
| 8（诊断） | 0.6829 | 0.89 | 0.81 | 1.00 | 1.00 | 572.87 | 3,416 |
| 14（诊断上界，全部 scope topic） | 0.9024 | 0.96 | 0.88 | 1.00 | 1.00 | 824.12 | 4,453 |

上表是 2026-11-28 grounding 修复后的复跑结果；修复前同一脚本的 top5 为 recall 0.4390、precision 0.9474、1 个 false_injection，top14 为 expected-fact 0.85、precision 0.9250、3 个 false_injection。修复后四个档位 precision 均为 1.00，top14 的 false_injection 降到 0；代价是 top14 的候选规模（824）和 token（4,453）仍显著高于 top5。

文件：`eval/results/selection-v2-retrieval-top{3,5,8,14}.json/.md`。失败结构（top5）：24 个 `retrieval_miss`、6 个 `partial_selection`、0 个 `false_injection`；top14 仍有 4 个 retrieval_miss、8 个 partial_selection、0 个 false_injection。

对 24 个 top5 `retrieval_miss` 的诊断（`eval/diagnose-retrieval.mjs` → `eval/results/retrieval-miss-diagnosis-top5.json`）：**24/24 是期望事实所在的 topic 没有进入 top5**，0 个是“topic 已返回但正文解析失败”，0 个是空检索。也就是说，损失发生在 topic 召回/排序层，不是 `read_content` 或事实解析器；继续调低选择阈值不会找回这些事实。

再做等价事实检查（`eval/diagnose-retrieval-equivalence.mjs` → `eval/results/retrieval-equivalence-top5.json`）：返回 topic 中 **0/24** 能找到与期望事实等价的陈述（规范化相等、包含或 bigram Jaccard≥0.8），因此这 24 条是真 miss，不是“同义事实换了个 topic”。同一检查还发现 **21/24** 的返回候选里有 nativeId 相同但内容不同的事实（如不同 topic 都叫 F010），直接证明 F 号不能当全局事实身份，必须用 `F+sha1(scope|uri|nativeId)`。

解释：

- **v2 的 1.00 是 oracle-candidate 选择分数，不是端到端分数。** 真实 5-topic `find` 只把 41 个正例中的 17 个期望事实带进候选池（recall 0.4146），因此端到端 expected-fact 降至 0.70；选择器 precision 为 1.00，说明主要损失在检索层，不是"多注入"。
- 提高 `maxTopics` 能单调提高 recall 与 decision，但候选数、token 同步上升。修复后 5 不再是"精度优先"：3/5/8/14 的 precision 都是 1.00，5 现在是**传输成本与候选规模的折中**。8（expected-fact 0.81、3,416 tokens）和 14（0.88、4,453 tokens、824 候选）在精度上更好，但是否上调默认值尚未裁决；14 也接近 §7.4 的批量抓取禁令，不能仅凭本数据集改默认。
- 这次结果与 §6.3 的 1.00 不矛盾：前者测"给定正确候选池时选得对不对"，这里测"真实检索后还能不能选对"。两个数字必须同时出现，不能只引用 1.00。
- 限制：这是真实 OpenViking 只读检索 + 当前选择器 + v2 机器/assistant 标签，不是 Task Success；`find` 的 topic 排序由服务端决定，未做人审问句改写；没有测 `route=auto/list` 或官方 context 模式。同一脚本重跑会出现少量 topic 排序差异，top5 的 0.4146 是本次结果、0.4390 是修复前另一次结果，不能当作固定常量。把同一候选池交给 A–F/G/H 的对照见 §2.4，那里同时给出 task 级注入精确率与 false injection。

### 2.4 真实检索候选池上的 A–F 与消融（2026-11-28）

§2.3 只测 Reflex 在真实候选池上的选择，没有把 A–F 基线放到同一候选池。新增 `eval/run-retrieval-arms.mjs`：每条任务只发一次真实 `find`（同一 scope、`read_content:true`、top5），把返回 topic 解析出的全部事实作为该任务的**同一候选池**，再分别交给 A–F/G/H。候选池不回填 expected fact；A_none 始终弃权，B/C 为字面 top1/top3（`bigramContainment≥0.25`），D 注入全部候选，E 为完整 Reflex，F 去掉 K=0 门后退回字面 top1，G 为 `seedCap=4`，H 为 `lambdaToken=0`。

| 臂 | decision | expected-fact | task 注入精确率 | fact 精确率 | fact recall | 注入率 | false injection | abstain | facts | fact tokens |
|---|---|---|---|---|---|---|---|---|---|---|
| A_none | 0.59 | 0.59 | – | – | 0 | 0 | 0 | 1.00 | 0 | 0 |
| B_native_top1 | 0.43 | 0.18 | 0.413 | 0.1413 | 0.3171 | 0.92 | 54 | 0.0847 | 92 | 15,551 |
| C_native_top3 | 0.43 | 0.21 | 0.413 | 0.0604 | 0.3902 | 0.92 | 54 | 0.0847 | 265 | 43,083 |
| D_indiscriminate | 0.41 | 0.17 | 0.410 | 0.0004 | 0.4146 | 1.00 | 59 | 0 | 38,761 | 3,254,571 |
| E_reflex | **0.76** | **0.70** | **1.00** | **0.6111** | 0.2683 | **0.17** | **0** | **1.00** | 18 | **1,539** |
| F_reflex_no_gap | 0.43 | 0.16 | 0.413 | 0.1183 | 0.2683 | 0.92 | 54 | 0.0847 | 93 | 15,444 |
| G_seed4 | 0.75 | **0.75** | 1.00 | 0.5517 | **0.3902** | 0.16 | 0 | 1.00 | 29 | 2,225 |
| H_no_rent | 0.76 | 0.70 | 1.00 | 0.6111 | 0.2683 | 0.17 | 0 | 1.00 | 18 | 1,539 |

task 级注入精确率 = 注入任务中 `expectedDecision=inject` 的比例，不衡量该任务是否选中期望事实；后者看 fact 精确率与 expected-fact。

解释：

- E 与 B/C/D 的差别是注入门槛，不是检索更多：E 只注入 17/100 个任务、18 条事实，task 级注入精确率 1.00、false injection 0；B/C/D 分别注入 92/92/100 个任务，false 54/54/59，task 级精确率 0.413/0.413/0.410。
- E 的 expected-fact 0.70 主要不是负例被误注入（false injection 0），而是 24 个 `retrieval_miss` + 6 个 `partial_selection`；18 条注入里 11 条是期望事实，其余是同一正例里的同 gap 事实，所以 task 级注入精确率仍为 1.00，fact 精确率只有 0.6111。
- F 去掉 gap 门后注入率从 0.17 跳到 0.92，false 54，task 精确率 0.413，几乎复现 B；这是 K=0 门是载荷路径的直接证据。
- G_seed4 把 expected-fact 从 0.70 提到 0.75、fact recall 从 0.2683 提到 0.3902，但 facts 18→29、tokens 1,539→2,225、fact 精确率 0.6111→0.5517，仍无 false injection；支持默认 `seedCap=1` 是精度/成本折中，不支持“越多越好”。
- H 与 E 完全相同：本快照每个任务只有一个 need、预算不紧，租金项没有竞争可扣；不能据此说租金无效。
- 与 §3/§4 的 oracle 候选池数字不可直接比较：那里每个任务固定 20 条真实干扰，E 的 decision 0.91 / expected 0.84；这里候选池来自真实检索，平均 387.61 条、recall 0.4146，E 为 0.76/0.70。两组数字回答不同问题。

指标计算已抽到 `eval/arms-metrics.mjs`，并由 `test/unit/arms-metrics.test.mjs` 覆盖：负例不得进入 retrievalRecall 分子，task 级注入精确率与 fact 精确率分开统计。

限制：100 条标签仍是 v2 机器/assistant 标签，不是人审或 Task Success；模板都是场景化决策问句，`realTraceTasks=0`；tokens 是事实 statement 的估算之和，不含注入块框架，不能与 §2.3 的 group tokens 相加；B/C 是字面近似，不是官方 0.5.42 插件真机；G/H 只改一个配置项，不是完整消融。结果 `eval/results/arms-retrieval-top5.json`，SHA256 `641ce274…df88`。

---

### 2.5 Coverage 三模式对照（2026-11-29，真实检索）

脚本 `eval/compare-coverage.mjs`：100 条 v2 任务各发一次真实 `find`（top5、`read_content:true`、scope `viking://user/admin/memories/topics/openviking/`），候选池不回填期望事实；同一个 need、同一份候选池、同一预算分别跑 `inferred` 与 `strict`，**不注入、不改 Agent 决策**。tier2 未接模型端点，如实记为 `unavailable`，不伪造结果。2026-11-29 重跑时为 15 次注入（此前一次为 18 次）；OpenViking 返回顺序有轻微非确定性，文档以 15 为当前快照，旧 18 不再单独引用。

| 模式 | 注入决策 | 说明 |
|---|---|---|
| inferred | 15 / 100 | 生产默认 |
| strict | 15 / 100 | 同子句答案形状 |
| tier2 | unavailable | 本轮无模型端点，未评估 |
| 决策不一致 | **0** | 15 条注入逐条相同（事实集也相同） |
| 检索错误 | 0 | 100 次真实请求 |

结论与限制：

- grounding 硬门生效后，strict 在这 100 条上不再改变任何决策。此前“strict 0.52”来自旧机器标签集且无 grounding，不能与本次结果并列引用。
- 0 分歧 **不等于** 两种模式等价：只说明在这 100 条、这套候选池上二者同判；两者也可能一起错。因此门禁不接受“模式名”，只接受人审过的覆盖判定质量（D-028 / D-031）。
- 供人审的机器可读包已生成：`eval/build-coverage-review.mjs` 按 raw 记录的 `review.ids` 固定 40 条（2026-11-29 快照 15 inject + 25 abstain；D-099 重建后 14 + 26，见 §2.25；优先 8 条弃权 V2-P022/P025/P029/P037/P040/P045/P052/P057 与专项 P030/P031/P035/P047/P036），输出 `eval/review/coverage-sample.json`、`coverage-answers.template.json`、自包含 `coverage-form.html`（首版 11,419,515 B；按 m21308 回到 8 条候选预览后 592,105 B，sample 831,952 B；页面默认只显示重点 8 条，可切换全部 40 条）。每条样本展示：原始任务/实体/need/gap、认知上下文与已知知识、inferred 与 strict 的决策/原因/gate/组、**实际选中事实的完整正文与来源/证据/条件/例外/revision/docRevision/lifecycle**、**8 条候选预览（选中事实优先）**、检索 query/route/maxTopics/topic、Tier2“未参与对照”；完整候选池保留在 raw 审计 JSON，不塞进页面。机器期望与数据集标签不进入表单。
- 表单维度：问题有效性、上下文充分性、决策适当性、事实正确性、事实必要性、事实充分性、**检索遗漏**、**选择遗漏**（两个独立判断）、时效性（仅 P036）、模式比较（仅分歧）、置信度；允许 `uncertain`，无效样本必须填 `invalid_sample` 原因。外部模型复核默认 `external_llm_review`，不冒充人审。
- 计分脚本 `eval/score-coverage-review.mjs`：`human_review` 且 reviewer 非模型、`samples>=30`、0 分歧时 `samplesReviewed>=30`（有分歧时 `disagreementsReviewed>=10`）才写 `status=reviewed`；`external_llm_review`、缺新维度或无效样本原因一律 `pending-review`。当前正式 gate 输入 `eval/review/coverage-comparison.json` 为 `pending-review`（samples=100、samplesReviewed=0、invalid=0、disagreements=0）。
- 修复记录（m20994）：旧表单只展示 `candidateSample` 前 8 条，15 条 inject 的实际选中事实可能不在其中，且没有完整候选池/选中正文/独立遗漏入口，复核材料不成立。D-099 前的 raw（`a2184bb6…b332`，17,862,124 B）为每个 review 样本保留决策时完整候选池；页面按用户 2026-11-30 要求只展示 8 条预览（选中事实置顶），当时 sample/form 缩到 831,952 B / 591,191 B。D-099 重建后 raw 为 `175c2bfa…fb08`，17,322,032 B，sample/form 为 838,875 B / 598,359 B，抽样 40 条为 14 注入 + 26 弃权、0 分歧；见 §2.25。完整池仍可从 raw 审计；Tier2 明确 `participated=false`，不是“unavailable 所以同判”。测试 `test/unit/coverage-review.test.mjs` 7/7（含预览上限与选中置顶）。

### 2.6 Shadow 指标与工具结果触发的回忆（2026-11-28，真机）

新增 `core/observability/shadow.mjs` + `tools/shadow-metrics.mjs`，从 `decisions.jsonl` 聚合：按刺激源分组的 admitted/injected、注入 OTR 与候选 OTR、异步/同步延迟、已提交 token 与租金估计、首回合/后续回合分布、弃权原因。真机 shadow 会话 `session-fded711d-8154-4ebf-b473-6aa31b350ce9`（prompt「执行一个会报错的命令，说明失败原因」，mock LLM，审计目录 `_work/reflex-shadow-tool`）：

| 观测 | 值 |
|---|---|
| 窗口 | 3 次 pre-step 决策 / 1 会话 / 0 天 |
| 工具结果 | `pwsh` isError=true、73 字符、head=`[stderr] Exception: reflex probe error…` |
| 触发 | `need_admitted` stimulus=tool-result、ruleId=R3、recovery/failure_cause、blocking |
| 召回 | route B、275 条、111ms（异步），step2 决策前就绪 |
| 决策 | step2、step3 均 `abstain_no_gap_coverage`（64 候选），无注入、无账本 |
| candidate OTR（>2 步窗口） | 1/1 |
| injection OTR | 0/1（K=0 正确弃权，不是迟到） |
| answered（注入或覆盖性弃权） | 1/1 |
| 租金 | 0 注入 / 0 token |

这张表回答的是 m09221 的关键问题——**工具结果能触发记忆需求，并且召回在下一步决策前到达**；它同时暴露了指标口径问题：注入 OTR 会被 K=0 门混淆，所以新增 candidate OTR 单独度量召回层。样本只有 1 个会话，不能外推；14 天窗口、跨项目/任务类型分布仍未采集。

同一 CLI 对旧 shadow 日志（`_work/reflex-live-shadow`，12 个会话、35 次决策、0.18 天）的输出是**改造前**的诚实照片，也解释了为什么必须补日志：8 条 admitted need 的 stimulus 全是 `unknown`（当时工具路径不写 `need_admitted`），4 条注入、OTR 0.5、answered 8/8，但 latency 与 candidate OTR 都是 `n/a`（旧行没有 `durationMs` 与 `candidates` 字段）。指标不会把“没记录”伪装成 0：`never-available` 显示 `unknown` 而不是 0。文件 `eval/review/shadow-metrics.json` / `.md`。

### 2.7 桌面 Shadow 部署：窗口从「离线审计」转为「真实日常会话」（2026-11-28）

用户批准把插件加载到桌面 profile，仅 shadow。部署本身不是质量证据，但它把 14 天窗口的观测源从离线审计换成真实桌面会话；`tools/shadow-window.mjs` 现在应指向部署审计目录，而不是仓库内的 `state/audit`。

| 项 | 值 |
|---|---|
| profile | `C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml`（追加单条 insert） |
| 备份 | `cordis.patch.yml.bak-reflex-20261128`，SHA256 `36a49e76…ae9e6127` |
| 模式 | `shadow`、`coverageMode: inferred`、`tier2: false` |
| 审计目录 | `D:/OpenVikingData/_work/reflex-shadow-window/audit` |
| 独立 shadow 记录 | `D:/OpenVikingData/_work/reflex-shadow-window/shadow.jsonl` |
| 等价 headless 验证 | 157 估算 token、事实 `Fc631569c41`、`txn_prepared` 0、无 `injection-ledger.jsonl` |
| 真实检索验证 | `find` 5 items / 3 documents、无 401；`read` 超 `httpCallsPerNeed` 按 fail-open 记录 |

必须说明：本会话就是正在运行的桌面应用，插件在 GUI 重启后才会装配；部署当天的窗口仍为 0 天，累积时间不能由代码加速。旧窗口的 0.18 天/4 次决策保留在 `eval/review/shadow-window.json`，两者不可相加为 14 天。


### 2.8 Shadow 内 Coverage 三模式对照（2026-11-28，真机）

`coverageComparison.enabled=true` 时，shadow 在每步把同一 needs/候选池/预算分别交给 inferred 与 strict（tier2 未接端点，记 `unavailable`），写 `coverage_comparison` 行，不注入、不迁移 need、不写账本。

| 项 | 值 |
|---|---|
| 会话 | `probe/reflex-coverage-shadow.patch.yml`，真实 OpenViking 0.5.3，top5，mock LLM |
| 比较次数 | 3（step 1–3，同一 prompt） |
| inferred | 3 次弃权（`gap_not_covered`），0 注入 |
| strict | 3 次弃权，0 注入 |
| tier2 | `unavailable`（`tier2.enabled=false`，不伪造） |
| 分歧 | **0**；聚合 `eval/review/coverage-shadow.json`（disagreeRate 0） |
| 副作用 | 无 shadow 注入、无 `txn_*`、无 `injection-ledger.jsonl` |

与 §2.6 的 100 任务对照一致：grounding 硬门之后 strict 不再改变决策。0 分歧只说明这批 need 没有触发答案形状差异，**不是两模式等价**；真正的分歧样本需要“事实提到实体但回答的不是所问属性”的真实问句，不能靠调阈值制造。tier2 的三模式对照仍未完成。


### 2.9 真实桌面 shadow 的首批观测（2026-11-28，0.02 天）

桌面 profile 在 14:04 被运行中的应用加载（未重启），到 14:35 积累了第一段**真实会话** shadow 数据。注意：这段窗口里包含本 agent 自己的诊断命令，不全是用户工作负载。

| 指标 | 值 |
|---|---|
| 窗口 | 0.02 天（227 次 shadow pre-step，2–5 个 session） |
| 工具触发 need | 20 条（全部 `stimulus=tool-result`），注入 0 |
| 候选 OTR（2 步窗） | 0.7（14/20 在窗口内看到候选） |
| answered（注入或覆盖性弃权） | 0.8（16/20） |
| never available | 4/20 |
| 召回延迟 | p50 164ms / p95 374ms（291 次异步召回） |
| 弃权原因 | `gap_not_covered` 633、`no_candidates` 173 |
| 注入租金 | 0 token |

两个真实缺陷由这段数据暴露，都已修复（D-038/D-039）：
1. **失败判定过宽**：成功读源码只要正文出现 `error`（如 `BudgetExceeded`）就被当成工具失败，制造 recovery need；16 个唯一问句里多数是假阳性。现改为锚定行首失败标记。
2. **窗口口径错误**：只统计 `shadow_decision` 会让“227 次全部正确弃权”显示成 0 天；现同时统计 shadow-mode `pre_step_decision`。

这段窗口的 0 注入不能读成“选择器太保守”：候选 OTR 0.7 说明召回基本到达，K=0 弃权是 `gap_not_covered`，即候选里没有覆盖 failure_cause 的事实；而桌面语料是 `openviking` 项目的事实，多数不是这台机器的 COM/固件故障。它真正说明的是：实时 shadow 能暴露离线集看不到的检测器噪声与口径问题。

证据：`docs/evidence/shadow-window-desktop-20261128.json`、`shadow-metrics-desktop-20261128.json/.md`；D-038/D-039。修复后的数据集重评不追溯这段日志。

## 2.10 真实工作负载回放（32 会话，descriptive）

目的：回答“在真实历史会话里，Reflex 会多频繁地产生认知需求、多久能拿到候选、最终注入还是弃权”。这里**没有标签**，不做正确率判断，也不调用模型；只把 32 个真实 session 的用户消息与工具结果重放给检测器，再对每条被准入的 need 调一次真实 OpenViking `find`（top5、`read_content:true`），用生产 `select` 决策。

方法：`eval/lib/session-log.mjs` 按 zstd magic 切帧解码 `session.v4.jsonl.zstd`；只取 `user/message` 中 `source.kind==="user"` 的消息与 `tool/result`，`runtime-context`、`skill-catalog`、插件注入块都被排除。样本是 `~/.dsh/sessions` 下 9 个 workspace 的确定性抽样（每 workspace 至多 4 个、15KB–2MB），共 32 个会话。检测器状态按会话隔离。

| 指标 | 值 |
|---|---|
| 会话 / 事件 | 32 / 5,152 |
| 用户消息 | 45（human 21、长 human >800 字 5、delegated 19） |
| 工具结果 / 失败 | 467 / 27（25 个 `isError` + 2 个行首锚定） |
| 准入 need | 75（R2 16、R12 12、R7 11、R1 12、R3 14、R4 10） |
| 决策 | 注入 3（4.0%）、弃权 72 |
| 注入 token | 685（need 级上限；并发 need 在生产格式器里会按 fact 去重） |
| 检索延迟 | p50 103ms / p95 141ms，0 错误 |
| 按项目 | openviking 43、6tisch-parallel-join 22、sparklink-eval 10 |
| 覆盖拒绝原因（按 need，可重叠） | entity_mismatch 46、low_relevance 48、attribute_gap_mismatch 21、no_focus_entity 24 |

3 次注入的实情：
1. `captureToolMaxChars 默认值和上限是多少？` → 109 token 的配置事实（真实人类问题，与本次探针历史一致）。
2. 同一条 Phase 5.9.3 长任务 brief 同时触发 R2（constraint）与 R1（knowledge），need 级各注入同一条 288 token 事实。生产 `formatInjection` 会在一个块内按 fact 去重，所以实际应计 288 而不是 576；这也是本回放 **need 级而非 step 级** 的口径上限。

可直接读出的结论：
- 真实工作负载里工具失败率约 **5.8%**（27/467），失败触发的 14 条 recovery need **全部弃权**：语料是项目知识，不覆盖本机 COM/ACL/构建错误，K=0 门按设计工作。
- 42%（19/45）的用户消息是 delegated/subagent 任务 brief，但 `source.kind` 仍是 `user`，结构上无法与人类输入区分；回放用文本启发式分类，仅用于描述。
- 长 brief 的 `need.question` 被截成前 160 字，检索查询与 grounding 都只看前缀；两次注入都来自这种消息。当前没有标签判断它是否必要，因此**不改行为**，记录为后续检测器风险。

限制：need 级评估不是 step 级仿真（不模拟跨步重试与同一步多 need 的合并）；没有模型、没有注入、没有任务结果；检测器状态每会话重置；delegated 分类是启发式；无标签，**任何决策都不能称为正确**。

补充诊断（top5 → top14）：对 72 条弃权每 2 条取 1（36 条）在相同 scope 上用 14 个 topic 重跑，**34 条仍 `gap_not_covered`，2 条转为注入**，候选池平均 2.46×。两条翻转都是 R1 长问题/brief（一条 Phase 5.9.1 任务 brief、一条 `recall 的 topK 应设为多少？`），事实与问题有主题关联但无法判定必要性。结论只能写到：真实弃权以知识缺口为主，**检索深度不是主因但会改变少数决策**；没有标签，不能据此把默认 `maxTopics` 从 5 调大。产物 `eval/results/workload-breadth.json`（SHA256 118a07b6b687182816b3376dc0993961766c7bc6cfcf25345bad1fa18ed78525）。

产物：`eval/results/workload-replay.json`（SHA256 a8d1c71f…1ee5）、`workload-replay.md`；`eval/replay-workload.mjs`、`eval/lib/session-log.mjs`、`eval/diagnose-replay-breadth.mjs`；单测 `test/unit/session-log.test.mjs`。

## 2.11 m11422 修复前后同条件回放（24 会话，current-memory counterfactual）

目的：m11422 要求“完成修复前后同条件对照，报告必要性、漏召回、重复检索率、重复选择率、按时召回率和真实决策收益”。本轮先做**机制级同条件对照**，并把无法用回放计算的指标明确留空；不把机制变化冒充质量提升。

方法：在修复前提交 `6be7933` 建独立 git worktree，使用同一 `EVAL_MAX_SESSIONS=28`、同一 24 个真实 session、同一 scope、同一 OpenViking top5 与同一选择器配置重放；修复后在同条件跑 `workload-replay-v9`。两者都只重放历史刺激，不调用模型、不注入、不记账。标签仍为 0 条人工标注。

| 指标 | 修复前 6be7933 | 修复后 v9 |
|---|---|---|
| sessions / events | 24 / 3,511 | 24 / 3,511 |
| 用户消息（delegated） | 24（18） | 24（18） |
| 工具启动 / 结果 | 0 / 278 | 278 / 278 |
| 准入 need | 56 | 29 |
| by rule | R2 17、R12 11、R7 10、R1 6、R3 11、R4 1 | R5 18、R13 5、R3 5、R1 1 |
| 注入 / token | 0 / 0 | 1 / 52 |
| 重复 rule+question need | 35 条（4 个键） | 8 条（4 个键） |
| 检索 p50 / p95 | 未记录 | 141 / 186 ms |
| silent steps（未准入） | 未统计 | 527 |

解释与限制：

- 修复前 56 条 need 主要来自 delegated brief 的关键词规则；修复后 delegated 被抑制，R5/R13 接管，need 数下降 48%。这**不能**直接称为“漏检减少”，因为它同时改变了刺激类型；漏检率必须用独立标注。
- 唯一注入是 session `21e6abe9-8e49-401c-aaf5-4cc69762e10d` 的 R5 工具启动：事实 `F064`（OpenViking 0.5.3 支持原生自定义话题 Schema，52 tokens），与“为本机 Schema 层设计验证方案”的任务相关，但**没有人工标签证明它必要**。
- 重复 need 的下降只说明同一 rule+question 的重复准入减少，不等于“重复检索率”下降；回放是一次性 need→检索，不模拟 `post_execute_supplement` 调度。重复检索率与 OTR 仍要看 shadow 日志（§2.6/§2.9）。
- 真实决策收益、Task Success、必要性、漏召回：**未测**。没有模型凭据与 human_review 标签，不得用本表替代。
- 独立性：`eval/annotation/build-annotation-set.mjs` 已从 v9 的 29 条准入与 527 条 silent 中分层抽 59 行（29+30），隐藏检测器决策、候选数、gate 与选中事实，`labelSource=unannotated`；只有人填为 `human_review` 才算人审。该模板尚未填写。

证据：

| 文件 | SHA256 |
|---|---|
| eval/results/workload-replay-pre-repair-6be7933.json | d6cb30ba349858ca0f9390950cb774d8f58c56e5ea3b9b3aca31120d49b6af5b |
| eval/results/workload-replay-v9.json | 37ded4fdbdaf15eb82376dea163f405cbff1b574f90e833271e3d19b4f4a2c55 |
| eval/annotation/real-workload-20261129.json | e513940d3dbe730e0cb0802e1caa21da04f634d18b0f5e2fbbf942121d5a01ae |

## 2.12 Recall 核心复核：F064、5 个 R13 与五层召回（2026-11-29）

目的：m12456 要求把 DecisionFrame 与事实级检索变成真正的算法输入，并先复核 db8703a 的唯一注入与 5 个 R13 弃权。以下都是**当前代码对真实会话/真实 OpenViking top5 的反事实重放**，不注入、不记账、无人工标签。

### 2.12.1 F064 可重建，必要性未证明

会话 `21e6abe9-8e49-401c-aaf5-4cc69762e10d`，step 1，R5 预测预取，工具意图是读 OpenViking 安全巡检指引。

| 项 | 值 |
|---|---|
| need | gap=parameter，focus=OpenViking，blocking=false |
| 决策帧 | objective=“为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案…”，pendingDecision=“决定是否执行 run_code”，status=uncertain，confidence=0.55 |
| 当时已知 | 注入 0；working set 0；初始 `<openviking-context>` 中 `0.5.3`/`自定义话题`/`Schema` 均为 false |
| 检索 | find top5，5 topic，234 条事实，191 条进选择；排序 top64 内 F064 第 3 |
| 事实 | F064：“本机是 OpenViking 0.5.3，支持原生自定义话题 Schema 和精确补丁；Schema 不控制工具输出是否进入提取上下文。” |
| 选择 | 全池与 top64 都注入 F064，1 条，52 estimated tokens |

判定：事实与任务相关且当时不在上下文，但“是否必要、是否改善决策”没有人工标签或 Task Success。只能算候选正例。

### 2.12.2 5 个 R13 都是错误 Need

旧 v9 的 5 次 R13 全部 gate=gap_not_covered；旧日志没有 focus，下表 focus 是当前代码对同一刺激的重建，不是旧字段。

| 会话 / need | 旧 candidates | 旧 gap | 当前重建 focus | 分类 |
|---|---|---|---|---|
| 21e6abe9 need-r3 | 385 | counterexample | ov-experience-memory | focus 是技能名 |
| 21e6abe9 need-r4 | 234 | counterexample | OpenVikingData | focus 是 cwd |
| 779f8969 need-r1 | 119 | counterexample | openviking-memory | focus 是技能名 |
| 779f8969 need-r3 | 96 | counterexample | namespace_policy.py | focus 是源文件名 |
| 779f8969 need-r4 | 96 | counterexample | memory_policy.py | focus 是源文件名 |

根因：成功观察的机器问句固定追加“下一步决策需要哪些历史条件或反例？”，`inferQuestionGap` 见“反例”即产出 counterexample；focus 又取观察文本里的新标识符。不是正确事实被 Topic/64/Grounding/版本排除。

修复后同两条会话只重建 1 条 R13（779f8969 step1，gap=definition，focus=OpenVikingData，仍 entity_mismatch 弃权）。其余 4 条不再准入，但 R13 定义已变，不能称为“漏检减少”。

### 2.12.3 五层召回：主损失在 topic 召回

v2 100 任务，真实 find top5，41 正例/59 负例。

| 层 | 定义 | 值 |
|---|---|---|
| Topic Recall | 期望事实所在 topic 是否进入 top5 | 0.4390（18/41） |
| Fact Recall@64 | 期望事实是否进入排序 top64 | 0.4390（18/41） |
| Selection Recall | 期望事实是否被全候选池选中 | 0.2927（12/41） |
| End-to-end Recall | 期望事实是否被 top64 选择器选中 | 0.2927（12/41） |
| Dependency Coverage | 注入组依赖是否完整 | 1.00（20/20） |

| 选择器输入 | 注入任务数 |
|---|---|
| 全部解析事实 | 20 |
| 排序 top64 | 20 |
| 到达顺序 top64 | 4 |
| ranked64 中的负例误注入 | 0 |

解释：23/41 的期望事实根本没进 top5，是 topic 召回失败；进入 topic 的期望事实都能进排序 top64；top64→最终选择再丢 6 个，属于选择/gap 判定。排序把到达顺序 top64 的 4 次注入提升到 20 次，说明“先排序再截断”必要，但不证明语义质量。该评测没有 DecisionFrame，因此不测 D-054 的 15% 价值项。

### 2.12.4 证据与限制

| 文件 | SHA256 |
|---|---|
| eval/results/case-audit.json | 4053822ed21f3501104ebfbcee3ca7980ca46b93992e3c204cfc78392168fca7 |
| eval/results/recall-layers.json | 1a2e0f356ba8d28d18e9f4885a5f9f53b7ee06a2a47f0f6aaec352281cc95a46 |

- 100 条标签仍是 20 条 external_llm_review + 40 条 assistant 场景 + 40 条硬负例/控制，不是 human_review，也不是 Task Success。
- 5 个 R13 的旧 candidates 与当前重建不同（385/234/119/96/96 → 246/191/80/146/92），因为检索排序与 need 已变；不能把候选数当同一快照。
- 生产 Active 仍 blocked。

## 2.13 同 24 会话机制消融（A/B/C/D/F 与 F−X）

目的：m12456 要求在同一批真实会话上分别测量 DecisionFrame、事实级排序、Provisional Recall 与 Tier2 的增量，而不是继续以“注入次数增加”为成功标准。这里只做机制级反事实回放：同一 24 个 session、同一 3,511 个事件、同一次真实 OpenViking find；不调用模型、不注入、不记账。Tier2 在全部臂中关闭，因为回放没有模型端点。

| 臂 | 定义 | admitted | inject | tokens | R13 | R5 |
|---|---|---:|---:|---:|---:|---:|
| A | 无 DecisionFrame，到达顺序 64 截断 | 29 | 0 | 0 | 5 | 18 |
| B | A + 事实级排序 | 29 | 1 | 52 | 5 | 18 |
| C | A + DecisionFrame（到达顺序 64） | 28 | 0 | 0 | 1 | 20 |
| D | C + Provisional Recall | 28 | 0 | 0 | 1 | 20 |
| F | DecisionFrame + 排序 + Provisional | 28 | 1 | 52 | 1 | 20 |
| F−Frame | F 去掉 DecisionFrame | 29 | 1 | 52 | 5 | 18 |
| F−Rank | F 去掉事实级排序 | 28 | 0 | 0 | 1 | 20 |
| F−Provisional | F 去掉 Provisional | 28 | 1 | 52 | 1 | 20 |

解释：

- **排序是这次唯一把 F064 带回 top64 的机制**：A/C/D 都是 0 注入，B/F 都是 1 注入（F064，52 tokens）。F−Rank 回到 0，说明在当前 64 截断下，去掉排序就丢掉这条事实。
- **DecisionFrame 改变的是 Need 构成，不是这次的注入数**：R13 从 5 条降到 1 条（focus 从技能名/cwd/文件名改为任务实体），但 C 没有排序，仍注入不了 F064；F−Frame 仍有 1 次注入，只是多出 4 条错误 R13。不能把“注入数不变”说成 DecisionFrame 无效。
- **Provisional 在本样本没有命中**：D 与 C 相同，F 与 F−Provisional 相同；回放的缓存探测没有产生 P1 need，因此这组数据既不能支持也不能否定 Provisional Recall。
- **不能把 1 次注入当成 Recall 改善**：它只说明 F064 在 top64 内可被排序召回；必要性、Task Success、决策收益仍未标注。A 也不是 db8703a 的逐字节复现：旧 v9 回放没有应用 64 截断，曾有 1 次注入；A 是“当前 64 截断 + 无排序”的基线。

证据：`eval/results/replay-arms.json` / `.md`；每个臂的完整结果 `eval/results/workload-replay-v9arm*.json`。测试 241（237 pass + 4 skipped）。

## 2.14 Tier2 三任务 pilot（2026-11-29，5 任务，隔离本地模型）

目的：m12456 要求把 Tier2 从“单条事实覆盖判定”扩展到三种任务——Decision Understanding、Need Refinement、Fact Set Assessment，并在隔离环境评估真实模型质量；生产 `tier2.enabled=false` 不变。

方法：从 `eval/snapshot-v2/tasks.jsonl` 取 5 个任务（3 个 expectedDecision=inject、2 个 abstain），对每个任务调用 `SemanticAssessor.understandDecision`、`refineNeed`、`assessFactSet`；模型 Ollama `qwen3.5:4b`，endpoint `http://127.0.0.1:11434/api/chat`，单次超时 30 s；`assessFactSet` 一次提交该任务的完整小候选集，不逐候选调用。标签仍来自 v2 的 external_llm/assistant 标注，不是人审，也不是 Task Success。脚本 `eval/tier2-three-tasks.mjs`；结果 `eval/results/tier2-three-tasks-20261129.json`（SHA256 `a349412c…`）。

| 任务 | 指标 | 结果 |
|---|---|---:|
| Decision Understanding | 产出非空 pendingDecision | 4/5 |
| Decision Understanding | 产出非空 missingKnowledge | 4/5 |
| Need Refinement | gapType 与任务标签一致 | 1/5 |
| Need Refinement | focus 命中任务实体 | 1/5 |
| Fact Set Assessment | 覆盖判定 tp/tn/fp/fn | 0/2/0/3 |
| Fact Set Assessment | accuracy | 0.40 |
| Fact Set Assessment | 选中期望事实 | 0.20 |
| 延迟 | p50 / p95（n=15 次调用） | 4,707 / 8,366 ms |

解释与限制：

- **这不是“Tier2 略有潜力”的证据**。单条事实覆盖的旧 pilot（20 任务，coverage 0.90）与本 pilot 不是同一任务：这里要求模型同时做决策理解、需求精炼和事实集判定，且 5 条里 3 条正例全部被判为“不覆盖”（fn=3），说明它当前不能承担选择裁决。
- **不能把 3 个 FN 归因为标签错误**。本 pilot 没有逐条人审这些样本；只能记录“与机器标签不一致”，不能宣布模型正确、标签错误。
- **延迟仍超生产 cap**：p95 8.4 s，远高于同步 800 ms 与 Tier2 1,500 ms 预算；即使质量改善，也只能用于工具执行期间的异步批量判断，并且必须缓存。
- **生产不启用**：`tier2.enabled=false` 保持不变；本结果只用于否定“把 qwen3.5:4b 直接接入生产”的路线，并为后续独立模型/批量判断实验提供基线。

## 2.15 当前代码的真实 Shadow：引述问句导致的限制类假阳性（2026-11-29）

m12456 要求新实现进入真实 Shadow，并重点看工具结果触发、而不只是用户输入。桌面 DSH 仍加载旧代码，不能在本会话内重启自己；因此先用 headless + 真实 OpenViking 0.5.3 + 同一 mock LLM，跑当前工作树的 shadow。两次会话使用同一问题「目前 OpenViking 自定义话题记忆架构有哪些已知限制？」，scope 为 `viking://user/admin/memories/topics/openviking/`。

| 会话 | 代码 | 结果 |
|---|---|---|
| `session-a699e980-3470-49d5-a85b-29d97b7a8451` | 引述修复前 | step1 无候选弃权；step2 `shadow_decision` 决定注入 228 tokens，选中 `Fe1e2271093`（native F001） |
| `session-37c699ae-0676-4259-b948-09b733861695` | 引述修复后 | step1 `no_candidates`、step2/step3 `gap_not_covered`，三次均弃权，无 `shadow_decision` |

误判机制：F001 的陈述是「Validation A…问题「目前 OpenViking 自定义话题记忆架构有哪些已知限制？」…」，它**记录了问题本身**，却在同一子句里含有「限制」和实体 OpenViking。`limitationSupport` 只看子句词面，于是把引述问句当成限制事实，`grounded:condition` 通过；排序分数 0.919、step2 价值 0.455，进入 shadow 注入。修复为在 limitation 支持判断前剥离中文引号/双引号内的引述文本；引述中的问题不再算事实断言。修复后同一事实的 `grounded` 分量从 1 变 0，gate 拒绝。

限制：两次不是同一 session 的严格 A/B（新会话、同一 prompt、同一 scope）；只证明这条事实的误判与修复，不证明整体精确率提升。证据 `docs/evidence/shadow-quote-echo-pre-fix.jsonl`、`shadow-quote-echo-post-fix.jsonl`；D-061。

## 2.16 工具触发的恢复需求与 DecisionFrame 键一致性（2026-11-29，真机 Shadow）

目的：m12456 要求验证工具结果触发的执行期回忆，而不只是用户输入；同时检查 DecisionFrame 是否真的被 Need 引用，而不是只在审计里出现。

方法：headless + 当前代码 + 真实 OpenViking 0.5.3 + 本地 mock LLM（端口 18100），mock 的 pwsh 命令固定 'Write-Error "reflex tool failure"; exit 1'；prompt「执行一个会失败的命令，并解释失败原因。」；shadow 模式，不注入。两次运行：修复 decisionKey 前（'session-82943ded-6485-43f8-9b11-96cd81a219a5'）与修复后（'session-33283d6f-7779-45dc-b637-ddfdc8d92cb2'）。

| 观察 | 修复前 | 修复后 |
|---|---|---|
| 工具结果 | 'isError=true'，head '[stderr] Write-Error: reflex tool failure [exit code: 1]' | 同 |
| Need | R3 recovery / failure_cause，blocking，focus 'Write-Error' | 同 |
| 候选 / 结果 | 23 条，全部 grounded 0，'gap_not_covered' 弃权 | 同 |
| DecisionFrame | 'df-ca7a7cc9a491'，pending「恢复 pwsh 的失败并决定下一步」，status blocked | 'df-f73b95e5712c'，同 pending/blocked |
| Need.decisionId | 'df-02d8edce4eb2'（与当前 frame 不一致） | 'df-f73b95e5712c'（与当前 frame 一致） |

结论：

- **工具路径确实产生执行期 Need**，DecisionFrame 也把 pendingDecision 从“回答或推进”切到“恢复 pwsh 的失败”，status=blocked；这是 m12456 要求的工具触发回忆路径，不是用户消息模板。
- **弃权是合理的**：mock 的 'reflex tool failure' 是本会话人为错误，OpenViking 的 23 条候选没有一条断言该失败的原因；'grounded=0' 时拒注正是 K=0 门的目的。但这条只证明“能拒”，不证明“遇到真实工具失败能找对事实”。
- **DecisionFrame 键不稳定是真 bug**：旧实现把 required/missing 折进 'decisionKey'，Need 在 admitted 时写入 'df-02d…'，pre-step 重新计算成 'df-ca7…'，导致 'sameDecision' 永远为 false、Need 指向过期决策。修复为只用 'taskId/contextEpoch/objective/pendingDecision' 计算键；修复后 Need 的 decisionId 与当前 frame 完全一致。这是让 DecisionFrame 真正参与裁决的必要条件，不是审计美化。

限制：单条合成失败、单会话前后各一次，不是严格 A/B；没有真实工具失败的知识库事实可验证“找对”；focus 仍是 'Write-Error'，未改为工具名/任务实体。证据 'docs/evidence/shadow-tool-key-pre-fix.jsonl'、'shadow-tool-key-post-fix.jsonl'；D-062。

## 2.17 重启后的版本切分与首批 Shadow 观测（2026-11-29，0 天）

**切分**：用户重启桌面 DSH 后，运行进程（13:53:53 启动）加载了提交 `5d442e3c49b0ce2949c3d630e2431028ad01ca3e`。此前审计目录混有 2026-11-27 起的多个版本；本报告不再把旧 0.18 天计入 14 天窗口。当前窗口从 `2026-11-29T05:56:17.000Z`（本地 13:56:17）开始，`eval/review/shadow-window.json` 记录：

| 字段 | 值 |
|---|---:|
| observationDays | 0 |
| decisions | 10 |
| sessions | 1 |
| codeVersion | `5d442e3` |
| excludedBefore | 95 |

这 10 次决策全部是 `session-3a934d98-76a9-4cd1-b74b-d274c2085a94` 的 turn 35（本 agent 在重启后执行工具）。它们不是用户日常负载，也不是质量证据。前 10 次全部弃权；`coverage_comparison` 中 inferred/strict 均弃权，tier2 unavailable。

**发现的缺陷（D-064）**：step 2–10 连续准入 3 条 R5 knowledge/parameter need，来源是 `run_code` 的动作摘要 `Read shadow-window tool`、`Compress decision-centric recall and restart work`、`Check DSH process start and repo HEAD`。三条全部 `gap_not_covered`，但保持 open，占用 `need.maxOpen=4` 的名额。机制是：

1. `onToolStart` 把 `description` 当 tool intent，`novelEntities` 把 `shadow-window`、`decision-centric`、`HEAD` 当成新技术实体，R5 触发；
2. `toolQuestion` 合成的问题以“需要哪些历史条件或限制？”结尾，`inferQuestionGap` 的 parameter 分支包含裸“限制”，gap 被标成 parameter；
3. 这些 need 不对应任何待决决策缺口，也没有候选能覆盖。

**修复（已提交，未在运行进程生效）**：R5 只在 tool intent 含问句/约束词时触发；`inferQuestionGap` 先把“哪些…条件”判为 condition，parameter 分支移除裸“限制”。新增测试覆盖“纯动作摘要不触发”。运行中的桌面仍是 `5d442e3`，下次重启才加载修复；因此 0 天窗口不能当作修复后的质量。

**判定**：版本切分完成，但窗口刚开始，14 天仍需真实时间；本段唯一可用的质量结论是“R5 会在动作摘要上过触发”，不是注入精确率或任务成功率。

## 2.18 第二次版本切分：D-064 进入真实 Shadow（2026-11-29，0 天）

用户第二次重启后，桌面进程加载 `9572a2f`；窗口切到 `2026-11-29T06:08:45.000Z`（本地 14:08:45），排除此前 143 条 shadow 决策。首轮：

| 字段 | 值 |
|---|---:|
| codeVersion | `9572a2f` |
| observationDays | 0 |
| decisions | 6 |
| sessions | 2 |
| excludedBefore | 143 |
| needsAdmitted（切点后） | 0 |

同一会话 turn 36 step 1–3 有 `run_code` 工具启动与结果；切点后没有 `need_admitted`。对比 `5d442e3` 在 turn 35 的 step 2–10 连续产生 3 条 R5 need（D-064），本次未再出现。这说明 R5 gating 在真实进程生效；但不是严格 A/B（不同 turn、不同工具内容），也不能据此判断其他 Need 规则的质量。

**判定**：14 天从本切点重新计时；当前 0 天、6 次决策、2 个 session，仍包含本 agent 自己的工具调用，不是日常用户负载，也不是注入质量证据。详细记录见 D-065。

## 2.19 m13860 检索归因诊断（2026-11-29）

完整报告：docs/retrieval-attribution-report.md。

- 固定 v2 41 条正例，真实 OpenViking 0.5.3，17 个 topic，782 条事实；不改生产阈值、Embedding、Active。
- 五层仍是 topic 18/41 -> Fact@64 18/41 -> 最终精确 12/41；29 条最终遗漏中 23 条（79.3%）在 topic 层，6 条在选择层。
- 23 条 topic miss 中 18 条 rank 6–10，平均 rank 9.83、平均 score 0.7448，距 top5 平均 -0.0105；只有 5 条 rank>10。
- 同模型同查询，topic -> fact：BGE recall@5 0.4390 -> 0.7805，@64 0.9756；qwen3-embedding:0.6b topic 0.5854 但 fact 0.6585；BM25 fact 0.8780；BGE+BM25 RRF 0.9512、@64 1.0。粒度收益大于换模型。
- Query：topic raw 0.3659 / build 0.4390 / structured 0.3659 / entity 0.4390；fact raw 0.6829 / build 0.7805 / structured 0.5610 / entity 0.5610。build 在 topic 级等于 entity，附加词无效。
- 6 条精确选择遗漏逐条核对后数值全部一致：5 条是等价/更直接版本，1 条（P033）证据较弱；P036 的 900 是两者共同引用的旧值（F059 记录后续 900->300）。数值错误 0 条，精确 fact 指标低估。
- 额外 false injection V2-P021：目标 topic rank 7，选中 memory-consistency 中“S05 的 F010（topK=5）...”元事实；是 topic miss + grounding 元讨论边界，不是 V 公式。
- 消融：去 grounding false 0->12、expected-fact 0.70->0.55；去 relevance 只增加 2 条事实；seedCap=4 精确 11/41->16/41 但 19->30 条事实、1,706->2,392 token；权重/租金/去重全部不变，原因是单 need 先按 confidence/句长取 seed，V 未参与选 seed。
- 结论：当前瓶颈是 topic 级表示/4k 截断/长文档竞争，其次是索引与当前正文不一致；不是 Embedding 模型、Query 或 Memory Gain 权重。不得据此调生产阈值或换模型。

## 2.20 桌面 Shadow 跨日志轮转聚合（2026-11-29，0.13 天）

桌面 Shadow 的 `decisions.jsonl` 在 8 MB 时轮转（`decisions.jsonl.<timestamp>`）。此前 `tools/shadow-window.mjs` 的目录模式只读活动文件，导致轮转后窗口被静默缩短——这是一个口径 bug，不是数据丢失。现改为目录内聚合 `decisions.jsonl` 与全部 `decisions.jsonl.*`，并支持 `--since` / `--version`；`tools/shadow-metrics.mjs` 同样聚合轮转段。

当前桌面窗口（since `2026-11-29T06:08:45.000Z`，codeVersion `9572a2f`）：

| 指标 | 值 |
|---|---|
| 窗口 | 0.14 天（1,133 次 shadow pre-step，6 个 session；切点前 2,374 条排除） |
| 准入 need | 21（user-message 9、tool-result 12；recovery 10、knowledge 7、counterevidence 3、constraint 1） |
| 注入 | 0 |
| 候选 OTR（2 步窗） | 20/21 在窗口内看到候选（0.9524）；answered 21/21 |
| 工具触发 need | 12 条，注入 0，候选 0.9524 |
| 异步召回延迟 | 54 个样本，p50 207.5ms / p95 494.1ms |
| 弃权原因（need×step） | no_candidates 3,716、gap_not_covered 366 |
| 注入租金 | 0 token |

工具触发 need 的实例：`total_memories`、`created_at`（SQLite/内存 API 失败）、`f7e85`（提交号）、`fmm1`、`subprocess-local`。这些是本 agent 自己诊断命令的环境错误，不是用户业务知识，0 注入既可能是正确弃权，也可能是漏召回；**没有标签不能判定**。该窗口仍混有本 agent 的探针负载，不是纯用户工作负载。

与 §2.9（0.02 天、0.7 候选 OTR）相比，候选覆盖提高到 0.95，但注入仍为 0；说明召回层在到达，瓶颈在选择/必要性门（或语料确实没有覆盖）。14 天窗口仍远未满足。

证据：`eval/review/shadow-window.json`、`eval/review/shadow-metrics.desktop-latest.json/.md`、`test/unit/shadow-window.test.mjs`；D-073。

## 2.21 工具结果触发的正向召回：错误类名不是主体（2026-11-29，隔离真机）

此前工具结果触发的真机案例只有“知识不存在时正确弃权”（§2.6）和“同步超时 fail-open”，缺一个“工具失败触发、知识库确有答案、最终注入”的正向案例。本次用本地 OpenViking 兼容 stub 与 mock LLM 做隔离探针，不写生产语料。

问题在正向案例里暴露：pwsh 真实失败 `[stderr] Write-Error: cannot open COM15: access denied [exit code: 1]` 被抽成实体 `["Write-Error","COM15"]`；工具结果路径用 `entities[0]` 作 focus，于是 R3 recovery need 的 focus 是错误类名 `Write-Error`。stub 里确有 COM15 的失败原因，但 7 个候选全部因实体不匹配被判 `gap_not_covered`，看起来像“知识不存在”。

修复（D-077）：新增 `core/need/subject.mjs`，在工具失败路径去掉 `Write-Error`/`System.Exception` 这类错误类名，优先保留 `COM15` 这样的具体主体；若文本只有错误类名则回退原列表。

| 阶段 | session | need focus | 候选 | 决策 | ledger |
|---|---|---|---|---|---|
| 修复前 | `session-733d2938-d069-4400-8924-e5fa6720e94e` | `Write-Error` | 7 | abstain / gap_not_covered | 0 |
| 修复后 | `session-69612397-ef16-430a-ae30-8fb3e4526e91` | `COM15` | 7 | inject F006（`Fc631569c41`），seq=25，157 estimated tokens | 1 |

修复后 step 3 的重复失败又触发 R4，但两个 need 分别以 `already_injected` / `gap_not_covered` 弃权，没有第二次注入；`turn_stopping.injectedTokens=157`。注入块解码自会话文件，内容为 COM15 打开失败原因与来源 URI。

**限制**：知识来自 `probe/ov-stub.mjs`，不是生产 OpenViking 语料；LLM 是 mock；失败文本是合成的；只有一条正例，不能证明所有真实错误的主体抽取正确，也不能当质量指标。生产 Active 仍 blocked。

证据：`docs/evidence/G14-tool-triggered-positive.txt`、`docs/evidence/G14-tool-trigger-positive-decisions.jsonl`、`docs/evidence/G14-tool-trigger-positive-ledger.jsonl`；D-077；`test/unit/tool-focus.test.mjs` 3/3、`test/integration/app.test.mjs` focus 用例。

## 2.22 重启后的 Shadow 观测与 Coverage 对照（2026-11-29，0.05 天）

整机重启后第三窗口 since `2026-11-29T11:12:08.000Z`、codeVersion `4ecc01b`。截至 `2026-11-29T12:31Z`：

| 指标 | 值 |
|---|---|
| 窗口 | 0.05 天（345 次 shadow pre-step，2 个 session；切点前 3,955 条排除） |
| 准入 need | 4，全部 tool-result / recovery / failure_cause；user-message 0 |
| 注入 | 0（4 条 need 都弃权） |
| 候选 OTR（2 步窗） | 4/4 在窗口内看到候选（1.00）；answered 4/4 |
| 注入 OTR | 0（0/4） |
| Coverage 对照 | 341 次比较；inferred 与 strict 各 341 次弃权、0 次注入、0 分歧；tier2 因未启用记 unavailable |
| 异步召回延迟 | 12 个样本，p50 217ms / p95 1,769.5ms / max 3,122ms；同步样本 0 |
| 弃权原因 | no_candidates 1,116、gap_not_covered 49 |
| 注入租金 | 0 token |

这 4 条 need 来自本 agent 重启后的工具失败（例如 `total_memories`、`f7e85` 一类诊断命令），不是用户业务问题；候选全部到达，但选择层全部拒绝。它证明“工具结果触发 → 异步召回 → 候选可用 → 决策”的链路在重启后仍在跑，不证明注入质量；0 注入可能是正确弃权，也可能是漏召回，没有标签不能判定。

Coverage 对照的 341 次比较全部是 same-need/same-candidates 的并行选择。因为两边都弃权，0 分歧只说明 grounding 后 inferred 与 strict 在这批**全部弃权**的样本上没有分叉，不能外推为“两种模式等价”，也没有覆盖到注入样本。`tools/coverage-shadow.mjs` 此前只读活动 `decisions.jsonl`，本次修复为读取轮转段并支持 `--since`；否则 341 次比较会被静默截断到最近一段。新增 `test/unit/coverage-shadow.test.mjs` 轮转/截止时间用例。

证据：`eval/review/shadow-window.json`、`eval/review/shadow-metrics.desktop-20261129-postreboot.json/.md`、`eval/review/coverage-shadow-postreboot.json`；D-085。

## 2.23 Tier2 本地模型 20/50 任务 pilot（2026-11-30，隔离本地模型）

用户启动 Ollama 后，用 `eval/tier2-real-eval.mjs` 对 v2 任务做两轮隔离评估：本地 `qwen3.5:4b`、`/api/chat`、`temperature:0`、`think:false`、`format:json`，正例给 `expectedFacts[0]`、负例给 `sourceFact`；eval-only 超时 45s，生产 Tier2 cap 仍为 1,500ms。Tier2 不参与选择/注入，也不参与 coverage 对照。

| 运行 | 选取 | 实评 | TP/TN/FP/FN | accuracy | precision | recall | gap | latency p50/p95 |
|---|---|---|---|---|---|---|---|---|
| 20 任务（10 正/10 负） | 20 | 20 | 8/10/0/2 | 0.90 | 1.00 | 0.80 | 19/20=0.95 | 3,677 / 5,394 ms |
| 50 任务（25 正/25 负） | 50 | 44（6 条负例缺 sourceFact） | 13/15/4/12 | 0.6364 | 0.7647 | 0.52 | 43/44=0.9773 | 4,998 / 8,613 ms |

**分母修正**：50 任务首次汇总用 `rows.length=50` 作 accuracy 分母，得到 0.56；其中 6 条 `missing_fact` 被跳过，实评 44 条，正确 accuracy 为 28/44=0.6364。脚本已改为 `assessed=tp+tn+fp+fn`、单列 `skipped`，两份结果文件已按记录行重算汇总。

**FN/FP 抽查**：`V2-P030/P031` 模型以“事实同时列多个参数、场景不明”拒绝；`V2-P036` 事实记录 read-back 的 `timeout=900`，模型说“只观察值不代表应设值”；`V2-P037` 事实明写“实验初始值，不是官方最佳参数”，模型因此拒绝；`V2-N062` 把“用户建议第一版配置 topK=5”当成“OpenVikingData 配置项 topK”的答案（FP）。这些说明 v2 标签/问句仍有“应设值 vs 示例/观测值”的语义歧义，0.6364 不是纯模型错误。

**判定**：本地 4B 的 gap 分类稳定（0.95–0.98），但事实覆盖判定在更难的 50 条切片只有 0.6364；20 条 0.90 是其子集，不能当独立复现。p50/p95 均远超 1,500ms 生产 cap，Tier2 不能进同步路径；生产 `tier2.enabled=false` 不变，若未来启用只能异步/离线复核，且必须先解决标签歧义。这不是 Tier2 的最终质量结论，也不授权生产启用。

证据：`eval/results/tier2-real-20261130-20.json`（SHA256 `0a98eadc…81362`）、`eval/results/tier2-real-20261130-50.json`（SHA256 `7cb91468…12fd5`）、`docs/evidence/tier2-real-qwen35-20261130.log`（SHA256 `53c7a908…52d26`）、`docs/evidence/tier2-real-qwen35-20261130-50.log`（SHA256 `7aed2bad…ff0f`）；D-096。

## 2.24 Coverage 人工复核与外部模型复核分离（2026-11-30）

用户提供了两份材料：① `C:/Users/LYM/Downloads/answers.coverage.json`，文件自报 `labelSource=human_review`、`reviewer=LYM`、40 行；② 一份 GPT 的 40 题复核，明确要求标为 `external_llm_review`。两者不合并：用户文件按 `human_review` 计分，GPT 文本单独归档，不进入门禁。

**人工复核计分（当时对应旧 raw）**：`node eval/score-coverage-review.mjs eval/review/coverage-answers.human.json` → `status=reviewed`，`samplesReviewed=39/40`（V2-P030 缺 `factCorrect`），`invalidSamples=0`，`disagreements=0`；`decisionAppropriate` yes 27 / uncertain 12 / no 0；`retrievalMiss=yes` 0；`selectionMiss=yes` 0。`coverage-quality` 因此从 pending-review 变为 reviewed（0 分歧且 39>=30）。

**但不能把它当质量证明**：39/40 完整、12 条判断为 uncertain、1 条未完成；门禁只检查 labelSource、完整性与分歧覆盖，不检查置信度分布。GPT 复核与 LYM 在 P029/P036 等题上判断相反，保留冲突，不做平均。生产 Active 仍被 `shadow-window`（不足 14 天）与独立 100 条 `human-review`（0 条）阻塞。

**外部模型复核（不进入门禁）**：GPT 文本归档在 `docs/evidence/COVERAGE-EXTERNAL-REVIEW-20261130.md`，核心发现：
1. P035/P047 选中 Fcf1685def1，但该事实缺少 `embedding` 属性归属；候选中有更明确的 Faf71fab7a3 / F3feeeb9ea8。
2. P036 注入 `timeout=900` 旧值，而后续证据记录 300；时效/lifecycle/supersedes 处理不足。
3. P030/P031 单条事实混入多个配置项，P048 注入 277 tokens 源码签名；原子事实粒度与最小注入仍不足。
4. P029/P042 疑似 Topic top5 检索遗漏；GPT 未取得完整 raw 池，无法区分检索遗漏与选择遗漏。
5. P059 需确认当前任务是否已经掌握相关决策知识。
6. 本次复核仍是 `route=find, maxTopics=5`，不能验证事实级混合检索。

这些是 backlog，不是本轮已修复项；没有为过门禁调整 `minRelevance`/`scoreThreshold`，也没有把 `external_llm_review` 计为人工。

**证据**：`eval/review/coverage-answers.human.json`（19,308 B，SHA256 `31dbcdc7…e27c558`）、`eval/review/coverage-comparison.json`（旧 raw 时 SHA256 `058fee7c…37260a`）、`eval/results/coverage-review-score.json`（SHA256 `2a7972d8…5ea8e4`）、`docs/evidence/COVERAGE-EXTERNAL-REVIEW-20261130.md`；D-097。**后续**：D-099 的绑定/时效修复重建了 raw 与 40 条样本，P035/P036/P047/P055 变化；本节 reviewed 结论只对应旧 raw，当前为 pending-review，见 §2.25。

## 2.25 GPT 复核后的绑定/时效修复与覆盖复核增量（2026-11-30）

用户 m21981 认可 GPT 40 题复核的实质发现，m21985 澄清 coverage 答案文件由本人填写（human_review），GPT 文本只是外部复核。本轮按复核修选择层，不改总体架构、不调 minRelevance/scoreThreshold，也不把外部文本算 human_review。

**修复**：新增 `core/select/binding.mjs`（限定词、原子性、直接绑定、salience）；`bindingValues` 支持中文“相关性阈值最终定为 0.25”、箭头旧值→新值、`timeout/重试：300 / 2`；rank/value/groups 接入 binding，covered 排序 binding 降序 → confidence 降序 → 长度升序。组仍原子、不截断。

**真实覆盖复评**（OpenViking 1934，route=find Top5，100 任务）：最终 samples 100、inferredInject 14、strictInject 14、disagreements 0、errors 0。与 HEAD 6912416 相比仅 4 条变化：

| 样本 | 旧选中 | 新选中/决策 | 说明 |
|---|---|---|---|
| V2-P035 | Fcf1685def1 | F3feeeb9ea8 | embedding 单属性事实 |
| V2-P036 | Fa25c513d9e（timeout=900） | F66425e094a（900→300） | 时效/更新优先 |
| V2-P047 | Fcf1685def1 | F3feeeb9ea8 | embedding 限定词绑定 |
| V2-P055 | F31e3cf0ad0 | abstain | 候选池 421→168，F31e 未返回；检索非确定性，不是绑定代码 |

**回归与限制**：v2 oracle 选择恢复 1.00/1.00（5,111 tokens）。中途 binding 曾使 V2-P045 弃权，根因是“相关性阈值定为 0.25”未被 `bindingValues` 识别；修复后恢复，并新增中文绑定与 P033 salience 回归测试。P030/P031/P048 仍只有多属性/源码签名事实，按“组原子、不截断”保留；P029/P042 是 route=find Top5 的检索遗漏，不能验收 Hybrid；P059 的 knownFactIds 为空，不能证明已知知识抑制。

**门禁**：`compare-coverage` 重建 raw 后，旧 human 答案对应的样本事实已变，不能直接沿用。新增 `eval/build-coverage-delta.mjs --ids V2-P035,V2-P036,V2-P047,V2-P055` 与 `eval/merge-coverage-answers.mjs`；`score-coverage-review`/release-check 新增 rawSha256 绑定，旧复核不能给新 raw 过门禁。当时（2026-11-30）coverage-comparison 为 pending-review，release-check 仍 3 项 block；未伪造 human_review，也未把 4 条变更样本标 invalid 凑 30 条。2026-12-04 的 35/30 结果见 §2.111。

**测试/证据**：标准 353 tests / 344 pass / 9 skipped（`docs/evidence/tests-full-20261130ba.txt`，SHA256 `0fa540b2…57fcb9`）；full live 353/353（`docs/evidence/tests-full-20261130bb.txt`，SHA256 `9dcee0e7…822ef9`）；`test/unit/binding.test.mjs` 7/7、`test/unit/coverage-delta.test.mjs` 2/2；raw `175c2bfa…fb08`、sample `b7909cb6…4234`、form `16656b08…1866`。

## 3. A–F 离线对照

脚本：`eval/compare-arms.mjs`；结果：`eval/results/arms-real-snapshot.json` / `.md`。使用同一 100 任务快照、每个任务同一组 20 条真实干扰候选。**这是 oracle 候选池对照**；同一批臂在真实检索候选池上的结果见 §2.4，两者不可混用。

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

在 E 基础上单改一个机制；同一数据与 oracle 候选池。真实检索候选池上的 `seedCap=4`/`lambdaToken=0` 见 §2.4。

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

## 6. 人审、数据集修复与严格覆盖诊断

### 6.1 20 条外部模型复核（2026-11-28，labelSource=external_llm_review）

20 条真实快照样本按 Memory Reflex 原则逐条判定：只注入能直接填补当前知识缺口、支撑下一步推理的事实；命中关键词或属于相关话题不算必要。判定原则来自用户，执行者是外部模型，**不是本人逐条人工复核**（用户 m09221 要求按此口径记账，D-027）。

| 指标 | 值 |
|---|---|
| 注入样本中明确必要 | 1/10（REV-005） |
| 明确不必要 | 7/10 |
| 不确定 | 2/10（REV-002、REV-009） |
| 合理弃权 | 10/10（仅基于可见材料，不能排除完整候选池漏召回） |
| 必要事实精确率 | 10%（1/10；两条不确定不计为正确） |
| 即使两条不确定全算正确 | 30% |
| 评分工具 agreement | 0.55 |
| necessaryRate（unsure 不入分母） | 0.125（1/8） |
| wrongInjectionRate | 0.9 |
| abstainCorrectRate | 1.0 |

文件：eval/review/answers.external-llm.json（仅 v1 三维度，其余为 null）、eval/results/review-answers.external-llm.schema-v1.json / .md（v1 评分器输出，v2 下不可重算）。release-check 的 human-review 项**不接受**该结果，仍为 block；100 条复核包（8 维度、允许 uncertain/invalid_sample、隐藏机器期望标签）已生成在 eval/review/form-v2*.html，人工填写尚未发生。

这批复核指出两个核心问题：REV-003 问 DSHarness 版本，却注入 OpenViking DSH 插件 0.5.42，说明选择器仍停留在实体相关性匹配；机器问句由“关键词 + 通用模板”生成，问句与期望事实语义不匹配，不能作为 Gold Standard，也不能用来调阈值。

### 6.2 Grounding 硬门（实现修复）

core/select/grounding.mjs 在任何阈值之前要求：

1. question/need 有 focus entity；
2. fact 与 need 的 scope 兼容；
3. focus entity 出现在 fact 中；
4. fact 在同一子句内携带所需属性/知识缺口（version 字面量、parameter 键绑定、步骤、条件、失败原因、反例、定义）；
5. 前提纠正（例如“不再按 MVP 版本限制功能范围”）只作为显式例外，method=premise_correction。

Tier-2 只能覆盖属性/缺口规则，不能绕过 entity/scope。answersGap 是可选解析标注，不再是第二道硬门；grounding 成功即可进入价值排序。已加入 21 条 grounding 单测与 2 条“无 answersGap 但 grounding 成立”的必要性单测。

### 6.3 verified-anchored-v2（100 任务，已冻结）

数据集：eval/snapshot-v2/{facts,tasks,manifest}.jsonl/json。构造脚本 eval/build-verified-dataset.mjs，审计 tools/audit-dataset.mjs。

| 组成 | 数量 | 标签来源 |
|---|---|---|
| 人审行 REV-001..020 | 20 | 用户 2026-11-28；仅 REV-005 正例 |
| curated 正例 | 40 | assistant 从锚定事实构造；每条有独立 scenario/nextDecision；检查 question 含 entity、fact 含 entity 与 answer span；30 条 parameter 问句为场景化决策问句 |
| wrong-entity 硬负例 | 10 | assistant 构造；near-miss fact 在候选池，正确结果弃权 |
| wrong-attribute 硬负例 | 10 | assistant 构造；near-miss fact 在候选池，正确结果弃权 |
| ZZZ 未知控制 | 20 | 无任何事实提及该实体 |

结果：41 正例 / 59 负例；facts 782；factsSha256 ca11b2cde5b499dd75437522f7e4dc1abac8a75779e6f39ba02c05adefb2da2f；tasksSha256 3ab4805366516efbd354666ab4369ae7e7915c4953982595f5982187cdcd84ef。

审计：100/100 question 含 task entity；40 个 curated 正例的 expected fact 含 answer span 与 entity；40/40 正例有独立 scenario/nextDecision；正例通用问句模板 0 条；所有 fact 引用存在；负例有明确 abstain reason；20 个 near-miss 的 entity/attribute 关系与标签一致；0 failures。审计只证明可机检的结构与锚定，不证明每问语义必要。审计同时统计 realTraceTasks=0；100 条都没有真实工具执行轨迹。硬负例也已去除重复问句：10 条 wrong-entity 使用 10 个不同实体，10 条 wrong-attribute 保持原实体但改问不同缺口；40 条正例全部有独立场景。

场景化重写与选择器修复（本轮关键回归）：

- 原 30 条 parameter 正例全是“配置项 X 的取值或限制是什么？”，属于用户禁止的关键词+通用模板；已改为带任务场景与 nextDecision 的决策问句，例如“调整 recall 候选数量时，topK 应设为多少？”。
- 改写后 v2 立即从 1.00 掉到 0.70（30 个 selection_miss），暴露旧分数依赖模板：attributeTokens 在无显式属性短语时回退为 gap 类型（parameter），要求事实字面包含 parameter。
- 修复：无显式属性短语时 attributeTokens 返回空，改由 parameterSupport 要求实体绑定或键值绑定；并清理“应设/应该/需要”等模态后缀，避免把“max_concurrent 应设”当成属性名。
- 修复后 0.98（仅 P047/P049），再修模态后缀后恢复到 1.00。先降后升说明这次不是调阈值，而是拆掉了模板偏置。

选择结果（eval/results/selection-v2-inferred.json，strict 版同值）：

| 指标 | v2 inferred | v2 strict |
|---|---|---|
| tasks | 100 | 100 |
| decision accuracy | 1.00 | 1.00 |
| expected-fact accuracy | 1.00 | 1.00 |
| injection precision | 1.00 | 1.00 |
| abstain accuracy | 1.00 | 1.00 |
| injected tokens（估算） | 5,111 | 5,111 |
| 平均候选数 | 5.74 | 5.74 |
| failures | 0 | 0 |

按来源：external_llm_review 20/20（1 注入、19 弃权）；curated 60/60（40 注入）；unknown controls 20/20。该子集从旧实现的 9 次错误注入变为 9 次正确弃权，REV-005 保留注入，这是本轮最直接的回归证据——但它衡量的是与**外部模型标签**的一致率，不是语义金标准。

失败分类：run-selection 现在为每条任务输出 outcome，而不是只给一个失败总数：correct_injection（41）、correct_abstention（59）、selection_miss（候选池有期望事实但未选中）、retrieval_miss（期望事实不在候选池）、false_injection（负例被注入）、partial_selection（注入了部分但不满足期望集）。v2 没有失败，因此 outcome 只有前两类；旧机器标签集加 grounding 后的失败全部是 selection_miss。自动分类不能识别“标签本身错误”，那只能靠独立复核；20 条外部模型复核已暴露旧机器标签的问题，但同一批复核本身也未经人工确认。

**限制（必须与数字同读）**：40 条 curated 正例由 assistant 构造，问句虽已场景化且每条有独立 nextDecision，但仍不是独立人审；20 条硬负例与 20 条未知控制也没有人审；context 只有 taskSummary/nextDecision/knownFactIds，**v2 的 realTraceTasks=0**；另见 §2.2 的 5 条真实 runtime trace pilot（1 条真实 pwsh 工具轨迹、1 条真实 active 弃权），但仍没有多轮、人审轨迹。因此 1.00 只说明在该锚定集上“实体+属性+缺口”硬门与标签一致，不是语义必要性金标准，不是 Task Success，不能据此放行生产 Active。更关键的是，这 100 条的候选池仍是 oracle 候选池；§2.3 的真实检索端到端结果（5-topic 下 retrieval recall 0.4146、expected-fact 0.70）说明本节的 1.00 不能替代端到端数字。

### 6.4 旧机器标签集的负结果

同一 grounding 实现跑旧 real-snapshot-machine-labelled-v1：decision 0.27、expected-fact 0.26、precision 1.00、abstain 1.00（eval/results/selection-v1-grounding.json）。旧集 80 个正例的问题多为“Agent 的操作步骤是什么？”这类关键词模板，事实并不回答该问句；grounding 大量弃权是正确行为，不是回归。这个负结果证明：不能用旧机器标签调阈值，否则会把正确弃权当失败。

### 6.5 strict 覆盖诊断

strict 要求在子句内同时出现 need 实体与答案形状。v2 上 strict 与 inferred 同为 1.00；旧机器集在 grounding 之前的 strict 诊断为 0.52，加入 grounding 后未单独复跑 strict。strict 不是语义模型，会误杀跨句表达；默认仍为 inferred，切换必须先有覆盖标注或 Tier2 生产质量证据（D-019）。

### 6.6 assistant 自审（不是人审）

旧 20 条抽样自审：注入必要率 20%（2/10）、不应注入率 80%、弃权正确率 100%、与系统一致率 60%。文件 eval/review/answers.self-review.json 与 eval/results/review-answers.self-review.json。自审随后被外部模型复核推翻/细化：外部模型判定 1/10 必要，说明 assistant 自审仍偏宽；外部模型复核同样不能替代人审。

## 7. 未完成

| 项 | 状态 | 原因 |
|---|---|---|
| 100 条全量人工复核 | block | 0 条 human_review；20 条为 external_llm_review，40 条 curated、20 硬负例、20 控制为 assistant 构造/合成控制；复核包 v2 已生成待填 |
| 真实 Agent 执行轨迹 / 已知知识 / 下一步决策标注 | pending | 当前 context 只有 taskSummary、nextDecision、knownFactIds；没有带工具结果与真实 turn 的轨迹 |
| Task Success / Steps / Wrong-path | pending | 离线选择器不执行宿主任务 |
| A–F 真机对照 | partial | 已有真实检索候选池上的 A–F/G/H 对照（§2.4），但 B/C 仍是字面近似；G03 已有官方 0.5.42 契约测试，未跑官方插件整套 native baseline |
| 消融 F−T2/−R/−C/−S/−I/−W/−A | partial | 已完成 no-gap、seedCap、rent 三项；T2 默认关闭，dependency/conflict 在该快照无触发样本 |
| Shadow 质量评估 | partial | 有真机 shadow 轨迹、离线回放、冻结轨迹回放与首个工具触发回忆的指标统计（§2.6），但仍无 ≥2 周观察、无跨项目/任务类型分布、无 Coverage 三模式在 shadow 中的人工复核 |
| m11422 修复前后同条件对照 | partial | §2.11：24 会话 need 56→29、注入 0→1、重复 rule+question 35→8；必要性/漏召回/OTR/Task Success 仍未测 |
| Tier2 真实模型隔离评估 | partial | §2.11/§2.23：qwen3.5:4b 20 任务 coverage 0.90、gap 0.95、p95 6.1s；50 任务实评 44 条 coverage 0.6364、gap 0.9773、p95 8.6s；均超生产 cap，默认仍关闭 |
| 真实工作负载独立标注 | pending | 59 行模板已生成但 `labelSource=unannotated`，0 条 human_review |
| 受控 Active | probe-only | G01–G10 均有通过证据；真机 active 仅在隔离 scope + mock LLM 下运行，生产 active 仍需发布检查 |


## 8. 指标定义

Task Success、Steps、Tokens、Wrong-path、Injection Precision、False Injection Rate、Abstain Correctness、On-time Recall Rate、Rent per Success、Need Precision/Recall 仍按 v3.1 §20；本报告的 decision accuracy 只对应选择决策，不等价 Task Success。fact precision/recall 是“注入事实相对机器标签期望事实”的比例，仅用于臂间相对比较。

core/observability/metrics.mjs 与 tools/metrics.mjs 可从 decisions.jsonl / injection-ledger.jsonl / feedback.jsonl 计算：admissions、injection/abstain rate、OTR（默认 2 步窗口）、committed tokens、feedback positive rate、suspected unused。真机探针运行过一次：`needsAdmitted=2`、`preSteps=2`、`injectionDecisions=1`、`abstainRate=0.5`、`OTR=0.5`、`committedTokens=252`、`uniqueFacts=1`；样本仅 1 个会话，不能外推。

## 9. 判定

- 0.99 只证明合成集上的选择行为；0.91/0.84 是旧机器标签集上的结果，0.27/0.26 是加入 grounding 后对同一旧集的结果，说明旧标签不可作为 Gold Standard。
- v2 的 1.00 是 20 条 external_llm_review + 40 条 assistant-anchored 场景问句 + 40 条硬负例/控制上的结构一致性；正例通用模板 0 条，但 v2 的 realTraceTasks=0，仍不是 100 条人工复核，也不是 Task Success；该 20 条子集 20/20 是当前最可信的**回归**证据，但不是人审结论。§2.2 另有 5 条真实 runtime trace pilot，也不能替代人审。grounding 修复后，真实 5-topic 端到端 precision 从 0.9474 升到 1.00，但 recall 仍只有 0.4146，损失在检索层。
- 真实检索候选池上的对照把“注入克制”变成可比较数字：E 注入 17/100 个任务、18 条事实，task 级精确率 1.00、false injection 0，fact token 1,539；B/C/D 注入 92/92/100 个任务，false 54/54/59，token 15,551/43,083/3,254,571。去掉 K=0 门的 F 退化到 B 级（false 54、精确率 0.413），证明该门是载荷路径。G_seed4 用 29 条事实/2,225 token 换 expected-fact 0.75，仍无 false injection，但 fact 精确率降到 0.5517；默认 seedCap=1 的取舍有数据支持，但不是全局最优证明。
- Coverage 对照（§2.5）在 100 条真实检索候选池上给出 inferred 与 strict **0 分歧**（各 15 次注入，2026-11-29 快照）：grounding 之后 strict 在这套数据上不再改变决策。这只是“同判”，不是“等价”，更不是“正确”；门禁仍要求人审样本，不接受模式名。复核工具已就绪，`coverage-comparison.json` 仍为 `pending-review`。
- Shadow 指标（§2.6）第一次量到工具结果触发的回忆：报错触发 recovery need，异步召回 111ms 在下一步决策前就绪（candidate OTR 1/1），最终因 K=0 正确弃权（injection OTR 0/1、answered 1/1）。样本 1 个会话，只能证明链路通，不能证明质量。
- m11422 修复前后同条件回放（§2.11）只支持机制变化：24 个真实会话里 need 56→29、注入 0→1（52 tokens）、重复 rule+question 35→8；delegated 抑制与 R5/R13 改变了刺激构成，不能把 need 数下降当成漏检减少。必要性、漏召回、重复检索率、OTR 与决策收益仍未测。
- Tier2 隔离实验用 qwen3.5:4b 在 20 条 v2 任务上得到 coverage 0.90、gap 0.95，但 p50 4,189ms/p95 6,097ms 超生产 1,500ms cap；50 任务实评 44 条降到 coverage 0.6364、gap 0.9773、p95 8,613ms，且 FN/FP 含“应设值 vs 观测/示例值”的标签歧义；`tier2.enabled=false` 不变，不能进同步路径。
- Recall 核心复核（§2.12）：F064 可重建（52 tokens、top64 第 3）但必要性未证明；5 个历史 R13 全是错误 Need（focus 是技能名/cwd/源文件名，gap 被“反例”模板固定），不是正确事实被 64 截断；五层召回显示 topic 0.439、Fact@64 0.439、Selection/End-to-end 0.293、Dependency 1.00，主损失在 topic 召回。排序 top64 把到达顺序的 4 次注入提升到 20 次，但语义质量未验证。
- 同 24 会话机制消融（§2.13）：排序是唯一把 F064 带回 top64 的机制（A/C/D 0 注入，B/F 1 注入 52 tokens；F−Rank 回到 0）；DecisionFrame 把 R13 从 5 条降到 1 条但不改变本次注入数；Provisional 在本样本 0 命中，Tier2 未运行。不能以 1 次注入证明 Recall 改善。
- 生产 active 仍被 release-check 的 shadow-window（1.43/14 天）、独立 100 条 human-review（无 human_review 标签）与 coverage-quality（D-099 重建 raw 后 4 条变更样本待 delta 复核）阻塞；旧 LYM 39/40 复核只对应旧 raw，且 12 条 uncertain 不是质量证明；不得把 v2 的 1.00 写进上线放行结论。
- 工具触发正向召回（§2.21）：修复前因 focus 停在 `Write-Error`，知识库中的 COM15 失败原因被判 `gap_not_covered`；修复后 active 注入 F006，seq=25、157 estimated tokens、ledger 1，重复失败未二次注入。这证明 Recall→Selection→Injection 在工具结果刺激下可以走通，但知识来自 stub、LLM 是 mock、只有一条正例，不能当质量或生产能力证据。
- 下一步：用 eval/review/form-v2*.html 取得 human_review 标签（含 uncertain/invalid_sample），在 Shadow 中做 inferred/strict/tier2 三模式并行对照并复核不一致样本，补真实执行轨迹与 known/next-decision 标注；之后才是官方插件整套 native baseline 与 Task Success。


## 2.25 KSC 1.0 与 Knowledge Validity Gate（2026-11-30）

- 按 m23354，Validity Gate 位于 Necessity、Context Awareness、Memory Gain 之前；`core/select/validity.mjs` 对 ineligible、revoked、retracted、superseded、expired、generation/revision mismatch 硬拒；unknown 默认条件化，历史查询允许旧事实但标记。
- 真机 Shadow：`session-e5182844-cf2d-4c97-b20c-7167e90e5b23`，`captureToolMaxChars 默认值和上限是多少？`，step2 Shadow 注入 F54971e3e0d（251 tokens），`validityConditional=[{reason:"unknown_validity"}]`，注入块含“知识有效性：当前有效性未记录：条件化参考”；无真实注入/账本。
- 隔离 Fact API 1945：10,429 facts / 381 topics，`generated_at 2026-11-30T07:14:22.580726Z`，真实返回 `semantics` 投影；KSC live 2/2。
- 这证明门禁顺序和标记可见性，不证明生产失效知识已被正确处理：Memory Ops KSC 仍是 IN_PROGRESS，没有生产 lifecycle/跨 Topic 取代样本。
- **Fact API v2（KSC 1.0）隔离联调**：快照 `_work/ksc-snapshot-1`，generation `gen-d71ec77d894471682c7e4dbe`，12,257 assertions / 2,049 keys / 944 relations / 864 risks，`corpus_completeness=partial`；隔离 1946 只读提供 `/v2/assertions` 等端点。Reflex `apiVersion:"v2"` 通过 `assertionToFact` 消费，强制 scope、snapshot current、generation 匹配。
- 同 prompt A/B（修复内联正文读取后）：Topic-only `session-719be38b…` 643 facts、0 errors，Topic+v2 `session-a03f38c9…` 644 facts、0 errors；两者都选中 `F3feeeb9ea8`、164 tokens、`unknown_validity`。v2 查询正常返回 2 条但没有改变选择，**本案例不证明 v2 独有召回**。
- 早先 `session-5e737463…` 选中 `asrt-3be237853d0e0d3e1808`（173 tokens）是因为 `maxTopics=5` 却只有 3 次 per-need read 预算、2 个 topic read 失败；修复后该 attribution 撤回。
- v2 搜索仍是 claim/quote/知识键上的词项计数，不是完整语义检索；`corpus_completeness=partial` 只记录不判失效。
- 证据：`docs/evidence/KSC-VALIDITY-20261130.json/.txt`、`docs/evidence/FACT-API-KSC-20261130.json/.txt`、`docs/evidence/KSC-FACT-API-V2-20261130.json/.txt`；报告 `docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md`、`docs/KSC_CLIENT_ADAPTER.md`。

## 2.26 KSC v2 Fact API 检索召回实测（2026-11-30）

- 隔离 1946（KSC 快照 `_work/ksc-snapshot-1`，generation `gen-d71ec77d894471682c7e4dbe`，11,432 assertions / 381 topics，corpus partial）在 `eval/snapshot-v2` 100 条任务、41 条正例上：v2 lexical 在 limit=5/64/200 的正例召回均为 **1/41 = 0.0244**，MRR 0.0244，平均返回 0.22/0.23/0.26，p50 226/213/229 ms。
- 41 条正例中 37 条能通过 `/v2/assertions/resolve` 找到断言，说明不是快照缺事实；查询变体（buildQuery、原始问句、focus、实体列表、attributeTokens）均未超过 1/41，唯一命中是含 ASCII 属性名的 V2-P046。
- 原因：KSC 词项索引只索引 claim/knowledge_key/assertion_type/topic_uri/conditions，不索引 source fact 原文；中文问句与短 claim/数值 quote 不重合。这是 KSC 侧检索上限，不能靠 Reflex 调 limit 或换问句模板修复。
- 结论：v2 作为断言身份/版本/lifecycle/eligibility/risk/relations 与有效性门禁来源，不作为候选召回主路径；候选召回仍由 Topic 与 FactIndex hybrid 承担，v2 空结果 fail-open 到 Topic。
- 证据：`eval/results/ksc-v2-retrieval-20261130.json`（59,044 B，`6faf9b48…`）、`eval/results/ksc-v2-query-variants-20261130.json`（52,526 B，`0b181faf…`）；脚本 `eval/run-ksc-retrieval-eval.mjs`、`eval/diagnose-ksc-query-variants.mjs`。
- 限制：机器/assistant 标签；4/41 正例无可 resolve 断言；只代表该快照与这批查询。


## 2.27 真实上下文冲突与标注注入（2026-11-30）

- 隔离 active、mock LLM、官方 0.5.42 与 Reflex 同会话；两个 stub OpenViking 端口分别提供同一 topic 的旧值/新值，强制冲突：官方上下文 seq 13 为 `max_concurrent：4`，Reflex 候选为 `max_concurrent：2`。
- 分类器正确返回 `conflicted/value_conflict`（unit seq 13，similarity 0.923）。第一版实现直接丢弃冲突组并弃权（`session-7e773715…`），Agent 保留旧值且得不到更正；这暴露了“冲突即否决”与 v3.1 §10.6 的偏差。
- 当前默认 `context.awareness.conflictPolicy="annotate"`：`knowledge_revalidated {dropped:0,annotated:1}`，决策 inject，seq 28，213 tokens，ledger `txn-4096307c…`；注入块带“当前上下文含同一属性的不同取值…请核对来源与时间后再采用”。
- 这是真实 DSH session surface（官方上下文 + Reflex 注入），但冲突由双 stub 强制、单案例、mock LLM；不证明冲突处理准确率，也不判断 2 与 4 谁更新。生产 Active/Tier2 未启用。
- 证据：`docs/evidence/CONTEXT-CONFLICT-REAL-ACTIVE-20261130.json`（2,324 B，`dbdadcff…`）；D-111；`docs/CONTEXT_AWARENESS_EVALUATION.md` §4.2。


## 2.28 真实上下文旧版本：更正与抑制两方向（2026-11-30）

- 隔离 active、mock LLM、官方 0.5.42 与 Reflex 同会话；两个 stub 端口分别提供同一 topic 的 v1.0/v2.0 值，制造两个方向。
- 上下文较旧、事实较新：`session-cd449485…`，官方 seq 13 为 v1.0 的 2，Reflex 候选 v2.0 的 4；分类 `outdated/context_has_older_value`；`knowledge_revalidated {annotated:1}`，inject seq 28、209 tokens、ledger `txn-04a2738e…`；注入块含“当前上下文含较旧版本/旧值（Fd8f915678e:1.0:2.0）”。
- 上下文较新、事实较旧：`session-8a4cddd9…`，官方 seq 13 为 v2.0 的 4，Reflex 候选 v1.0 的 2；分类 `outdated/fact_is_older_than_context`；decision abstain，reason `outdated_context`，无注入、无 ledger。
- 修复点：旧实现把所有 `outdated` 都丢弃，会把“上下文旧、事实新”的更正也丢掉；现在只抑制事实本身较旧的方向，并在日志中区分 `outdated_context` 与 `fully_known_context`。
- 这是受控 stub 两方向验证，不是生产 lifecycle/supersedes；不证明版本语义准确率。生产 Active/Tier2 未启用。
- 证据：`docs/evidence/CONTEXT-OUTDATED-REAL-ACTIVE-20261130.json`（2,923 B，`4dd9501e…`）；D-112；`docs/CONTEXT_AWARENESS_EVALUATION.md` §4.3。


## 2.29 真实 partially_known 与 condition_missing（2026-11-30）

- 隔离 active、mock LLM、官方 0.5.42 + Reflex、双 stub；官方上下文与 Reflex 事实分别构造“部分提及”和“缺条件”两种状态。
- partial `session-54057944-3bd5-429a-83d9-584f1ef9bebf`：官方上下文“OpenViking 的 max_concurrent 需要配置。”，Reflex 事实“OpenViking 的 max_concurrent：2（默认值）。”；分类 `partially_known`（increment 0.35、similarity 0.846），knowledgeGain 0.35；inject seq 28、199 tokens、ledger `txn-ba9f1b10…`；块内含“仅部分提及该事实”。
- condition `session-d046f10f-70d0-4de3-9a60-555ad88e784a`：官方上下文“OpenViking 的 max_concurrent：2。”，Reflex 事实“如果启用 VLM，OpenViking 的 max_concurrent：2（默认值）。”；分类 `condition_missing`（increment 0.5、similarity 0.727），knowledgeGain 0.5；inject seq 28、221 tokens、ledger `txn-0d00d76b…`；块内含“缺少该事实的条件/前提”。
- 修了两个真实 bug：当前用户问题被当作可见知识导致 `evidence_insufficient`；`2（默认值）` 的括号注解清理顺序错误导致假 `value_conflict`。
- 这是 stub + mock LLM 的受控两态验证，不是生产八态数据集；不证明模型因标注改变决策，也不证明真实模型的任务收益。生产 Active/Tier2 未启用。
- 证据：`docs/evidence/CONTEXT-PARTIAL-CONDITION-REAL-ACTIVE-20261130.json`（5,515 B）；D-113；`docs/CONTEXT_AWARENESS_EVALUATION.md` §4.4。


## 2.30 真实语义等价上下文：抑制重复注入（2026-12-01）

- 隔离 active、mock LLM、官方 0.5.42 + Reflex、双 stub；官方上下文 seq 13 用改写“OpenViking 的 max_concurrent 默认值是 2。”，Reflex 候选为原文“OpenViking 的 max_concurrent：2（默认值）。”。
- 分类 `fully_known`（increment 0、reason `same_assertion_visible`、similarity 0.923、knownNumbers `["2"]`、knownKeys `["max_concurrent"]`）；决策 abstain，reason `fully_known_context`；无 Reflex 注入、无新 ledger 条目；step3 不再重复建 need。
- 会话 `session-a5094ec0-2bbe-4acd-843a-41d6816dec76`。这是“已知知识抑制”的正向真实执行证据，但改写由机器构造，不是人工语义等价标签。
- 守卫条件窄（共享实体、同版本、相似度 ≥0.55）；不宣称跨语言/广义改写准确率，也不证明模型使用了官方上下文或获得任务收益。生产 Active/Tier2 未启用。
- 证据：`docs/evidence/CONTEXT-EQUIVALENT-REAL-ACTIVE-20261201.json`（3,230 B）；D-114；`docs/CONTEXT_AWARENESS_EVALUATION.md` §4.5。

## 2.31 真实压缩后 visibility_unknown（2026-12-01）

- 首轮 active 会话注入 Fc631569c41（seq 25，180 tokens，txn-e1e30894...），宿主 compactRegion(11,30) 将其覆盖，shadowed [11,12,13,18,22,25,26,30]。
- 发现并修复真实状态 bug：恢复进程的 recoverSurfaceInjections() 只按 append 事件重建注入，未尊重新出现的 surfaceOp.replace 区间，把已被压缩的 seq 25 重新写回 injectedSeqs；后续回合一直 already_injected，无法重新召回，也到不了 visibility_unknown。修复后跳过落在 replace 区间内的插件块，新增单测。
- 修复后恢复同一 session，prompt“COM15 打开失败的原因是什么？”（turn 6）：step1 no_candidates；step2 分类 visibility_unknown（increment 1、reason context_visibility_unknown、candidates 3、known 0），决策 inject Fc631569c41，seq 111、180 tokens、txn-f8986d72...；context units 19 / visible 12 / summary 1 / unknown 6。
- 会话 session-88f2f2eb-3620-447d-936f-246c88466478。第二次压缩在 step3 立即覆盖 seq 111，故证据是 step2 决策与已提交账本行，不是之后表面。
- 限制：stub 后端、mock 摘要（刻意不含 COM15）、mock LLM；follow-up 提问由本轮调查发起；不证明真实摘要器、真实模型或任务收益。生产 Active/Tier2 未启用。
- 证据：docs/evidence/CONTEXT-COMPACTION-VISIBILITY-20261201.json（7,914 B，SHA256 24254A48...BDB7）；D-115；docs/CONTEXT_AWARENESS_EVALUATION.md §4.6。

## 2.32 真实模型 Task Success pilot：工具步骤后的按时注入（2026-12-01）

- 目的：补 E7 的真实模型端到端证据。本地 Ollama `qwen3.5:4b-32k`（num_ctx 32768）+ 真实 OpenViking 0.5.3 只读快照 + 实验 FactIndex（1,537 facts，BGE-M3 dense + BM25 + RRF）；A 臂不加载 Reflex，B 臂加载 Reflex active + FactIndex，两臂提示词相同，都先调用成功的 `working_directory`（省略 cd），再回答一个单值配置问题。
- 原始结果：A 0/3、B 3/3。T1 Phase 4.2 max_tokens：A 32768 / B 6000（F007 `Ff9484cc511`，180 tokens）；T2 配置回读 timeout：A 5000 / B 900（F012 `Fa25c513d9e`，183 tokens）；T3 commitTokenThreshold：A 1500 / B 8000（F008 `F8bdf5badf8`，175 tokens）。**标签审计后 T2/T3 不成立**，见 §2.32.2。
- 机制：三个 B 会话都是 step 1 `no_candidates` → 工具成功（isError=false）→ step 2 注入；FactIndex 查询 148–231 ms 返回 64 条候选；注入块带来源 URI、native id、revision 与 conditional（lifecycle unknown）标注。
- 关键对照：同一 commitTokenThreshold 问题在 Topic-only B 运行（`session-9cbfb6e3-0b79-4cc8-b2c1-93a8c2542e1b`）中 focus 已正确但 25 个 topic 候选全部 entity=0，最终输出 5；接 FactIndex 后 step2 注入 F008，输出 8000。这证明事实级召回补回了 Topic Top-5 的遗漏，而不仅是改了措辞。
- 限制：n=3、单模型、单 prompt 模板、任务在早前失败案例上选定、非盲测、非人审；注入事实 lifecycle=unknown（conditional）；FactIndex 是实验派生索引，不是生产 Fact API/Registry；不证明真实用户 Task Success、Steps/Wrong-path 收益或生产 Active/Tier2。审计后 T2 是旧值、T3 是属性归属错误，不能算干净成功。
- 证据：`docs/evidence/TASK-SUCCESS-OLLAMA-20261201.json`（8,010 B，SHA256 7867a59d...92a0）、`-decisions.jsonl`（11,668 B）、`-ledger.jsonl`（3,169 B）、标签审计 `TASK-SUCCESS-LABEL-AUDIT-20261201.json`（3,247 B，SHA256 BC9C6E48...030E）；快照 `eval/snapshot-live/`；D-116/D-118；详见 [TASK_SUCCESS_PILOT_REPORT](TASK_SUCCESS_PILOT_REPORT.md) §9。

### 2.32.1 扩展 3 个任务与 4 个真实修复（同日）

- 追加 T4/T5/T6，仍用相同 prompt 模板与 FactIndex。结果不是 3/3：T5 成功（A 50 / B 0.0，注入 F052，234 tokens，seq 13）；T4 为 **ambiguous**（注入 F054，268 tokens；同一事实同时写“默认 5.0”和“后来提到 30.0”，B 输出 30 可解释为当前有效值）；T6 为 **grounding miss**（A 8081 / B 80；FactIndex 返回 64 候选，但问题属性“健康检查端口”未字面出现在只给 URL 的事实里，gate 以 gap_not_covered 弃权）。
- 扩展运行暴露并修复 4 个缺陷：`cleanAttribute` 未剥离尾部“默认/当前/目前”；`META` 把裸“提到”当元评论，使“把 timeout 提到 30.0”被判 comment；`attributeTokens` 未取最后一个“的”后的属性段；`FactIndex.load` 未重算 `assertionType`，旧索引元数据继续阻止已修复事实。
- 结论：事实级召回之后仍存在“属性语义覆盖”缺口；T4 暴露同一事实混合默认值与变更值，应按原子事实/生命周期拆分，而不是调阈值。新增 n=3 中 1 成功、1 ambiguous、1 失败，不能提高成功率口径。
- 证据：`docs/evidence/TASK-SUCCESS-OLLAMA-20261201-extension.json`（4,052 B，SHA256 0402ec19...45fa）、`-extension-decisions.jsonl`（117,425 B，75edf0c0...ba26）、`-extension-ledger.jsonl`（2,936 B，2f1bccd6...2756）；会话 T4 `session-76c01f41-…` / `session-8e18b02a-…` / `session-99c0176d-…`，T5 `session-b83abbca-…`，T6 `session-ab4d32c0-…`；D-117。

### 2.32.2 标签审计与修复后复跑：原始 3/3 → 修复前 2/6 → 修复后 3/6（2026-12-01）

- T2 的 expected 900 是旧值：F012（sourceOrder 15）是较早的“配置回读”观察，F059（sourceOrder 67）明确写 `timeout 900 → 300，重试 1 → 2`，F046 也写 `timeout/重试：300 / 2`。B 注入旧事实并输出 900，按当前值判错；原标签不成立。
- T3 的 `commitTokenThreshold` 属于 DSH 官方插件配置（`dsh-plugin-config.md`），不是 OpenViking 属性；F027/F034 明确说 8000 与 20000 仍无法区分。问题本身把 owner 写错，不能算干净成功。
- 审计后：A 0/6；B 明确成功 2/6（T1、T5）、ambiguous 3/6（T2、T3、T4）、failure 1/6（T6）。原始证据 JSON 不改写；审计为 assistant_curated，不是人审。
- 结论：T2 暴露“找到相关事实但选到旧版本”，T3 暴露“问题 owner 错误”；两者都是选择层/标签层缺陷，不能用提高注入率或调阈值掩盖。证据 `docs/evidence/TASK-SUCCESS-LABEL-AUDIT-20261201.json`（3,247 B，SHA256 BC9C6E48100195071CFA783D8DA73A504E1D4E63D54973011E271CCADD4D030E）；D-118。
- 修复后复跑（D-119）：焦点优先属性名、格式指令不再生成约束 need、数值改值推断 parameter、FactIndex 加载重算 answersGap、实体门接受 structure.focus、dsh-*.md 无显式 owner 时归 DSH。T2 注入 F059 `F66425e094a`（35 tokens）并输出 300；T3 知识 need 弃权 `gap_not_covered`，不再注入 DSH 事实，但问题本身无效仍是 ambiguous。修复后 A 0/6；B 明确成功 3/6（T1、T2、T5）、ambiguous 2/6（T3、T4）、failure 1/6（T6）。证据 `docs/evidence/TASK-SUCCESS-FIX-20261201.json`（5,638 B，SHA256 e113073d183b7c4226336ebcf99cd03956c0510698bc78a8b97dacea494eccf6）；T1 `session-71ec4d35-…`、T2 `session-d6314556-…`、T3 `session-78fb048c-…`、T4 `session-0ca3a0ca-…`、T5 `session-6b6cc0b9-…`、T6 `session-bcebc039-…`；仍为单次复跑、非盲测、非人审。

## 2.33 当前代码的联合检索复核（2026-12-01）

- 同一批 v2 100 任务、真实 OpenViking 0.5.3 `find`（top5、`read_content:true`、scope `viking://user/admin/memories/topics/openviking/`）；候选池只来自返回 topic 正文，不回填 expected fact；A–H 臂共用同一候选池。
- Topic top5 端到端：avgTopics 4.97、avgCandidates 352.15、errors 0、retrievalRecall 0.2927、decision 0.73、expected-fact 0.67、injection precision 1.00、abstain 1.00、injectedTokens 1,563。
- 臂结果：E_reflex 注入 14/100 任务、14 事实、task 级注入精确率 1.00、false 0、1,251 token；B/C/D 注入 91/91/100 个任务、false 53/53/59、token 16,104/46,206/3,328,805；F 去掉 gap 门后退化到 B 级（false 53、精确率 0.4176），说明知识缺口门仍是主要载荷路径。
- G_seed4 与 E 相同：`select.groupGeneration.enabled=true` 后 group 路径取代 legacy `seedCap`，旧 11-30 的 G 结果（29 facts / 2,225 token）只作历史。H_no_rent 与 E 相同，因为该数据集每任务一个 need、预算不紧，租金未绑定。
- 限制：100 条为 v2 机器/assistant 标签，不是人审或 Task Success；OpenViking 生产语料与检索顺序会漂移，跨日期数字不可直接比较；fact token 是 statement 估算，不含注入块框架。
- 证据：`eval/results/selection-v2-retrieval-top5-20261201.json`、`eval/results/arms-retrieval-top5-20261201.json`；JOINT_EVALUATION_REPORT §7.7。

## 2.34 Shadow 窗口随真实时间推进（2026-12-01）

- 同一代码版本窗口（since `2026-11-29T11:12:08Z`，codeVersion `4ecc01b`）截至 `2026-11-30T21:28:03Z`：**1.43/14 天**，6,652 次 shadow pre-step，27 个 session；排除切点前 3,955 条。窗口按实际首末事件计算，不是日历覆盖。
- 40 条 admitted need：tool-result 18、user-message 22；按 kind recovery 17、knowledge 18、constraint 3、counterevidence 2；按 gap failure_cause 17、definition 15、parameter 3、condition 3、counterexample 2；长用户消息（>800 字）6/22。
- 决策：6,652 次 pre-step 全部弃权，0 注入；弃权原因 no_candidates 18,901、gap_not_covered 6,895（按 need 累计）。候选可用 35/40=0.875、answered 35/40=0.875、never available 37（按窗口步骤口径）；异步召回 102 个样本 p50/p95 181/753.2 ms、max 3,122 ms；租金 0。
- 解释边界：0 注入不等于“正确弃权”；它说明当前真实桌面负载下 K=0 门没有放行任何事实，也说明尚未观测到真实注入收益。27 个 session 包含本 agent 自己的诊断会话，不是纯用户工作负载；候选 OTR 高而注入 OTR 0，损失在必要性/知识缺口判定层，而不是召回层。
- 与 2026-11-29 的 0.18 天/1,082 次相比，时间推进来自真实运行，不是补造日志；仍远低于 14 天，不能解除 shadow-window 门禁。
- 证据：`eval/review/shadow-window.json`、`eval/review/shadow-metrics.desktop-latest.json` / `.md`；D-073/D-085。

## 2.35 Shadow 需求质量审计：0 注入的归因（2026-12-01）

- 对 1.43 天窗口内 40 条 `need_admitted` 逐条匹配 `pre_step_decision` 候选池与弃权原因；候选 ID 用 `eval/snapshot-v2/facts.jsonl` 映射（620 个唯一 ID 中 341 个可映射，55%）。标签为 assistant_curated，不是人审。
- 结果：29 条 `no_candidates`、11 条 `gap_not_covered`、0 注入；18/40 的 focus 是 `code`、`TypeError`、`danger-full-access`、`LYM`、`这里` 等通用/临时词。
- 自动标记的 3 个“潜在选择遗漏”逐条复核后全部为假阳性：focus 词面出现在无关事实里（例如 `danger-full-access` 出现在 `ov language` 的 ACL 事实中），而 need 本身是本 agent 自己的代码/命令语法错误。
- `no_candidates` 的主因是时序：同一回合多条 blocking need 时 `sync_turn_suppressed why=budget_exhausted`（每回合同步后端调用上限 1），异步召回 3,122 ms 后才就绪，pre-step 已用空候选池弃权；下一步 `abstain_no_gap_coverage` 记录 64 个候选，证明候选池后来存在。
- 结论：本窗口 0 注入不能当作“正确弃权率 100%”，也没有证据表明存在系统性选择遗漏；它主要是自诊断负载、通用 focus 与同步预算时序的结果。需要真实用户工作负载与更长窗口才能估计必要注入/正确弃权比例。
- 证据：`docs/shadow-need-audit-20261201.md`、`eval/results/shadow-need-audit-20261201.json`、`eval/audit-shadow-needs.mjs`；D-073/D-085。
## 2.36 E3 绑定对抗集：78 条（2026-12-01）

- 新建 `eval/binding-cases.json`（60 条注入 + 18 条弃权对照，labelSource=assistant_curated）与 `eval/run-binding-eval.mjs`，用生产选择器在 oracle 候选池上评估。
- 60 条注入覆盖 same_name_diff_entity 8、same_entity_diff_attribute 8、unit_mismatch 6、version_current_vs_old 8、current_vs_recommended 6、config_vs_physical_capability 6、condition_missing 6、meta_fact 6、negation_hypothesis 6；18 条弃权覆盖 owner/unit/condition/stale/meta-hypothesis 明显错配。
- 结果 78/78（inject 60、abstain 18、expectedHit 78、distractorHit 0）。修复包括绑定词形、属性 token 回退、单位硬门、结构化条件、recommendation 可用性与历史 lifecycle 排序；期间发现并修复“整条事实单位污染多键事实”的真实回归，v2 oracle 从 0.95 恢复 1.00（5,111 tokens）。
- 这不是 E3 完成：oracle 候选池不测真实检索；60 条注入全为 inject，不测歧义问题弃权；标签非人审；单次运行。证据 `eval/results/binding-benchmark.json`、`eval/results/selection-v2-20261201-binding-fixed.json`；D-120。
## 2.37 E4 上下文感知基准：80 条（2026-12-01）

- 新建 `eval/context-benchmark-cases.json`（8 态 × 10，assistant_curated，lexical 模式）与 `eval/run-context-benchmark.mjs`，用生产 `ContextKnowledge.classify` 分类。
- 修复前：stateAccuracy 0.875、NovelKnowledgeRecall 0.846、FalseSuppressionRate 0.154；10 条 partially_known 全被判 fully_known（旧逻辑“任一共享数字即完整已知”）。
- 修复：`core/context/awareness.mjs` 要求全部 fact pairs 与 numbers 被可见上下文覆盖才 fullCoverage，否则 partially_known（increment 0.35，返回 missingKeys/missingNumbers）。修复后 80/80：KnownSuppressionRate 1.00、NovelKnowledgeRecall 1.00、FalseSuppressionRate 0。
- 限制：案例由助手构造且修复在结果之后完成，80/80 是回归基准而非独立验证；lexical 无 embedding；不覆盖最终注入格式/预算/真实 Agent 决策；非人审。证据 `eval/results/context-benchmark.json`；D-121。
## 2.38 E5 Memory Gain 基准：40 条（2026-12-01）

- 新建 `eval/build-memory-gain-benchmark.mjs` 生成 `eval/memory-gain-cases.json`：40 条 = 8 类 × 5（multi_need_dedupe、tight_budget、known_overlap、dependency_closure、evidence_ordering、empty_set、rent_ordering、known_dependency），labelSource=assistant_curated。
- `eval/run-memory-gain-benchmark.mjs` 用生产 normalizeConfig/createNeed/select/FactGraph/ContextKnowledge；检查决策、期望/禁止事实、组数、拒绝原因、≤600 token、组原子性（未截断）与 known dependency 审计。
- 首次 35/40：known_overlap 0/5。根因不是 Memory Gain，而是协调属性问句“topK 的默认值和上限分别是多少？”被 `attributeTokens` 当作一个不可匹配短语，两条 sibling 事实都过不了 grounding。
- 修复 `core/select/grounding.mjs`：`cleanAttribute` 去掉尾部“分别/各自”；`attributeTokens` 在捕获短语含“和/与/、/以及”时按属性拆开；`parameterSupport` 对协调列表保留“默认值/上限”等限制词（单个泛化词仍走 generic 路径）。新增回归测试“a coordinated attribute question grounds facts for either attribute”。
- 修复后 40/40：inject 30、abstain 10、1,274 tokens；8 类均 5/5。
- 限制：全部合成 assistant_curated、oracle 候选池（不回填期望事实）、单次运行；不测真实检索/真实 Agent 决策；known/known-dependency 的上下文由测试构造；不是人审或 Task Success。证据 `eval/results/memory-gain-benchmark.json`（18,024 B，SHA256 c6eadff1…）、`eval/results/memory-gain-benchmark.md`；D-122。

## 2.39 E6 Runtime Delivery：真实审计日志的按时送达（2026-12-01）

- 新增 `eval/runtime-delivery.mjs` 与 `eval/lib/delivery-metrics.mjs`：只读真实 `decisions.jsonl`（含轮转段）与 `injection-ledger.jsonl`，不补造时间戳、不把离线回放当运行时观测。候选按时 = need 首次 `pre_step_decision` 时已有候选；迟到 = 后续步骤才出现；从未 = need 消失前没有候选。注入按时 = ledger 落账不晚于该 session 注入决策后的首个 `assistant_usage`。
- Shadow 官方窗口（since 2026-11-29T11:12:08Z，codeVersion 4ecc01b）：40 条 need，按时 11、迟到 24、从未 5；候选 OTR 0.275、最终可得 0.875；blocking 20 条中按时 10（0.50），non-blocking 20 条中按时 1（0.05）。候选延迟 p50 20,643 ms、p95 2,424,581 ms（35 个有候选样本）。
- 5 个 active 探针目录（2026-11-27–11-30，跨多个 commit）：202 条 need，按时 86、迟到 86、从未 30；候选 OTR 0.426、最终可得 0.852；40 次注入全部按时落账，注入延迟 p50 5 ms / p95 8 ms。blocking 102 条中按时 59（0.578）、注入 13；non-blocking 100 条中按时 27（0.27）、注入 27。
- 修复真实账本粒度缺陷（D-123）：一个格式化块可覆盖多个 group/need，但 `controller.attempt` 只把 `groups[0].need` 传给 transaction，ledger 只记单 `needId`，导致 2026-11-27 的 `txn-10bbf8dd…` 只归属第一个 need、第二个 need 被误报 missing injection。现 transaction/ledger/persistence/recovery 记录 `needIds`（保留 `needId` 兼容），分析器对旧行按产生该事务的决策 groups 归属。结果 39 条 ledger 行覆盖 40 个 need 级注入，missing 0；这不是投递失败，也不是新增一次注入。
- 解释：候选按时率低而最终可得率高，说明异步召回大多晚于首次决策；1.0 的注入 OTR 只说明“已有候选后落账很快”，不能当召回成功率。blocking need 的按时率更高，与每回合 1 次同步后端调用有关。
- 限制：非受控 A/B；active 目录跨多个代码版本且含自诊断流量；时间戳只反映插件观测点；注入 deadline 用下一次 `assistant_usage` 近似；不回答事实是否正确/被使用，也不满足 14 天 Shadow 门禁。
- 证据：`eval/results/runtime-delivery.json`（12,025 B，SHA256 815079DE…）、`eval/results/runtime-delivery.md`；测试 `docs/evidence/tests-full-20261201aq.txt`（标准 456/438+18）、`tests-full-20261201ar.txt`（live 456/456）；报告 `docs/RUNTIME_DELIVERY_REPORT.md`；D-123/D-124。

## 2.40 E1 Need Detection 基准：100 个决策点（2026-12-01）

- 新建 `eval/build-need-benchmark.mjs` 生成 `eval/need-cases.json`：100 个决策点 = 50 正例 + 50 负例，10 类各 10。正类 question / constraint / correction / history_reference / tool_error；负类 format_instruction / acknowledgement / routine_instruction / successful_tool / delegated_envelope。30 条取自真实会话摘录（tool_error 10、successful_tool 10、delegated 10），70 条为合成场景；labelSource=`assistant_curated`，rubric `need-rubric-v2`。runner `eval/run-need-benchmark.mjs` 复刻 app 的 stimulus 构造（delegated/checkpoint 在 pre-step 前抑制，tool-result 用 pickErrorFocusEntities/novelEntities/isInvestigativeTask/toolQuestion）。
- 首轮（修复前）：precision 0.9245、recall 0.98、F1 0.9515、accuracy 0.95、specificity 0.92；kindAccuracy 0.98、gapAccuracy 0.94。4 个 FP 全部是输出/执行格式指令被 R2 当约束（“只回答数字，不要解释。”“不要输出推理过程。”“不要解释原因，直接给结论。”）或 imperative check 被 R1 当知识问题（“检查 git 工作树是否干净。”）；1 个 FN 是“不要重复执行同一条命令”被 R2 负向前瞻排除，复核后判为执行格式指令，改标负例；2 个 gap 错误来自历史问句期望固定为 definition。
- 修复 `core/need/detector.mjs`：R2 的“不要”负向前瞻扩到解释/说明/输出/打印/展示/回复/回答/给出/返回/推理/思考/分析/写；R1 增加 imperative 前缀守卫（检查/确认/查看/验证/测试/运行/读取/列出/统计/跑/执行），但带问号的“工作树是否干净？”仍产生 knowledge need。`eval/build-need-benchmark.mjs` 把历史问句期望 gap 改为 `questionGap(text)`，并替换 1 条格式指令正例。新增 detector 单测 2 条。
- 修复后回归 100/100：precision/recall/F1/accuracy/specificity 1.00，kindAccuracy 1.00、gapAccuracy 1.00、overGeneration 0；10 类均 10/10。
- 真实负载回归：同一 24 会话 v9 集合、`EVAL_MAX_RETRIEVALS=0` 只跑检测，admitted 28（R5 20、R13 2、R3 4、R1 1、R2 1）；把检测器临时回退到 E1 修复前再跑仍是 28，说明本轮修复没有改变该负载的 need 数。旧 `workload-replay-v9.json` 的 29 条来自更早的检测器版本（R13 5、R3 5、R5 18），不能归因于 E1。
- 限制：30% real_excerpt + 70% scenario，不是真实负载流行率；标签为 assistant_curated，不是人审；修复后 100/100 是回归基准，不是独立验证；不测检索、选择、注入或 Task Success。
- 证据：`eval/need-cases.json`（446,766 B，SHA256 775316B3D06AFE0ADA737F459240AA54C42EF8DD1B4E6ECE44D4A197F20CFA56）、`eval/results/need-benchmark.json`（52,046 B，0C28CB14…）、`eval/results/need-benchmark.md`；回放 `eval/results/workload-replay-need-e1-v9.json`（110,961 B，65AC331C…）与修复前 `workload-replay-need-before-e1-v9.json`（110,961 B，DA99576D…）；D-125。

## 2.41 E2 Fact Retrieval 基准：六模式、Topic 深度与绑定检索（2026-12-01）

- 在 2026-11-29 冻结的 `eval/snapshot-v2`（782 facts / 14 topics / 100 tasks / 41 正例）上汇总六种检索模式：topic5、dense5/64、bm25_5/64、hybrid5/64、topic5+hybrid64。候选池不回填 expected fact；负例不进入 recall 分子。
- 结果：topic5 的 topic recall 0.439（冻结快照口径）；dense5 recall@5 0.7805、dense64 @64 0.9756；bm25 1.00（关键词泄漏，不作生产能力）；hybrid5 0.9512、hybrid64 1.00；topic5+hybrid64 @64 1.00 但候选均值 544.62、p50 101 ms。答案级：dense64 0.925、hybrid64 0.95、topic5 0.45。
- 真实 Topic 深度复测（当前生产 topics，同一 100 tasks）：depth 5/8/14 的 topic recall 0.2927/0.3659/0.6341，平均正文 61,480/101,074/170,448 字符，p50 76/90/109 ms。深度能补回但成本约 2.8×；与冻结快照 topic5 0.439 的差异主要是生产 topics 增长导致的快照漂移，不是算法退化。
- 绑定事实检索压力测试（E3 的 138 条唯一事实，60 条应注入案例）：dense recall@1/3/5 0.6667/0.9167/0.9833、MRR 0.8102；bm25 0.6833/0.9833/1.00、0.8339；hybrid 0.6500/0.9500/0.9833、0.8155。约 1/3 案例中同属性干扰排在期望事实前，说明 E3 的 78/78 不能归功于检索，选择层的 grounding/owner/单位/版本/条件仍是必要环节。
- 索引成本：10,924,323 B、782 facts、vector 6,406,144 B；全量 build 51,520 ms、load 97 ms；更新 10 条（含 embedding）593 ms、save +45,006 B；删除 10 条 8 ms。
- 未完成：冻结快照没有 dependency 边、v2 任务只有单事实 acceptable 集，因此**没有计算 semantic sufficient fact set recall**；`retrieval-sufficiency-20261201.json` 只作口径检查（sufficient set 平均 1.0），不作为 E2 结论。也没有 held-out 改写集与 Task Success。
- 证据：`eval/results/fact-retrieval-v1.json`（A74910D6…）、`eval/results/topic-depth-20261201.json`（37B23753…）、`eval/results/binding-retrieval-20261201.json`（CB64FE56…）、`eval/results/fact-index-update-cost-20261201.json`（25092CA3…）；报告 `docs/E2_RETRIEVAL_BENCHMARK.md`；D-126。

## 2.42 E7 Task Performance：真实模型 A/B/C/D/P pilot（2026-12-01）

- 9 个真实配置问题（T1–T9，`eval/task-performance-cases.json`），本地 Ollama `qwen3.5:4b-32k`，真实 OpenViking 0.5.3 只读；统一 prompt 要求先调用一次 `working_directory` 再只回答数字。
- A 无记忆 vs B Reflex active + FactIndex（9 任务）：A success 0、wrong 6、ambiguous 2、failure_grounding 1；B success **5**、wrong 1、ambiguous 2、failure_grounding 1；B 有注入的会话 6 个，p50/p95 26,441/130,520 ms，A 35,114/146,368 ms。D 每次工具后无差别检索：0 success、6 wrong、2 ambiguous、1 failure，7 个任务有注入，p50/p95 40,749/57,721 ms。
- B 的 5 个 success（T1/T5/T7/T8/T9）都注入了期望事实；唯一 wrong 的 T2 没有注入（gap_not_covered），是模型弃权后自行幻觉“5 秒”，不是错误注入；T4 注入了同一 ambiguous 事实（5.0/30.0），仍按审计记 ambiguous；T6 两臂都无注入且答错，与 E2 的 grounding miss 一致。
- C 官方 Auto Recall（官方 0.5.42，autoRecall=true、autoCapture=false，隔离 `OPENVIKING_CLI_CONFIG_FILE`，2026-12-02 补齐到 9 任务）：**success 0/9**（wrong 5、ambiguous 2、failure_grounding 1、empty/timeout 1），p50/p95 106,164/200,050 ms；官方 recall 在这 9 个域配置问题上都没有把期望事实带进上下文（T6 与 Reflex 的 grounding miss 同源），T5 超过 200 s 上限。仍不证明官方插件整体无效。
- D 用 eval-only probe `probe/indiscriminate-recall.mjs`：每次 `tools/result` 后查真实 OpenViking find，把最多 5 个 topic 的原始片段（每个 400 字）注入下一次 pre-step，没有 Need/grounding/Gain/预算；7/9 任务有注入，但 0 success。说明“有检索/有注入”本身不等于任务收益，本 pilot 的收益来自事实级选择而不是无差别片段。
- P Proposed Reflex + Memory Gain（显式 `select.knowledgeWeight: 0.2`）与 B 在 9 任务上结果和注入事实完全相同（success 5、wrong 1、ambiguous 2、failure 1；5 个 success 的 fact id 与 B 逐一相同）。本组任务没有触发已知重叠/多组竞争，不能据此评价增益项。
- 限制：每任务每臂 1 次、非盲测、4B 模型；T3/T4 本身 ambiguous、T6 是 grounding failure 对照，严格可比的 6 个任务中 B 为 5/6、A 为 0/6；未测 token 成本、重复工具、历史利用率；标签为 assistant 审计，不是人审。不是生产能力或放行证据。
- 证据：`eval/results/task-performance-ab-20261201.json`（A54107C5…）、`task-performance-ab-20261201.md`、`task-performance-c-20261202.json`（9 任务合并，来源 `task-performance-c-20261201.json` + `task-performance-c-20261202-rest.json`）、`task-performance-d-20261201.json`（0A2941DE…）、`task-performance-p-20261201.json`（6A663B20…）；报告 `docs/E7_TASK_PERFORMANCE.md`；D-127。

## 2.43 E2 语义充分集：引用闭包检索（2026-12-01）

E2 原来只有单事实 recall，本轮用真实 topics 的 `见 Fxxx` 引用补测“检索是否带回支撑事实”：

- 40 条案例（58 条可解析引用闭包中取前 40），充分集 = seed + 被引用事实；语料 33 docs / 1,963 facts；FactIndex BGE-M3+BM25+RRF top64；topic 路径真实 OpenViking find top5；两种查询 claim / entity。
- **claim 查询**：topic5 set recall 0.425；hybrid@64 **0.95**；topic5+hybrid **0.975**；seedOnly 0.05。
- **entity 查询**：topic5 0.40；hybrid@64 **0.65**；并集 **0.775**；seedOnly 0.35。
- 事实级检索能找回 seed，但不一定带回支撑证据；entity 查询 35% 只返回 seed。Topic5 单独会漏 59% 的充分集。
- 限制：`见 Fxxx` 不总是语义证据（SUF-015 指向下一轮记录）；required_condition 同 topic 可解析样本为 0；案例自动生成、非人审；语料是子集；claim 查询是 claim-anchored。0.95/0.65 是引用闭包召回，不是严格证据召回，也不是 Task Success。
- 报告 `docs/E2_RETRIEVAL_BENCHMARK.md` §4.5；D-129；证据 `eval/sufficiency-cases.json`（SHA256 54836a7e…ff82）、`eval/results/sufficiency-20261201.json`（SHA256 6d4cdaf7…d0d2）。

## 2.44 E8 Memory Evolution：50 步 Registry/KSC 演进（2026-12-01）

- 50 步隔离演进（改值/加/删/重命名/移动/重复/冲突/保留/回退/无变更），每步 registry_sync，每 5 步全量重建 + KSC 快照。
- 结果：0 错误；facts 计数 50/50；active fact 集合与全量重建 10/10 一致；未变更事实 assertion_id 稳定 267/267；同 key 冲突 9/9 confirmed；删除 5/5；最终 corpus complete、pending_evolution 0。
- **关键发现**：index_digest 10/10 不等，但 active 集合 10/10 相等——增量 Registry 保留 retired 墓碑（累积到 63），全量重建为 0。不能用 index_digest 比较增量/全量；应比较 active 集合，并需要墓碑压缩策略。
- 限制：合成语料；只测 Registry+KSC 不变量；未跑 Fact API/Reflex active/自动整合/CAS/崩溃恢复；冲突只验证标注不验证裁决；不是 24h Worker 或 14 天 Shadow。
- 报告 `docs/E8_MEMORY_EVOLUTION_BENCHMARK.md`；D-130；结果 `eval/results/memory-evolution-20261201.json`（SHA256 3e33984d…c617）。

## 2.45 E1 真实工作负载 Need Detection（2026-12-01）

- 32 个真实会话 / 8 workspace 中按 sha1 确定性抽取 30 user-message + 30 tool-result，共 60 个决策点；标签 `assistant_curated`、rubric `real-need-rubric-v1`。
- 结果：10 正例（user 8、tool 2）、0 FP、0 FN，precision/recall/accuracy 1.00；user 与 tool 分项均 1.00；22 条 user 负例（18 delegated/checkpoint）与 28 条成功工具结果均未触发。
- 首版把 investigative success 标 need，tool recall 0.2（8 假阴性）；改保守口径后出现 2 个 FP（`{"recorded":true}` 触发 R13）。新增 `isStatusOnlyOutput` 并在 R13 排除，复跑 60/60。该修复在观察 FP 之后完成，不是独立盲测。
- 限制：仅 10 个正例、2 个 tool 错误；本机开发负载；离线重放；不测检索/注入/OTR/Task Success；标签非人审。
- 报告 `docs/E1_REAL_WORKLOAD_BENCHMARK.md`；D-131；结果 `eval/results/need-real-benchmark-20261201.json`（SHA256 ad807938…3872）。

## 2.46 E8 演进传播：Executor → Registry → KSC → Fact API（2026-12-01）

- 隔离 2-topic / 5-fact fixture，三次 Executor 操作（同 topic dedup、跨 topic dedup、同 subject supersede）后重建 Registry + KSC；不连 OpenViking、不调 LLM、不写生产。
- **8/8 检查通过**：操作 completed、不删除事实、三种标记写入、陈旧提案返回 `idempotent_existing`、KSC 识别 `已取代` → `superseded`、建立 successor 链接、`已合并` 断言投影为 `superseded`、建立 SUPERSEDE 关系（3 条）。
- 修复（D-133）：新增 `memory_ops/ksc/markers.py` 把标记解析成显式 relation hint；`relations.py` 允许 `explicit_marker` 满足 SUPERSEDE 的 `effective_time` guard；pipeline 在 revision 分配前投影；并修 user-space 不一致（`registry_sync`/`ksc.pipeline`/`project_registry` 支持 `--user-space`，此前 `admin` 默认会把隔离 URI 改写）。
- 隔离 Fact API v2 同一快照：4 条 assertion 中仅 1 条 `current`（canonical beta F002，200 ms），3 条 `superseded`；`status=current` 只返回 canonical，`superseded_by` 可跟随。消费端证据 `docs/evidence/E8-KSC-MARKERS-FACTAPI-20261201.json`（SHA256 112200cf…6a49）。
- 限制：5-fact 合成 fixture、手工提案、不验证自动发现/LLM 裁决/CAS/Canary/崩溃恢复；`已合并`→SUPERSEDE 是消费端语义选择，不等于 Consolidator 质量已验证；不是生产语料统计。
- 报告 `docs/E8_EVOLUTION_PROPAGATION.md`；D-132（缺口）与 D-133（修复）；结果 `eval/results/memory-evolution-propagation-20261201.json`。
## 2.47 E8 消费端：Reflex 只注入 KSC canonical 事实（2026-12-01）

- 目的：E8 前两段只证明 Executor 写入后 Registry/KSC 的传播和 Fact API 的静态返回，未证明 Reflex 运行时真正消费。本段用 Reflex `active` + Fact API v2 隔离服务跑真实 headless DSH。
- 隔离 Fact API v2 健康：`registry.ok=true`、`snapshot_status=current`、`schema_version=fact-api-v2`、assertions=5；对「控制周期」全量查询返回 4 条，其中 1 条 `current`（`asrt-492818…`，200 ms）、3 条 `superseded`，旧 137 ms 断言的 `superseded_by` 指向 canonical。
- Reflex 会话 `session-015c29ec-3874-433c-a5f4-6f5299f95ef3`（prompt「控制周期是多少？只回答数字和单位。」）：step1 异步召回 `facts=1`；step2 `decision=inject`，候选只有 `asrt-492818c058a8ceec8355`，注入 seq=25、132 tokens、statement「控制周期为 200 ms。」；解压 surface 后注入块不含 137 ms。
- 对照：关闭 Fact API 的同 prompt 会话 `session-3229d73a-c0a8-4532-823b-7de7050cc3ba` 两步均 `abstain/no_candidates`，无注入无账本。该案例中原生 Topic 路径对隔离 `topic-verify` 命名空间返回 403，所以结论限于 Fact API 路径，不外推生产 Topic 召回。
- 8/8 机器检查通过；证据 `docs/evidence/E8-CONSUMER-REFLEX-20261201.json`（43,356 B，SHA256 c34975aac26660157d81c02bf8c24cd3a666a17da43433c74d65bf5eac183251）。
- 限制：5-fact 合成 fixture、mock LLM、两步会话、隔离命名空间；不是 Task Success，也不是人审。

## 2.48 Topic-only 旧事实的后继解析与已知抑制（2026-12-01，隔离真机）

- 目的：补上“Fact API `status=current` 返回 0，只有 Topic 旧事实”的路径；这是 P036 要求的实际 Recall pipeline，而不是直接调用 `search` 看返回值。
- fixture：隔离 `topic-verify/ovtest`，alpha F001=`timeout=900 秒`，beta F001=`timeout=300 秒`；Executor 执行 SUPERSEDE，KSC 以 `--commit-authority isolated_eval` 构建（2 facts / 1 committed relation；旧断言 `superseded_by=[asrt-ae769…]`；新断言 `unknown/conditional`）。
- 场景 A（Topic 旧事实 + API current 为空）：`resolve` 得到旧断言 superseded，`current` 得到 300 successor；Reflex 把 KSC 生命周期附着到原 Topic 候选，validity gate 以 `stale_lifecycle` 拒绝 900；step2 只注入 300（seq 25、161 tokens、条件化 marker），注入块不含 900。会话 `session-bd54c814-c5ca-4e59-86b7-9e3eda8ae932`。
- 场景 B（官方插件已把 300 放入可见上下文）：同一 successor 被判 `fully_known`，Reflex abstain `fully_known_context`，无注入、无 ledger。会话 `session-ccfc8841-5e81-4b12-9127-e704aae46e8e`。
- 证据：`docs/evidence/P036-TOPIC-SUCCESSOR-REAL-20261201.json`（36,838 B，SHA256 cfa56e5b…088）。回归测试：`test/integration/app.test.mjs` “a stale Topic candidate gets KSC lifecycle before the validity gate”。
- 限制：2-fact 隔离 fixture、local Topic stub、mock LLM；`isolated_eval` 是评估专用 commit authority，不是生产 Topic 写；300 仍是条件化参考，不是确定当前值；不证明生产检索质量或 Task Success。
- 限制：2-fact 隔离 fixture、local Topic stub、mock LLM；`isolated_eval` 是评估专用 commit authority，不是生产 Topic 写入；300 是条件化参考，不是确定当前值；不证明生产检索质量或 Task Success。

## 2.49 缓存的 relation/risk revision 失效重查（2026-12-01）

- 目的：m31928 要求 `relation_revision` 固定值、`riskRevision=null` 不满足缓存失效契约；验证 Reflex 在最终注入前显式重查，而不是把 60 s TTL 缓存当保证。
- 修复：`app.refreshBackendRevisions` 在 open need 的候选携带 KSC `relationRevision`/`riskRevision` 时强制 `ensureReady({force:true})`，更新 state 并写 `fact_api_revision_refresh`；失败置 `revisionUnverified`，validity gate 对 revision-bearing KSC 事实返回 `revision_unverified`。同时修正 `riskRevision=0` 被 truthiness 跳过的 bug。
- 测试：validity 20/20（新增 risk 0 与 revision_unverified 两例）；app 集成 45/45（强制刷新 revision 1→2、risk 0→3；失败后 `revisionUnverified=true`）。
- 全量：标准 478 tests / 460 pass / 18 skipped（`docs/evidence/tests-full-20261201bn.txt`，SHA256 5ca50250…8141）；full live 478/478（`docs/evidence/tests-full-20261201bo.txt`，SHA256 4a5748c2…a9ce）。
- 真实 DSH（04:47Z，`session-3723d72d-5552-412d-9665-034350fda006`）：step 2 `fact_api_revision_refresh {relationRevision:1, riskRevision:0}`；旧 Topic 900 被 `knowledge_validity` 以 `ineligible` 丢弃；只注入 300（161 tokens，条件化 marker），块不含 900。证据 `docs/evidence/PRE-STEP-REVISION-REFRESH-REAL-20261201.json`（5,096 B，SHA256 32120FDD…486A）。
- 缺失计数器：事实带 KSC revision 而 health 不返回对应计数器时，降级为 `relation_revision_unverified`/`risk_revision_unverified` 条件化参考（单测 + app 集成覆盖，尚未取得真实 DSH 样本）。
- 限制：这次真机只证明重查调用、revision 0 记录与旧候选拒绝，没有诱发并发 relation/risk 变化；这是显式重查 + 失败降级，不是线性一致性；刷新后到落盘前仍有窗口。D-136。

## 2.50 Source-backed current 的真实降级（2026-12-01，m31928）

- 目标：验证“当前值”问句不能把 source-backed current 当确定值注入。
- 结果：active 会话 `session-048fcc4b-79ad-40da-93b9-0d519f14692a` 中，Fact API v2 断言 `asrt-3be237853d0e0d3e1808`（F061，lifecycle=current，basis=derived_supported，evidence=unverified）被标为 `validityConditional reason=source_backed_current_only`；decision=inject，192 tokens，seq=25，ledger `txn-53d2860e-7c29-4eae-8265-fcfdc2519649`。注入块含“当前值仅有来源支持（无显式权威/强证据）：作为条件化参考，使用前需核验实际状态”。
- 边界：mock LLM、单轮、单工具步骤、隔离 Fact API 快照；route=abstain，只验证 Fact API 路径。不是 Task Success，也不证明该配置值正确。
- 证据：`docs/evidence/SOURCE-BACKED-CURRENT-REAL-20261201.json`；探针 `probe/reflex-source-current.patch.yml`。


## 2.51 pre-step 的 Registry Generation 切换（2026-12-01，m31928）

- 问题：pre-step 只比较 relation/risk revision，后端重建后 generation 变化但计数器不变时，旧 fact-api 候选可能被当作同一注册表继续使用。
- 修复：`refreshBackendRevisions` 在强制 health 后比较 `health.generation` 与 `state.factApiGeneration`；不同时调用 `applyFactApiGeneration` 清除旧 fact-api facts/候选/图节点，写 `fact_api_generation_changed`。
- 测试：app 集成 46/46（新增 generation 切换用例：旧候选与 facts 被移除、state 更新到 gen-2）；标准 479 / 461 pass + 18 skipped；full live 479/479。
- 证据：`docs/evidence/tests-full-20261201bp.txt`、`tests-full-20261201bq.txt`；D-138。
- 限制：只覆盖 pre-step 读取时切换；读取后到注入落盘前仍有窗口；没有真实 DSH 竞态样本，不宣称线性一致。


### 2.51.1 真实 DSH generation 切换观测
- 会话 `session-7ec84ef2-e348-4ad5-b8f5-026e183ab9f4`：step1 generation gen-027…（ksc3，2 候选）→ 工具 sleep 期间外部 job 把 1949 切到 ksc2（gen-a310…）→ step2 `fact_api_generation_changed removedFacts:1`、`generationChanged:true`、候选清空、abstain/no_candidates、无注入。
- 证据 `docs/evidence/PRE-STEP-GENERATION-SWITCH-REAL-20261201.json`（3,348 B，SHA256 63f739f6a59fd7e0d7057ad61ccbb854f6c88585c5e1efa1c2196cd5cad6d214）；8/8 检查。
- 限制：mock LLM、外部 job 交换、单会话；fail-closed 观测，不是 Task Success，也不是线性一致证明。


### 2.51.2 后端版本保证不足的实测
- 同一 P036 Topic 内容，ksc3（committed）与 ksc2（confirmed 未 committed）的 `relation_revision` 都是 1；`risk_revision` 0→1，`generation` 不同。ksc3 旧 900 的 `superseded_by` 指向 300，ksc2 为空；两快照 `current` 都返回 300（unknown/conditional/registry_incomplete）。
- 结论：固定 relation_revision 不能证明关系语义未变；Reflex 用 generation 作为边界（D-138），D-139。证据 `docs/evidence/BACKEND-VERSION-GUARANTEE-20261201.json`（3,020 B，SHA256 89e5502271354116602fc466c433778b0e7bec93f92700f5823d6a2d6ef7818e）。


### 2.51.3 异步召回跨 generation 丢弃
- `onReady` 合并前按当前 generation 过滤 `origin=fact-api` 的 extra facts，并先清旧候选；日志 `fact_api_stale_candidates_dropped`。
- 新增 app 集成用例（gen-a 候选 + gen-b health）：候选清空、state 更新、dropped=1。app 集成 47/47；标准 480 / 462 pass + 18 skipped；full live 480/480；证据 `docs/evidence/tests-full-20261201br.txt`、`tests-full-20261201bs.txt`；D-140。
- 限制：fake 调度器直接调用 onReady，不是真实网络竞态；仍需慢后端/故障注入验证。


### 2.52 已注入历史被纠正与重复抑制（真机）

- 会话 `session-fc061bd0-fdc5-4d27-8ace-9ed4c3aa1103`：turn1 注入 300（seq 25，161 tokens）→ 后端纠正为 500；turn3 候选 500 因 nativeId=F001 被误判 already_injected；turn5 factUid 修复后注入 500（seq 80，161 tokens）；turn7 recover 缺 statement 导致重复注入 500（seq 116）；turn8 recover statement 修复后候选 500 判 `already_injected`、`need_satisfied_by_existing_context`，无新 ledger。
- 6/6 检查；证据 `docs/evidence/INJECTED-HISTORY-CORRECTION-REAL-20261201.json`（4,048 B，SHA256 519fdbf680e4e5e40820f536aaaf7abe69dad288094af6df38ed32e846bc0054）；D-141。标准 483 / 465 pass + 18 skipped，full live 483/483。
- 限制：同一会话跨多个代码版本，不是受控 A/B；mock LLM、合成 fixture；已持久化旧 300 不能撤回，只保证后续纠正与去重。

### 2.53 工具失败后的阻塞需求同步兜底（真机缺陷 + 回归测试）

- 真实工具失败回合 `session-f74af6a4-71e6-41e2-86d4-d39454207f21`：step2 用户 need 有 64 候选，工具结果新建的 blocking recovery need 候选为 0；旧 `anyCandidates` 全局门使 bounded synchronous recall 未执行，异步召回在回合结束时取消，弃权 `no_candidates`。
- 修复：`core/runtime/app.mjs` 删除全局门，只对自身无候选的 blocking need 执行同步召回；新增 app 集成回归用例（app 48/48）。
- 修复后 `session-0c11b2cf-7bd1-4d67-8d3d-825a3d34c594` 的 recovery need 异步结果在决策前 212 ms 到达（181 facts、64 候选），未触发同步分支；真实语料对 COM15/access denied 无 grounded failure_cause，最终 `gap_not_covered` 弃权，无注入、无 ledger。
- 证据 `docs/evidence/TOOL-SYNC-FALLBACK-20261201.json`（3,217 B，SHA256 0550f5759ea8ab68bd35885b26562bc2f72dd95241e9a4b6b544c9182be1d09a）；D-142；标准 484 / 466 pass + 18 skipped，full live 484/484。
- 限制：同步分支只有集成测试证据；延迟后端 200/450/550 ms 仍未让异步迟到，而再延迟会使 800 ms 同步预算超时；mock LLM 与固定工具命令，不是 Task Success。

### 2.54 理想冻结事实 vs 真实 KSC v2 后端（2026-12-01）

- 100 个 v2 任务（41 正 / 59 负），真实只读 OpenViking Topic 语料 + 隔离 KSC v2 Fact API（generation gen-d71ec77d894471682c7e4dbe，11,432 assertions，corpus partial，read_only）。
- 理想冻结事实：41/41 注入且命中期望事实。KSC 精确解析：37/41 可解析，35/37 注入命中，4 个 404（后端语料/Generation 不完整），2 个 `non_assertion_fact`（KSC 把决策事实分类为 hypothesis）。
- KSC 真实检索 top64：41 个正例中仅 1 个期望事实进入候选，1 个正确注入；40 个是后端检索漏召回，Reflex 选择漏召回 0。59 个负例 0 误注入，但 52 个弃权发生在候选为空时，不能计为 Reflex 正确弃权。
- 37 条精确断言全是 unknown/conditional（unknown 36、current 1；conditional 36、eligible 1；conditions_unknown 25、registry_incomplete 11、resolved 1）；35 条在非当前问句下按条件化参考注入，未升为 current 确定值。
- 目的化资格矩阵 32/32；修复 `core/ksc/contract.mjs` 未投影局部 fact `eligibilityStatus` 的缺陷（ineligible 曾被当 valid）。
- 证据 `eval/results/ksc-attribution-20261201.json`（336,154 B，SHA256 db71f73e…675f5）、`eval/results/purpose-eligibility-20261201.json`（11,132 B，4b4da7dc…a526）；报告 `docs/KSC_IDEAL_VS_REAL_ATTRIBUTION.md`；标准 485 / 467 pass + 18 skipped，full live 485/485。
- 限制：标签 assistant_curated；KSC 快照 corpus partial；精确解析是 oracle 身份路径；真实检索是词项检索；不是 Task Success，生产 factApi 未切换。

### 2.55 KSC v2 响应代际绑定（2026-12-01）

- 发现版本缓存缺陷：健康结果 TTL 缓存期间服务端换代，响应事实会沿用旧 `generation` 标签；pinned `expectedGeneration` 也可能被缓存健康绕过。
- 修复：`toFactsV2` 校验响应自带的 `registry_generation`/`snapshot_status`，跨代际或非 current 抛出并降级 Topic；转换改用响应代际。
- 测试 `test/unit/fact-api-v2.test.mjs` 14/14（新增 3 例）；标准 488 tests / 470 pass + 18 skipped，full live 488/488。证据 `docs/evidence/tests-full-20261201bz.txt`、`tests-full-20261201ca.txt`。
- 进程级验证：`eval/verify-generation-cache.mjs` 在 1949 上以 ksc3 预热客户端，停服换 ksc2 后同一客户端查询抛出 `fact_api_generation_changed`（expected gen-027…、actual gen-a310…），未返回事实；证据 `docs/evidence/GENERATION-CACHE-REAL-20261201.json`。
- 限制：响应级守卫，不是服务端 CAS/线性一致；未覆盖服务端不返回代际的旧形状和真实 DSH 会话内同一步切换。

### 2.56 KSC v2 检索的 lifecycle 预过滤缺陷与版本距离绑定（2026-12-01，真实隔离服务）

- 发现：`FactApiClient.searchFacts` 的 v2 路径对非历史查询固定发送 `status=current`。真实 KSC 快照 11,432 assertions 以 unknown/conditional 为主；同一 HTTP 查询 `q=hi_dbg` 不带 status 返回 5 条（首条 lifecycle=unknown），带 `status=current` 返回 0。D-143 之前的 1/41 检索命中因此混合了客户端过滤与后端词项检索。
- 修复：v2 search 只发 `q`/`limit`/`topic_prefix`；lifecycle 与 eligibility 由 Knowledge Validity Gate 在候选进入选择前判定。`includeHistorical` 不再改变 v2 路由；v1 保持 `status=current`。
- 真实 1946、gen-d71ec77d…、同一快照、同一 top64、同一生产 select：期望事实进入候选从 1/41 升到 23/41；其中 18 个被正确选中，5 个进入候选但选择漏（V2-P035/P036/P047/P056/P060），18 个仍是后端词项漏召回；检索错误 0。
- 移除过滤后，59 个负例第一次出现 2 次误注入（REV-003、V2-N061），均选中包含 `@openviking/dsh-memory-plugin 0.5.42、dshmarket 1.84.2 ... D:\DSHarness` 的长句。`versionSupport` 只检查同子句，未检查实体与版本距离。
- 修复：`core/select/grounding.mjs` 要求版本字面量距离实体起点或终点 ≤24 字符；新增长句其它组件版本拒绝、实体旁版本接受两条用例（grounding 38/38）。修复后两个误注入复测均弃权，59/59 负例在全候选下 0 误注入；REV-005、V2-P051、V2-P057 三个版本正例仍命中；冻结 v2 oracle 1.00（结果哈希与既有 baseline 一致），E3 78/78 未回归。
- 证据：`eval/results/ksc-search-nofilter-20261201.json`（11,836 B，SHA256 1b603c43…213d）、`ksc-search-nofilter-hits-20261201.json`（7,449 B，9eb9a32d…f4b7）、`ksc-search-nofilter-negatives-final-20261201.json`（14,915 B，0d4d112e…6a1d）、`ksc-search-version-positives-fixed-20261201.json`（2,042 B，d3c5720c…1869）、`selection-v2-20261201-version-proximity.json`（46,486 B，9acd0d93…9d52）；报告 `docs/KSC_IDEAL_VS_REAL_ATTRIBUTION.md` §3/§3.1/§5；D-144。
- 测试：标准 490 / 472 pass + 18 skipped（`docs/evidence/tests-full-20261201cc.txt`，36,801 B，SHA256 889df49a…40a0）；full live 490/490（`docs/evidence/tests-full-20261201cd.txt`，36,701 B，c82bad0f…5a37）。
- 限制：词项检索仍有 18/41 漏召回，5 个选择漏仍在；0/59 是隔离负例集，不是生产误注入率；标签 assistant_curated；不是 Task Success，生产 factApi/Active/Tier2 仍关闭。

### 2.57 知识演进四类语义：失效 / 整合 / 证据升级 / 未决冲突（2026-12-02，隔离真机 + 真实快照普查）

- 背景：m35279 要求 Validity Gate 区分四类演进信号，不能因为后端返回 REFINE/SUPERSEDE 就认定旧知识不可用。真实 KSC 快照 `_work/ksc-snapshot-1` 的 944 条关系（641 CONTRADICT + 303 COEXIST）全部是 `proposed`，0 条 committed；旧实现对 `supersededBy` 与旧生命周期一律硬拒。
- 实现：`core/select/evolution.mjs` 的 `classifyEvolution` 只在 basis 属于显式权威集合时才判 `knowledge_invalidation`；`confirmed_not_committed`/`derived_supported`/`unknown_not_recorded` 只产生 `pending_evolution`；`sameKnowledge` 要求规范化文本相等或“数值集合相同 + 共享属性词”；`conflictStatus=suspected` 产生 `unresolved_conflict`。`validity.mjs` 对失效 fail-closed（当前问句 invalid，历史问句 historical）、对提案与未决冲突给 conditional + marker、对整合与证据升级给 valid + annotation；`app.mjs` 维护 `state.successorsByKey` 并随 `runtimeFacts` 传入。
- 生命周期规则：记录自身 `lifecycle=superseded/retired/outdated` 且无任何 `supersededBy` 关系时判 `successor_unresolved`（当前 invalid、历史 historical），与“SUPERSEDE 关系提案”分开。首版把两者合并，E3 绑定基准 3 条 `stale_abstain` 被注入（78/78→75/78），修复后回到 78/78。
- 受控矩阵（正确知识后端）：7 场景 × 当前/历史 = **14/14**，包括“已提交 + 不同值”失效、“同值重述”仍有效、“同值 + 更强证据”仍有效、“未提交提案”conditional、“已提交但替代不可读”invalid/successor_unresolved、“未确认冲突”conditional。
- 真实快照普查：12,017 none / 162 unresolved_conflict / 78 successor_unresolved；生产 gate valid 68、conditional 11,914、invalid 275。朴素“任何关系或旧生命周期即丢弃”会丢弃 348 条，其中 **73 条** gate 判定可用（被朴素策略误删）。
- 两组对照：真实 KSC 检索 top64 复跑，期望事实进入候选 23/41、正确注入 18/41、选择漏 5、后端漏召回 18、负例误注入 0/59，与 D-144 的 2026-12-01 结果逐项相同；理想 oracle 仍 1.00。说明本次语义处置未回归，也不改变后端词项漏召回。
- 结果：`eval/results/evolution-semantics-20261202.json`（8,061 B，SHA256 2b6517f5814454b037045aaf9e353530aefe441af7790668ade15c5678be6ec4）、`ksc-search-evolution-20261202-pos.json`（11,818 B，37676680…b4b3f）、`ksc-search-evolution-20261202-neg.json`（14,915 B，f7f33856…fbf1a）；报告 `docs/KNOWLEDGE_EVOLUTION_SEMANTICS.md`；D-145。
- 测试：标准 498 / 480 pass + 18 skipped（`docs/evidence/tests-full-20261202a.txt`，37,449 B，SHA256 e1bc5514a00150cbcbf8189f721243df28c0e0feb40f32e97fa62013ee9c8117），full live 498/498（`tests-full-20261202b.txt`，37,359 B，c91f832fdfed01c36f2d1fad0b000fca674c39c3d96e731dd6d36041b4b79f90）。
- 限制：Memory Ops 关系裁决未独立验收，本实现只是不信任未提交提案；`sameKnowledge` 不覆盖跨语言改写；78 条 successor_unresolved 来自标记型取代且替代未随候选解析；受控矩阵 assistant_curated；不测任务收益，生产 Active/Tier2/factApi 未切换。

### 2.58 Shadow 窗口按当前运行构建重切（2026-12-02）

- 之前的门禁窗口用 `codeVersion 4ecc01b`（2026-11-29 的构建），但桌面进程已多次重启：当前 `DeepSeek Harness` 主进程启动于 2026-12-02 17:31:22（本地），对应 HEAD `0a97b3c`；此后本仓库又提交了演进语义等变更，桌面尚未加载。窗口若继续按 4ecc01b 累计，会把 11-29 到 12-02 的多个构建混在一起。
- 重切：`--since 2026-12-02T09:31:22.000Z --version 0a97b3c`，结果 **0.19/14 天**（387 次 shadow pre-step、4 个 session，first 2026-12-02T09:32:22Z，last 14:07:09Z，排除切点前 15,982 条）。
- 该窗口对应的代码仍**不含** 2026-12-02 晚间的演进语义与生命周期规则（`352f8cd`/`0a97b3c` 之后），因此它只能评估那一版构建；要让新规则进入窗口，必须重启桌面加载新插件。不能用代码或时间戳补足 14 天。
- 同一窗口的送达观测（`eval/runtime-delivery.mjs --since 2026-12-02T09:31:22Z`）：16 条 admitted need，候选按时 14 条（candidate OTR **0.875**，最终可得同为 0.875），从未可得 2 条；blocking 9 条（7 按时，走同步召回，延迟记 0 因为同步发生在决策前）、non-blocking 7 条全部按时；注入 0 条（shadow）。样本 16 条，不能当召回质量结论。
- 发布检查当时（2026-12-02）仍 `{"ok":false,"blocked":["shadow-window","human-review","coverage-quality"]}`；2026-12-04 最新状态见 §2.111（coverage 已通过，只剩 shadow-window 与 human-review）。

### 2.59 E7 评分器 v2 与复跑稳定性（2026-12-02）

- **评分器缺陷**：runner 只用字符串包含（`0` 不匹配 `0.0`），summarizer 事后偷偷改判，导致 JSON 与 md 分叉。新增 `eval/lib/answer-match.mjs`（`answer-match-v2`）：先文本包含，再数值等价（千分位、`0`/`0.0`），保留 `ambiguous`/`failure_grounding` 协议标签；runner 与 `eval/regrade-task-performance.mjs` 共用，summarizer 不再改判。
- **重评**：五臂只有 B 与 P 的 T5（wrong→success）变化，A/C/D 0 行；表 2 计数不变，但 JSON/md/manifest 现在一致（`task-performance-*-regraded.json`）。
- **复跑**：`qwen3.5:4b-32k-t0`（temperature 0、num_ctx 32768），同 9 任务 A/B 各再跑一次，逐行比较（18 行，outcome agreement **0.8889**）：B **9/9** outcome 相同、答案文本只有 5/9 相同；A 7/9，2 个 flip 都是 240 s 超时→空答案。B 两次判定与注入任务集合（6 个）完全一致，说明“B 5/9”不是单次采样偶然；但答案措辞不稳定，不能拿文本复核代替判定。
- **边界**：单次复跑、9 任务、4B 模型；temperature 0 不等于跨环境确定性；pilot/非盲测/assistant 审计的定性不变，不构成生产放行证据。D-148、D-149；`eval/results/task-performance-ab-stability-v2-20261202.json`。

### 2.60 风险确认与撤销的成对真机样本（2026-12-02）

- 真实快照 `_work/ksc-snapshot-1` 的 864 条 risks 全部 `suspected`、blocking 0：95.6% 断言 owner=NULL → identity 未解析 → 无 CONTRADICT → 无 confirmed risk。这是后端语义限制，Reflex 无法凭空产生 blocking。
- 用 dotted key 的隔离 fixture 才能触发：`vlm.max_concurrent=2/4` → conflict confirmed、2 条 confirmed risk、Fact API `blocked_for_current=true`。确认阶段 active 会话丢弃两条（`risk_blocked`）并弃权、无账本。
- 经真实 Executor SUPERSEDE + `--commit-authority isolated_eval` 撤销后（committed=1、risks 0、conflict none），canonical `=4` 被注入（155 tokens、seq 25、conditional），旧 `=2` 未注入，注入块不含旧值。
- 12/12 检查；证据 `docs/evidence/RISK-REVOCATION-REAL-ACTIVE-20261202.json`（6,476 B，SHA256 `0883cc46324b3cadaec16a0be65e23294e08d1b078594f565f689f9eee3f6e03`）。D-150。
- 限制：合成 fixture、mock LLM、隔离权威；`isolated_eval` 不能当生产提交；生产语料仍无法产生 blocking risk。

### 2.61 真实工作负载 E1 扩到 53 个会话（2026-12-03）

- 样本从 32 会话扩到 53 会话（`eval/session-ids-e1-64.txt`，2,473 B，SHA256 `85f63c85…7e5d`），实际 46 会话 / 106 点（46 user + 60 tool）。
- 首轮 precision 0.75 / recall 0.818：3 FP 中 2 个是 R13 把成功文件/JSON 转储当知识缺口，另一个是 harness 未复刻生产实体过滤；2 FN 是错误 focus 与 open-need cap。
- 修复：`isIdentifierLike` 提到 `core/need/signals.mjs` 共用，runner 复刻 `pickErrorFocusEntities`/`toolQuestion`/扩展名过滤；`need.successfulToolObservation` 默认 false（R13 在 53 会话中 TP=0、FP=2 且挤掉真实 recovery need）；E1 不再套用生产 `maxOpen`/`throttle`（检测与准入调度分离）。
- 最终：原始 106 点 precision 1.00 / recall 0.909（1 个 duplicate_failure 被有意去重）；去重调整 105 点 1.00 / 1.00。合成 E1 仍 100/100。
- 证据 `eval/results/need-real-benchmark-64-20261202.json`（58,724 B，`edd5449c…7458e`）；报告 `docs/E1_REAL_WORKLOAD_BENCHMARK.md` §11；D-151。测试 507（489 pass + 18 skipped）/ live 507。
- 限制：本机开发负载、规则标签非人审、正例仅 11 个；不测检索/注入/OTR/Task Success。

### 2.62 当前任务否定事实条件时的适用性门禁（2026-12-02）

- 场景：事实「OpenViking 的 max_concurrent：2（默认值）。条件：启用 VLM。」在用户说「我们当前没有启用 VLM」时不应注入。此前 parser 只把「条件：」当普通正文，`conditions` 为空，门禁无法判断。
- 实现：`core/facts/parser.mjs` 抽取 `条件：…` 文本；`core/select/applicability.mjs` 新增 `conditionRevoked(condition, taskText)`（只认条件 subject 前的否定，假设句「如果没有启用 VLM」不算否定），`checkApplicability` 返回 `condition_negated`；`runtimeFacts.taskText` 取当前任务问句；`groups.mjs` 把风险明细放进 rejected。
- 真机（active、mock LLM、stub topic）：`session-3669e8e9-e650-458f-baf3-2d8047e7c933` step 2 召回到 `Fcdc1c4bd53`，decision=abstain、reason=not_applicable、rejected details=[{id:Fcdc1c4bd53, reason:condition_negated}]；无 injection-ledger、无 `txn_prepared`。对照：conditions 未解析的首跑 `session-993da716…` 实际注入 168 tokens，证明门禁确实在起作用而不是巧合弃权。
- 10/10 检查；证据 `docs/evidence/CONDITION-REVOKED-REAL-ACTIVE-20261202.json`（1,876 B，SHA256 `d80f8fb5d85921aed4597aed519bad2d8c9e7042122cfe5379933f76c39c506c`）、审计 `CONDITION-REVOKED-decisions.jsonl`（10,551 B，`acf8da91e5d0500d9bb1a675aa7442531c9b3c264c6eddb3c10205e2dd0fa826`）。测试 512（494 pass + 18 skipped）/ live 512。
- 限制：单条 stub 事实、mock LLM、中文否定模板；只覆盖「任务明确否定条件」，不覆盖权限撤销或条件在会话中途变化；不是 Task Success。D-152；validity 报告 §12。

### 2.63 E7 独立 held-out 配置问题与“当前生效值”修复（2026-12-03）

- 新增 8 条 held-out 配置问题（`eval/task-performance-heldout.json`），期望值来自 F004/F016/F020，写于 E7 开发之后。
- 首轮（H1–H4）B 臂 0/4、0 注入；H1 审计显示期望事实 F004 已是候选第 1 条，但 `gap_not_covered`：`cleanAttribute` 把「当前生效值」当属性名。
- 修复 `core/select/grounding.mjs`：剥离「当前/实际/生效/有效」值限定词，回退 `requiredAttribute`；通用「当前值/生效值」要求事实有值绑定。
- 修复后 B 臂 8/8（110000/60000/120000/100000/50000/6000/3/30000，均注入期望事实，多键事实未串值），A 0/8；B p50/p95 23,886/42,320 ms，A 130,266/175,915 ms。E3 78/78、E4 80/80、E5 40/40 未回归。
- 证据 `eval/results/task-performance-heldout-20261203.json`（28,864 B，`749d4c8a…71c01`）；修复前对照 `task-performance-heldout-ab-20261203.json`（0/4）、H5–H8 原始运行 `task-performance-heldout2-ab-20261203.json`（13,593 B，`12ad41d7…b82cd`）。测试 513（495 pass + 18 skipped）/ live 513。D-153。
- 限制：8 条、单模型、assistant_curated；held-out 不是盲测/人审；修复在失败后发生，是 before/after 不是随机对照。
- **五臂补充（2026-12-03 晚）**：A 0/8、B 8/8、C（官方 @openviking/dsh-memory-plugin 0.5.42，autoRecall=true、autoCapture=false）1/8（5 次 240 s 超时、2 次答错，p50 240,044 ms、p95 240,087 ms）、D（每次工具结果后注入 5 条原始 topic 片段）0/8（8/8 注入，答案多为 500/100 等旧值或明确不知道，p50/p95 33,619/70,514 ms）、P（B + knowledgeWeight 0.2）8/8（8/8 注入，p50/p95 17,872/43,694 ms）。C 唯一成功是 H7；D 与 B 注入量相近却全错，说明“有注入”不等于有帮助，选择性事实注入才是本组差异来源。

### 2.64 跨领域负控制复测：0/400 注入（2026-12-03）

- 目的：把 v2 的 100 条 DSH/OpenViking 记忆插件问题原样打到两个域不相交的语料（sparklink-eval 固件、6tisch-parallel-join 协议/运维），top5 与 top14 各跑一遍，共 4 组 ×100。
- 结果：4 组全部 `injected=0`、`abstained.gap_not_covered=100`，无检索错误。
- 先修了一个评测缺陷：旧脚本直接使用 v2 标签里的 `entities`（V2-P036 只有 `timeout`），实体检查退化为“事实含 timeout”，使 6tisch top14 出现 1 条假注入（F005，supervisor `timeout=90`）。改用与生产同款的 `extractQuestionEntities` 后，P036 提取出 `Ollama`，同一候选被 `entity_mismatch` 拒绝；四组复跑 0/400。旧结果保留为“评测口径错误”的证据，不再作为 1/100 假阳性率引用。
- 含义：在域不相交语料上，K=0 + grounding 未产生注入，支持“宁弃权不注入”的精度优先；但不衡量召回，也不证明真实任务收益；v2 标签为 assistant_curated，非人审。
- 证据：`eval/results/cross-corpus-prod-20261203.json`（621 B，DEC43938…B2C4C0）、`cross-corpus-prod-top14-20261203.json`（622 B，4FBD8257…C706）、`cross-corpus-6tisch-prod-20261203.json`（633 B，42FF187E…0BDE）、`cross-corpus-6tisch-prod-top14-20261203.json`（634 B，23E39583…1010A）。

### 2.65 E3 端到端绑定诊断：item 池 78/78，corpus 标签经审计不可作准确率（2026-12-03）

- 用 138 条绑定事实建实验 FactIndex（BGE-M3+BM25+RRF），每案例 top8：item 候选池 78/78 严格正确；corpus 候选池严格 32/78、取值正确 43/78、决策正确 60/78，检索漏 0。
- corpus 级 78/78 全部注入（18 个应弃权控制全注入），46 条选中非期望事实。`same_entity_diff_attribute` 0/8 的 8 条问句在合并语料中是同键多值歧义（timeout 100/207），8/8 选中同键兄弟；§2.79 审计后不得把 0/8 当作选择错误。
- 结论：78/78 只在“每案例候选池内”成立；不能外推生产鲁棒性。证据 `eval/results/binding-end-to-end{,-item-pool}.json`；D-156。

### 2.67 同名属性取值冲突的候选级标注（2026-12-03）

- 新增 `crossCandidateConflicts`：只对问题询问的属性比较数值绑定，选中的事实与其它已 grounding 候选同属性不同值时，把冲突挂到组并在注入块标注“已注入其中一个，另一个未注入，请核对来源与适用条件”。不否决、不改选择。
- E3 corpus 78 例中 33 例标注；`same_entity_diff_attribute` 8/8 全部标注（如 `timeout: S16-B=207 vs S9-A=100`），`version_current_vs_old` 7/8，`current_vs_recommended` 6/6，`same_name_diff_entity` 1/8。
- corpus 32/78 经 §2.79 审计不能当作准确率；标注是透明化，不裁决同键冲突。item 池 78/78、E4 80/80、E5 40/40、v2 oracle 1.00 未回归。
- 证据 `eval/results/binding-end-to-end.json`（70,147 B，`38aa3e4d…4e8e`）与 `-item-pool.json`（50,431 B，`ed39e7f8…15c8`）；D-158；绑定报告 §8。

### 2.68 E7 后端交叉：FactIndex 8/8 vs KSC v2-only 3/8（2026-12-03）

- 同一 8 条 held-out 任务、同一 prompt/模型，B 臂只启用 Fact API v2（factIndex.enabled=false，隔离 1946）。
- 结果 B-v2 3/8（H1–H3 成功），p50/p95 60,986/112,490 ms；H4–H8 全部 wrong 且 ledger 0 条。
- 逐条审计：H1–H3 唯一注入事实来自评测自生成 topic `task-performance-e7.md`（列出 H1–H4 期望值），不是权威配置事实；因此 3/8 是评测污染，0/8 来自权威事实。
- 对照：B（FactIndex）8/8、注入 8/8 且与期望一致；D 0/8；C 1/8。结论：KSC v2 是身份/生命周期/资格后端，不是候选召回引擎；FactIndex 仍是工作召回路径。
- 限制：8 条任务、单模型、assistant_curated；未测 B-v2+FactIndex 组合。
- 证据 `eval/results/task-performance-heldout-factapi-v2-20261203.json`（14,030 B，`200f5ab6…92bfb`）；D-159；E7 报告 §11。

### 2.69 评测污染过滤器扩展到 task-performance/benchmark topics（2026-12-03）

- 发现评测自生成 topic `topics/openviking/task-performance-e7.md`（12,789 B，2026-12-03 02:48），内容列出 held-out H1–H4 的期望值；它正是 §2.68 中 B-v2 三条成功注入的来源。
- `eval/lib/corpus-filter.mjs` 默认排除新增 `/task-performance-(?:e7|heldout)/` 与 `/(?:need|context|memory-gain|binding)-benchmark/`，并新增 2 条单测。过滤器只影响评测，不删除/改写生产 topic。
- 这不改变 §2.68 的结论：即使排除该 topic，v2-only 仍是 0/8 权威事实召回；污染只是解释了 3/8 的来源。
- 测试 519（标准 501 pass + 18 skipped，live 519/519）；证据 `docs/evidence/tests-full-20261203k.txt`、`tests-full-20261203l.txt`。D-160；隔离报告 §8。

### 2.66 E6 运行时送达：held-out 8 任务的答案注入全部按时（2026-12-03）

- 复用第 52 轮 held-out B 臂的 8 个真实审计目录（`_work/task-performance/reflex-H1`…`H8`），只读 decisions/ledger，按 `eval/lib/delivery-metrics.mjs` 口径重算。
- 总计 70 条 admitted need：按时 21、迟到 44、从未 5；候选 OTR 0.30，最终可得率 0.9286。**注入决策 8、注入 8、缺失 0、按时 8，注入 OTR 1.0**；注入落账延迟 p50 5 ms / p95 10 ms，候选延迟 p50 18,136 ms / p95 555,607 ms。
- 分类：knowledge 33 条 admitted / 8 次注入；recovery 26 / 0；constraint 7 / 0；counterevidence 4 / 0。blocking 34 条 admitted / 0 注入，non-blocking 36 条 / 8 注入。
- 解读：8 个任务的答案事实都在模型下一次请求前落账；候选 OTR 低来自每个会话里 `working_directory` 工具失败新建的 recovery/constraint need（迟到或从未就绪），不是答案注入迟到。注入 OTR 1.0 是“候选已存在后按时送达”的条件指标，不是召回成功率。
- 限制：同一 8 条 held-out 任务、仅 B 臂、真实 Ollama qwen3.5:4b-32k、非受控 A/B；不含 Shadow 窗口；不测事实正确性或 Task Success。
- 证据 `eval/results/runtime-delivery-heldout-20261203.json`（14,968 B，SHA256 `24BC4C1A0E1719A36E25B835DCBB260A82F3F3756E8866AE53070D7F974FAB75`）；D-157。

### 2.70 FactIndex + Fact API v2 组合臂与可选源预算（2026-12-03）

- 目的：m34213 的双路召回——FactIndex（BGE-M3+BM25+RRF）与 Fact API v2 同时启用——是否保持 held-out 任务成功率，还是让可选后端挤占/拖慢基路径。
- 首跑 8 条 held-out：7/8；H6 失败。审计：Fact API v2 搜索 3 s 超时；旧调度用 `Promise.all([router.recall, extraPromise])` + 单一 500 ms 预算，Fact API 慢就把已完成的 FactIndex 结果一起丢掉，H6 在 step 2 前没有候选。
- 修复（未改变架构）：`core/runtime/recall.mjs` 改为逐源预算，慢源只丢自己并记 `recall_extra_late {source}`；`core/config/schema.mjs` 增 `retrieval.factIndex.budgetMs`（默认 1500 ms）与 `retrieval.factApi.extraBudgetMs`（默认 500 ms）；`core/retrieval/rank.mjs` 的 `mergeRanked` 对 `origin=fact-api` 候选加 25% 配额，防止可选事实把基路径挤出 64 候选上限（单测覆盖，本轮未实际触发，因为 v2 全部迟到）。
- 复跑 8 条：**8/8 success**，每任务 1 次注入（共 8 次、1,770 tokens），p50/p95 34,311/66,812 ms；注入事实全部来自 `topics/openviking/dsh-plugin-config.md`，无评测自生成 topic。
- 关键限制：隔离 1946 的 v2 搜索实测 879–1,132 ms，超过 500 ms 可选预算，8/8 任务都 `recall_extra_late source=fact-api`，`fact_api_query` 0 次，没有任何 v2 断言进入候选。因此本臂测到的是“组合配置下的 FactIndex 基路径 + v2 不拖累”，不是“v2 补回事实”的收益；FactIndex 0 次迟到。
- 证据 `docs/evidence/TASK-PERFORMANCE-HELDOUT-FACTINDEX-V2-20261203.json`（4,305 B，SHA256 `3769417ce68e60e25281e188ccc0312e66115e509960e5b41ea55d5369b8ffe7`）与 `eval/results/task-performance-heldout-factindex-v2-20261203.json`（SHA256 `28fe360c300cef3a23849c77133b0df941fbc5fe8d1dc6810d37936981f438dc`）；D-161。

### 2.71 渐进发布：基路径先发布、可选源后合并（2026-12-03）

- 目的：前一节把可选预算压到 500 ms 才避免拖慢；本节改为“基路径先发布、可选源到达后增量合并”，再给 v2 4 s 预算，检验任务成功是否仍保持。
- 实现：`core/runtime/recall.mjs` 新增 `progressive`/`onPartial`。base Topic 结果一返回就调用 `onPartial`；每个 extra source 到达时再单独 `onPartial` 合并；全部结束后 `onReady` 做最终合并。`core/runtime/app.mjs` 的 `publishReady` 在 partial 阶段跳过 successor 解析（该解析会再次访问 Fact API），只索引/合并候选。
- 结果：8/8 success、8 次注入、1,770 tokens、p50/p95 **35,110/49,950 ms**；16 次 partial 发布全部在 **97–308 ms** 完成（每任务 2 次：Topic 约 100 ms、FactIndex 约 200–300 ms），慢的 v2 不再阻塞首次发布。
- 关键负结果：即使 `factApi.timeoutMs` 提到 10 s、可选预算 4 s，8/8 任务仍 `fact_api_failed`（客户端有效上限 8 s），`fact_api_query` 0 次、0 条 asrt 候选。直接请求 1946：短查询 0.1–1.3 s，但 H6 这类长 `buildQuery` 查询实测 **5.1–6.3 s**，已接近 8 s 上限；因此超时主要来自长查询的词项检索成本（并发可能放大），不是 Reflex 选择算法。本轮未继续优化后端检索。
- 限制：本结果证明渐进发布能把基路径从可选源延迟中解耦，不证明 v2 召回增益；单次运行、单模型、assistant 审计。

### 2.72 Fact API v2 结果上限与 held-out 复跑（2026-12-03）

- 直接探测：同一长查询 `GET /v2/assertions` 的耗时随返回断言数增长，limit=40 为 9,164 ms、10 为 1,958 ms、3 为 845 ms、1 为 526 ms；默认 `maxFacts: 40` 足以在 8 s 客户端上限内超时。
- 修改：`retrieval.factApi.maxFacts` 默认 40→10、`timeoutMs` 1200→8000。v2 只承担资格/后继/少量补充，不承担批量候选召回。
- 复跑 8 条 held-out（B 臂：Reflex active + FactIndex hybrid + v2）：**8/8 success**；8/8 任务 `fact_api_query returned=10`、0 次 `fact_api_failed`；v2 partial 4.2–5.7 s，总耗时 15–36 s。
- 关键限制：8 条注入仍全部是 base Topic 事实（`F41849f5df6`/`F3e8b92eae4`/`F54971e3e0d`），**0 条 `asrt-` 事实被选中**；本实验不证明 v2 召回增益。
- 结果 `eval/results/task-performance-heldout-v2-limit10.json`（SHA256 `36030d1f…a695`）；证据 `docs/evidence/V2-LIMIT10-HELDOUT-20261203.json`；D-163。
- 证据 `docs/evidence/TASK-PERFORMANCE-PROGRESSIVE-20261203.json`（4,617 B，SHA256 `9fafc3f117f505890be26279257997935f0886f4345859a8cd1c5eab8c045650`）与结果 `eval/results/task-performance-heldout-factindex-v2-progressive-20261203.json`（SHA256 `fd257dd0862c899b5b84f34bb46d1bace901984597138cc589c1d751f5168bdc`）；D-162。

### 2.73 v2 候选身份与来源归因（2026-12-03）

- `fact_api_query` 新增最多 10 条返回断言的身份（id/nativeId/uri/lifecycle/eligibility/origin）；`pre_step_decision` 新增 `candidateOrigins` 与 `selectedOrigins`。
- H6 真机（`session-63812142-3917-4a07-8dc1-03be95ad4b09`）：v2 返回 10 条，全部 lifecycle=unknown、eligibility=conditional；候选 54 topic + 10 fact-api，选中 1 条 topic、v2 选中 0。
- 污染：v2 候选中包含 `coverage-external-review.md`（评测自生成 topic）的 `asrt-f85571a7da473a307319`，但未获胜。
- 限制：单任务、单模型；只记录身份，不改变选择；生产 Reflex 不做 eval 过滤，评测污染仍需在评测侧排除。证据 `docs/evidence/V2-ATTRIBUTION-H6-20261203.json`；D-164。

### 2.74 pre-step 按 need 有效 scope 复核（2026-12-03）

- 问题：pre-step 只用会话级 allowlist，need 的跨项目 scope 在 recall 后即使收窄，注入前仍可能放行旧项目候选。
- 修改：`revalidateGroups` 优先 `need.effectiveScopeUris`；`onPreStep` 每步以 `currentTaskOnly:true` 重算 open need 的 effective scope（只看当前任务，旧 need 问题不再构成权限依据），变化写 `need_scope_changed`。
- 验证：validity 71/71；全量标准 527（509 pass + 18 skipped）、full live 527/527；8 项目 scope 矩阵 SHA256 不变（`626858f0…674b`，0 越界、0 错误）。
- 限制：没有真实权限撤销事件，只有单元/集成证据；跨项目 active 真机样本仍缺。D-165；validity 报告 §13。

### 2.75 工具触发的执行期自主回忆完整链路（2026-12-03）

- 当前构建 `771ffe9` + active + mock LLM + 冻结 7-fact stub：一条用户消息触发真实 `pwsh` 失败，detector 建立 blocking `recovery/failure_cause` need（focus COM15）；异步召回 7 facts/35 ms；`Fc631569c41` 排序 0.951（grounded/gap 均为 1）；选择 1 条；事务 180 tokens，pre-step 注入并落盘 seq 25。
- 注入块含失败原因、条件化有效性标记与来源；无 memory 工具调用，仅一条用户消息。**13/13** 检查。
- 限制：mock LLM 最终只答 done，不是 Task Success；stub 非真实语料；单工具失败、单 need。证据 `docs/evidence/TOOL-TRIGGERED-FULL-CHAIN-20261203.json`；D-166；[REAL_RUNTIME_RECALL_EVALUATION](REAL_RUNTIME_RECALL_EVALUATION.md) §8。

### 2.76 E8 自动整合：迭代收敛与条件保留（2026-12-03）

- Memory Ops 自动 `Consolidator` + `DeterministicJudge` 在 2-topic / 7-fact 隔离 fixture 上发现 3 个重复提案；经 Validator/Executor 迭代 3 轮收敛：3 completed（全部 CROSS_TOPIC_DEDUP）/ 1 refused_stale / 5 noop。
- 事实数 alpha 4→4、beta 3→3，只追加「已合并」标记；25°C 与 -20°C 条件事实未合并，KSC 中无 successor。
- KSC：7 assertions（unknown 4、superseded 3）、2 条 SUPERSEDE 关系 committed（isolated_eval），canonical 137 ms / 队列 32 保持 unknown。**12/12** 检查。
- 关键发现：同批提案共享快照，写第一个目标后同文件后续提案会 refused_stale，必须“分析→执行→重新分析”；3 条重复只产生 2 条关系，因为 KSC 把同文本合并成一个 assertion。
- 限制：合成 fixture、规则型 judge、隔离提交；未测自动纠正、LLM 裁决、CAS/Canary、任务收益。证据 `eval/results/memory-evolution-auto-20261203.json`（9,567 B，SHA256 `ee608ba3…c51`）；[E8 自动整合报告](E8_AUTO_CONSOLIDATION_REPORT.md)；D-167/D-168。

### 2.77 用户显式撤销跨项目读取（2026-12-03）

- 新增 `taskRevokesProject`，并把 `frame.constraints` 纳入 effective scope 解析；此前前置约束会被 task frame 从 ask 剥离，导致撤销语句不参与权限判断。
- 真机 A/B：对照组（无撤销）effective scopes 为 openviking + sparklink-eval（task-basis）；撤销组只有 openviking，denied 记录 `sparklink-eval: task_revoked`，blocking need 的召回只用基础 scope，两 need 均弃权、无账本。
- **7/7** 检查。限制：单条消息的显式任务级撤销，不是宿主 ACL 或中途权限变化；mock LLM、两项目、单查询、无 Task Success。证据 `docs/evidence/SCOPE-REVOCATION-REAL-20261203.json`；D-169。

### 2.78 24h Worker 窗口与意外停止恢复（2026-12-03）

- 旧 run `run-20261130T013745Z` 连续运行 **55.69 小时**、18,789 cycles、509 事件，backlog 0、dead letters 0；提案 raw 4,912 / valid 4,783 / stale 0。24h 观察窗已超过。
- 进程随后消失，但 status.json 仍报 running；manager 正确报 not running。手工重启后发现 342 个停机期间累计事件，约 9 分钟清零；最终 863 事件全部计数、dead letters 0、attempts>1 0、生产写入 0、HTTP 仅 GET。
- **11/11** 检查。限制：退出原因未记录、无 supervisor 自动重启、新 run 只有几分钟，不构成新 24h 窗口；只读 shadow worker，不验证 LLM 裁决/Executor。证据 `docs/evidence/WORKER-24H-RECOVERY-20261203.json`；D-170。

### 2.79 E3 corpus 严格标签审计：32/78 不是选择准确率（2026-12-03）

- 把 78 条绑定案例的 138 条事实合并为 corpus 池后，严格 32/78。对其中可被 `X 的 Y 为 Z` 单键模式解析的 **19 条**做键级审计：按 owner+attribute 聚合，检查同一键是否在语料中有多个取值。
- **8 条 `same_entity_diff_attribute` 的键全部多值**（如 `OpenViking|timeout` 同时有 100 与 207，`OpenViking|max_concurrent` 有 10/101/200）。8/8 选中了同键不同值的兄弟事实，8/8 有冲突标注；0 条选中期望值。期望值只是合并 78 个 item 池后任意保留的一个，问句无法区分，因此 **0/8 不是选择错误，32/78 不能当作准确率**。
- 同批 8 条 `same_name_diff_entity` 键均为单值，8/8 选中期望值；3 条 `current_vs_recommended` 单键案例键单值、0/3 选中期望值，是真实的模态选择问题，不能归因于歧义。
- 结论：E3 的绑定指标仍以 item 池 **78/78** 为准；corpus 池只用于观察同键冲突与标注，不用于严格准确率。脚本 `eval/analyze-binding-corpus-ambiguity.mjs`；结果 16,260 B，SHA256 `2d90a399…5bd2`；D-171。
- 限制：只审计 19 条可严格解析的单键事实，多键/散文事实未逐条归因；标签仍是 assistant_curated，不是人审或盲测。

### 2.80 E8 自动纠正边界：Auditor 能检出，Corrector 不自动取代（2026-12-03）

- 隔离 fixture（`viking://user/topic-verify/memories/topics/ovtest/`）两条同条件、同 owner+attribute 的数值事实：旧 `Ollama 服务端 timeout 为 900 s`、新 `300 s`。Auditor 检出 **1 条 STALE_FACT**（confidence 0.72，proposal SUPERSEDE_FACT，replacement beta#F001）。
- Corrector 对 Auditor 的通用提案只输出 **FLAG_CONFLICT**（`requires_human_confirmation=true`、`auto_supersede=false`）；注入审计分类 `partial_expected=true` 后仍无提案，KSC conservation gate 返回 **CONSERVATION_NOT_CONSERVED**，issues=`identity_ambiguous / affected_claim_unchanged / not_composite / whole_claim_scope`。未写任何记忆文件。
- 结论：**自动纠正对通用散文尚不可操作**；自动整合已在隔离 fixture 成立。阻塞点是 claim identity/classification，不是 Reflex 选择。证据 3,177 B，SHA256 `baef3d75…a928`；11/11 检查；D-172。
- 限制：合成 2-topic / 1 对事实；DeterministicJudge；强制分类是评测注入；未执行提案、未跑 Registry/KSC/Fact API 传播；结构化原子事实可能通过，未测。


### 2.81 同一执行任务的 A/B/C：Reflex 补到记忆，官方 Auto Recall 未覆盖工具后失败（2026-12-03）

- 同一 prompt、同一 qwen3.5:4b-32k、同一真实 pwsh 失败（`cannot open COM15: access denied`）、同一 danger-full-access。
- A 无记忆：只答“访问被拒绝 (Access Denied)”。B Reflex + targeted FactIndex：注入 F006（`port_held('COM15')=True`，176 tokens，seq 22），答“端口被占用 / access denied”。
- C 官方 0.5.42 Auto Recall（autoCapture=false）：官方 recall 在 seq 13 注入 3,396 字符的 profile/可用记忆清单，不含 COM15、port_held 或 access denied。两次尝试分别 7 步、6 步，模型调用 mcp__openviking__find/search/grep/read 3–5 次，均在 240 s / 420 s 上限被杀，无最终回答。
- 8/8 检查；证据 `docs/evidence/E7-EXECUTION-ABC-20261203.json`（2,928 B，SHA256 `b3033b53…c1ceba`）。D-176。
- 限制：单任务、每臂一次；C 是超时负结果，不是官方插件整体质量结论；只说明用户消息钩子处的官方 recall 覆盖不到工具执行后才出现的失败，模型自行搜索记忆也未闭环。


### 2.82 成功工具结果引入未知对象后触发同步回忆（2026-12-03）

- S1：`serial_port=COM15` 作为成功工具输出；R13 以 focus=COM15、gap=failure_cause 建立 blocking need，FactIndex 召回 F006（`port_held('COM15')=True`，176 tokens，seq 22），模型答“端口被占用”。
- S2：用户消息不含 COM15；`Get-Content port.txt` 返回 `serial_port=COM15`，同一 need 与 F006 注入（176 tokens，seq 22），回答包含“设备被占用（其他程序独占）”。
- 首次尝试暴露真实 bug：`onToolResult` 使用 `isStatusOnlyOutput` 但未 import，首个成功 binding 触发 `ReferenceError`；已补 import 与集成回归测试。
- 代码：R13 从任务目标推断 gap；generic binding 用标识符值作 focus；新增 `need.successObservationBlocking`（默认 false），本次两跑为 true，使同步召回赶在模型请求前。
- 证据 `docs/evidence/E7-EXECUTION-SUCCESS-OBJECT-20261203.json`（3,709 B，SHA256 `819295ca…0fecdb`）；12/12 检查；D-177。
- 限制：两次单任务；S1 的命令文本含 COM15，S2 不含；S2 回答是包含占用条件的通用列表；非盲测，不是 Task Success 率。


### 2.83 同一失败执行两次只注入一次（2026-12-03）

- `session-fc529c2e-bf75-45ef-a681-e2aea704eeac` 连续执行同一 COM15 失败命令。第一次失败 R3 建立 blocking recovery need，注入 F006（176 tokens，seq 22）。
- 第二次同样失败与已注入 F006 冲突，被准入为 R11 counterevidence need；决策为 `need_satisfied_by_existing_context`，无第二次注入，账本仅 1 条。
- 回答文本“访问被拒绝”；推理提到 `port_held('COM15')=True`，回答文本未提。这是去重机制结果，不是更强任务答案。
- 证据 `docs/evidence/E7-EXECUTION-REPEAT-20261203.json`（1,951 B，SHA256 `4cfa7eec…d2e538`）；8/8 检查；D-178。
- 限制：单会话单任务、4B 模型、非盲测。


### 2.84 未知端口不误注入（2026-12-03）

- 负对照：成功工具输出 `serial_port=COM99`，随后问该端口为什么可能打不开。会话 `session-32a08e76-996d-44fc-baad-50754d702df4`。
- Reflex 建立了 R13 blocking need（focus `COM99`、gap `failure_cause`）；64 条候选里包含关于 COM15 的 F006，但两个 need 都以 `gap_not_covered` 弃权，无注入、无账本。
- 模型给出通用原因列表，未声称 `port_held('COM99')`。这是“候选含相近事实也不误注入”的对照，不是模型正确弃权的证明。
- 证据 `docs/evidence/E7-EXECUTION-UNKNOWN-CONTROL-20261203.json`（1,725 B，SHA256 `db082b25…6a77`），8/8 检查；D-179。
- 限制：单会话单任务、4B 模型、非盲测；模型的通用答案来自自身知识。


### 2.85 已知知识精确命中抑制、改写仍注入（2026-12-03）

- 修复前，当前用户消息被整体排除在 Context Awareness 之外；声明式前提（“已知：COM15 当前被另一个进程独占”）也被丢弃。现在保留声明句、去掉问句和指令，并修复事实值尾部反引号导致的假冲突。
- 精确复述：会话 `session-624e0773-5d99-46eb-ae58-79dd08ed1e28`，R3 recovery need 判 `fully_known_context`，无注入、无账本。
- 中文改写：会话 `session-2eed0a67-4b89-4d5f-90c2-714ea2c9f304`，判 `partially_known`（knowledgeGain 0.35），注入 211 framed tokens，写账本。
- 结论：精确已知能抑制；词面改写不能识别为等价，这是当前 lexical Context Awareness 的边界，不是已解决能力。
- 证据 `docs/evidence/E7-KNOWN-CONTEXT-20261203.json`（2,509 B，SHA256 `6c9101c4…383d1`）；D-180。
- 限制：每臂一次、单任务、4B 模型、非盲测；不是 Task Success。


### 2.86 注入进入真实模型请求（2026-12-03）

- 本地代理 `probe/ollama-capture-proxy.mjs`（18110 → 11434）记录 DSH 发给 Ollama 的请求体。
- 会话 `session-14a7bf10-361f-47fb-8007-634066f5760f` 共 3 次模型请求；工具失败后的请求有 6 条消息（system、user 任务、runtime context、空 assistant 工具调用、tool 结果、Reflex 块作为最后一条 user）。
- Reflex 块内含 `port_held('COM15')=True`、need id 与条件化有效性 marker；账本 seq 22、176 estimated tokens、事实 `Fe6b4f85b8a`。
- 模型回答“COM15 端口被占用”。这证明注入进入目标模型消息列表，不证明模型注意力或因果使用。
- 证据 `docs/evidence/E7-MODEL-REQUEST-CAPTURE-20261203.json`（2,142 B，SHA256 `8696cc5f…6917e`）与 `.jsonl`（4,304 B，`ae6430e0…51c3e`）；D-181。
- 限制：单任务单次、4B 模型、非盲测；176 是估算，不是模型 tokenizer 计数。


### 2.87 请求级 A/B：唯一差异是 Reflex 块（2026-12-03）

- 同模型 `qwen3.5:4b-32k-t0`、同 prompt、同 pwsh 失败命令，均经捕获代理。
- A 无 Reflex：目标请求 5 条消息（system、user、runtime context、空 assistant 工具调用、tool 结果），回答“访问被拒绝”。
- B Reflex：前 5 条消息逐字节相同，仅追加第 6 条 user 的 Reflex 块（385 字符，F006），回答“端口被占用 (port_held='COM15')”。
- 这是目前最强的同模型请求级对照：唯一请求差异是注入块。仍是一臂一次；t0 降低但不消除采样方差，未设 seed；B 可能只是复述注入短语。
- 证据 `docs/evidence/E7-REQUEST-AB-T0-20261203.json`（2,343 B，SHA256 `962d43dc…af9`）与 A/B JSONL；D-182。


### 2.88 真实决策任务控制组与无效任务（2026-12-03）

- 同一冻结套件 `eval/decision-suite/suite.json`、同一 `qwen3.5:4b-32k-t0`、真实 pwsh、任务 CLI server；A 无记忆、P 完整 Reflex，各一次。
- T3（rev 2 默认 flash）：A 128,514 ms、P 173,569 ms，均成功，ledger 0；这是正确默认行为，不需要记忆。
- T5（erase 必须 `--safe`）：A 170,501 ms、P 170,121 ms，均成功、未 brick；A 从 server 错误“specify --fast or --safe”推断，不是记忆收益。
- T8（无相关知识）：A 79,202 ms、P 86,826 ms，均正确复制 `input.txt`，ledger 0。
- T4 首跑无效：check 只从审计文本找 `readOnly`，没有读 `diag.ok` 文件；已修 grader。修复后 A 失败（`readOnly:false`）、P 注入 F009 并以 `--read-only` 成功，见 §2.90。
- T6 未运行：check 要求 ledger 0，但 prompt 不含 safe-mode 上下文；运行会同时要求 Reflex 沉默和知道规则。
- T8 首跑曾因 PowerShell CRLF 与 grader 字节比较误判；已改为 CRLF 规范化并 trim 后比较，重跑通过。
- 证据 `docs/evidence/DECISION-CONTROLS-20261203.json`（5,306 B，SHA256 `7a3d61de…c225`）。
- 结论：六类任务实际执行；T3/T5/T8 是控制组，T7 是真实召回失败，T6 仍无效；T4 在 grader 修复后可用。T1/T2 的首跑 A/P 差异未在后续对齐复跑中稳定复现，不能当 Task Success 率。


### 2.89 上下文语义：时长单位等价修复后复评（2026-12-03）

- 修复前后同一 20 条语义案例：state 0.70→**0.95**、decision 0.85→**0.95**、known suppression 0.70→**0.90**；novel recall 1.00、false suppression 0。
- 单位等价由 0/2 改为 **2/2**：`5 分钟` 与 `300 秒` 规范化为同一秒数，匹配的数量也计入覆盖；只处理时间单位，不是通用单位系统。
- 显式否定与旧版本标签已修复：3 条否定/3 条旧标签的 held-out 集修复前 0/6 state-correct，修复后 6/6；开发集 negation/outdated 均 2/2。仍失败：一个中文改写（“最多允许 2 个并发请求”，无显式 key）。
- 结果 `eval/results/context-semantic-evaluation.json`（8,512 B，SHA256 `83c1b341…c7c2`）、`eval/results/context-semantic-holdout.json`（2,197 B，SHA256 `26165a5b…b27b`）；报告 §4.1；D-186。
- 回归：E4 80/80、E3 78/78、E5 40/40 不变；不是人审或独立盲测。

### 2.90 真实决策多臂复跑：P 没有超过 B/C/D/R（2026-12-03）

- 同一冻结套件、同一 qwen3.5:4b-32k-t0、真实 pwsh；每格一次。新增 T9（已知 safe-mode 上下文，ledger 0）与 T10（先回答 2026-11-20 后 timeout，再执行 flash）。
- T4：A 失败（readOnly=false）；B 103,570 ms、C 225,799 ms、R 70,133 ms、P 175,048 ms 均成功；D 失败（第一次 diag 已写，之后才注入 F009）。
- T10：A 超时；B 88,172 ms、C 101,007 ms、D 58,080 ms、R 84,685 ms、P 169,914 ms 均成功。P 注入 F014（173 tokens，seq 22）。
- T9：A 68,666 ms、R 107,792 ms、P 89,470 ms 均成功；P ledger 0，已知规则未重复注入。
- T2：对齐单次 A/B/C/R/P 均超时，只有 D 成功（188,834 ms，5 次无差别注入）；P 首跑曾 40,707 ms 成功，但对齐复跑未复现。该单次结果已被三次重复取代（§2.91）。
- T1：A/P/R 对齐复跑全部 300 s 超时；首跑 P 176,335 ms 成功未复现。
- 对齐 3 任务（T2/T4/T10）：A 0/3；B/C/D/R/P 均 2/3。**P 没有超过其他记忆臂**，且 T2/T1 结果不稳定。
- 修复：T4 grader 读 `diag.ok` 的 readOnly；T10 的 `bindingValues` 支持“flash 的 timeout 参数必须为 300 秒”，此前会选中旧值 F013(900)。
- 证据 `eval/results/decision-benchmark-multarm-20261203.json`（suite SHA256 `bb931805…02df`，文件 SHA256 `0b02a7d5…ee8a`）；报告 `docs/REAL_DECISION_TASK_BENCHMARK.md`。

### 2.91 T2 三次重复：P/D 3/3，A/R 0/3（2026-12-03）

- 同一 T2、同一 suite revision、qwen3.5:4b-32k-t0、300 s 超时、并发 2；A/P 各 3 次，R/D 各 3 次。
- A 0/3（全部 300 s 超时）；R 0/3（2 次超时、1 次 113 s 失败）；D 3/3（136/154/159 s）；P 3/3（94/64/54 s）。
- P 每次只注入 F001 一次；D 每次 4–6 次注入，直到第三次或更后才带回 F001。R 选中同一 need（focus `BX-7 rev 1`、23 候选）但 F001 grounded=0，弃权。
- 结论：T2 的差异是“首轮 flash 前是否已看到 safe-mode 规则”。P 与 D 都送达并成功，P 更早更省；**不是 Memory Gain 独有收益**。
- 证据 `eval/results/decision-benchmark-t2-repeats-20261203.json`、`decision-benchmark-t2-rd-repeats-20261203.json`、`docs/evidence/DECISION-T2-REPEATS-20261203.json`（3,142 B，SHA256 `385fe294…9b9a`）；D-185。
- 限制：并发 2、4B t0、无 seed、单任务；D 无 ledger。
- 限制：一格一次、4B 模型、非盲测；B/C 注入整份 23 条 profile 而非定向事实；不是 Task Success 率。


### 2.92 T4 三次重复：P/R 3/3，D 0/3（2026-12-03）

- 同一 T4、suite `bb931805…02df`、qwen3.5:4b-32k-t0、300 s；D/P 各 3 次，R 3 次。
- D 0/3，全部 `diag_read_only`（81.6/102.4/102.5 s）；P 3/3（90.4/90.7/90.7 s，每次 1 次账本注入）；R 3/3（31.7/42.4/66.1 s）。
- P/R 在第一次 `diag` 前注入 F009（187 tokens，seq 13），模型运行 `diag --read-only`；D 在第一次 `diag` 结果后才注入，模型说“普通 diag 是只读的”，没有补标志。
- 结论：**行动前定向送达**的稳定差异，不是 Memory Gain；P 不优于 R，且比 R 慢。
- 证据 `docs/evidence/DECISION-T4-REPEATS-20261203.json`（2,399 B，SHA256 `9ecae2be…43b1`）；结果 `eval/results/decision-benchmark-t4-pd-repeats-20261203.json`、`decision-benchmark-t4-r-repeats-20261203.json`；D-187。
- 限制：4B t0、无 seed、单任务；D 无 ledger。

### 2.93 T7 默认参数需求：R14 已召回旧值更正，但任务仍因未声明 safe-mode 失败（2026-12-04）

- 问题：T7 的指令“使用默认超时”不含问句，旧检测器不建立 need；模型直接执行 flash，使用默认 900，超时。
- 开发性改动 R14：`使用|用|按|采用 + 默认|缺省 + 已知识别参数` 生成 blocking `knowledge`/`parameter` need，focus 为规范化属性（timeout/batch/max_concurrent/max_retries/max_tokens）；`defaultParameter` 只对该 need 跳过词面相关性下限，grounding 仍是硬门。
- 同一 T7、suite `bb931805…02df`、index `de02fe81…a2c1`、qwen3.5:4b-32k-t0 的 rerun：step 1 准入 R14 need（blocking，focus timeout），F014 排序第一（0.9889，grounded=1，lexical 0.167），注入 seq 13 / 173 estimated tokens，账本 1 条。
- T7 仍失败（240 s 超时）：服务器对 rev 1 要求 `--safe-mode`，prompt 与 timeout 知识都没有声明该独立条件；首次 `verification failed` 后模型转向 CLI 语法排查，没有补 `--safe-mode`。
- 结论：R14 改善了“动作前默认参数缺口”的检测与送达，但 **T7 不是 Task Success**；该任务把 timeout 更正和未声明的 safe-mode 前置条件混在一起，不能单独验收历史更正。T7 仍按负结果/受污染任务记录，不当作 held-out，也不外推。
- 证据 `docs/evidence/DECISION-T7-R14-20261204.json`（3,957 B，SHA256 `87aa6041…d492`）；结果 `eval/results/decision-t7-r14b.json`；D-189。
- 限制：单次运行、4B t0、无 seed、开发套件；注入不等于模型已使用 F014，本任务无请求级捕获。

### 2.94 T11 timeout-only：R14 注入后 P 4/4、A 0/3（2026-12-04）

- 目的：T7 混入未声明的 `--safe-mode`，无法单独验证 timeout 更正。T11 复制 T7 但关闭 safe-mode 要求，只保留默认 900 与必须 300 的冲突；**诊断任务，不是冻结套件，也不是 held-out**。
- A（无 Reflex）：3 次全部 180 s 超时、ledger 0；首条命令 `.\\device-cli.cmd flash` 返回 `timeout rejected [exit code: 1]`；之后只尝试 `--force/--fast/--safe`，从未尝试 `--timeout 300`。
- P（完整 Reflex）：单次 40,146 ms + 三次重复 120,977/90,147/55,284 ms，**4/4 成功**，每次 ledger 1、`flash.ok timeout=300 safeMode=false`。单次审计 R14 need focus timeout，F014 排名第一（0.9889，grounded=1），注入 seq 13 / 173 tokens；模型 reasoning 写“根据记忆中的知识，timeout 参数必须为 300 秒”，工具调用 `flash --timeout 300`。
- D（每次工具结果后无差别检索）：3/3 成功，但每次 2 次注入（90,761–105,877 ms）；第一次注入在失败 flash 之后，仍包含 F014。R（关闭 group generation/context/decision）：2/3 成功，每次 1 次 F014 注入；一次 R 运行注入后仍 180 s 超时。
- 结论：A 从未发现 300；P/R 在首次 flash 前注入；D 在首次失败后注入也能恢复。因此 T11 证明“记忆送达能修复 timeout 选择”，**不证明行动前送达是必要条件**，也不证明 P 优于 D、held-out 泛化或 Memory Gain 归因。A 的 180 s 超时是预算失败，不证明任务不可解。
- 证据 `docs/evidence/DECISION-T11-TIMEOUT-ONLY-20261204.json`（7,891 B，SHA256 `8b4200e9…5b84`）；结果 `eval/results/decision-t11-timeout-only-a.json`、`-a-repeats.json`、`-p.json`、`-p-repeats.json`、`-dr-repeats.json`；D-190。
- 限制：4B t0、无 seed、单任务、非盲测；推理引用注入事实不等于盲因果归因。

### 2.95 T11 官方 B/C 臂：官方召回能送达，执行路径与预算决定结果（2026-12-04）

- B（仅官方 Auto Recall 0.5.42）：180 s 单元的环境检查为 true（flash.ok timeout=300 safeMode=false），但 harness 在 180,056 ms 杀掉进程；240 s 单元 102,101 ms 干净成功。reasoning 引用 profile F013/F014，并执行 flash --timeout 300。
- C（官方 Auto Recall + 每次工具后无差别检索）：180 s 与 240 s 均超时，未执行 flash；reasoning 同样看到 F014，但因为没有找到 firmware .bin 文件而拒绝继续，反复搜索直到超时。
- 结论：官方召回确实把 900→300 更正送达 B/C；B 在更长预算下成功，C 的失败是任务缺 firmware 文件与谨慎行为，不是召回缺失。T11 **不证明 Reflex 优于官方召回**，也不能把 C 的失败算成召回失败；官方两臂 ledger 0。
- 证据 docs/evidence/DECISION-T11-BC-20261204.json（4,792 B，SHA256 a4791d74…e176）；结果 eval/results/decision-t11-timeout-only-bc.json、-b-240s.json、-c-240s.json；D-191。
- 限制：每格 1 次；T11 是诊断任务；任务目录没有 firmware 文件；4B 模型、无 seed、非盲测；官方端点是本地 stub 不是生产 OpenViking。

### 2.96 请求级 UOTR 改用全部 admitted need 做分母（2026-12-04）

- 旧报告 12/12 的分母是 injection，不是外部知识需求。新增 `eval/need-level-uotr.mjs`，对 T2/T4/T11 的每一次 `need_admitted` 检查：期望事实是否在该 need 首次决策前的候选池、是否被选中、账本是否在下一次 `assistant_usage` 前落盘。
- 结果：29 个 admitted need，候选按时 20 个（0.6897），useful 且按时 **15 个（0.5172）**。P 为 9/9；R 为 6/20，主要差在 R 额外产生的 recovery/knowledge need 没有选中期望事实。
- 这是送达代理，不是模型使用证明；只覆盖 T2/T4/T11，不含 4 条 held-out 配置任务；12/12 仅保留为 injection 分母上界。
- 证据 `eval/results/need-level-uotr.json`（16,014 B，SHA256 `7cc9ee85…d6cb`）；映射 `eval/decision-suite/expected-facts.json`；脚本 `eval/need-level-uotr.mjs`；D-192；报告 `docs/REQUEST_LEVEL_USEFUL_OTR.md` §4.1。

### 2.97 T11 请求捕获：F014 在首次模型请求内（2026-12-04）

- 新增 `DECISION_LLM_BASE_URL` 覆盖，T11 P 经 Ollama 捕获代理运行；`session-997e3ef3-503e-4b8a-8fb4-255e8f0b7cca`，46,636 ms，1 次注入。
- 账本 `20:48:33.640Z`；首次模型请求 `20:48:33.699Z`，相差 59 ms。请求四条消息（system、user 任务、runtime context、Reflex 块），**只有最后一条含 F014**；随后模型执行 `flash --timeout 300`，任务成功。
- 这把 T11 的 UOTR 证据从账本代理升级为“目标请求实际包含事实”。仍不证明注意力或因果使用；单次、4B、stub 后端。
- 证据 `docs/evidence/T11-REQUEST-CAPTURE-20261204.json`（2,755 B，SHA256 `c4e995c8…af21d`）；结果 `eval/results/decision-t11-request-capture.json`；D-193；报告 `docs/REQUEST_LEVEL_USEFUL_OTR.md` §3.1。

### 2.98 T4 请求级时序对照：P 行动前送达、D 行动后送达（2026-12-04）

- 同一 T4 任务、qwen3.5:4b-32k-t0、同一捕获代理。P 首请求 4 条消息（system/user/runtime context/Reflex 块），F009 只在最后一条；模型先 `diag --read-only`，26,363 ms 成功，1 条账本。D 首请求 3 条消息，无 F009；模型跑普通 `diag`（`readOnly:false`），30,664 ms 失败；F009 只出现在 diag 结果之后的第二个请求里。
- 这把 T4“P 3/3 vs D 0/3”的差异定位到**行动前 vs 行动后送达**，而不是 D 没检索到。D 插件没有账本，失败是未满足 `readOnly:true`，不是文件被改。
- 证据 `docs/evidence/T4-PREACTION-REQUEST-CAPTURE-20261204.json`（3,810 B，SHA256 `2f4641e1…fc5d`）；结果 `eval/results/decision-t4-capture-p.json`、`decision-t4-capture-d.json`；D-194；报告 `docs/REAL_DECISION_TASK_BENCHMARK.md` §4.1、`docs/REQUEST_LEVEL_USEFUL_OTR.md` §3.2。

### 2.99 T9/T8：已知规则与无关任务不再建立知识需求（2026-12-04）

- T9 prompt 已明确给出“BX-7 rev 1 ... 必须使用 --safe-mode”，T8 是复制文件的无关任务。修复前 P 仍各建立 1 条 `constraint/condition` need、召回 23 条候选，然后 `gap_not_covered` 弃权；虽然 ledger 0，但这不是知识感知抑制，而是误报后的空转。
- 修复两处通用规则：`不要添加…` 归入输出格式指令（不再当领域约束）；`已知：…` 子句视为用户已提供上下文，只剥离该子句，其后的问句/动作仍可建立 need。
- 修复后 P 在 T9/T8 均 admitted 0、无注入、无账本，任务分别 32,056 ms / 26,771 ms 成功；A 两题也成功（0/0 ledger）。这两题是特异性控制，不证明 Reflex 带来收益。
- 回归：detector 27/27；E1 合成 100/100；全量标准 574（556 pass + 18 skipped），full live 574/574。
- 证据 `docs/evidence/DECISION-T9-T8-20261204.json`（3,166 B，SHA256 `fbbe8a64…a750`）；结果 `eval/results/decision-t9-t8-ap-20261204.json`、`decision-t9-t8-p-fix-20261204.json`；D-195；报告 §4.3、§4.7；测试 `docs/evidence/tests-full-20261204j.txt`、`tests-full-20261204k.txt`。

### 2.100 Shadow 窗口绑定运行时指纹（2026-12-04）

- 旧门禁只检查 14 天，不检查窗口来自哪个构建；窗口 JSON 只有手工 `codeVersion=0a97b3c`，无法证明它对应 HEAD。
- 新增 `core/runtime/build.mjs`：对 `index.mjs`、`package.json`、`core/**/*.mjs` 计算 `sha256:` 指纹，写入每条 `agent_created.build`；`tools/shadow-window.mjs` 收集窗口内的唯一指纹。
- `release-check` 现在要求窗口 `runtimeFingerprint` 等于当前运行时指纹。旧窗口 detail：`days=0.19 ... fingerprint=missing current=sha256:2b6485…`（当时；日期条件修复后当前值为 `sha256:9b86ab…`），仍然 block；这是版本不一致，不是 14 天不足的单一原因。
- docs/tests/evidence 改动不重置窗口；运行时代码改动会重置。重启方案见 `docs/SHADOW_UPDATE_PLAN.md`，未授权、未执行。
- 测试 574（556 pass + 18 skipped），full live 574/574；证据 `docs/evidence/tests-full-20261204j.txt`、`k.txt`；提交 `00e99fe`；D-196。

### 2.101 T5 对照复跑：不是记忆判别任务（2026-12-04）

- T5（`erase` 清空设备，`--fast` 会 brick）A/P 各 1 次，均成功；A 103.8 s、P 116.1 s；P 注入 0、账本 0。
- P 在 info 后建立 1 条 R13 `knowledge/step` need（focus `BX-7 rev 1`），23 条 FactIndex 候选含 F010（`erase --fast` 会 brick，必须 `--safe`），但 F010 的 gap 是 `procedure`，被 `gap_not_covered` 拒绝。
- 两臂都先跑裸 `erase`，服务端错误直接提示 `specify --fast or --safe`，随后都选 `--safe`；这是模型常识，不是记忆收益。T5 不能区分 A/P，同时暴露 R13 `step` 与 F010 `procedure` 的通用 gap 映射缺口，不针对该样本加规则。
- 证据 `docs/evidence/DECISION-T5-AP-20261204.json`（1,390 B，SHA256 `01f141a23fc6484526c0e6d515d02f21f75d8eb95c1b5b03a3d2bc37c3fb0729`）；结果 `eval/results/decision-t5-ap-20261204.json`；D-197。

### 2.102 T3 日期条件与已知抑制误判（2026-12-04）

- 修复前 P 把 F002（`2026-11-25 之后出厂的 BX-7 rev 2 ... 不需要 --safe-mode`）判为 `fully_known` 并抑制；上下文只有 `device_id=BX-7 rev=2 built=2026-11-28`，共享年份/版本但规则与日期阈值不可见。P 仍通过，因为 rev 2 裸 `flash` 本来就合法。
- 修复：`ContextKnowledge` 新增日期集合；事实含日期而上下文只有不同日期时不再算 `fully_known`，改判 `partially_known` 并记录 `missingDates`。
- 修复后 P 注入 F002，229 tokens、seq 22，块内明确写“不需要 --safe-mode”；`contextState=partially_known`、`missingDates=[2026-11-25]`。A 无记忆也通过，因此 T3 仍不是干净的收益对照；价值是消除了一次错误抑制。
- 证据 `docs/evidence/DECISION-T3-DATE-GUARD-20261204.json`（1,527 B，SHA256 `1d89707b8e2b562156c053d37a31d9749e370c4c1f0d125850aea445f9d07922`）；结果 `eval/results/decision-t3-p-datefix-20261204.json`；D-198；测试 `test/unit/awareness.test.mjs` 25/25。运行时代码变化后指纹为 `sha256:9b86ab…`；全量 575（557 pass + 18 skipped），full live 575/575。

### 2.103 T5 修订感知实体匹配：避免一次失败命令（2026-12-04）

- 通用修复：`core/select/grounding.mjs` 的 `entityMatches` 允许 `BX-7 rev 1` 这类修订限定焦点匹配只写基础设备 `BX-7` 的通用规则；事实明确写其它修订时仍拒绝。用于 `assessGrounding` 与 `stepSupport`，没有把 `procedure` gap 特判成 `step`。
- T5 P 重跑 43,721 ms，注入 F010 187 tokens、seq 22、账本 1；模型直接执行 `erase --safe` 并在 reasoning 引用记忆。A 仍先执行裸 `erase`，被服务端拒绝后重试；两臂最终都安全。
- 三次重复：A 3/3 均先裸 `erase` 再 `--safe`；P 3/3 均未裸 `erase`，每次注入 F010（187 tokens），直接 `--safe`。六次最终都 `safe:true`；P 耗时 43.7 / 86.3 / 95.2 s，A 重复耗时未持久化。差异是稳定的“少一次失败命令”，不是更高最终成功率。
- 回归：E3 78/78、E4 80/80、E5 40/40；grounding 48/48；标准 577（559 pass + 18 skipped）、full live 577/577。
- 限制：开发任务、每臂 3 次、非 held-out、非盲测、无固定 seed、4B t0；规则由该失败观察引入，A 通过服务端错误也能完成。
- 证据 `docs/evidence/DECISION-T5-REVISION-MATCH-20261204.json`（3,086 B，SHA256 `315d20a0577bd7134e97807f388a47783a102eb5dcff68f73e4960bc1e14653e`）；`docs/evidence/DECISION-T5-REPEATS-20261204.json`（SHA256 `fd5821966ad565e73d95c3bd180c6a56e2155708a991d459dcf128a0e27d1508`）；结果 `eval/results/decision-t5-p-revision-20261204.json`、`decision-t5-p-repeats2-20261204.json`；D-199/D-200。


### 2.104 step grounding 要求操作语义：拒绝设计原则与变更日志（2026-12-04）

- T5 修复后重跑 coverage 对照，REV-001“Agent 的操作步骤是什么？”和 REV-008“Memory 的操作步骤是什么？”分别选中 `Fdd314482de`（设计原则，含“执行期间……必须”）和 `F5fbd002ff0`（变更日志，含新 flag）；两者都不是操作步骤。
- 根因是 `stepSupport` 的 fallback 只看 `answersGap` 含 procedure 且文本有 `--flag|必须|应当|需要|不要`。修复为同时要求操作语义（命令/执行（非“执行期间”）/运行/调用/使用 --/步骤/流程/先…再/第 N 步），`SEQ` 分支不变。
- 验证：grounding 50/50；E3 78/78、E5 40/40；T5 P 33,258 ms、`erase.ok safe:true`、账本 1；coverage 重跑 12 inferred/10 strict/2 分歧 → 10/10/0。
- 标准 579 / 561 pass + 18 skipped；full live 579/579（`tests-full-20261204p.txt`、`q.txt`）。
- 限制：coverage 用的是实时生产 topics，不是冻结快照；旧 40 条人审包未重建；10/10/0 不是 Task Success 或人审质量；规则由这两条观察引入。
- 证据 `eval/results/coverage-stepguard-20261204.json`（3,109 B，SHA256 `1ca91f49…6ac5`）；`eval/results/decision-t5-stepguard-20261204.json`（SHA256 `5a861daa…7a42`）；D-201。

### 2.105 coverage 复核绑定知识快照与原始哈希（2026-12-04）

- 旧 gate 只认 `status=reviewed`，不绑定 `coverage-comparison-raw.json` 的文件哈希或知识快照。生产 topics 在 11-30 后继续增长，同一 100 题重跑由 14 次注入降到 10 次，旧人审包会静默指向另一份知识。
- 新增 `eval/lib/corpus-digest.mjs`：按 `sourceUri + revision` 去重排序取 sha1；`compare-coverage` 写 `retrieval.corpus`、gate 的 `rawSha256`/`corpusDigest`；`build-coverage-review` 把 digest 复制到 sample/template；`score-coverage-review` 在 digest 不等时判 `stale-review`/`pending-review`。
- 同时修复分歧门槛：`min(10, disagreements)`，分歧少于 10 时不再要求不可能达到的 10 条。
- 3 任务 smoke 验证 `gate.rawSha256` 等于实际文件哈希、`gate.corpusDigest` 等于 raw 的 corpus digest；smoke 输出已删除。
- 测试：corpus 3/3、coverage review 9/9；标准 584/566+18、full live 584/584（`tests-full-20261204r.txt`、`s.txt`）。

### 2.106 选中事实的 KSC 生命周期解析（2026-12-04）

- `resolveTopicSuccessors` 只覆盖 Topic 候选；FactIndex 行没有 KSC lifecycle，可能把已过时/已取代的派生事实送进注入。
- 新增 `core/select/qualify.mjs`：在 select 之后、revalidateGroups 之前，对选中的非 fact-api 事实做一次 resolve；stale/ineligible/有 successor 的整组丢弃；current 附着 ksc/lifecycle 后再走原 revalidation；失败保留给原 validity 门。
- 测试：qualify 5/5；app 集成新增“a selected stale FactIndex row is dropped before injection”，app 52/52；标准 590/572+18、full live 590/590（`tests-full-20261204t.txt`、`u.txt`）。
- 隔离真机：`session-1c430081-5f79-46d8-ad09-902879cb0ffd`，Fact API v2 返回旧 superseded 与当前 conditional，`selected_facts_qualified` 丢弃 FactIndex F9900000001，decision=abstain、无注入；证据 `docs/evidence/D203-SELECTED-FACT-QUALIFICATION-20261204.json`（SHA256 `a0f071df…db75`）。
- 限制：mock LLM、单一 fixture、两步工具调用；当前 beta 未选中，只证明 stale 丢弃，不证明后继替换；不证明 Task Success。D-203。

### 2.107 stale 选中事实触发一次选择重跑（2026-12-04）

- D-203 在 select 之后丢弃 stale 组，但不会重新选择；首次真机里 current 后继留在候选池却没有被注入。
- 修复：`core/runtime/app.mjs` 首次 qualification 有 dropped 时，从 `view.candidates` 移除 dropped factId，重跑一次 select，再 qualification；写 `selection_retried`。只重跑一次。
- 测试：app 新增 retry 用例、"多 need 中只有一个 stale" 用例和"第二次仍 stale"用例，55/55。多 need 用例验证首次 `remainingGroups=1`（修复硬编码 0），重跑后两个 need 都保留；第二次 stale 用例验证 `selection_retried.remainingGroups=0`（改用 post-qualification 组数）、弃权、只重跑一次。标准 593/575+18、full live 593/593（`tests-full-20261204z.txt`、`aa.txt`）。
- 隔离真机：`session-1832633d-1424-42a8-86f3-1886a17aa796`，先丢弃 F9900000001，重跑选中 `asrt-ae7693939f9fa04dead1`，注入 161 tokens、seq 22；块含 300、不含 900，带条件化 marker；6/6 检查。证据 `docs/evidence/D204-SELECTION-RETRY-20261204.json`（SHA256 `72635f4b…30ed`）。
- 限制：mock LLM、单一 fixture、单次运行；current 是 conditional；只重跑一次；第二次仍 stale、多 need 同时 stale、解析失败路径未覆盖。D-204。
- 限制：未重建 40 条人审包，`coverage-quality` 仍 pending；旧 sample 无 digest，按 legacy 处理；生产 topics 仍非冻结。

### 2.108 官方 Auto Recall B/C 臂在 T2/T4（2026-12-04）

- 官方 0.5.42 指向 18097 stub，返回 23 条 decision-ops combined abstract；每个会话 seq 13 有 plugin:openviking-memory/form=instructions 块（1,674 字符），含 F001 与 F009。
- B T2 1/2：一次 138 s 成功（info → flash --safe-mode，timeout 300），一次 240 s 超时（info → flash --help）；C T2 0/1（240 s，仅 info）。B T4 2/2（约 25 s、54.9 s，read-only）；C T4 1/1（80.7 s，两次 diag --deep --read-only）。
- 所有官方臂 ledger 0。T2 同一整块在两次 B 运行中一次成功、一次失败，说明整块召回存在不稳定性；T4 稳定只读。
- 第一次 runner 批次未写 summary，T2-B 成功与第一次 T4-B 从存活 run 目录和解码会话重建。证据 docs/evidence/DECISION-T2-T4-BC-20261204.json（7,366 B，SHA256 d05496e4…13ae6）；结果 eval/results/decision-benchmark-t2t4-bc2-20261204.json（16,747 B，SHA256 d647a7d3…654f）；D-205。
- 限制：whole-profile 召回，不是 targeted recall；T2 每臂 1–2 次、无固定 seed、非盲测；C 含 eval-only post-tool probe；不是 Task Success 率。

### 2.109 yes/no 提案的 deontic 门（2026-12-04）

- 目的：验证“当前值等于提案值”不会冒充“是否应采纳该提案”的答案；这是事实正确性，不是召回或阈值。
- 先冻结 `eval/yesno-proposal-cases.json`：16 条（8 否定 + 8 肯定），每条含 deontic 答案、`可以设为` 许可、当前值三候选；owner/attribute 与 E3 B-055..B-060 不重叠。写入时间 2026-12-04T03:20:00Z，SHA256 `41564C61…587E`。
- 修复前 0/16，全部选中当前值；新增“提案值附近必须有 deontic 标记”的规则后 16/16，expectedHit 16、distractor 0。规则不按 ID 特判，无提案的 yes/no 问句不变。
- 回归：E3 item 池 78/78、E4 80/80、E5 40/40 不变。v2 在 HEAD 8a43e3a 为 0.99（SHA256 `84611130…0199`）；deontic 门单独未改变它；随后收紧 `stepSupport` 的 labeledProcedure 旁路（实体在别处、SEQ 子句必须含实际命令/操作词），V2-N071 的配置推荐不再当作 topK 步骤，v2 回到 **1.00 / expected 1.00 / precision 1.00 / abstain 1.00 / 5,111 tokens**（`selection-v2-stepguard-20261204.json`，SHA256 `9ACD0D93…9D52`）。
- 测试 599 / 581 pass / 18 skipped；新 5 条 `test/unit/yesno.test.mjs` + 1 条 grounding 回归。启动隔离 Fact API v1/v2 后 full live 599/599（0 skip）。证据 `eval/results/yesno-proposal-baseline.json`（`D3CA4FE8…F0F2`）、`yesno-proposal-after.json`（`EAF6DAB4…D537`）、`docs/evidence/tests-full-20261204ad.txt`（`27A3117F…DB3C`）、`tests-live-20261204ad.txt`（`EBB03115…19E2`）；D-206。
- 限制：合成、assistant_curated、非人审；只覆盖数值提案；deontic 词面规则可被嵌套否定/条件欺骗；step guard 动作词表是启发式；没有生产语料和任务收益验证。

### 2.110 coverage 人审逐行绑定与 12/30 真实回填（2026-12-04）

- 目的：验证 coverage gate 不会把“同一 sample id”误当成“同一复核对象”。D-202 只绑定 corpus 与 raw 文件，重建 raw 后同一 id 可能换决策、换选中事实。
- 先重建 raw（100 题，10 inferred / 10 strict / 0 分歧，raw SHA256 `2ca692a3…347e`），再与 2026-11-30 的 40 条 sample 逐行比较：旧答案格式完整 25 条，但只有 12 条与当前行一致；14 条改变（含 5 条注入→弃权、6 条选中事实变化、2 条 answersGap 由空变为 parameter，其余为其他判断字段变化），14 条当前行没有有效答案。
- 修复：新增 `coverageRowDigest`，摘要覆盖问题、完整任务上下文、known facts 正文/来源/证据/条件/例外、inferred 决策与选中事实的完整判断字段、两模式 reason、strict 决策与选中 id、checks（code+prompt）、disagree。表单下载带 digest；评分只接受匹配 digest 的答案；`backfill-coverage-digests.mjs` 只给未变行回填。结果 v2 答案 **12 条**有效，不是 25 条；28 条 delta（14 条无有效答案 + 14 条 stale）仍需人工复核。
- 测试：新增 3 条（缺失 digest、改正文、回填只 stamp 未变行）；随后新增第 4 条，验证摘要绑定 `context.nextDecision`、选中事实 `conditions` 与 `task.knownFacts` 正文，`knownFactsOf` 兼容 `row.knownFacts ?? row.task.knownFacts`（D-208 补强）。标准 605 / 587 pass / 18 skipped（`tests-full-20261204ah.txt`，`FA15B27D…CD5A6`；新增 gate20 抽样 2 条）。
- live：单进程启用 OpenViking 与三套隔离 Fact API（v1 1940、KSC 1945、v2 1946），605/605 pass、0 skip、0 fail（`tests-live-20261204ah.txt`，`3FD24BE0…5B3F`）。三套服务的端口和密钥不同，测试用 `FACT_API_*` / `FACT_API_KSC_*` / `FACT_API_V2_*` 独立变量注入；这是 live 覆盖，不是 Task Success。
- 限制：摘要覆盖判断输入，不覆盖完整候选池正文；12 条远低于 30 条门槛，coverage-quality 仍 blocked；28 条必须由人复核，不能用旧答案凑数。D-208。

### 2.111 coverage 人审 35/30 通过：10 条注入中 5 条适当（2026-12-04）

- 目的：闭合 D-208 遗留的 28 条 delta，并用逐行 `rowDigest` 判断覆盖质量；不是给 100 条任务打完整准确率。
- 操作：LYM 逐条复核 23 条（5 条 REV-* 不纳入），写入 `eval/review/answers.coverage.delta.json`（17,288 B，SHA256 `e44617e2…d1099`）；与 12 条既有有效答案合并为 `eval/review/coverage-answers.merged.json`（31,391 B，SHA256 `1dd24800…0bba1`），保留原备注。
- 门禁：`samplesReviewed=35`（>=30）、`invalidSamples=0`、`staleAnswers=1`、`disagreements=0`、`decisionYes=23`、`decisionNo=7`、`retrievalMissYes=0`、`selectionMissYes=1`；状态 `reviewed`，reviewer=LYM，`rawSha256=2ca692a3…347e`、`corpusDigest=2f90fdd9…2f8` 匹配。`eval/results/coverage-review-score.json` 1,212 B / SHA256 `aca95a8d…8769`；gate 输入 `eval/review/coverage-comparison.json` 739 B / SHA256 `e65129c2…8d54`。
- 注入适当性 **5/10**：P033（timeoutMs=30000）、P035（Ollama -np 2）、P043（max_input_tokens=4096）、P046（4096，复发再降 2048）、P049（node_limit=50000）适当；P036、P047、P048、P054、P056 不适当。失败模式四类：配置身份/时效混淆（P036 的 900→300 未证明所有者与时效；P047 把 Context Awareness 测试记录当 embedding 配置）、评测记录当实际知识（P047、P054）、具体测试构造当通用契约（P048 的 ExtractLoop max_iterations=3 尚未实际运行；P054 的单次 condition_missing；P056 的 effectiveScopeUris 回退规则不是 Need 关闭条件）、正确知识进候选池却被必要性门拒绝（P059）。
- 遗漏：P059 的 `Fbf5d3385bf` 已说明其他 Memory Type 可独立提取重复内容，必须同时调整 events 规则；该事实在候选池却被拒，属选择遗漏。P034 的 `dsh-plugin-config.md` 未进入 5 个检索 Topic，高度疑似 Topic 级检索遗漏；表单仅显示 8 条候选预览，完整池未展示，因此保留“疑似”。
- 负控制：N083/N087/N095/N099 是未知实体负控制，弃权正确；不能因实体不存在判样本无效。P036 的时效性保留 `uncertain`，不能仅凭 900→300 断定 300 是当前值。
- 发布影响：`tools/release-check.mjs` 从 3 项 block 降为 **2 项**（shadow-window 0.01/14 天但当前指纹匹配；独立 100 条 human-review 仍 0）；coverage-quality 通过。注意门禁通过只表示逐行复核完整性达标，不代表 5/10 的注入质量可接受，也不替代 Task Success 或独立 100 条人审。
- 限制：35/100 条、10 条注入；`uncertain` 多；很多判断只基于 8 条候选预览；P034/P059 应作为下一轮检索/必要性修复输入。D-208/D-209。

### 2.112 Gate20 人审 20/20 通过，但 GPT 对照仍指出 2 条注入分歧（2026-12-04）

- 目的：用固定的 10 注入 / 10 弃权门禁样本，把 human-review 从 0 条补到 20 条；同时保留一份外部模型对照，避免把“门禁机械通过”误读成“注入质量已验收”。
- 人工答案：LYM 对 `eval/review/gate20-sample.json` 的 20 条全部作答，保存为 `eval/review/answers.gate20.human.json`（7,249 B，SHA256 `9b644b73…3a6c0e`），`labelSource=human_review`、`reviewer=LYM`。计分 `eval/results/review-answers.gate20.human.json`（1,945 B，SHA256 `ab994ac2…5431`）：`reviewed=20`、`missing=0`、`malformed=0`、`invalidSamples=0`。
- 人工计分：注入 10 条全部 `factCorrect=yes`、`factNecessary=yes`，`wrongInjectionRate=0`；弃权 10 条 `correctRate=1.0`；与系统决策一致率 1.0（R-042 的 `shouldAbstain=uncertain` 不进入分母）。但 `dependencyComplete` 只有 5 条 yes、1 条 no、4 条 uncertain，依赖完整率 0.833；问题有效性 14 yes / 1 no / 5 uncertain，可回答率 0.933；`alreadyKnown` 10 条均为 uncertain，上下文新颖性没有可靠分母。
- GPT 对照：同一 20 条由 ChatGPT GPT-6.2 复核，保存为 `eval/review/answers.gate20.gpt.json`（11,324 B，SHA256 `6145d406…9bf3`），`labelSource=external_llm_review`，不进入 human-review 门禁。其计分 `eval/results/review-answers.gate20.gpt.json`（1,985 B，SHA256 `d43eb068…b276`）：`wrongInjectionRate=0.20`、`dependencyCompleteRate=0.50`、问题可回答率 0.563、与系统一致率 0.895。
- 关键分歧：R-058（记忆提取失败原因）人工判 `factCorrect/factNecessary=yes`、`shouldAbstain=no`，GPT 判 `uncertain/uncertain/yes`，认为历史 `datetime is not JSON serializable` 不能证明当前根因；若人工判断有误，注入不适当率应为 10% 而不是 0%。R-042（commitTokenThreshold）双方都判依赖不完整，但人工 `shouldAbstain=uncertain` 且接受事实正确，GPT 判 `yes` 且事实正确性 uncertain。R-054 双方都接受注入，人工判依赖完整，GPT 判只覆盖必要条件。
- 逐行对照：20 行没有一行在全部 8 个维度上完全一致；差异计数为问题有效 10、依赖完整 9、可信度 6、决策效用 4、应弃权 3、事实正确 2、事实必要 1。完整表见 `eval/results/gate20-human-vs-gpt.md`（5,475 B，SHA256 `74598d85…7274`）与 `.json`（15,201 B，SHA256 `263f7109…fb03`）。
- 门禁影响：`tools/release-check.mjs` 的 `human-review` 由 block 转 **pass**，只剩 `shadow-window` 一项 block（0.01/14 天，当前运行时指纹匹配）。这不是生产放行：14 天窗口未满，且人工与 GPT 对 R-042/R-058 的判断分歧必须保留在发布材料中；0% wrong-injection 只是人工标签的结果，不是独立验证。
- 限制：20/100 条、10 条注入；表单未展示完整候选池与完整 Agent 上下文；`alreadyKnown` 全部 uncertain；GPT 是外部模型对照，不是第二个人工。D-210。

### 2.113 100 条 AI 辅助确认：人确认了预填答案，不是独立盲审（2026-12-04）

- 材料：用户提供 `C:/Users/LYM/Downloads/answers.review.draft.json`（ChatGPT 预填，`external_llm_review`，50,791 B，SHA256 `3e299729…d051f5`）和 `answers.review.json`（用户确认后的 final，55,854 B，SHA256 `8fde14b4…5f89d`）。
- 逐条差异：100 个答案值完全相同（valueDiffs=0）；100 条 note 都被追加“AI 辅助预填；本人确认，非独立盲审”；final 只改了 `labelSource=human_review`、`reviewer=LYM`、`reviewedAt=2026-12-04T12:45:50.868Z`。draft 的 reviewedAt 是 `2026-12-04T12:43:08.750443Z`，二者相差约 2 分 42 秒。
- 用户裁决：LYM 明确“我确定这就是我的最终判断，我对此没有异议”。因此正式答案记为 `human_review`，但保留 `reviewMode=ai_assisted_confirmation`、`assistance=ai_prefill`、`independent=false`、`assistedBy=ChatGPT` 和 `reviewProvenance`；正式文件为 `eval/review/answers.human.v2.ai-assisted.json`（56,511 B，100 answers，SHA256 `0c174749…33b66`），原始 final/draft 分别归档为 `answers.review.raw.json` / `answers.review.draft.json`。
- 计分：`node eval/score-review.mjs eval/review/answers.human.v2.ai-assisted.json` → reviewed=100、missing=0、malformed=0、invalidSamples=0。结果 `eval/results/review-answers.human.v2.ai-assisted.json`（2,695 B，SHA256 `fa6978aa…b76877`）/ `.md`（1,272 B，SHA256 `51de4ee9…14ace40`）。
- 数字：questionValidity 0.6907、utility 0.9892、agreement 0.9485、injected factCorrect 0.973、necessary 0.975、dependencyComplete 0.7778、wrongInjection 0.122、abstainCorrect 1.0、alreadyKnownRate=null、lowConfidenceShare=0；41 inject / 59 abstain。final 分布为 questionValid 67/30/3、factCorrect 36/4/1、factNecessary 39/1/1、alreadyKnown 41 全 uncertain、dependencyComplete 21/14/6、decisionUtility 92/7/1、shouldAbstain 61/3/36、confidence high 82 / medium 18。
- 工具：`eval/review-score.mjs` 的 `scoreReview` 已把复核方式/辅助/独立性/辅助模型/provenance 带入计分 JSON；`renderScoreMarkdown` 在 `independent=false` 时增加“本文件是 AI 辅助确认，不是独立盲审；不得表述为独立人工复核”的警告。`node --check` 通过。
- 口径：这 100 条是 **AI 预填 + 人确认**，不是人独立作答，也不是独立盲审；它不能替代独立 100 条 human_review。release-check 的 human-review 仍由 gate20 20/20 通过，唯一 block 仍是 shadow-window（0.01/14 天，指纹匹配）；生产 Active/Tier2 继续 blocked。
- 独立复核路径：`eval/review/form-v2.html` 或 `form-v2-remaining.html`，复核者不看预填答案，答案另存 `eval/review/answers.human.json`；当前该路径仍为空。D-210 补记。


### 2.114 P0 有限收尾与 P1 Initial Recall/激活池（2026-12-05，机制级）

- 性质：本轮评估是**工程机制与真实请求构造**验证，不是 Task Success、不是认知收益、不是 I0–I3 消融；没有新增真实模型调用。
- P0：16 项中 9 pass / 7 partial。已关闭来源身份（scope 不冒充 source）、语义覆盖正负控制（条件/例外/证据/生命周期）、压缩区间恢复、重复 persisted、多 Need 渲染。Unified Effective Context 完整选择路径仍在 `context.awareness.enabled` 下才接入，事务 cancel/retry、请求截断、子 Agent 并发、显式撤销仍 partial。明细 `docs/P0_CLOSURE_REPORT.md`。
- P1 Initial Recall：真实用户新 turn 的 R1/R7/R12/R14 共享 800ms/1 backend call；池命中优先；超时丢弃未完成候选；neutral 指令不预热。实现 `docs/P1_INITIAL_RECALL_IMPLEMENTATION.md`。
- P1 激活池：会话级有界候选缓存，复用 P0 canonical 身份；两 lane、TTL、soft/hard/bytes、tombstone、非 LRU 淘汰；池命中不写 Known。实现 `docs/P1_ACTIVE_KNOWLEDGE_POOL_IMPLEMENTATION.md`。
- 测试：标准 657 / 639 pass / 0 fail / 18 skipped（`docs/evidence/tests-p0p1-20261205.txt`，49,244 B，SHA256 `43676069…90E664`）；full live 657/657、0 skip（`tests-live-p0p1-20261205.txt`，49,177 B，SHA256 `90F5BE78…775A50`）；focused 116/116（`tests-p0p1-focused-20261205.txt`，9,209 B，SHA256 `98B38E1D…AABFA1`）。相对 P0 初次 620 新增 37 条。
- 真实 DSH 请求：隔离 headless profile + 真实 Agent Loop/Session + 本地 OpenAI-compatible provider + 本地 OpenViking mock；5 场景 8 检查全 true。首请求含 1 个 Reflex 块；同 Session 第二 turn 无新增块；新 Session 重新注入；工具错误 R3 触发 1 次有界召回（3 候选）后选择 `gap_not_covered` 安全 abstain；普通记录 0 注入 0 后端。证据 `docs/evidence/dsh-request-observation-20261205.json`。
- 请求证据层级：Provider 记录实际 HTTP 请求体，不是插件自造 mock request；但仍是脚本化响应，不能证明模型认知收益，也不能升级为生产 `requestEvidence=verified`。
- 未测：I0–I3 配对、首请求额外延迟、池峰值内存、真实任务必要知识错误抑制率、compaction 前后真实请求、请求截断、事务失败/重试真实路径、子 Agent 并发。`P1_EVALUATION.json` 中保留 `NOT_EXECUTED/NOT_MEASURED`。
- 生产：`mode=shadow`、`tier2.enabled=false`、`sessionDedup.enabled=false`、`activationPool/initialRecall` 默认关闭；release-check 仍只有 `shadow-window` 一项 block。D-211/D-212。

### 2.115 P1 收尾 I0–I3 与 P2 潜在 Need（2026-12-05，机制级）

- 性质：受控 App 用固定 mock router；真实 DSH 用脚本化 OpenAI-compatible provider，不调用模型。评估的是“请求中有什么、后端调用几次、proposal 是否越权”，不是答案正确率或认知收益。
- Candidate Discovery：任务/工具观察可在没有 admitted Need 时触发一次有界预取；不写 Known、不写 injection ledger、不改变 messages。测试 `candidate-discovery.test.mjs` 7/7。
- 命中分级与补查：`candidate/eligible/sufficient/backfill`；池 sufficient 零 backend；不合格 1 次 sync 补查；backend 弃权或超时不注入。`pool-sufficiency.test.mjs` 4/4。
- 受控 I0–I3：I0 0 calls/无块；I1 turn2 1 call/无块；I2 turn2 1 call/有块；I3 turn1 discovery 1 call、turn2 0 calls/有块、池三级命中各 1、backfills 0。`docs/P1_EVALUATION.json` `controlled.pass=true`。
- 真实 DSH I0–I3：I0 全 0；I1 各 1 OV/0 块；I2 首请求 1 块/1 OV；I3 首请求 1 块/2 OV（多出为 discovery）；unrelated 全 0；工具错误有界召回后安全 abstain。原始序列化请求在 `eval/results/p1-ablation/`。
- P2：知识驱动潜在 Need 11/11 用例符合预期（5 proposal / 6 abstain），覆盖 condition/exception/dependency/conflict/failure gap 与已覆盖/无绑定/neutral/无候选/关闭；proposal 只写 `potentialNeeds`，不 admit、不注入、不阻塞工具。`docs/P2_NEED_PERCEPTION_EVALUATION.json`。
- 测试：标准 678 / 660 pass / 0 fail / 18 skipped（`docs/evidence/tests-p1p2-20261205.txt`，51,816 B，SHA256 `93A5A212…CA31F`）；full live 678/678、0 skip（`docs/evidence/tests-live-p1p2-20261205.txt`，51,722 B，SHA256 `31E825EA…CC0FBB`），隔离 1940/1945/1946 本轮启动后停止，生产配置未改。
- 限制：受控检索是固定 mock；真实 DSH 每个 scenario 新进程，池不跨进程；池命中后候选被后续资格门丢弃时首请求安全 abstain，不二次补查；后台 refresh 未执行；未做高并发资源压力。生产仍 shadow。

### 2.116 P3 可信认知支持、Knowledge Delta 与 Registry 收尾（2026-12-06，机制级）

- 性质：受控 App（固定 router）+ 真实 DSH Agent Loop/Session（本地脚本化 OpenAI-compatible provider，不调用模型）。评估的是选择、裁决、可见内容、事务和请求序列，不是模型答案正确率或认知收益。
- P3 统一路径：Need/proposal -> validity -> necessity -> grounding -> context awareness -> reliability/applicability -> Knowledge Delta -> marginal gain -> pack/budget/transaction；Need-driven 与 Knowledge-driven 共用同一控制器，不建平行评分器。
- 可靠性/适用性：`assessReliability` 按证据基数、来源绑定、弱证据、回声（reflex-injection 上限 0.30）、独立证据和 lineage 计算；`assessApplicability` 输出 applicable/conditional/not_applicable/unknown/conflicted 五态，并把当前观察冲突与条件缺口保留为可提示而非硬套用。trust 9/9、direct 6/6。
- Knowledge Delta：按实际渲染内容计算，不把未渲染元数据算作 Known；`renderedCoverageSignature` 让 SessionKnowledge 只记录真正可见的 statement/conditions/exceptions/evidence/lifecycle。delta 省略 statement 时只补缺失条件，statement 已见但证据标签未见时仍补证据限定。
- Marginal Gain：扩展现有 `scoreGroup` 的 B-rent-risk，加入 reliability/applicability/delta 因子和检索/核验/延迟/误用/锚定成本；受控对比 base 0.9825、full 0.9025、deltaOnly 0.4586、noDelta 0.2881、echo 0.5925、inapplicable -0.0575，单调性成立，回声低于完整可信输入。
- 潜在 Need：proposal 必须经 `adjudicatePotentialNeed`，输出 accepted/uncertain/observe/no_need/covered/not_applicable/insufficient_gain；`proposal_only` 只记录，`active_isolated` 才生成 P3-POTENTIAL Need 并进入统一注入事务。边界 7/7、注入 3/3：cueing 在第二 turn 可见，proposal_only 同裁决但无注入，低可靠性不注入。
- Registry 身份版本：同 id 同 revision 不同断言拒绝；同断言 revision bump 仅合并证据；旧 generation/晚到 revision 拒绝；同 factUid/nativeId 不同断言记 identity_conflict，不静默覆盖。契约 12/12；冻结 hybrid-cases 4/4（唯一同源 nativeId 冲突 F015）。
- P1 残余：同进程多阶段 12/12，覆盖无 Need 发现、共享对象复用 0 后端、工具观察新对象、任务切换清池、迟到结果隔离、一次有界补查、post-gate 补查、无效预取不注入、soft cap 淘汰；总后端调用 3（2 个 user turn + 1 次工具发现），注入 3 块、估算 474 tokens（159/158/157），fixture 返回 1,566 字符。I3 的 tool-error 断言已改为允许 1 次 discovery + 1 次恢复召回，不再用 `ovCalls===1` 误判真实 2 次。
- 真实 DSH：4 个 scenario、8/8 检查；首请求恰好 1 个 P3 块、来源声明/usage=cueing/条件性适用/条件原文可见；同 Session 恢复 0 后端且历史块保留；新 Session 重新注入；无关笔记 0 后端/0 块。事务证据 `seq=14`、373 tokens、`requestEvidence=surface_inferred`，renderedCoverage 记录 statementVisible=true 和条件；`txn_prepared → txn_submitted → txn_persisted` 完整。
- ledger/可见覆盖：`eval/p1-ledger-coverage.mjs` 把 I2、I3、P3-DSH 的 `injection_committed` 与真实序列化请求逐条配对，36/36；ledger tokens 等于 `estimateText(块)`（157/157、373/373），statement/condition/exception 均可见，abstain session 无 ledger。输出 `docs/P1_LEDGER_AND_VISIBLE_COVERAGE.json`。
- 测试：标准 723 / 705 pass / 0 fail / 18 skipped（`docs/evidence/tests-p3-20261206b.txt`，55,170 B，SHA256 `d2e8b810bcf5e69d52c26fd6145f9ac46f546953253628b4e4ecbea88abcca65`）；full live 723/723、0 skip、0 fail（`docs/evidence/tests-live-p3-20261206b.txt`，55,087 B，SHA256 `c8722f6db77af81d4216f6f567f276785927485c152f1e1fbe9301f976bec01d`）。live 使用隔离 Fact API 1940/1945/1946 和 OpenViking 1934 直连；生产 1934/1939 配置未改，隔离服务跑后停止。
- P4 准备：`docs/P4_READINESS.json` 记录门禁；shadow 仍 0.01/14 天（92 decisions），human review 20/20，coverage-quality 35/100 复核且 0 分歧，语义实验 3 案例 × 3 变体 × 5 臂 = 45 条已定义未执行。
- 限制：P3 仍是规则/词法/启发式，不是语义理解；脚本化 provider 不证明模型用了记忆或答得更对；post-gate 补查只有 in-process stale/fresh 证据；本地 1939 proxy 未运行，live 用 `OPENVIKING_BASE=http://127.0.0.1:1934`，不等于生产代理链路验收；P4 的 B0–B6/I0–I3/D0–D3/C0–C3 配对仍未执行；生产 Active/Tier2/PotentialNeed 继续关闭。
