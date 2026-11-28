# Recall 核心证据（2026-11-29）

状态：当前代码的反事实重放；没有真实注入，没有修改生产 OpenViking，也没有人工标签。所有结论只说明“当前代码会怎样选择”，不说明 Task Success。

运行：

- `node eval/audit-cases.mjs` → `eval/results/case-audit.json`
- `node eval/diagnose-recall-layers.mjs` → `eval/results/recall-layers.json`
- 全量测试：240 tests / 236 pass / 4 skipped / 0 fail

## 1. F064：db8703a 唯一一次建议注入的复核

会话 `21e6abe9-8e49-401c-aaf5-4cc69762e10d`，step 1，R5 预测预取。

| 项 | 值 |
|---|---|
| 工具启动意图 | `Read operational guidance for safe OpenViking inspection`（`run_code`） |
| 当前 need | gap=parameter，focus=OpenViking，blocking=false |
| 决策帧 | objective=“为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案…”，pendingDecision=“决定是否执行 run_code”，status=uncertain，confidence=0.55，missing=1 |
| 当时已知 | 注入 0 条；working set 0 条；可见实体 11 个（Schema、topics、ExtractLoop、MemoryUpdater、OpenViking 等） |
| 初始上下文 | 会话 seq=14 的 `<openviking-context>` 中检索 `0.5.3`、`自定义话题`、`Schema` 均为 false，F064 当时不在上下文 |
| 检索 | find top5，5 个 topic，解析 234 条事实，191 条进入选择；top64 内 F064 排名第 3 |
| 事实 | F064（`Fd2ef8d4812`）：“本机是 OpenViking 0.5.3，支持原生自定义话题 Schema 和精确补丁；Schema 不控制工具输出是否进入提取上下文。” |
| 证据级别 | conclusion + unverified；source `topics/openviking/legacy-events-20261127.md`；docRevision a9e87f276f30da26186e4f50bfe2b5b0636bd542 |
| 选择 | inject；1 组 1 条，52 estimated tokens |
| 64 截断对照 | 全 191 条 inject；top64 仍 inject F064 |

判定：该事实与“本机 Schema 层验证方案”相关，且当时不在上下文；但它是否必要、是否改善决策，仍没有人工标签或 Task Success。不能把“可重建”当成“已被证明有效”。

## 2. 五个历史 R13 弃权案例

db8703a 报告中的 5 次 R13 都来自成功工具观察，gate 都是 `gap_not_covered`。下表把旧回放的 question/candidates 与当前代码重放得到的 focus/gap 放在一起；旧结果没有记录 focus，因此 focus 是当前代码对同一刺激的重建，不是旧日志原字段。

| # | 会话 | 旧 candidates | 旧 gap | 当前重建 focus | 当前重建 gap | 当前 gate | 分类 |
|---|---|---|---|---|---|---|---|
| 1 | 21e6abe9 need-r3 | 385 | counterexample | ov-experience-memory | counterexample（旧）/ definition（修复后） | gap_not_covered | 错误 Need：focus 是技能名，不是任务实体 |
| 2 | 21e6abe9 need-r4 | 234 | counterexample | OpenVikingData | counterexample（旧）/ definition（修复后） | gap_not_covered | 错误 Need：focus 是 cwd |
| 3 | 779f8969 need-r1 | 119 | counterexample | openviking-memory | counterexample（旧）/ definition（修复后） | gap_not_covered | 错误 Need：focus 是技能名 |
| 4 | 779f8969 need-r3 | 96 | counterexample | namespace_policy.py | counterexample（旧）/ definition（修复后） | gap_not_covered | 错误 Need：focus 是源文件名 |
| 5 | 779f8969 need-r4 | 96 | counterexample | memory_policy.py | counterexample（旧）/ definition（修复后） | gap_not_covered | 错误 Need：focus 是源文件名 |

原因：旧 `toolQuestion({outcome:"success"})` 固定追加“下一步决策需要哪些历史条件或反例？”，`inferQuestionGap` 看到“反例”就产出 counterexample；同时 R13 的 focus 取观察文本里的新标识符（技能名、cwd、文件名）。这两者都不是任务的知识缺口。结果不是“正确事实被 Topic 检索或 64 截断排除”，而是 Need 从一开始就问错了对象。

修复：

- R13 的 gap 改为从 `decisionFrame.objective` 推断，focus 优先取决策帧实体；
- 成功观察的机器问句改为“下一步决策需要哪些已知条件或事实依据？”，不再硬编码“反例”；
- 修复后同样两条会话只重建出 1 条 R13（779f8969 step1），gap=definition，focus=OpenVikingData，仍因 entity_mismatch 弃权；其余 4 条不再准入（合并/上限/刺激变化），但这不等于“漏检减少”，因为 R13 的定义本身变了。

## 3. 五层召回指标（v2 100 任务，真实 find top5）

| 层 | 定义 | 值 |
|---|---|---|
| Topic Recall | 正例的期望事实所在 topic 是否进入 top5 | 0.4390（18/41） |
| Fact Recall@64 | 期望事实是否进入排序后的 64 条候选 | 0.4390（18/41） |
| Selection Recall | 期望事实是否被最终选中（全候选池） | 0.2927（12/41） |
| End-to-end Recall | 期望事实是否被 top64 选择器选中 | 0.2927（12/41） |
| Dependency Coverage | 选中组的依赖是否完整 | 1.00（20/20 个注入组） |

对照：

| 选择器输入 | 注入任务数 |
|---|---|
| 全部解析事实（无 64 截断） | 20 |
| 排序后 top64 | 20 |
| 到达顺序前 64 | 4 |

解释：

- 该数据集的首要损失是 **topic 召回**：41 个正例中 23 个的期望事实根本没有进入 top5；不是 64 截断。
- 期望事实只要进入 topic，基本都能进入排序 top64（Fact Recall@64 与 Topic Recall 相同）。
- 从 top64 到最终选择再损失 6 个正例（0.439→0.293），属于选择/gap 判定，不是检索。
- 到达顺序 top64 只注入 4 个任务，排序后 top64 注入 20 个；排序不是装饰，它决定了 64 条候选里有没有可覆盖的种子。这个对照不能证明排序的语义质量，只证明“不排序会坏”。
- 依赖覆盖 1.00 只说明当前 20 个注入组的图闭包没有缺 required；不代表依赖发现完整。

## 4. 代码变更

- `core/retrieval/rank.mjs`：新增 related-gap（+0.06）和 hard-gate grounded（+0.12）分量；仍先排序再 `slice(max)`，不按到达顺序截断。
- `core/need/detector.mjs`：R13 的 gap 从 decision frame objective 推断，focus 优先 frame entity。
- `core/need/task-frame.mjs`：成功观察问句不再硬编码“反例”。
- `core/select/value.mjs`：DecisionFrame 的 decisionUtility 从 3% tie-breaker 提升为 0.85–1.00 的 15% 区间；仍不能绕过 K=0 门。
- `eval/audit-cases.mjs`、`eval/diagnose-recall-layers.mjs`、`test/unit/real-cases.test.mjs`、`test/unit/value.test.mjs`。

## 5. 限制

- 100 条 v2 标签是 20 条 external_llm_review + 40 条 assistant 场景 + 40 条硬负例/控制，不是 human_review，也不是 Task Success。
- 5 个 R13 的旧 candidates 与当前重建 candidates 不同（旧 385/234/119/96/96，当前 246/191/80/146/92），因为检索排序与 need 变化；表中不把候选数当同一快照。
- F064 的 52 tokens 是估算，不含注入块框架；是否必要未被人工确认。
- 生产 Active 仍 blocked。
