# P8 零调用验证：Need 准入、生命周期、候选池与主动 Recall

本轮真实 completion = 0，真实 embedding = 0。所有证据来自：单元/集成回归、独立 headless DSH + Mock Provider、以及对真实 P0 事件与 B 臂候选快照的离线回放。

## 1. A–K 验收矩阵

| # | 场景 | 验证方式 | 结果 |
|---|---|---|---|
| A | 普通命令错误，Agent 自行解决，不产生 blocking Need | `test/unit/need-admission-lifecycle.test.mjs` A | 通过：0 blocking Need；记录 1 条 execution observation（`no_memory_basis`）；同工具成功后在 observation 上标记 resolved |
| B | 普通错误重复出现，仍不自动证明长期知识缺口 | 同文件 B | 通过：只产生 1 条非 blocking `R17` memory opportunity；重复签名不新建第二条 |
| C | 具有项目特定历史知识的故障，正确建立 Recovery Need | 同文件 C | 通过：COM15 device+access → `R3` blocking，`origin=execution_problem`，`memoryBasis=domain_failure` |
| D | 故障解决后 Recovery Need 正确关闭 | 同文件 D | 通过：同工具成功 → `satisfied`/`closedBy=resolved_by_tool`，事件流有记录 |
| E | 能力判断任务不被误分类为 definition | 同文件 E + headless capability | 通过：`gap=condition`、`askKind=capability`、问题 29 字，不含整段 Prompt |
| F | 候选池存在历史反证时，可以发现潜在知识需求 | 同文件 F + 面板夹具 | 通过：`opportunities` 记录 `retracted_or_updated` / `counterexample_or_limit`，仅提案、不注入 |
| G | 候选与任务相关但没有增量价值时不注入 | 同文件 G | 通过：已完整可见的 Fact 不重复注入 |
| H | 普通工具步骤推进时，不发生大量重复 Recall 和候选淘汰 | 同文件 H + replay | 通过：无新证据不重复 recall；候选按批入池（8/批），重复批次 `merged=0` |
| I | Agent 主动 Recall 可以满足当前知识缺口 | 同文件 I + headless capability | 通过：`memory_recall` 返回事实、写入共享池；不创建 Need |
| J | 主动查询与自动注入共享上下文覆盖，避免重复交付 | 同文件 J | 通过：主动 Recall 的事实不再被自动路径注入 |
| K | OFF/Shadow/Active 契约保持不变 | 同文件 K + P6 zero-call suite | 通过：shadow 不注入、decision=off、canInject=false；P6 suite 11/11 |

命令：`node --test test/unit/need-admission-lifecycle.test.mjs` → 12/12；`npm test` → 834 tests / 815 pass / 0 fail / 19 skipped。

## 2. 独立 headless DSH + Mock Provider（真实宿主）

harness：`test/e2e/need-admission-headless.mjs`（独立 DSH_HOME、headless profile、本地 Mock Provider，零真实模型）。
证据：`D:/OpenVikingData/_work/need-p8/runs/{error,capability}/result.json`。

- error：3 个请求；工具列表含 `memory_recall`（说明真实宿主成功加载并注册了工具）；`run_code/pwsh` 的 TypeError 类失败只产生 1 条 execution observation（`failureClass=unknown`、`needAdmitted=false`、`panelNote=已记录工具错误，当前没有充分依据表明需要历史记忆。`），**0 条 admitted Need**，3 个请求的 `<memory-reflex>` block 均为 0。
- capability：3 个请求；`need_admitted` R1，`gap=condition`、`askKind=capability`、问题 “HI2821 是否能够支持 TSCH 所需的精准定时收发？”；Mock 模型调用 `memory_recall`，后端不可达 → `status=empty`，**没有产生 Recovery Need 或重试循环**；0 注入。

## 3. 真实事件离线回放

脚本：`eval/reflex2-p8-replay.mjs`；结果：`P8_REPLAY_RESULT.json`。

- P0 真实 TypeError 刺激回放：0 blocking Need、1 observation、note 正确。
- B 臂真实候选快照（`reflex2-real-fact-index.json`）7 批 × 64 回放：
  - 本轮：added 56、merged **0**、expired 24、evicted **0**（7 批 × 8 条/批，批末一次 enforce）。
  - 真实 B 臂（上一轮）：added 558、merged 594、expired 862、evicted 494。
- 能力 Prompt 回放：R1 `askKind=capability`、`gap=condition`、问题 29 字。

## 4. P6 zero-call suite

`node eval/reflex2-p6-zero-call.mjs` → 11/11 通过。本文写作时引用的是 2026-12-10T16:18Z 批次 `f3f62a913177ff3344ed14e9a503c80665ea66ef5837ebc471cf5b9c105ce41a`；P8 提交前在同一代码（含 predictive 实体过滤）又重跑了一次，得到 2026-12-10T16:21Z 批次 `e07bb80445b498dac100577e4d4141193a2fc86bd3d2ea034a09190174743f01`。两者都是零调用批次，差异来自运行时刻与少量 predictive 行；readiness 记录的是 e07bb804。P12 又改动了准入、候选池和主动工具，P6 suite 会再产生新批次，不同批次的 hash 不得混用。

## 5. 面板

新状态夹具 `panel/status-p8.json`（真实 P0 刺激回放，非新模型调用）；截图 `panel/p8-needs-actual.png`、`panel/p8-pool-actual.png`。
展示：执行观察（不是记忆需求）、当前有效 Need、已满足/关闭 Need 的生命周期事件、潜在记忆机会、候选池逐候选事件（entered/updated/status 及原因）、主动 Recall、实际交付；普通错误被抑制时显示固定说明。

## 6. 仍然限制

- 没有真实 Active 会话验证“注入后使用”；本轮 0 真实调用。
- R17 只是非 blocking 记忆机会，没有注入权限；尚未在真实任务中评估其价值。
- 候选发现是提案层（`opportunities`），没有新的注入通道。
- 面板夹具来自回放，不是生产会话。
