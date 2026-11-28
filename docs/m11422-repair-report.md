# m11422 修复报告：认知需求检测与真实负载

生成时间：2026-11-29
对应提交：db8703a（已推送到 origin/main）
基线：v3.1，SHA256 c49dbee76a532ee45ed7bb1f02f9d381b5a4c22e7aef2d7640ede1f1c889ca2e

## 0. 结论

这一轮修的是**实现路径**，不是调阈值。最重要的变化是：

- 用户消息不再只取前 160 字，而是抽出 goal / ask / constraints / checkpoint，并保留完整任务框架；
- 工具启动、成功工具结果、压缩、冲突四条路径真正进入了 Need 生成；
- 重复的补充召回被证据版本门挡住，同步预算耗尽后不再逐 need 重试；
- 同一可见事实在同一步跨 need 只选一次，并区分“同 id 新 revision”；
- CASE-C 的“已知限制”不再被版本/参数事实回答。

但**质量结论仍然没有**。修复后 29 条 need 只有 1 次注入；这个 1 不是“必要”的证据，29 也不是“漏检”的度量。29 行准入 + 30 条 silent 已抽成 59 行标注模板，labelSource=unannotated，没有任何 human_review。生产 Active 继续 blocked。

## 1. 两条真实对照（同一 24 会话）

固定列表：eval/snapshot/workload-sessions-20261129.txt，24 个 session，SHA256 2298a2c433dfe7241e2a57073bfdc9494627cf0e0e27b93e2034bcdce43e95cf。

| 指标 | 修复前 6be7933 | 修复后 v9 |
|---|---|---|
| 会话 / 事件 | 24 / 3,511 | 24 / 3,511 |
| 用户消息（delegated） | 24（18） | 24（18） |
| 工具启动 / 结果 | 0 / 278 | 278 / 278 |
| 准入 need | 56 | 29 |
| by rule | R2 17、R12 11、R7 10、R1 6、R3 11、R4 1 | R5 18、R13 5、R3 5、R1 1 |
| 注入 / token | 0 / 0 | 1 / 52 |
| 重复 rule+question | 35 条（4 个键） | 8 条（4 个键） |
| 检索 p50 / p95 | 未记录 | 141 / 186 ms |
| silent steps | 未统计 | 527 |

证据：

- eval/results/workload-replay-pre-repair-6be7933.json，SHA256 d6cb30ba349858ca0f9390950cb774d8f58c56e5ea3b9b3aca31120d49b6af5b
- eval/results/workload-replay-v9.json，SHA256 37ded4fdbdaf15eb82376dea163f405cbff1b574f90e833271e3d19b4f4a2c55
- eval/results/workload-replay-v9.md

唯一注入：session 21e6abe9-8e49-401c-aaf5-4cc69762e10d，R5 工具启动，F064“本机是 OpenViking 0.5.3，支持原生自定义话题 Schema…”，52 tokens。它与“为本机 Schema 层设计验证方案”的任务相关，但**没有人工标签证明必要**。

不能从这张表推出的结论：

- 不能说 56→29 是漏检减少。修复前 56 条主要来自 delegated brief 的关键词规则；修复后 delegated 被抑制，R5/R13 接管，刺激类型本身变了。
- 不能说 35→8 是重复检索率下降。回放是一次性 need→检索，不模拟 post_execute_supplement 调度；重复检索率要看 shadow 日志。
- 不能把 1 次注入当成必要性、Task Success 或真实决策收益。

## 2. 21 条指令的完成状态

| # | 指令 | 状态 | 证据 / 缺口 |
|---|---|---|---|
| 1 | R5/R4/R11/R9 接线 | 完成 | core/runtime/app.mjs onToolStart/onToolResult/onSessionEvent；app.test 36 条 |
| 2 | 每条规则有真实事件→Need 集成测试 | 完成 | test/integration/app.test.mjs：R5/R4/R11/R9/R13/checkpoint/delegated 等 |
| 3 | 成功工具结果的 Need 检测 | 完成（窄） | R13：调查型 + 非 delegated + 非重复 + 新标识符实体；v9 触发 5 次，全弃权 |
| 4 | 不把所有新实体都当需求 | 完成 | R5 最多 1 个标识符；R13 需 successNovelty；普通新路径不 bump evidence |
| 5 | 消除 supplement 重复检索 | 完成 | evidenceVersion 门；recall_suppressed why=no_new_evidence |
| 6 | 同步预算耗尽后停止重试 | 完成 | syncTurnExhausted；每回合只写一次 sync_turn_suppressed |
| 7 | 跨 Need/规则/版本感知去重 | 完成 | factKey=id:revision；claimed Set；same id new revision 可重选 |
| 8 | 区分候选就绪/已选择/落盘/仍可见 | 部分 | 有 candidates / selected / txn / ledger / injectedSeqs；没有统一四态字段，靠日志组合 |
| 9 | 实体、截断、无意义实体、checkpoint、成功误判 | 完成 | parser/signals/task-frame；Phase 5.9.3、COM15 回归 |
| 10 | 取消前 160 字唯一依据 | 完成 | extractTaskFrame goal/ask/constraints ≤600；toolQuestion |
| 11 | 区分知识需求/用户约束/执行指令/背景 | 部分 | goal/ask/constraints 分离；仍无四类显式标签，constraint 规则仍靠词面 |
| 12 | 审计 CognitiveContext 全字段 | 完成（审计） | 只有 taskFrame 进入 Need/查询/选择；其余 12 字段仍审计/持久化 |
| 13 | CASE-A/B/C、S03/S08 回归 | 部分 | CASE-C 已修并回归；CASE-A 是已知正确参数；CASE-B 靠实体质量收窄，S03/S08 无独立标签，未证明 |
| 14 | Tier2 隔离真实模型评估 | 完成（pilot） | qwen3.5:4b，20 条：coverage 0.90、gap 0.95、p50 4.2s；生产仍关闭 |
| 15 | 别名、跨句、多事实依赖；禁止绕过隔离 | 部分 | 跨句依赖与 scope 已有；别名表未做；Tier2 不能绕 entity/scope |
| 16 | Topic 内事实级候选发现 | 审计完成，未实现新机制 | 5 topic 全文解析 300–500 F 行；生产在进入选择器前按 maxCandidates=64 截断；无事实级端点 |
| 17 | 回放标为 current-memory counterfactual | 完成 | §2.11 与 manifest 明示 |
| 18 | 真实 Shadow/Live 独立标注集 | 部分 | 59 行来自真实历史会话，不是 shadow/live；0 条 human_review |
| 19 | 对触发/未触发步骤抽样测漏检误检 | 部分 | 29 准入 + 30 silent 已抽样；未标注，不能算漏检/误检 |
| 20 | 复核 3 案例、注入数、Need 来源、40 无 Need 口径 | 部分 | 修复后口径已重算为 29/1/527；594 Need 的旧语料未原样复现，不冒充已复核 |
| 21 | 修复前后同条件对照 | 部分 | 机制级表已完成；必要性/漏召回/OTR/决策收益未测 |

## 3. 四个深层问题

### 3.1 Cognitive Context Tracker 被谁使用？

修复前：只被 cognitiveContext() 生成、summarizeContext() 写日志、持久化；detector/query/select 都不接收。state.taskSummary 来自 noteUserText 的 200 字。没有 nextDecision/taskStage。

修复后：extractTaskFrame 产出的 taskFrame 真正进入 Need 生成（question/entities/constraints）、查询构造和成功观察判定；其余 12 个字段仍只用于审计与持久化。没有假装它们参与了算法。

### 3.2 为什么 5 个 topic 有 300–400 条候选？

POST /api/v1/search/find 返回 topic 的 abstract/全文；readTopic 用 parseTopicsDocument 解析整篇 Markdown，所有 - Fxxx 行都变成 fact。419/333/341 是**解析后的原始 F 行数**，不是选择器实际评估数；mergeFacts 在进入选择前按 limits.maxCandidates=64 截断。当前没有事实级检索端点，topic 级检索是能力边界。retrieval.maxFactsPerTopic=60 在配置中存在，但解析器/路由未强制；这是已知的实现缺口，不在本轮偷改。

### 3.3 能否识别 Agent 即将作出的具体决策？

不能。运行时没有暴露 nextDecision/taskStage 的 API。当前只能近似：taskFrame 的 ask、最近一次工具结果、R5 的“即将执行工具 X”、R13 的“新观察：…；下一步决策需要哪些历史条件或反例？”。这不是决策预测，只是决策形状的问题构造。不得把 R13 说成“知道下一步”。

### 3.4 为什么成功工具结果几乎不触发？

修复前只有 R3（错误）接线；R5 只在 tool-start 且被关键词门挡住；R4 需要 repeated；R11/R9 无输入。成功结果根本不产生 recovery/knowledge need。修复后 R13 只在“调查型任务 + 成功 + 非重复 + 非 delegated + 有新标识符实体”时触发，v9 触发 5 次、0 注入；这是刻意窄，不是“所有成功输出都回忆”。

## 4. Tier2 隔离模型 pilot

- 脚本：eval/tier2-real-eval.mjs
- 模型：Ollama qwen3.5:4b，端点 http://127.0.0.1:11434/api/chat
- 样本：v2 的 10 正 + 10 负，共 20 条；真实 OpenViking 事实
- 结果：coverage tp8 / tn10 / fp0 / fn2，accuracy 0.90，precision 1.00，recall 0.80；gap inference 19/20 = 0.95；p50 4,189ms / p95 6,097ms
- 两个 FN 是标签问题：REV-005 问 MVP 版本，期望事实说项目已取消 MVP 版本限制；V2-P021 问 topK，期望事实是首版配置。它们奖励词面重叠，不奖励语义作答。
- 生产 tier2.enabled=false 不变；1,500ms 生产超时下该模型不可用。

## 5. 发布门禁

node tools/release-check.mjs：

    {"ok":false,"blocked":["shadow-window","human-review","coverage-quality"]}

- shadow-window：0.05/14 天（桌面仍是修复前代码，需重启 DSH 才加载 db8703a）
- human-review：0 条 human_review；59 行模板未填写
- coverage-quality：三模式对照未人工复核

文档、测试、G01–G10、19 能力均通过。这个 blocked 是预期结果。

## 6. 下一步（按优先级）

1. 重启桌面 DSH，让 db8703a 进入真实 shadow；保留修复前后日志分目录，不混算。
2. 人工填写 eval/annotation/real-workload-20261129.json 的 59 行；只有 human_review 才计入必要性/漏检。
3. 用同一 24 会话做 step 级（不是 need 级）重复检索率、OTR、重复选择率。
4. 对 S03/S08 与 CASE-B 建独立回归；不要靠再加正则。
5. 若要做事实级候选发现，先加 maxFactsPerTopic 的实测与排序实验，不要直接改 maxTopics/阈值。
6. Task Success 需要真实模型凭据；当前没有。
