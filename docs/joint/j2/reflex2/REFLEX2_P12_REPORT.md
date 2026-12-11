# Reflex 2.0 × Memory OS：P12 有限修复与联合验收（零调用阶段）

基线 `88d979d`；分支 `joint/m14964-integration`。本轮**真实 completion = 0、真实 embedding = 0**；未连接生产 1934/1939，未改 pending/autoCapture/Memory OS 写入/Schema/Policy/Embedding/Registry/索引，未重启桌面 DSH，未启用生产 Active/Tier2/L2/Canary/V4。

## 0. 裁决摘要

| 项 | 状态 |
|---|---|
| §2.1 任务级复合知识需求 | 已实现并有零调用证据；能力判断由 limits/parameters/counter 三个子命题承载，父 Need 只做组合覆盖，不参与选择 |
| §2.2 生命周期关闭 | 已改为“同工具 + 同操作/同对象”才关闭；负控制、恢复快照释放、机会不占容量均有测试 |
| §2.3 候选驱动知识机会 | 机会可进入正式 Need/选择评估（P4-OPP），但默认 proposalOnly；交付仍需隔离开关 |
| §3 候选池覆盖回归 | 真实 B 臂 11 个查询回放：117 → 60；17 条关键反证/条件知识 17 条保留；57 条被丢弃均为非关键；软拒绝候选可重新参与 |
| §4 memory_recall 正向闭环 | 真实 DSH headless + Mock Provider + 冻结索引：返回 4 条真实事实，下一次实际请求完整包含，0 重复注入；权限关闭返回 permission_denied |
| §5 面板 | 显示组合覆盖、执行观察、机会是否进入评估、主动 Recall 待确认/已确认 |
| §6 新任务 | Prompt 与 8 项窄任务 rubric 已冻结 |
| §7/§8 真实任务 | **未启动**：runner 适配与 Mock 成本模拟尚未完成，启动门未满足；未消耗任何真实预算 |

## 1. §2.1 复合能力需求

- `core/need/task-intent.mjs` 新增 `deriveSubPropositions`：capability → limits（condition）、parameters（parameter）、counter（counterexample）；mechanism/performance/decision/conflict 各有对应子命题。子问题保留显式实体，禁止“它能否…”这类无指代问句。
- `core/need/detector.mjs` R1：创建 `structure.compound=true` 的父 Need 和 3 个 `R1-sub` 子 Need；父 Need 不进入选择，子 Need 正常召回/选择。父 Need 不占 `maxOpen` 容量。
- `core/select/grounding.mjs`：子命题允许“事实级主语绑定”（事实先出现实体、后续分句省略主语），但只在 `compoundOf` 子命题上启用；其他问题仍保持分句级实体约束。
- `core/select/necessity.mjs`：复合子命题跳过“用户问句词面重合”下限；grounding/属性/范围/有效性仍是硬门。
- 预测 Need：能力任务不再生成重复的“在什么条件下…”可行性模板；`explicitFocus` 过滤“它/其/该”等指代。

零调用证据（P6 suite 2026-12-11T03:14Z 批次，`bff9c89e…`）：taskStart 7 个 Need = 父 compound + 3 子 + 4 预测；F-P6-RF 由 limits 子命题选中（另一子命题 `already_selected`），counter 子命题 `gap_not_covered`，TSCH 预测 Need 仍 `gap_not_covered`。这不再是“只有架构/调度 Need 被选中”。

## 2. §2.2 生命周期

- `resolvesFailure`：同工具、且操作文本（解析 JSON 后的字符串值，不含键名/标点）相同或相似 ≥0.6，才关闭；`source.args` 与 `source.object` 在失败时记录。恢复快照/旧 Need 没有 args 时不猜测关闭。
- 关闭状态：`satisfied` + `closedBy=resolved_by_retry` + `resolution=resolved`；知识缺口由上下文/注入满足仍走 `satisfied`；任务切换/超龄走 `expired`；`memory_opportunity` 不占 blocking/task 容量。
- 恢复快照：`reconcileRestoredNeeds` 过期旧进程的 local Need（`closedBy=restored_stale`），task 层保留。
- 负控制：D2 同工具不同操作成功 → 原 Need 保持 open；D3 四个机会不阻塞 R3；G 恢复快照只释放 local。

## 3. §2.3 候选机会

- `observeCandidateOpportunities` 记录被撤回/更新、反例/限制、决策相关候选；`admitCandidateOpportunities` 对每个机会用 `assessGrounding` 选择其真实可回答的 gap，创建 `P4-OPP` 正式 Need（`origin=memory_opportunity`、`proposalOnly=true`），附上候选事实，进入正常选择。
- 交付门：`candidateOpportunity.delivery` 默认 false；选择可以评估，但 proposalOnly 组在注入前被拦下并记录 `candidate_opportunity_proposal_only`。隔离实验可显式打开。
- 不做关键词强制注入：机会仍需 grounding、有效性、上下文增量、生命周期和成本门。

## 4. §3 候选覆盖回归

脚本 `eval/reflex2-candidate-coverage.mjs`，输入为真实 B 臂 11 个 Need 的 `buildQuery` 与冻结 599 事实索引；这是**离线回放**，不是新运行。

| 指标 | 数值 |
|---|---|
| 旧池（每查询 64） | 117 唯一事实 |
| 新池（8 head + 关键保护） | 60 |
| 关键反证/条件事实 | 17 → 17 保留（0 丢弃） |
| 丢弃 | 57，全部非关键 |
| 真实 B 臂已 serve、但新池未保留 | 2（F1045、F926，非关键） |
| 软拒绝候选重新参与 | 是（`changes.reopened=1`） |

保护策略：每批 8 条 head；所有含反例/撤回/未验证/不能/限制/仅当/前提/失败/不支持/冲突/否证/未知的事实无条件入池并标记 `protected`，软上限淘汰跳过；另有最多 8 条 condition/parameter/counterexample 事实。硬上限 64 仍生效。

## 5. §4 memory_recall 正向闭环

真实 DSH headless + Mock Provider + `_work/reflex2-real-task/reflex2-real-fact-index.json`（599 事实，scope sparklink-eval）。证据：`_work/need-p8/runs/recall/result.json`、`recall_permission2/result.json`。

| # | 验证 | 结果 |
|---|---|---|
| 1 | Agent 实际调用 memory_recall | 是；工具列表含 `memory_recall` |
| 2 | 只读后端返回真实冻结事实 | `status=ok`、`backendStatus=ok`、`localFacts=12`、delivered=4（F124/F134/F153/F…） |
| 3 | 工具结果含正文/身份/来源/条件 | 渲染含 `[1] F124 | … source=… conditions=…` |
| 4 | 下一次实际 HTTP 请求完整包含工具结果 | 是（`request2HasFactStatement=true`） |
| 5 | Reflex 识别已交付，不再重复注入 | 是（`request2InjectionBlocks=0`） |
| 6 | 截断/未进入请求不得标记覆盖 | 未进入请求时状态保持 `pending`（J2）；覆盖只由 `verifyActiveRecallVisibility` 在实际 messages 中确认 |
| 7 | 压缩后按需恢复 | 压缩清空覆盖；J3 再次查询可重新返回 |
| 8 | 权限关闭拒绝执行 | `permission_denied`，无查询、无 Need |

状态区分：`ok` / `empty` / `backend_unavailable` / `timeout` / `permission_denied` / `tool_disabled` / `covered`。当前工具只实现 search；`inspect`、`history`、`related` 底层没有对应接口，未伪造。主动 Recall 的覆盖不再在返回时授予，只在下一实际请求的 messages 中出现后授予。

## 6. §5 面板

`panel/p12-needs.png`：执行观察、复合子命题（`compound_sub_proposition`）、组合覆盖、机会、主动 Recall 待确认/已确认。候选池视图显示逐候选事件；交付链区分 append_pending/selected/persisted/request_observed（沿用现有 explain）。

## 7. §6 任务与评价

`REFLEX2_P12_TASK.json`（prompt SHA256 `f855af4a…`）与 `REFLEX2_P12_RUBRIC.json`（8 项 × 2 分 = 16，旧 C5/C7/C9 等宽任务项已删除）。两臂同一 5 份资料、同一模型/工具/权限；A：memory_recall ON、Runtime OFF；B：memory_recall ON、Runtime ON；首请求不预载；不强制两臂调用相同次数。

## 8. §7/§8 启动门与真实任务

已实现：
- `guardToolCall`：read 每次 ≤300 行且请求区间 ≤8192 字节，超限在工具入口拒绝；grep 在实验中被拒绝，改用 `memory_grep`（≤20 条、≤8192 字节）。
- `memory_grep` 工具注册；`budgets.maxRunRetrievals=12` 在自动检索入口计数并拒绝第 13 次；activeRecall 每 turn ≤2。
- 预算仍为 2 runs / 40 calls / 120k tokens / 30 min，per-run 20/60k/15min/40 tools/2 recall/12 retrievals。

**未完成，因此未启动**：
- 上述 guard 尚未在 headless 真实宿主中做一次“超限 read 被拒 + memory_grep 可用”的端到端验证。
- P12 runner 尚未从旧 A/B runner 适配完成（prompt/ledger/arms/guard 配置）。
- 尚未用 Mock Provider 模拟完整工具序列并核对累计请求成本与最终回答预留。

按 §8“启动门未满足则停止，不消耗真实预算”，本轮未发起任何真实模型请求；两次运行授权未被使用。

## 9. 哈希批次

- P8 zero-call：`f3f62a91…`（2026-12-10T16:18Z，P8_ZERO_CALL.md 写作时）→ `e07bb804…`（2026-12-10T16:21Z，提交前重跑）。
- P12 zero-call：`bff9c89e…`（2026-12-11T03:14Z，复合 Need/保护/主动工具之后）。
不同批次不得混用。

## 10. 限制

- 未验证真实 Active 会话中的注入收益；真实任务 NOT_VERIFIED。
- 复合子命题的 fact-level 主语绑定只在 `compoundOf` 上启用，仍需更多跨项目样本。
- 候选保护是确定性的关键词/answersGap 规则，未证明最优；8+保护是工程参数。
- 面板夹具来自回放；主动 Recall 的 delivered 在夹具中由脚本标记，真实路径由 visibility 检查确认。
- 旧 P6 suite 仍通过 11/11，但其场景未覆盖复合/机会新路径；新路径由单元测试与 P12 证据覆盖。
