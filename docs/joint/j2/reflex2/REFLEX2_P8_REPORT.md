# Reflex 2.0 · P0–P8 本轮报告（Need 准入 / 生命周期 / 候选池 / 主动 Recall）

基线：`a4b517b`；本轮真实 completion = 0、真实 embedding = 0；P7 保持 NOT_VERIFIED；未连接生产 1934/1939，未重放 pending，未改 autoCapture，未部署，未启用 Active/Tier2/L2/Canary/V4。

## 1. 本轮结论

1. 真实 TypeError（`need-e704829d…`）被升格为 blocking recovery Need 的链路已定位并修复：普通执行错误现在只记录为 **execution observation**，不建立 Need；重复出现最多产生一条 **非 blocking memory opportunity**；只有 device+access 等正向证据才建立 blocking recovery。
2. Need 现在有真实生命周期：同工具成功、任务切换、turn 结束超龄都会关闭/过期，并写入事件流；shadow/off 不再无限积累。
3. 任务级 Need 不再被降维成 definition：能力/机制/性能/决策/冲突/方案分别映射到合适的缺口与 `askKind`，问题取自决策对象而不是整段 Prompt。
4. 候选池改为“排序后按批入池 + 批末一次 enforce”：回放真实 B 快照从 558 added / 594 merged / 862 expired / 494 evicted 降到 56 / 0 / 24 / 0，并产生逐候选事件。
5. 新增 `memory_recall` 只读工具：与自动路径共享 Recall、Fact 身份、候选池、上下文覆盖和 Epoch；工具结果进入请求后，自动路径不再重复注入同一事实；失败/空结果不产生 Recovery 循环。
6. 面板新增执行观察、Need 生命周期、潜在记忆机会、主动 Recall、逐候选事件；普通错误被抑制时显示真实判定说明。

## 2. P0 归因（真实日志）

证据：[P0_ERROR_NEED_ATTRIBUTION.json](P0_ERROR_NEED_ATTRIBUTION.json) + [P0_ERROR_NEED_ATTRIBUTION.md](P0_ERROR_NEED_ATTRIBUTION.md)。

- 创建：turn 4 step 41 的 `run_code` 工具结果（TypeError，534 字符）；`need_admitted` R3，`failureClass=unknown`。
- 原因：R3 原本对所有非 routine 错误 blocking；`classifyToolFailure` 只把 device+access 判为 domain、路径/权限判为 routine，其余为 unknown，TypeError 因此被当成持久故障；focus 取到 Node 栈帧 `process.processTicksAndRejections`，attribute 取到工具名 `run_code`。
- 生命周期：审计合并去重后共 78 条 decision 引用同一 Need，turn 4 step 42–48、turn 5 step 1–71 一直 open；`onTurnStopping` 只关闭 `partially_satisfied`，task 变更只过期 predictive，shadow/off 在 `app.mjs` 直接 return。
- 已解决：step 42–47 `run_code` 全部成功（isError=false）；审计没有 resolution link。
- 污染：turn 5 step 1 有 4 个 open Need（maxOpen=4）；同一时刻 7 条 R15 任务缺口与 1 条新 R3 被 `cap` 拒绝；审计累计 340 次 cap 拒绝，15:00 后仍有 32 次。

## 3. 代码修改

### P1 准入：观察 / 执行问题 / 知识缺口 / 记忆机会

- `core/need/subject.mjs`：新增 `classifyToolFailureDetail`（`domain`/`routine`/`unknown` + basis + memoryRelevant）。
- `core/need/detector.mjs`：R3 只对 `failureClass === "domain"` blocking；R4/R10 改为非 blocking；新增 R17：重复的 unknown 失败 → 非 blocking `memory_opportunity`；`createNeed` 记录 `origin`、`memoryBasis`、`taskGeneration`。
- `core/runtime/app.mjs`：`recordObservation` 写入 `executionObservations`（与既有通用 observations 分离），审计 `execution_observation`，含 `needAdmitted` 与面板固定说明；`logAdmission` 现在记录 sessionId、完整问题、origin、askKind。

### P2 任务语义

- 新增 `core/need/task-intent.mjs`：`extractDecisionObject`、`classifyTaskAsk`（capability→condition、mechanism→definition、performance→parameter、decision_rationale→condition、evidence_conflict→counterexample、option→condition）、`feasibilityQuestion`、`taskQuestion`。
- R1 使用 `askKind`/`decisionObject`；长而无法诚实归约的复合 Prompt 不再伪造 definition Need。
- `core/session/predictive-needs.mjs`：可行性问句改用决策对象，不再把整段 Prompt 拼进模板；实体过滤掉 error marker 与泛词（如 TypeError/properties）。

### P3 生命周期

- `core/need/model.mjs`：Need 增加 `origin`、`memoryBasis`、`taskGeneration`、`closedAtStep/closedBy/resolvedBy`、`events`。
- `core/state/working-memory.mjs`：`transitionNeed` 追加有界生命周期事件。
- `core/runtime/app.mjs`：同工具成功 → `satisfied/resolved_by_tool`；任务切换 → 过期旧 taskGeneration 的 local Need；turn 结束 → 过期超过 `need.maxOpenAgeSteps`（默认 40）的 local Need；shadow/off 仍执行这些本地维护（不触发检索）。

### P4 候选发现

- `observeCandidateOpportunities`：从 RollingCandidatePool 识别被撤回/更新、反例/限制、决策相关候选，写入 `opportunities` 并审计 `candidate_opportunity`；仅提案，不创建 Need、不注入。

### P5 候选池震荡

- `core/session/candidate-pool.mjs`：`add(..., { enforce })`、公共 `enforce(step)`、无变化合并不计数、逐候选 `events`（entered/updated/reopened/rejected/expired/evicted）、`snapshotEvents`。
- `core/runtime/app.mjs`：`ingestRollingCandidates` 先按相关性排序、每批最多 `reflex2.poolIngestPerBatch`（默认 8）、批末一次 enforce；pool serve 记录 `served:<need>` 事件。

### P6 主动 recall 工具

- `index.mjs`：通过 `ctx.inject(["tools"])` 注册 `memory_recall`（`@deepseek-ai/dsh-tools` 的 `defineTool`，失败时注册纯定义；真实 headless 宿主已加载成功）。
- `core/runtime/app.mjs`：`activeRecall` 使用同一 router、Fact 身份、RollingCandidatePool、ContextEpoch；按 turn 限制调用次数与超时；跳过已在上下文/注入中的事实；结果写入 `state.activeRecall` 并作为覆盖，自动选择不再注入；compaction 时清除覆盖；失败/空结果不建 Need、不循环。
- `core/config/schema.mjs`：新增 `activeRecall`（默认启用、每 turn 3 次、最多 6 条、4 s）、`reflex2.poolIngestPerBatch=8`、`need.maxOpenAgeSteps=40`。

### P7 面板

- `client/index.js`：新增 `LifecycleView`（执行观察 / 当前有效 Need / 已关闭 Need / 潜在机会 / 主动 Recall）、Need 生命周期事件与 decisionObject、候选池逐事件列表。
- `docs/joint/j2/reflex2/panel/status-p8.json` 与两张截图由真实 P0 刺激 + HI2821 Prompt 回放生成。

## 4. 验证

- `npm test`：834 tests / 815 pass / 0 fail / 19 skipped。
- `node --test test/unit/need-admission-lifecycle.test.mjs`：12/12。
- `node eval/reflex2-p6-zero-call.mjs`：11/11（新 SHA256 见 readiness）。
- headless DSH + Mock Provider：error 与 capability 两场景见 [P8_ZERO_CALL.md](P8_ZERO_CALL.md)。
- 真实事件回放：见 [P8_REPLAY_RESULT.json](P8_REPLAY_RESULT.json)。

## 5. 不声称

- 未证明真实 Active 会话中的注入收益；本轮 0 真实调用。
- R17 记忆机会没有被注入权限，也没有被真实任务评估。
- 面板夹具来自回放，不是生产会话。
- Need 的质量只在有限案例上验证；HI2821 与 TypeError 是开发回归，不是泛化证明。
- P7 继续 NOT_VERIFIED；下一次真实任务见 [P11_NEXT_REAL_TASK.md](P11_NEXT_REAL_TASK.md)，未执行。
