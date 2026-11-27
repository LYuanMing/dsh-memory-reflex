# Capability Report（运行时能力门禁）

> 对应 v3.1 §17.2。只记录**真机证据**；静态源码核对标注 `[S]`，不得当作运行时通过。
> 本报告是 2026-11-28 的实现检查点，不是上线放行结论。G01/G03/G08/G10 未闭合前，生产 active 仍阻塞。

## 环境

| 项 | 值 |
|---|---|
| 采集时间 | 2026-11-28T00:30:00+08:00 |
| DSH | 0.2.2-rc.3 |
| Cordis | 4.1.0 |
| Node | v26.13.0 |
| OpenViking | 0.5.3 |
| 官方插件 | 0.5.42（未安装进 headless profile） |
| headless 模式 | `--permission-mode workspace-write --approval-policy never` |
| 记忆 scope | `viking://user/admin/memories/topics/openviking/` |

## G01–G10

| 门 | 验证内容 | 状态 | 证据 | 结论 |
|---|---|---|---|---|
| G01 | 8 个事件 payload/next/返回结构 | **partial** | `docs/evidence/G01-G02-events.jsonl`；`test/integration/entry.test.mjs`；D-009 | 8 个事件全部触发，payload 与返回结构已核对；entry 单测覆盖 reject 原样返回与内部抛错回落 next decision（2/2）；真机 reject 探针使 headless 以 exit 1 结束且无 `pre_step_decision`，但无法证明本插件位于 reject 链内层，故不升 pass |
| G02 | 注入进入目标请求并出现 user/message + append | **pass** | session `session-67e93a15-d7be-47e1-9a82-d50a67ad4c90`，seq=12，message `reflex-b2b15406-5028-4c4c-bea7-ff2e28293c8a`；`docs/evidence/G02-injection-block.txt`、`active-decisions.jsonl`、`active-injection-ledger.jsonl` | 注入块 536 字符 / 252 tokens，1 条事实；persisted 后 ledger 记账；下一次 pre-step 不重复注入 |
| G03 | 来源兼容三项测试 | **partial** | `index.mjs` 固定 `source.kind='plugin:dsh-memory-reflex'`；第 1 项（自我识别）有集成测试；第 2/3 项只有 0.5.42 源码规则 `[S]` | headless profile 未装官方插件，无法真机验证 capture/auto-recall；不作通过 |
| G04 | 项目限定检索 A 或 B 可用 | **pass** | `test/integration/openviking-live.test.mjs` 2/2；`docs/evidence/tests-live-20261127.txt` | 真实 find+target_uri、read、scope 前缀校验通过；list 端点不存在（U1 负结果） |
| G05 | surface replace / 注入 seq / 压缩恢复可观测 | **pass** | `docs/evidence/G05-compaction-decisions.jsonl`、`G05-compaction-force.log`；session `session-a28e0bf9-da52-4aeb-822b-ffa248c5aca1` | 真机通过官方 `ctx.compaction.compactRegion(9,21)` 压缩 6 个 surface 节点，覆盖注入 seq=12；插件 `session/event` 观测 `surfaceOp.replace`，`compaction_observed` 记 `compacted=1, epoch=1`，候选池清空；自动压力触发未命中，§11.3 恢复性再注入仍未实现 |
| G06 | tokenMeter 或字符估算 + usage 可读 | **pass** | `docs/evidence/G06-provider-usage-decisions.jsonl`；session `session-cfb90a76-c78e-4096-a40d-0bbe796a04e2` | `assistant/message.data.usage` 真机可读并逐条累计：两次 100/10，累计 220；`tokenMeter.measure` 同期给 baseline=estimated 90,120，provider-vs-estimate 差 89,900；说明 usage 是计费事实、estimate 只作预算 |
| G07 | 异步调度五项行为 | **partial** | `test/unit/recall.test.mjs` 4 用例；`docs/evidence/G07-sync-timeout-decisions.jsonl`、`G07-sync-timeout-failures.jsonl` | cancel、超时、按 Session 取消、并发通过；真机 500 ms 同步召回超时 fail-open 已观测（`recall_result.errors=[{step:'discover',error:'openviking request failed: timeout'}]`，HTTP 请求后 523 ms 返回、步骤继续）；异步过期回收仍未独立验证 |
| G08 | 父子 Session 关联与授权继承 | **partial** | `core/runtime/app.mjs` `childSessionInfo`；`test/integration/app.test.mjs` 2 用例 | 通过 `header.origin='subagent'` 或 `delegationDepth>0` 识别子 Session，默认 `childMode=disabled`，显式 `inherit` 才放行；headless subagent 探针产生了 child request，但未观测到 `agent_disabled`，根因未定，不作为通过证据 |
| G09 | 语义模型适配器契约或明确关闭 | **pass** | `core/select/semantic.mjs`；`test/unit/semantic.test.mjs` 3/3；默认 `tier2.enabled=false` | 未启用时不发请求；启用时超时/畸形 JSON fail-open unknown |
| G10 | 安全与回滚 | **partial** | `test/integration/app.test.mjs` off/dispose/active→off；`test/unit/scope.test.mjs` 4/4；redact 测试；`docs/evidence/G10-off-resume-decisions.jsonl` | 同进程 active→off 不再新增注入、账本保留、pending 归零；真机用 `--session-id session-67e93a15-…` 以 `mode=off` 恢复：只写 `agent_created/token_pressure/assistant_usage/turn_stopping`，无 `pre_step_decision`、无注入、无 `injection-ledger.jsonl`、无 `failures.jsonl`，且 OpenViking 指向不响应的 18083 也未发请求；真实配置热切换与子 Agent 隔离仍未闭合 |

## U1–U10

| 项 | 问题 | 状态 | 证据 |
|---|---|---|---|
| U1 | list + target_uri 是否返回 topics | **resolved-negative** | `GET /api/v1/content/list` → 404 NOT_FOUND；改用 `find` + `target_uri`，无 query 时用 `context_type:'memory'` 枚举 |
| U2 | developer 能否写入（仅探测） | unknown | 未探测；默认仍走 user 角色 |
| U3 | context 模式是否拒绝 target_uri | `[S]` 拒绝 | `server/routers/search.py:276-277`；未真机复测 |
| U4 | read_content 行为 | **partial** | `find` 的 `read_content` 未依赖；改用 `GET /api/v1/content/read?uri=`，200 返回全文，读目录报错 |
| U5 | 压缩事件可观测性 | **resolved** | 真实 `compactRegion` replace 已观测：`docs/evidence/G05-compaction-decisions.jsonl`、`G05-compaction-force.log` |
| U6 | 会话事件重放 | **partial** | 多 frame zstd 可解（D-009）；完整重放未做 |
| U7 | embedding 端点 | unknown | Tier2 默认关闭，未接 |
| U8 | 崩溃恢复/重放 | unknown | 状态仅内存，重启即失 |
| U9 | 宿主模型服务 | unknown | 未做 |
| U10 | find + read_content | **partial** | find 与 content/read 分开验证；未验证 find 内联 read_content |

## 2026-11-28 增量

| 项 | 结果 | 证据 |
|---|---|---|
| 工作记忆状态机 | Need/Task 合法迁移、容量淘汰、compacted 标记 | `test/unit/working-memory.test.mjs` 4；D-012 |
| 反馈弱标签 | direct/phrase/entity/indirect/none；真实注入才写 | `test/unit/feedback.test.mjs` 4；D-013 |
| 离线策略 | 有界旋钮、硬上限校验、权重归一化 | `test/unit/policy.test.mjs` 3；D-013 |
| 持久化 | 单进程快照、账本去重、TTL/损坏 fail-open | `test/unit/persistence.test.mjs` 2；app 恢复用例；D-014 |
| 指标聚合 | OTR/abstain/feedback/tokens | `core/observability/metrics.mjs`、`tools/metrics.mjs`；`test/unit/metrics.test.mjs` |
| 合成选择集 | 100 任务，decision accuracy 0.99，1 失败 | `eval/results/selection-baseline.json`；`docs/evaluation-report.md` |
| 真实快照选择集 | 14 topic / 782 事实 / 100 任务；decision 0.91、expected-fact 0.84、precision 1.00、abstain 1.00；机器标签 | `eval/snapshot/manifest.json`、`eval/results/selection-real-snapshot.json` |
| A–F 离线对照 | E_reflex 0.91/0.84、precision 0.9014、abstain 1.00、71 facts/9,874 tokens；B/C 的 abstain 只有 0.65，D 为 2,080 facts/202,534 tokens | `eval/results/arms-real-snapshot.json`、`.md` |
| 机制消融 | seedCap=4：expected-fact 0.89、precision 0.7188、13,760 tokens；无 gap 门：0.84/0.65；rent=0 无变化（单 need，预算不紧） | `eval/results/arms-real-snapshot.json` |
| 测试总数 | 93 tests / 91 pass / 2 skipped | `docs/evidence/tests-full-20261128f.txt` |

这些增量不放宽任何门禁：G05 已补真机 replace 证据、G06 已补真机 usage 证据并通过；G01/G03/G07/G08/G10 仍为 partial，生产 active 仍阻塞。

## 判定规则

G01/G02/G03/G05/G10 任一未通过 → 阻塞 active；其余失败只允许声明的降级模式并记录。
当前：G02/G04/G05/G06/G09 通过；G01/G03/G07/G08/G10 部分。**生产 active 不放行**；真机 active 仅用于隔离探针。

## 运行时修正

事件 payload、session/event 形状、pre-step 消息语义等实测修正见 `IMPLEMENTATION-DECISIONS.md` **D-009**；实现以 D-009 为准。
