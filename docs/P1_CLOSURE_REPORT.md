# P1 收尾报告：独立候选发现、池不足补查与 I0–I3 消融

生成日期：2026-12-05  
代码基线：`9f3090f`；本轮实现见 `git log` 当前提交  
生产边界：`mode=shadow`、`tier2.enabled=false`、`sessionDedup.enabled=false`；未修改 DSH Runtime、官方插件、Topic/Registry/索引/后端配置。

## 1. 本轮结论

P1 不再只是“Initial Recall + 池”的阶段性骨架。本轮补齐了四件可独立验证的事：

1. Candidate Discovery 可以脱离已 admit 的 Need，由任务/工具观察直接预取候选。
2. 池命中被拆成 `candidate_hit`、`eligible_hit`、`sufficient_hit`，并记录补查与补查成功；池不合格时会走一次有界同步补查。
3. Initial Recall 与 Activation Pool 可以独立开关，I0–I3 四臂都有受控结果和真实 DSH 请求证据。
4. `coverageSignature` 只由实际可渲染的字段构成；未渲染的 applicability 元数据不再被当作 Known。

仍**没有**完成：真实模型认知收益、生产 Active、Tier2/L2、生产 sessionDedup、跨进程池持久化、全量资源压力。P1 的验收是“机制与边界可复现”，不是“认知增益已证明”。

## 2. 对照 m53483 的 P1 必补项

| 要求 | 实现 | 证据 | 状态 |
| --- | --- | --- | --- |
| Candidate Discovery 独立于 Need | `core/activation/discovery.mjs`；任务指纹与工具观察都可触发，不经过 `detectAndAdmit` | `test/integration/candidate-discovery.test.mjs` 7/7；受控 I3 首 turn 1 次 discovery | 已实现 |
| candidate/eligible/sufficient/useful 区分 | `poolMetrics` 四类命中；sufficient 才直接注入；不合格进入补查 | `pool-sufficiency.test.mjs` 4/4 | 已实现；useful 由最终注入/采纳另行计算，本轮未做长期反馈 |
| 池不足补查 | 池候选资格不足或相关不回答时，一次 `sync` 补查；迟到结果不合并到已切换任务 | `pool-sufficiency.test.mjs`：1 次 backfill + success；`candidate-discovery` stale 用例 | 已实现 |
| IR 与 Pool 可独立消融 | 删除 IR 对 Pool 的强制依赖；I0–I3 四配置 | `eval/p1-controlled-ablation.mjs`、`docs/P1_EVALUATION.json` | 已实现 |
| 资源真实有界 | soft 24 / hard 48 / 64K/128K；taskReserve、counterexampleReserve；resetTask generation；shadow 独立池 | `test/unit/activation-pool.test.mjs` 14/14；candidate-discovery shadow/reset 用例 | 部分：插入与切换有界；后台 refresh 未执行 |
| coverageSignature 反映可见内容 | 只保留 statement/assertionType/conditions/exceptions/evidenceLevel/evidenceStatus/lifecycleStatus | `test/unit/coverage.test.mjs`、`format.test.mjs` 共 29/29 | 已实现 |
| 激活来源记录、防自我强化 | `sourceClasses`、`evidenceIds`、`independentEvidence`；同一 step 同一 fact 只强化一次 | 受控 I3 `sourceClasses={"agent-derived":1}`；`noteActivation` step key | 已实现基础；未做多来源权重校准 |
| I0–I3 脚本化 Provider 实测 | 受控 App + 真实 DSH 隔离 profile + 脚本化 OpenAI-compatible provider | `P1_EVALUATION.json`；`eval/results/p1-ablation/I*/serialized-requests.jsonl` | 已实现 |

## 3. Candidate Discovery

### 3.1 触发条件

`planDiscovery` 只在这些条件同时成立时发一次有界检索：

- `activationPool.enabled` 且 `activationPool.discovery.enabled`；
- 当前 turn 未超过 `maxPerTurn`；
- 没有同任务 discovery 在飞行；
- 不是同一 step 的重复任务触发（工具观察例外，工具结果是独立证据事件）；
- 任务文本达到 `minTaskChars`，并满足 task-like 判定；
- 任务指纹未在本 turn 出现过。

任务触发使用合成 gap `condition` 和 `R-DISCOVER`，**不 admit 成 Need**，不进入 `state.needs`，不产生注入。工具观察只在出现新实体、冲突、成功绑定或披露时触发，避免每次 read/write 都预取。

### 3.2 它解决什么

旧实现只有“已 admit 的 Need 才召回”。于是“开始实现 DAO 路由注册”这类还没有明确问句的任务，在第一步没有候选，等模型真的问出 ACK 参数时已经晚了一步。

本轮的真实受控轨迹：

- turn 1：任务文本触发 1 次 discovery，池 `size=1`，`sourceClasses={"agent-derived":1}`，首请求只有 1 条消息，无注入；
- turn 2：`DAO 路由注册的 ACK 参数是什么？` 命中池，`candidateHits=1`、`eligibleHits=1`、`sufficientHits=1`、`backfills=0`、`turn2Calls=0`，首请求 2 条消息且含 Reflex 块。

这说明“先预取、后用上”的路径真实存在。它不证明预取内容一定正确；是否注入仍由 Need、资格与覆盖门决定。

### 3.3 发现不等于注入

`discovery` 只写池，不写 `SessionKnown`，不写 injection ledger，不改变 `messages`。`candidate-discovery.test.mjs` 第 1 条同时断言：

- `d.messages.length === 1`；
- `state.activationPool.stats().size === 1`；
- `state.sessionKnowledge.isKnown(fact) === false`；
- `state.injections.size === 0`。

## 4. 命中分级与补查

池匹配返回候选后，运行时按顺序判定：

1. `candidate_hit`：池里有语义相关候选；
2. `eligible_hit`：候选通过条件、时效、证据等级与 grounding 资格；
3. `sufficient_hit`：候选足以覆盖当前 gap，可直接用于回答；
4. 不 sufficient：走一次有界 `sync` 补查；补查仍不成立则安全弃权。

`pool-sufficiency.test.mjs` 覆盖：

- 池 sufficient：0 次 backend，直接注入；
- 候选相关但资格不足：1 次 sync backfill，补查成功；
- backend 弃权：保留 async marker，不注入；
- 超过 80 ms deadline：丢弃结果，不注入。

限制：本轮没有把“补查后仍失败”的长期成功率做成统计；只验证了单次边界。

## 5. I0–I3 消融

### 5.1 受控 App（固定 mock router）

固定事实：`DAO 路由注册的 ACK 参数是 5000。`，`conditions=[]`，`answersGap=["parameter"]`，grounding 开启。

| 臂 | 配置 | turn 1 calls | turn 2 calls | 首请求有块 | 池命中 | 说明 |
| --- | --- | ---: | ---: | --- | --- | --- |
| I0 | mode off | 0 | 0 | 否 | 否 | 旧 B0 |
| I1 | active，无 IR/池 | 0 | 1 | 否 | 否 | Recall 发生但首请求不注入 |
| I2 | active + IR | 0 | 1 | 是 | 否 | IR 在 pre-step 前完成并注入 |
| I3 | active + IR + 池 | 1 | 0 | 是 | 是 | 首 turn 预取；turn 2 零后端 |

`P1_EVALUATION.json` 的 `controlled.pass=true`。I3 首 turn 的 1 次调用是 discovery，不是注入。

### 5.2 真实 DSH

每个 scenario 是独立 CLI 进程；同 session 只复用持久化历史，不保留进程内池。provider 是脚本化 OpenAI-compatible endpoint，不调用模型。

| 臂 | first 主请求块 / OV | resume 块 / OV | fresh 块 / OV | tool 块 / OV | unrelated 块 / OV |
| --- | --- | --- | --- | --- | --- |
| I0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| I1 | 0 / 1 | 0 / 1 | 0 / 1 | 0 / 1 | 0 / 0 |
| I2 | 1 / 1 | 1 / 0 | 1 / 1 | 0 / 1 | 0 / 0 |
| I3 | 1 / 2 | 1 / 1 | 1 / 2 | 0 / 2 | 0 / 0 |

I3 首轮多出的 1 次是 Candidate Discovery prefetch；resume 的一轮 discovery 是因为 CLI 新进程没有进程内池。真实 DSH 证据只证明“请求里出现了什么、后端被调用几次”，不证明模型因此答得更对。

原始序列化请求：`eval/results/p1-ablation/I0..I3/serialized-requests.jsonl`。

## 6. 资源边界

- 池：`soft=24`、`hard=48`、`maxBytes=65536`、`hardBytes=131072`。
- 任务保留：`taskReserve=0.25`，软上限阶段为 task lane 保留至少 25% 槽位。
- 反例保留：`counterexampleReserve=4`，非硬上限阶段优先保留最多 4 个反例。
- 任务切换：`resetTask` 清空 entries/byNeed，`generation++`；迟到结果按 generation 丢弃。
- Shadow：使用独立 `shadowActivationPool`，不写主池、不写主 injection ledger。
- 配置声明的 `perNeed=64`、`inFlight=4`、`unmerged=128`、`tombstones=64`、`sessionIndex=512` 已在 stats/限流中使用，但未做高并发压力验证。

未执行 `refresh.everySteps` 的后台刷新；当前只在 upsert/match 时更新。因此“池会随时间自动衰减/刷新”不能算已验证。

## 7. coverageSignature

旧实现把 applicability（modality/owner/attribute/entities/validFrom/validTo）算进签名，但这些字段不一定渲染进注入块，导致“未显示的内容也算 Known”。

本轮改为只包含可渲染/可见字段：

- statement
- assertionType
- conditions
- exceptions
- evidenceLevel
- evidenceStatus
- lifecycleStatus

applicability 单独保留为 `applicabilitySignature`，只用于适用性复核，不参与覆盖判定。`coverageStateFor` 取消 `applicability_changed/validity_window_changed` 两个仅由元数据触发的状态。

## 8. 测试与证据

- 标准全量：`node --test test`，**678 tests / 660 pass / 0 fail / 18 skipped**，exit 0。
  - `docs/evidence/tests-p1p2-20261205.txt`，51,816 B，SHA256 `93A5A21241A7FDD0B97F4BCF469CC2EC291F05DFFA28C0A7365E74DCD01CA31F`。
- 受控 I0–I3：`eval/p1-controlled-ablation.mjs`，输出 `eval/results/p1-controlled/`，聚合到 `docs/P1_EVALUATION.json`。
- 真实 DSH：`eval/dsh-request-observation.mjs` + `eval/run-p1-ablation.mjs`，五个 scenario × 四臂。
- 新增/修改测试：
  - `candidate-discovery.test.mjs` 7/7；
  - `pool-sufficiency.test.mjs` 4/4；
  - `potential-need.test.mjs` 7/7；
  - `activation-pool.test.mjs` 14/14；
  - coverage/format 29/29。
- full live：**678 tests / 678 pass / 0 skip / 0 fail**。本轮启动隔离 Fact API 1940/1945/1946（只读、独立 registry/KSC 快照），OpenViking 实时查询走现有 1934；未改生产配置，跑完已停止隔离服务。证据 `docs/evidence/tests-live-p1p2-20261205.txt`（51,722 B，SHA256 `31E825EA95F6FF62AEDC2BC97A122453D5E3B0F1E6D82A33D600B3217FCC0FBB`）。

### 8.1 P3 阶段补充的多阶段与补查证据（2026-12-06）

- `eval/p1-multistage.mjs` 在同一进程内跑 12 个检查，覆盖无 Need discovery 不注入、共享对象复用 0 后端、工具观察新对象 discovery、任务切换清池、迟到结果隔离、一次有界补查、总后端调用/注入成本上界、无效预取不注入、soft cap 淘汰；12/12。总后端调用 3（2 个 user turn + 1 次工具发现），注入 3 块、估算 474 tokens（159/158/157），fixture 返回 1,566 字符。输出 `docs/P1_MULTISTAGE_EVALUATION.json`。post-gate 补查不在该 12 项内，由 `pool-sufficiency` 第 5 条单独覆盖。
- `eval/p1-ledger-coverage.mjs` 把 I2、I3、P3-DSH 的 `injection_committed` 与真实序列化请求逐条配对：36/36，ledger tokens 与 `estimateText(块)` 完全相等（157/157、373/373），statement/condition/exception 可见，`txn_prepared → txn_submitted → txn_persisted` 完整。输出 `docs/P1_LEDGER_AND_VISIBLE_COVERAGE.json`。
- I3 的真实 DSH tool-error 场景实测是 1 次任务 discovery + 1 次工具恢复召回（共 2 次），旧断言 `ovCalls===1` 会误判；`eval/dsh-request-observation.mjs` 已改为允许 1..2 且要求至少一次非 discovery 查询。I0–I3 重跑后 6 项关键检查全 true。
- 池候选先通过充足性、再被最终资格门丢弃时，现在允许每 turn 至多一次有界 post-gate 补查；无预算/弃权则安全 abstain。`test/integration/pool-sufficiency.test.mjs` 第 5 条用 stale/fresh 候选覆盖该路径（5/5）。仍未在真实 DSH 中采集该路径。
- 因此本节新增的是“同进程多阶段 + 有界补查 + 可见覆盖”证据，不改变 §9 的跨进程池、真实模型收益和资源压测仍未闭合的结论。

## 9. 仍未闭合

1. 真实模型认知收益：脚本化 provider 固定回答，不评估答案正确性。
2. 跨进程池持久化：CLI 每个 scenario 新进程；池只存在于运行时 state。
3. post-gate 补查已有 in-process stale/fresh 证据；真实 DSH 请求中尚未采集“资格门丢弃后补查成功”的完整事务链。
4. 工具观察只提升已在池候选；它不能独立发现全新知识，只有 discovery 能。
5. 生产 Active/Tier2/sessionDedup：仍 blocked，不在本轮范围。
6. 资源压力：未做 24/48 槽位、64K/128K 字节、并发任务的系统级压测。

## 10. 验收口径

本轮可声明：

- P1 的“独立发现、分级命中、有界补查、独立消融、可见覆盖、来源记录”在隔离环境可复现；
- I0–I3 的差异由配置和真实请求序列支撑；
- 所有新开关默认关闭，生产仍 shadow。

本轮不可声明：

- P1 已带来认知增益；
- 生产可开启 Active；
- 池在所有真实负载下有界且无泄漏。
