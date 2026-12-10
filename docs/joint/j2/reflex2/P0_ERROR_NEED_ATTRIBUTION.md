# P0 归因：真实 TypeError 被升格为 blocking recovery Need

对象：`need-e704829d-c4b1-44ce-bf5a-590c82328ddc`（recovery / local / blocking，规则 R3）。
证据：[P0_ERROR_NEED_ATTRIBUTION.json](P0_ERROR_NEED_ATTRIBUTION.json)（从 shadow 审计合并去重生成）。

## 1. 哪个事件创建了它

`session-d41b064f`（D:/OpenVikingData，mode=shadow）在 turn 4 step 41 执行 `run_code` 失败：

```
Error: code run failed (exception): TypeError: Cannot read properties of undefined (reading 'map')
    at eval (...)
```

审计：`tool_result_observed`（isError=true，failureClass=**unknown**，534 字符）→ `need_admitted` R3（15:14:08.424Z）。
这是一次普通的 Agent 脚本错误（我自己的脚本在 `messages[5].tool_calls.map` 上取空），不是知识缺口。

## 2. 为什么被分类为 blocking recovery

- `core/need/detector.mjs` R3：`tool-result && isError && failureClass !== "routine"` → recovery，**blocking 硬编码 true**。
- `core/need/subject.mjs` `classifyToolFailure` 只把两类判为不需要记忆：device+access → `domain`；路径/命令/权限 → `routine`；**其余一律 `unknown`**。TypeError 因此被当成与硬件域失败同级的持久故障。
- focus/attribute 来自问句中的 ASCII token：focus=`process.processTicksAndRejections`（Node 栈帧），requiredAttribute=`run_code`（工具名）。两者都不是知识对象。

## 3. 为什么六个 step 持续 pending

不是六个独立 Need，而是同一个 Need 在每个 step 被重新列出。审计里共 78 条 decision 行引用它：turn 4 step 42–48，turn 5 step 1–71，最后一次仍为 open。

原因是没有任何“执行已解决”的生命周期路径：

- `onTurnStopping` 只关闭 `partially_satisfied`（app.mjs:2804–2813），不处理 open 的 recovery；
- task boundary 只过期 `source.kind === "predictive"` 的旧 Need（app.mjs:1973–1981）；
- shadow/off 在 `app.mjs:2223–2232` 直接 return，选择、补池、潜在发现和生命周期都不执行。

## 4. 后续工具结果是否证明错误已解决

是。step 42、43、44、45、46、47 的 `run_code` 全部 `isError=false`，且 turn 继续完成。审计没有记录 resolution link，这是缺陷；完整工具结果在 DSH 会话日志中。

## 5. runtime_off 是否导致不再评估/关闭

是。shadow 下 `runtimeEnabled()=false`（默认 `defaultEnabled=false`），`scheduleRecall` 只写 `runtime_injection_retrieval_suppressed`，pre-step 写 `decision=off` 后返回；Need 不再被任何路径重新评估。

## 6. 是否污染其他任务 Need 和预测召回

严重污染。turn 5 step 1 时有 4 个 open Need（正好 `maxOpen=4`），其中包含这条陈旧 Need：

- 同一时刻 7 条 R15 任务级知识缺口被拒，reason=**cap**；
- turn 5 step 3 新的 R3 也被 cap 拒绝；
- 审计累计 **340** 次 cap 拒绝，15:00 之后仍有 32 次，且每步继续出现（15:45 仍有 R1/R2/R3/R7/R12 被 cap 拒绝）。

shadow 不执行检索，所以这里污染的是 Need 槽位与任务状态，而不是检索流量；一旦切到 Active，这条陈旧 blocking Need 会占用同步召回和注入预算。

## 结论（本轮要修的三件事）

1. 普通执行错误默认是 Observation，不建立 blocking recovery Need；只有正向证据（域失败、重复失败、明确的项目知识线索）才建立，且多数应为非 blocking 的 memory opportunity。
2. Need 必须能被后续执行结果关闭；task 变更、turn 收尾、shadow/off 都需要本地生命周期维护（不触发检索）。
3. 停滞 Need 不能占满 `maxOpen` 并拒掉任务级 R15；需要按 layer/age 区分“当前有效”和“历史记录”。

以上三点分别对应 P1、P3 和 P5 的代码修改。
