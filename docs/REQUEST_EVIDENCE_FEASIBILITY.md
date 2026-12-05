# 真实请求证据可行性（REQUEST_EVIDENCE_FEASIBILITY）

- 日期：2026-12-05
- 仓库：`D:/OpenVikingData/dsh-memory-reflex`
- 运行时源码：`D:/OpenVikingData/_work/asar-src/dsh-agent-loop/src/agent.ts`
- 结论等级：**路径可行，但 P0 未执行真实请求观测**。生产运行继续使用 `surface_inferred`；没有把推定写成 verified。

## 1. 结论摘要

当前插件不能从 `agent/request` 或 `agent/pre-step` 拿到最终序列化 messages，这是已确认的运行时边界。但最终请求对象确实存在于 `agent.ts:486` 的 `request`，并在 `:497` 传给 provider 的 `stream(request)`。因此存在一条**不改生产 runtime** 的隔离观测路径：测试 Provider 在 `stream(request)` 内只读捕获 `request.messages`。

P0 没有执行该路径，原因是插件仓库没有可独立启动 DSH Agent 的 runtime harness；构造 `ReactLoopAgent` 需要 Cordis host、Session、系统提示、工具注册、持久化和 LLM 适配器。它不是插件侧一个函数即可调用。P0 不修改生产 runtime，也不把 mock provider 的 fixture 冒充真实请求证据。

## 2. 源码证据

| 位置 | 事实 |
| --- | --- |
| `dsh-agent-loop/src/agent.ts:486` | `const request = this.buildRequest(...)` 在 pre-step 消息 append 之后构建请求 |
| `dsh-agent-loop/src/agent.ts:497` | `preparedCall?.stream(request) ?? this.loopCtx.llm.stream(request)`，最终请求对象交给 provider |
| `dsh-agent-loop/src/agent.ts:663-750` | `buildRequest` 从 `session.deriveMessages()` 生成 `boundaryMessages`，并冻结为 `{...header.config, messages: boundaryMessages, toolHistory, tools, sessionId, signal}` |
| `dsh-agent-loop/src/agent.ts:735` | `boundaryMessages = session.deriveMessages()` |
| `dsh-agent-loop/src/agent.ts:742-749` | 请求对象 `Object.freeze(...)`，provider 看到的就是这一层 |
| `dsh-agent-loop/src/agent.ts:638` | `agent/request` 只 emit `{turn, step, signal}`，不含 messages |
| `dsh-agent-loop/src/agent.ts:466-484` | pre-step 返回的 decision.messages 在 buildRequest 前 append 到 session surface |

因此：

- `persisted` 能证明消息已写入 Session；
- `agent/pre-step` 的 messages 是 claimed inbox，不是最终请求；
- `stream(request)` 的 `request.messages` 才是 provider 实际接收的请求内容；
- 观测 `stream(request)` 不需要改 runtime，只需要隔离测试 Provider 或包装 `loopCtx.llm.stream`。

## 3. 已执行的可行性探针

用 Electron 的 Node 模式直接加载 asar 内的运行时入口，确认不是路径/打包问题：

```powershell
$env:ELECTRON_RUN_AS_NODE="1"
& "D:/DSHarness/DeepSeek Harness.exe" "D:/OpenVikingData/_work/probe-asar-runtime.cjs"
```

输出：

```text
24.21.0 44.7.0
OK [ 'AgentLoop', 'CONFIGURED_AGENT_IDENTITIES_KEY', 'DEFAULT_MAX_PARALLEL_TOOL_CALLS', '__esModule', 'default' ]
```

这证明 asar 内的 `@deepseek-ai/dsh-agent-loop/lib/index.js` 可加载，但入口只导出 `AgentLoop` 插件类；`ReactLoopAgent` 是内部类，不能单独实例化。加载成功不等于请求观测已执行。

## 4. 未执行原因

1. 插件仓库没有 DSH Agent 的测试宿主；直接 import `agent.ts` 缺少 Cordis、Session、SystemPrompt、Tools、Persistence 等依赖。
2. 可用的 `AgentLoop` 是 Cordis 插件，需要完整 `Context` 与注入服务；P0 不引入这套运行时依赖。
3. 在插件侧用 mock `llm.stream` 捕获自己构造的 `request` 只能验证选择/格式，不构成“真实 DSH 序列化请求”证据；不能据此把 `surface_inferred` 升级为 `verified`。
4. 生产 runtime 修改被本轮明确禁止，不能为了观测加 hook。

## 5. 后续可执行方案

### 方案 A：隔离测试 Provider（推荐）

- 新建独立测试 profile / 临时 home，不接生产会话。
- 用 OpenAI-compatible 本地 HTTP provider 或自定义 `LlmAdapter` 记录 `request.messages`、请求 id、时间戳。
- 让 Memory Reflex 在 `active` 隔离模式注入；
- 对照：

  ```text
  P(actual request contains assertion | surface_inferred fully_known)
  ```

- 该路径不改 runtime，只替换 provider；必须使用真实 Session 构造，不能用 fixture 冒充。

### 方案 B：asar 内被测类的只读探针

- 复制 `lib/index.js` 到临时目录，追加导出 `ReactLoopAgent`（只改副本，不改生产 asar）；
- 用最小 Cordis host 构造 Agent，包装 `llm.stream`；
- 仅用于实验，不进入产品构建。

### 方案 C：未来 runtime 只读事件

若 DSH 未来提供 `agent/request-built` 或 `request/serialized` 只读事件，插件可订阅；本轮不提出、不修改 runtime。

## 6. 对验收的影响

- 依赖 `surface_inferred` 的 P0 去重：可实现、可测试，但只能报告 inferred-T0。
- 需要 verified 请求覆盖的最终验收：**NOT MEASURED**，不能记 0 错误或满分。
- `P0_DEDUPLICATION_EVALUATION.json` 中 `requestEvidence.verified` 明确写 null。
