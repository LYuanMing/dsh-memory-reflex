# Shadow/selection review sample

> 这是**离线选择结果**的抽样，不是真实 Shadow 轨迹，也不是 Task Success。
> 请只根据问题、系统决策与所选事实判断，不要改动系统输出。
> 来源：`selection-real-snapshot.json`；共 20 条。

## 填写方法

1. 优先在浏览器打开 `eval/review/form.html`，逐条判定并下载；或复制 `eval/review/answers.template.json` 为 `eval/review/answers.human.json` 手工填写。
2. 每条填 `necessary`/`dependencyComplete`/`shouldAbstain`（yes|no|unsure）与 `notes`。
   - 注入条目：事实是否必要、依赖是否完整、是否本应弃权。
   - 弃权条目：`necessary` 与 `dependencyComplete` 可填 `unsure`，`shouldAbstain` 必填。
3. 运行 `node eval/score-review.mjs eval/review/answers.human.json`；缺项会报错，并生成 `eval/results/review-answers.human.json`。
4. 运行 `node tools/release-check.mjs`；发布检查读取上述结果文件。

## REV-001 · R001 · inject

- 问题：Agent 的操作步骤是什么？
- need/gap：procedure / step
- 系统决策：inject；tokens=116
- 机器期望：inject
- 选中事实：
  - F4692b33dac：用户指出缺口：现有 Agent 能存储与检索知识，但缺少执行任务过程中主动唤醒相关知识的机制；现有 DSH Memory Plugin 明确排除工具执行结果作为自动召回触发源，只在收到新真实用户输入时召回。
- 机器期望事实：
  - F4692b33dac：用户指出缺口：现有 Agent 能存储与检索知识，但缺少执行任务过程中主动唤醒相关知识的机制；现有 DSH Memory Plugin 明确排除工具执行结果作为自动召回触发源，只在收到新真实用户输入时召回。

## REV-002 · R009 · inject

- 问题：Baseline 的取值或限制是什么？
- need/gap：constraint / parameter
- 系统决策：inject；tokens=210
- 机器期望：inject
- 选中事实：
  - Fd76de96cf4：用户要求用实验证明插件改善任务执行表现，而非仅证明能自动检索；实验组 Baseline A（无长期记忆）、B（OpenViking 原生 Auto Recall）、C（原生+Agent 主动检索）、D（每次工具执行后自动检索）、Proposed（Memory Reflex + Memory Gain Filtering）；指标含任务完成率、重复工具调用/实验次数、历史知识利用率、无效注入率、总 Token、完成时间、额外检索延迟；强调 Baseline D 用于证明刺激检测与增益机制优于无差别检索。
- 机器期望事实：
  - Fd76de96cf4：用户要求用实验证明插件改善任务执行表现，而非仅证明能自动检索；实验组 Baseline A（无长期记忆）、B（OpenViking 原生 Auto Recall）、C（原生+Agent 主动检索）、D（每次工具执行后自动检索）、Proposed（Memory Reflex + Memory Gain Filtering）；指标含任务完成率、重复工具调用/实验次数、历史知识利用率、无效注入率、总 Token、完成时间、额外检索延迟；强调 Baseline D 用于证明刺激检测与增益机制优于无差别检索。

## REV-003 · R017 · inject

- 问题：DSHarness 对应哪个版本？
- need/gap：knowledge / version
- 系统决策：inject；tokens=109
- 机器期望：inject
- 选中事实：
  - F4dc64ba115：助手解包 `D:\DSHarness\resources\app.asar`（手写 asar 解析器，索引 21717 条目），读取 asar 内官方插件文档 `@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/*.md`，并对照已安装 `@openviking/dsh-memory-plugin@0.5.42` 源码核验调用点。
- 机器期望事实：
  - F4dc64ba115：助手解包 `D:\DSHarness\resources\app.asar`（手写 asar 解析器，索引 21717 条目），读取 asar 内官方插件文档 `@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/*.md`，并对照已安装 `@openviking/dsh-memory-plugin@0.5.42` 源码核验调用点。

## REV-004 · R024 · inject

- 问题：JSON 的取值或限制是什么？
- need/gap：constraint / parameter
- 系统决策：inject；tokens=116
- 机器期望：inject
- 选中事实：
  - F5194e3a22f：文档含完整配置 JSON 与可运行骨架 `index.mjs` / `core/stimulus.mjs` / `core/gain.mjs` / `adapters/openviking.mjs`，新增 `need.mjs` / `facts.mjs` / `select.mjs`；4 个 JSON 块通过 `JSON.parse`，13 个 JS 块全部通过 `node --check`，代码围栏 60 条配对，无残留占位符。
- 机器期望事实：
  - F5194e3a22f：文档含完整配置 JSON 与可运行骨架 `index.mjs` / `core/stimulus.mjs` / `core/gain.mjs` / `adapters/openviking.mjs`，新增 `need.mjs` / `facts.mjs` / `select.mjs`；4 个 JSON 块通过 `JSON.parse`，13 个 JS 块全部通过 `node --check`，代码围栏 60 条配对，无残留占位符。

## REV-005 · R031 · inject

- 问题：MVP 对应哪个版本？
- need/gap：knowledge / version
- 系统决策：inject；tokens=138
- 机器期望：inject
- 选中事实：
  - Fa1e08f1684：用户决定不再按 MVP / V0.1 / V1.0 等版本限制功能范围，也不以降低开发复杂度为由删减功能，直接面向 Memory Reflex 完整形态做架构设计；保留现有 DSH + OpenViking 基础设施，对认知需求检测、事实选择、动态激活、上下文管理与反馈机制做完整设计。
- 机器期望事实：
  - Fa1e08f1684：用户决定不再按 MVP / V0.1 / V1.0 等版本限制功能范围，也不以降低开发复杂度为由删减功能，直接面向 Memory Reflex 完整形态做架构设计；保留现有 DSH + OpenViking 基础设施，对认知需求检测、事实选择、动态激活、上下文管理与反馈机制做完整设计。

## REV-006 · R041 · inject

- 问题：事实七条强制原则 对应哪个版本？
- need/gap：knowledge / version
- 系统决策：inject；tokens=157
- 机器期望：inject
- 选中事实：
  - F4de3774986：用户给出原子事实七条强制原则：事实 ID 必须带命名空间；内容更新必须产生不同版本标识；原始条件、例外、否定词及证据状态必须完整保留；解析失败不得用章节摘要冒充原子事实；支持跨文档事实去重；支持同一事实多证据来源；允许矛盾但适用条件不同的事实共存。
- 机器期望事实：
  - F4de3774986：用户给出原子事实七条强制原则：事实 ID 必须带命名空间；内容更新必须产生不同版本标识；原始条件、例外、否定词及证据状态必须完整保留；解析失败不得用章节摘要冒充原子事实；支持跨文档事实去重；支持同一事实多证据来源；允许矛盾但适用条件不同的事实共存。

## REV-007 · R050 · inject

- 问题：cited 的取值或限制是什么？
- need/gap：constraint / parameter
- 系统决策：inject；tokens=188
- 机器期望：inject
- 选中事实：
  - F18bf125f0e：用户要求完整实现反馈与自适应：事实利用检测反馈类型 cited、applied、verified、corrected、contradicted、ignored、unknown，且 ignored 不得简单解释为事实无价值、更不能据此删除长期记忆；自适应可调触发阈值、需求优先级、检索宽度、必要性评分权重、联想传播系数、注入预算、任务类型策略、额外语义模型调用条件、召回冷却与缓存策略。
- 机器期望事实：
  - F18bf125f0e：用户要求完整实现反馈与自适应：事实利用检测反馈类型 cited、applied、verified、corrected、contradicted、ignored、unknown，且 ignored 不得简单解释为事实无价值、更不能据此删除长期记忆；自适应可调触发阈值、需求优先级、检索宽度、必要性评分权重、联想传播系数、注入预算、任务类型策略、额外语义模型调用条件、召回冷却与缓存策略。

## REV-008 · R058 · inject

- 问题：Memory 的操作步骤是什么？
- need/gap：procedure / step
- 系统决策：inject；tokens=161
- 机器期望：inject
- 选中事实：
  - F2037f24303：用户给出 Memory Reflex 与 RAG / 普通 Auto Recall 的能力对比表（知识检索、自动回忆、Agent 执行期回忆、认知需求检测、动态记忆激活、联想回忆、原子事实选择、最小充分知识选择、工作记忆生命周期、事实利用反馈、自适应策略），并声明比较针对典型实现、不声称其他系统不存在类似机制。
- 机器期望事实：
  - F2037f24303：用户给出 Memory Reflex 与 RAG / 普通 Auto Recall 的能力对比表（知识检索、自动回忆、Agent 执行期回忆、认知需求检测、动态记忆激活、联想回忆、原子事实选择、最小充分知识选择、工作记忆生命周期、事实利用反馈、自适应策略），并声明比较针对典型实现、不声称其他系统不存在类似机制。

## REV-009 · R065 · inject

- 问题：request 的取值或限制是什么？
- need/gap：constraint / parameter
- 系统决策：inject；tokens=104
- 机器期望：inject
- 选中事实：
  - F4a338fef4f：与运行时事实冲突 5：只有 `request/context.contextWindow`（`types.ts:262-271`）与 assistant `usage` 记账（`types.ts:343-357`），无 per-message token 账，预算只能估算，`maxTokensPerTurn: 3000` 无法硬保证。
- 机器期望事实：
  - F4a338fef4f：与运行时事实冲突 5：只有 `request/context.contextWindow`（`types.ts:262-271`）与 assistant `usage` 记账（`types.ts:343-357`），无 per-message token 账，预算只能估算，`maxTokensPerTurn: 3000` 无法硬保证。

## REV-010 · R072 · inject

- 问题：turn 的操作步骤是什么？
- need/gap：procedure / step
- 系统决策：inject；tokens=269
- 机器期望：inject
- 选中事实：
  - F57b56e26c4：助手指出两处定义问题：①「独立、持续运行」不成立——插件不是守护进程，没有 turn 就没有事件，「持续感知」实为「回合内感知」，跨会话持久状态需落盘+锁+重启恢复+多实例隔离，是一整个子系统，与「不引入独立自主 Memory Agent」的裁决自相矛盾；②分类学膨胀——12 need/10 fact/10 lifecycle/8 relation，判据应是「触发条件可区分+处置动作不同」，`historical_gap`/`verification_gap`/`causal_gap` 在 Tier 0 无法区分、Tier 2 判定噪声大于区分度，建议按处置合并到 3–5 类（缺条件/缺历史结果/缺反例/缺步骤/上下文恢复），其余降为标签。
- 机器期望事实：
  - F57b56e26c4：助手指出两处定义问题：①「独立、持续运行」不成立——插件不是守护进程，没有 turn 就没有事件，「持续感知」实为「回合内感知」，跨会话持久状态需落盘+锁+重启恢复+多实例隔离，是一整个子系统，与「不引入独立自主 Memory Agent」的裁决自相矛盾；②分类学膨胀——12 need/10 fact/10 lifecycle/8 relation，判据应是「触发条件可区分+处置动作不同」，`historical_gap`/`verification_gap`/`causal_gap` 在 Tier 0 无法区分、Tier 2 判定噪声大于区分度，建议按处置合并到 3–5 类（缺条件/缺历史结果/缺反例/缺步骤/上下文恢复），其余降为标签。

## REV-011 · R002 · abstain

- 问题：LLM 的取值或限制是什么？
- need/gap：constraint / parameter
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：inject
- 选中事实：无
- 机器期望事实：
  - Ff43b6ee34f：用户主张采用双层/轻量事件驱动架构，不引入独立 LLM Agent 专门负责回忆（避免资源消耗与决策延迟）；模块为 Stimulus Detector、Recall Gate、OpenViking Retrieval、Memory Relevance Filter、Working Memory Injection；真正有设计价值的是第 1、2、4 模块，检索复用 OpenViking。

## REV-012 · R032 · abstain

- 问题：RAG 的操作步骤是什么？
- need/gap：procedure / step
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：inject
- 选中事实：无
- 机器期望事实：
  - Ff8416e8611：用户定义最终目标：不是开发更精细的 RAG 插件，而是为 Agent 建立独立、持续运行、需求驱动的自动记忆唤醒系统；项目正式定名 Memory Reflex: Cognitive Need-driven Autonomous Memory Activation for Agents（中文：认知需求驱动的 Agent 自主记忆激活系统）。

## REV-013 · R045 · abstain

- 问题：在什么条件下 覆盖 成立？
- need/gap：constraint / condition
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：inject
- 选中事实：无
- 机器期望事实：
  - F20ee02d997：用户给出概念模拟（明确非实际实验数据）：仅 F1 覆盖 45%（缺条件）、F1+F2 80%、F1+F2+F4 100%（含关键反例）、全部六条 100%（额外事实未改善覆盖），故选择 F1+F2+F4；实现可用边际增益贪心、带依赖约束的集合优化、事实覆盖模型，并通过实际任务数据比较算法而非预设某公式最优。

## REV-014 · R080 · abstain

- 问题：D_f 的取值或限制是什么？
- need/gap：constraint / parameter
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：inject
- 选中事实：无
- 机器期望事实：
  - F31e3cf0ad0：用户定义事实净收益 V(f)=E[ΔD_f]−C_rent(f)−C_retrieval(f)−C_latency(f)−C_risk(f)，长期上下文租金 C_rent(f)=L_f·Σ_{k=1}^{H} p_k·c_k（L_f 事实完整注入 Token 数、H 预计剩余推理请求数、p_k 第 k 次请求仍存在概率、c_k 单位上下文成本可考虑 Prompt Cache）；空集收益定义为零，只有预计净收益大于零的事实集合才值得注入。

## REV-015 · R083 · abstain

- 问题：ZZZ-UNKNOWN-3 是什么？
- need/gap：knowledge / definition
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：abstain
- 选中事实：无

## REV-016 · R086 · abstain

- 问题：ZZZ-UNKNOWN-6 是什么？
- need/gap：knowledge / definition
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：abstain
- 选中事实：无

## REV-017 · R089 · abstain

- 问题：ZZZ-UNKNOWN-9 是什么？
- need/gap：knowledge / definition
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：abstain
- 选中事实：无

## REV-018 · R092 · abstain

- 问题：ZZZ-UNKNOWN-12 是什么？
- need/gap：knowledge / definition
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：abstain
- 选中事实：无

## REV-019 · R095 · abstain

- 问题：ZZZ-UNKNOWN-15 是什么？
- need/gap：knowledge / definition
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：abstain
- 选中事实：无

## REV-020 · R098 · abstain

- 问题：ZZZ-UNKNOWN-18 是什么？
- need/gap：knowledge / definition
- 系统决策：abstain（gap_not_covered）；tokens=0
- 机器期望：abstain
- 选中事实：无

