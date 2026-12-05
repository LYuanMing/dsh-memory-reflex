# 运行时与及时性审计（RUNTIME_TIMELINESS_AUDIT）

- 文档版本：1.2（2026-12-05 Phase 1 契约冻结；v1.1 为 2026-12-04）
- 审计日期：2026-12-04
- 对象：DSH/Cordis runtime 与 `dsh-memory-reflex` 插件
- 证据类型：**源码契约审计**（读取 `D:/OpenVikingData/_work/asar-src` 与插件源码）。本文不把源码阅读说成真实运行时 instrumentation；哪些是“源码已核对”、哪些是“实测/测试已验证”，逐条标注。
- 关联：`REFLEX_COGNITIVE_ARCHITECTURE.md`


> **Phase 1 契约冻结（2026-12-05）**：依据用户 m51734 裁决，本文件纳入 v1.2 冻结契约。冻结的是设计契约，不是产品验收。P0 只实现 Session Knowledge State（隔离、默认关闭）；Initial Recall、Active Pool、Bidirectional Need、Knowledge Delta 仍属 P1-P3。生产 Active/Tier2、工具 suspend/resume、生产 DSH Runtime 修改、官方 OpenViking 插件修改继续禁止。冻结清单与文档哈希见 `PHASE1_CONTRACT_FREEZE.md`。


---

## 0. 结论

1. **唯一合法的知识注入点是 `agent/pre-step`**。它返回的 `decision.messages` 会在构建本次模型请求之前逐条 append 为 user/message。
2. **mid-request 不能修改 messages**。模型请求一旦构建，插件没有合法入口再改当前请求。
3. **assistant/message 在工具调用提取与执行之前触发**。因此它适合做异步预取触发器，但不能把知识注入当前请求；注入只能等下一次 pre-step。
4. **tools/post-execute 的 `additionalContexts` 进入 next-step inbox**，不是当前请求；下一 pre-step 才交付。
5. **tools/pre-execute 没有 suspend/resume 契约**。只有 allow/deny/cancel/ask；不能“暂缓工具、注入知识、让 Agent 重新决策”。当前 runtime 下，执行前干预应判定为**不支持**，不应实现为 deny/cancel 冒充。
6. 当前真正能做到的“及时”是：
   - T0：在本次 pre-step 注入，影响本次模型请求；
   - T3：工具失败后，在下一次 pre-step 注入恢复知识；
   - 对下一次决策的 T0：异步预取在本次工具批次期间完成，下一次 pre-step 注入。
   不能做到“在同一条 assistant 消息的工具调用执行前注入”。
7. **Initial Recall 当前只是部分能力**：只有 blocking Need（R2/R3/R4/R10/R14）在 pre-step 内走 bounded sync；R1 普通问句是异步，不保证首个请求前送达。
8. **请求送达不可验证**：agent/request 不暴露 messages；buildRequest 后的 boundaryMessages 不向插件开放。persisted 只能算 surface_inferred，不能算 verified 包含。
9. **历史注入恢复只恢复 surface 记录**：没有 contextEpoch、消息可见性、requestId；压缩后不能证明旧知识仍可见。

---

## 1. 证据分级

| 标记 | 含义 |
| --- | --- |
| 源码契约 | 已逐行核对 DSH/Cordis 源码；行为由类型/调度代码决定 |
| 插件源码 | 已核对插件实现；不代表已在真实会话触发 |
| 测试证据 | 仓库测试或真实服务测试覆盖；需给出文件 |
| 推断 | 由源码结构推导，尚未用运行时 trace 验证 |
| 不支持 | 契约中没有合法路径；不是“还没实现” |

本文大部分是“源码契约”。插件 hook 的实际触发顺序来自 DSH 源码；具体某次会话是否按此执行，需要 runtime trace 才能称为“真实运行时验证”。

---

## 2. 一次 turn/step 的真实顺序

### 2.1 代码位置

- `D:/OpenVikingData/_work/asar-src/dsh-agent-loop/src/agent.ts:290-324`：`preStep`
- `agent.ts:351-408`：turn 循环
- `agent.ts:470-486`：append pre-step messages + buildRequest
- `agent.ts:581-604`：assistant/message、tool-call 提取、tools.execute、additionalContexts
- `D:/OpenVikingData/_work/asar-src/dsh-tools/src/pipeline.ts:200-232`：pre-execute
- `pipeline.ts:496-535`：post-execute
- `D:/OpenVikingData/_work/asar-src/dsh-tools/src/contracts.ts:377-391`：Pre/PostToolDecision
- `D:/OpenVikingData/_work/asar-src/dsh-tools/src/batch.ts:77-93`、`:118-206`：批次/并行

### 2.2 顺序（源码契约）

```text
turn 开始
  -> preStep(agent, {turn, step})
       -> 读取/认领 inbox
       -> 解析 tools / assemble system prompt
       -> waterfall('agent/pre-step', {messages, turn, step, signal, modelSelection})
       -> 默认 decision: {kind:'enter', messages:[...claimed, runtimeContext]}
  -> step/start
  -> step(decision)
       -> firstAttempt: 把 decision.messages 逐条 append 成 user/message
       -> buildRequest
       -> 模型请求（本次请求的 messages 已固定）
       -> 模型响应
       -> append assistant/message
       -> 从 assistant 消息提取 tool-call blocks
       -> executeToolBatch(...)
            -> 每个调用：tools/pre-execute (ordered await)
            -> dispatch/body（并行组可重叠）
            -> tools/post-execute
            -> tools/result (emit)
       -> 若 concluded：turn 结束
       -> 否则 step 返回 null，循环到下一次 preStep
  -> step/end
turn/end
```

关键点：

- **pre-step 发生在模型请求之前**，所以这里的注入属于 T0（对本次请求）。
- **assistant/message 发生在工具执行之前**，所以可以在此触发异步预取，与工具并行。
- **下一次 pre-step 发生在整个工具批次结束之后**，所以预取最早只能在下一 step 进入上下文。
- 一个 step 是“一次模型请求 + 该响应的工具批次”；并行 3 个工具仍是 1 step。
- 没有工具调用的响应会结束 turn；没有下一次 pre-step，异步预取无法在同一 turn 内交付。

### 2.3 首次请求与 Initial Recall 时序

当前路径：

```text
真实用户消息
  -> agent/pre-step
     -> app.mjs:1082 识别 role=user && source.kind=user
     -> detector 生成 need
        R1 问句：blocking=false -> scheduleRecall 异步 -> 不等待
        R2/R3/R4/R10/R14：blocking=true -> bounded sync（syncBudgetMs=800）
     -> select（若异步候选尚未回来，可能 abstain）
     -> controller.attempt
  -> decision.messages append
  -> buildRequest
  -> 首个模型请求
```

结论：

- 当前没有独立的 Initial Recall 模块；“初始召回”只覆盖 blocking Need。
- 普通初始问句可能赶不上首个请求；这不是 runtime 限制，而是现有 R1 非 blocking + 异步召回的设计选择。
- Initial Recall 契约要求：真实用户新 turn 触发；同步预算内返回已准备候选；池扩展异步；超时降级；无需求可 abstain。
- 注入仍只能在 pre-step；Initial Recall 不能变成“请求后补注入”。
- 不能把候选准备完成当成交付；只有实际进入请求才算 T0。

### 2.4 历史注入恢复与压缩可见性

当前恢复：

- persistence.restore 恢复 facts/injections/injectedSeqs/ledger；
- app.mjs:937-970 从 surface 恢复注入；
- 压缩 surfaceOp.replace 时 markCompacted/bumpEpoch，app.mjs:1601-1633；
- 但记录没有 contextEpoch、消息可见性、requestId、serializedRequestHash。

后果：

- 进程恢复后能知道“曾经 persisted”，不能知道“当前仍可见”；
- 压缩后旧注入可能被摘要保留、部分保留或完全丢失，当前代码不判断；
- 不能把“账本里有”直接当 fully_known；
- 必须在 pre-step 用当前 surface/log 重新判断 Effective Context。

### 2.5 Native Auto Recall 的真实位置

- 桌面 profile C:/Users/LYM/.dsh/profiles/desktop/package.json:6 依赖 @openviking/dsh-memory-plugin 1.0.1；:25 在 dsh.profile.bundles 中启用。
- autoRecall 默认 true（shared/config-schema.mjs:73-79，env OPENVIKING_AUTO_RECALL）；recallDedupTurns 默认 5（:89）。
- 官方插件在 agent/pre-step 追加消息（index.mjs:69-79），消息 source.kind=plugin:openviking-memory（host.mjs:38-44、decode.mjs:3-4），user 角色但不是真实用户。
- 它和 Reflex 同一步的先后取决于 waterfall listener 顺序；当前不能证明。Reflex 只把 source.kind=user 当真实用户（app.mjs:1082），但后续 step 的 Context Awareness 能看到官方消息。
- 因此：能对已识别消息做精确/语义去重；不能识别时标 native_recall_visibility=unknown；不宣称跨插件完全去重；不修改官方插件或生产配置。

---

## 3. 各 hook 的能力边界

| Hook | 触发时机 | 能否改当前请求 | 能否延迟/阻塞工具 | 合法用途 | 状态 |
| --- | --- | --- | --- | --- | --- |
| `agent/pre-step` | 每次模型请求前 | 能；通过 `decision.messages` append | 不适用 | 唯一知识注入点 | 源码契约 |
| `agent/created` | Agent 创建 | 否 | 否 | 初始化状态/子 Agent 判定 | 源码契约 |
| `agent/request` | 请求构建相关 | 已 deprecated；不能改 messages | 否 | 不用于注入 | 源码契约 |
| `session/event` | 消息/压缩等事件 | 否 | 否 | 观测、反馈、压缩恢复 | 插件源码 |
| `assistant/message` | 模型响应 append 后、工具执行前 | 否 | 否 | 预取触发器、反馈 | 源码契约 |
| `tools/pre-execute` | 工具 dispatch 前 | 否 | 只能 allow/deny/cancel/ask | 观测、记录；不应做记忆阻塞 | 源码契约 |
| `tools/execute` | dispatch 包装 | 否 | 可包装超时/重试（非注入） | 不用于注入 | 源码契约 |
| `tools/post-execute` | 工具结果归一化后 | 否（`additionalContexts` 只进 next-step inbox） | 可 block/replace | 结果修正、下一 step 上下文 | 源码契约 |
| `tools/result` | 最终结果 emit | 否 | 否 | 观测/审计 | 源码契约 |
| `tools/pre-execute` 的 `ask` | 审批 | 否 | 暂停等待审批 | 审批，不是记忆注入 | 源码契约 |

### 3.1 pre-step 细节

```ts
// 语义摘要，不是可执行代码
const gate = await ctx.waterfall('agent/pre-step', { messages, turn, step, signal, modelSelection })
if (gate.kind === 'enter') {
  for (const m of gate.messages) appendAsUserMessage(m)
}
buildRequest()
```

- 只能追加 user/message；插件无法把内容变成 system 或 assistant。
- 追加的消息会成为本次模型请求的一部分，因此是真正的 T0。
- 如果 pre-step 抛错/超时，主 turn 可能失败；注入必须短、可降级。

### 3.2 assistant/message 细节

`agent.ts:581-590` 先 append assistant/message，再在 `:593` 提取 tool calls、`:597-600` 执行工具。因此：

- `session/event` 的 assistant/message 处理器在工具执行前运行；
- 在这里发起异步检索，检索可与工具执行并行；
- 但检索完成后不能改当前请求；只能写入池/候选，等下一次 pre-step；
- 如果该响应没有工具调用，turn 结束，检索结果无法在同一 turn 使用。

### 3.3 post-execute 细节

`pipeline.ts:496-535`：

- `accept` 可替换 content/value；
- `block` 把结果变成 `isError`，带 corrective feedback；
- 两者都可附 `additionalContexts`；
- 这些上下文由 `agent.ts:601-603` splice 到 `inbox.nextStep`，下一次 pre-step 才交付。

所以 post-execute **不是**当前请求注入点；把它说成“及时注入”是错误口径。

### 3.4 pre-execute 细节

`pipeline.ts:200-232`：

- waterfall 返回 `PreToolDecision`；
- `allow`：继续；
- `deny`：直接产生 `isError` 结果；
- `cancel`：产生取消结果；
- `ask`：等待审批，未批准则拒绝。

`contracts.ts:377-391` 没有 suspend/resume/defer 变体。

虽然 hook 是 async，可以 `await` 一段时间再 allow，但这只是**延迟**，不是“让 Agent 带着新知识重新决策”；而且：

- pre-execute 是 ordered await（`batch.ts:204-206`），会拖慢批次填充；
- 没有合法方式把“新知识”交给当前模型请求；
- deny/cancel 会阻断动作，属于未经授权的行为干预；
- 伪造成功/失败违反约束。

结论：**执行前干预在当前 runtime 不支持**。可以审计、可以在隔离实验中模拟，但不能进入生产实现。

---

## 4. 并行工具批次

`batch.ts:77-93`：

- 按 `executionMode` 分组；`parallel` 组可同时有最多 `maxParallelToolCalls` 个 in-flight；
- 遇到 exclusive 调用形成 barrier。

`batch.ts:118-206`：

- `startCall` 先 `pipeline.prepare`（含 pre-execute），再 `pipeline.dispatch`；
- `fillPool` 顺序 await 每个 `startCall`；
- 注释（`:204-206`）：`Ordered pre-execute may await; only dispatch/body overlaps.`

含义：

- 同一并行组里，pre-execute 是一个接一个 await 的；真正重叠的是 dispatch/body；
- 在 pre-execute 里等待检索，会顺序拖慢后续调用的启动；
- 不能安全地把 pre-execute 当作“先召回再执行”的通用闸门；
- 并行工具的结果按模型顺序 commit；additionalContexts 也按批次 FIFO 进入 next-step inbox。
- 同一 pre-step 内多个 Need 的注入必须共享一个原子 reservation；不能因为并行工具/异步检索各自准备候选而重复渲染同一事实。
- 异步结果晚到时，若当前上下文/账本已补齐，取消冗余注入，不追溯修改已构建请求。

---

## 5. 及时性分级

| 级别 | 定义 | 当前是否能做到 | 说明 |
| --- | --- | --- | --- |
| T0 | 目标决策发生前，知识进入有效模型请求 | 能，限 pre-step | 本次 pre-step 注入；或上一工具批次期间的预取在本次 pre-step 注入 |
| T1 | 决策已形成、行动尚未执行，知识能促成重新决策 | **不能** | 没有 mid-request 注入；pre-execute 无 suspend/resume |
| T2 | 行动完成后提供知识 | 能 | 下一次 pre-step；但已晚于行动 |
| T3 | 行动失败后提供恢复知识 | 能 | R3/R4/R10 → 下一次 pre-step |
| T4 | 相关任务完成后才提供 | 能但无价值 | 只能计入失败/迟滞 |

### 5.1 对“CoT 起疑后下一步验证”的具体结论

场景：

1. 模型在公开/隐藏推理中起疑；
2. 同一响应里发出验证工具调用；
3. 工具执行；
4. 下一 step 才可能注入。

结果：

- 如果验证工具已经在同一响应中，知识无法赶在它之前；
- 如果验证成功，R13 默认 off，不建 Need；知识可能根本不被召回；
- 如果验证失败，R3 建 Need，召回在下一次 pre-step 注入，属于 T3；
- 若希望 T0，必须在**上一次** pre-step 前就有池/预测；这就是 Activation Pool 与 assistant 预测的价值，但仍不能保证。

---

## 6. 当前插件 hook 的真实行为

| 插件 hook | 位置 | 行为 | 是否注入 |
| --- | --- | --- | --- |
| `onPreStep` | `core/runtime/app.mjs:1045` | 真实用户消息 → detector → 选择 → controller.attempt → 追加 message | 是，唯一 |
| `onToolStart` | `:1389` | R5 预测性预取；仅自然语言意图+新标识符 | 否 |
| `onToolResult` | `:1432` | R3/R4/R10/R11；成功观察默认不触发 | 否（异步预取） |
| `onPostExecute` | `:1524` | 对仍 open 且无候选的 need 补召回 | 否 |
| `onSessionEvent` | `:1564` | user/message 落账；assistant/message 只 feedback/usage；tool/message 反馈；compression 恢复 | 否（除压缩恢复的 need，仍待下一次 pre-step） |
| `agent/created` | `:924` | 子 Agent 判定/初始化 | 否 |

补充：

- `app.mjs:1082` 只筛 `role=user && source.kind=user`；assistant 公开文本不进入 detector。
- `app.mjs:1366-1375` 只把 `attempt.message` append 到 pre-step decision。
- `app.mjs:1590-1595` 的 assistant handler 不构造 need、不触发 detector。

---

## 7. 若要做“执行前认知支持”，需要什么契约

当前没有。若未来 runtime 提供，应至少满足：

1. 可暂停单个/一组工具调用，且不破坏并行批次协议；
2. 暂停不产生“成功/失败”伪结果；
3. 允许在暂停点把知识交给 Agent，并让 Agent 重新决策；
4. 有超时、取消、恢复、幂等语义；
5. 不修改工具原始参数；
6. 有明确的授权/审计边界；
7. 低风险/低成本操作默认不暂停；
8. 暂缓本身有成本上限，不能成为常规路径。

在这些条件满足前：

- 不实现 deny/cancel 式“记忆拦截”；
- 不把 pre-execute 的 await 说成“及时注入”；
- 不在生产启用任何工具阻塞开关；
- 只做非阻塞预取 + 下一次 pre-step 注入。

---

## 8. 及时性评价口径

### 8.1 必须记录的时间点

- initialRecallAt：真实用户新 turn 的初始召回开始/结束时刻；
- decisionAt：目标决策被公开表达/可识别的时刻；
- `assistantAt`：assistant/message append 时刻；
- `toolCallGeneratedAt`：tool-call block 生成时刻；
- `toolDispatchAt`：工具实际 dispatch 时刻；
- `toolResultAt`：结果返回时刻；
- `candidateReadyAt`：池/候选可用时刻；
- `preStepSelectAt`：选择门完成时刻；
- ledgerLookupAt：Session Ledger / Effective Context 检查时刻；
- requestSerializedAt：模型请求构建时刻；
- requestEvidence：verified / surface_inferred / unverified；
- injectedInRequest：该知识是否真的出现在序列化请求中；
- `nextAction`：Agent 后续行动/决策；
- `taskOutcome`：任务结果。

### 8.2 判定

- 只有 requestEvidence=verified 且 injectedInRequest=true 才能算“已确认注入”；
- surface_inferred 可以支持运行时 fully_known 的去重判断，但只能报告 inferred-T0；不能报告 verified-T0，也不能当成真实请求级证明；
- 只在缓存/日志中出现，不算及时支持；
- verified-T0 需要 initialRecall/池候选在 requestSerializedAt 前可用，且知识被 isolated request observation 覆盖；只有 surface 证据时报告 inferred-T0；
- T1 需要真实的“行动前重新决策”证据；仅仅缓存里有知识不算；
- T3 需要失败后、下一次请求前可用，并实际进入请求；
- T4 只能计为迟滞，不计收益。

### 8.3 指标

- T0/T1/T2/T3/T4 分布；
- 决策前有效知识可用率；
- 行动前有效知识注入率（预计为 0，除非 runtime 改变）；
- 重复工具调用减少量；
- 重复实验减少量；
- 错误决策减少量；
- 任务完成率/耗时/Token；
- 检索与模型判断成本。

### 8.4 当前可承认的结论

- 现有实现能证明 pre-step 注入路径存在；
- 不能证明“执行前干预”；
- 不能证明“同一条 assistant 消息内工具调用前的及时支持”；
- 不能把 shadow 决策数当作及时性收益。

---

## 9. 需要补的 runtime 证据

在实现前，必须补：

1. 一次真实会话的 hook 顺序 trace（pre-step/assistant/tool/pre-execute/post-execute）；
2. 并行工具批次下 pre-execute 的实际耗时与阻塞；
3. 请求序列化后注入块的实际内容/位置；
4. 压缩 surfaceOp 与注入记录的 seq 对齐；
5. 子 Agent 的 session/agent 绑定；
6. 取消/超时下 pre-step 的行为；
7. tools/post-execute 的 additionalContexts 在下一次请求中的实际顺序；
8. 历史注入恢复后，压缩摘要是否保留完整命题/条件/否定/例外；
9. 请求序列化后的注入块内容与 requestId/hash（当前接口不可得，需未来 hook）；
10. 同一 pre-step 多 Need 的原子 reservation 与去重结果。

这些是“真实运行时验证”，不能由源码阅读替代。

---

## 10. 运行约束清单

- 不修改 DSH runtime 工具协议；
- 不伪造工具结果；
- 不修改工具参数；
- 不破坏并行批次；
- 不在 pre-execute 做长耗时召回；
- 不把长期知识作为 deny 理由；
- 不把 post-execute 的 additionalContexts 说成当前请求注入；
- 不在无工具调用、turn 结束时声称“已及时注入”；
- 所有注入必须经 pre-step 事务与预算；
- 所有失败对主 turn 非阻塞降级。

---

## 附录 A：源码索引

- `D:/OpenVikingData/_work/asar-src/dsh-agent-loop/src/agent.ts:290-324`
- `.../agent.ts:351-408`
- `.../agent.ts:470-486`
- `.../agent.ts:581-604`
- `D:/OpenVikingData/_work/asar-src/dsh-tools/src/contracts.ts:377-391`
- `D:/OpenVikingData/_work/asar-src/dsh-tools/src/pipeline.ts:200-232`
- `D:/OpenVikingData/_work/asar-src/dsh-tools/src/pipeline.ts:496-535`
- `D:/OpenVikingData/_work/asar-src/dsh-tools/src/batch.ts:77-93`
- `D:/OpenVikingData/_work/asar-src/dsh-tools/src/batch.ts:118-206`
- `core/runtime/app.mjs:1045`、`:1389`、`:1432`、`:1524`、`:1564`

## 附录 B：术语

- **pre-step**：模型请求前的唯一注入点。
- **step**：一次模型请求 + 该响应的工具批次。
- **turn**：一次用户输入/唤醒的完整处理。
- **T0–T4**：知识相对于决策/行动的时间位置。
- **mid-request**：模型请求已构建、响应未返回的阶段；插件不能改 messages。
