# Implementation Report

> 基线：`dsh-memory-reflex-dev-doc-v3.1.md`（SHA256 `c49dbee7…ca2e`）。状态以代码、测试与真机日志为准。
> 本报告记录 2026-11-28 检查点：核心链路可运行；19 项能力机制全部实现（反馈的弱标签/离线校准/复核工具完整，人审数据未采集，发布检查单独 block）。

## 模块状态

| 模块组 | 状态 | 实现位置 | 测试/证据 |
|---|---|---|---|
| 运行时装配与事件 | **已实现** | `index.mjs`、`core/runtime/app.mjs` | 8 事件探针 `G01-G02-events.jsonl`；app 集成 21 用例 |
| 感知与刺激检测 | **已实现** | `core/need/detector.mjs`、`core/need/model.mjs` | `detector.test.mjs` 5/5 |
| 认知状态与 Need | **已实现** | `core/need/context.mjs`、`core/need/detector.mjs`、`core/need/model.mjs`、`core/need/query.mjs` | 12 字段 CognitiveContext 投影、每步审计、快照恢复；五类 Need、去抖、maxOpen、R1–R12；`context.test.mjs` 4 |
| 检索适配器 A/B/C/D | **已实现（C 需显式授权）** | `core/retrieval/client.mjs`、`router.mjs` | live 4/4；项目限定 find+read；`retrieval.route='global'` + `allowGlobalOverfetch=true` 才走 C，且与 `isolation.strict` 冲突时 ConfigError；默认 D 弃权 |
| 事实解析/抽取/验证 | **已实现** | `core/facts/{identity,parser,verify,extract}.mjs` | parser 4、verify 6、extract 2；真实 104 事实解析 |
| 关联图 | **已实现（受控扩展）** | `core/graph/index.mjs`、`core/runtime/app.mjs` `expandGraphCandidates` | 解析依赖/版本/例外/矛盾、跨文档 nativeIndex；每需求 1 跳、最多 4 条新事实、只走允许边型；app 集成用例 |
| 选择流水线（必要性硬门） | **已实现（默认 inferred；strict/Tier2 可选）** | `core/select/{necessity,dependency,applicability,conflict,value,pack,pipeline,semantic}.mjs`、`core/runtime/app.mjs#assessSemantics` | necessity 6、dependency 4、app 集成；K=0 → Abstain；strict 用同子句答案形状；Tier2 每 need 单候选、预算预留、true 准入/false 拒绝/unknown 回落；诊断见 D-019/D-021 |
| 预算与租金 | **已实现（基础）** | `core/budget/controller.mjs`、`core/config/limits.mjs` | budget 5、contract 1；硬上限与 §4.4 对齐 |
| 注入事务与账本 | **已实现** | `core/inject/{transaction,ledger,controller,format}.mjs` | transaction 2、format 2、app 集成；三阶段 prepared→submitted→persisted |
| 工作记忆与压缩恢复 | **已实现** | `core/state/working-memory.mjs`、`core/runtime/app.mjs` `recoverAfterCompaction` | Need/Task 状态机、容量淘汰、replace 标记；§11.3 实体命中后仅补条件/证据（真机 seq=30，160 tokens，`G05-compaction-recovery.txt`） |
| 反馈与离线自适应 | **已实现（离线）** | `core/feedback/signals.mjs`、`core/policy/policy.mjs`、`eval/calibrate-policy.mjs` | 弱标签 1.0/0.7/0.5/0.3/-0.2；486 组网格、60/20/20 三分、只在验证集选型；产出 `eval/policy-v1.json`；标签仍为机器生成 |
| 状态所有权与持久化 | **已实现（快照）** | `core/state/persistence.mjs`、`InjectionLedger.hydrate` | persisted 后原子快照；同 session 新进程 `state_restored`，旧注入/账本恢复；`G10-persistence-restart.txt`。未做 SIGKILL 时点注入事务重放 |
| 安全与隔离 | **已实现（服务端 ACL 除外）** | `core/security/scope.mjs`、`core/retrieval/router.mjs`、`core/log/redact.mjs` | scope 4、security 3、redact 3；发现阶段过滤越界项、readTopic 越界拒读、global 显式授权且再过滤；子 Agent 默认禁用（见下一行）。服务端身份/ACL 不在插件内 |
| 多 Agent | **已实现** | `core/runtime/app.mjs` `childSessionInfo`、`multiAgent.childMode` | 子 Session 按 `origin:subagent`/`delegationDepth` 识别，默认 disabled；显式 inherit 才继承；真机 subagent 已验证（`G08-child-isolation.txt`） |
| Shadow | **已实现（含冻结轨迹回放）** | app shadow 分支、`shadowInjections`、`core/runtime/replay.mjs`、`tools/shadow-window.mjs` | app 集成 + 真机 shadow：只写决策，无真实账本/注入；同一冻结轨迹分别回放 shadow 与 active，比较每步 `pre_step_decision`，3/3 一致；观察窗统计 4 次决策 / 0.18 天；`test/contract/replay.test.mjs` 2、`test/unit/shadow-window.test.mjs` 2 |
| 可观测与审计 | **已实现（基础）** | `core/log/jsonl.mjs`、`core/observability/metrics.mjs`、`core/runtime/app.mjs` | decisions/failures/injection-ledger/feedback；OTR/abstain/feedback 聚合 CLI；G06 真机读取 `assistant/message.data.usage` 并累计，估算与 provider 差值入审计 |
| 发布检查 | **已实现（BLOCKED）** | `tools/release-check.mjs`、`test/unit/release.test.mjs` | 校验文档哈希、测试计数、G01–G10、19 能力、Shadow ≥14 天、人审文件、coverageMode；当前 3 项 block（shadow-window / human-review / coverage-mode），不代替人工裁决 |

## 核心链路

```text
agent/created        init state, audit dir
tools/pre-execute    predictive stimulus（不阻塞）
tools/result         observation -> Need / candidate
tools/post-execute   async prefetch（不注入）
agent/pre-step       唯一注入裁决点
                     Need -> sync/async recall -> K gate -> select -> budget
                     -> transaction prepared -> decision.messages
session/event        persisted -> ledger commit；replace -> epoch++
turn-stopping        反馈观测
agent/disposed       取消任务、释放预留
```

## 构建与测试

```bash
cd D:/OpenVikingData/dsh-memory-reflex
$env:OPENVIKING_LIVE="1"; node --test test/     # 132 tests, 132 pass, 0 skipped
node test/contract/replay.mjs test/fixtures/turns/basic.json
node tools/shadow-window.mjs
```

证据：`docs/evidence/tests-full-20261128r.txt`。

## 真机运行结果

- Active：`session-67e93a15-d7be-47e1-9a82-d50a67ad4c90`，注入 `reflex-b2b15406-5028-4c4c-bea7-ff2e28293c8a`，seq=12，252 tokens，1 条事实；第二次 pre-step 因 `already_injected` 弃权。
- Shadow：同 prompt 下 step1 产生 `shadow_decision`，step2 `abstain`；审计目录无 `injection-ledger.jsonl`，证明没有真实账本/注入。
- 审计：`docs/evidence/active-decisions.jsonl`、`active-injection-ledger.jsonl`、`shadow-decisions.jsonl`。

## 已知偏差与未完成项

1. **反馈缺人审数据**：弱标签、离线策略（486 网格、policy-v1）、复核抽样/打分工具已实现；两套 100 任务标签仍是脚本生成，没有人工复核。机制算完整，但不能声称有人审闭环或生产验证。
2. **持久化不覆盖 SIGKILL 时点重放**：persisted 后原子快照、同 session 新进程恢复已真机；崩溃时未提交事务的重放未做（U8 partial）。
3. **A–F 的 B/C 是字面近似**：不是官方 0.5.42 插件整套 native baseline；D 臂无真实预算隔离；所有臂都不执行宿主任务，不是 Task Success。
4. **Shadow 仍不满足发布门槛**：有 10 个隔离 shadow 会话与冻结轨迹回放，但无抽样人审、无 ≥2 周观察；受控 Active 仅限隔离 scope + mock LLM。`tools/release-check.mjs` 把 shadow-window、human-review 与 coverage-mode 判为 block。
5. **U2/U3/U10 未真机复测**：developer 写入未探测；context 模式拒绝 target_uri 只有源码核对；find 内联 read_content 未依赖。
6. **覆盖标签的语义质量不足**：20 条 assistant 自审中 8/10 注入事实未回答问句；strict 模式 decision 0.52。默认 inferred 是兼容路径，不能据此宣称语义必要性；active 放行前必须补人审覆盖标签或 Tier2。
7. **服务端 ACL 不在插件内**：插件保证项目 URI 前缀、检索后复核与越界拒读，不冒充 OpenViking 的身份/ACL。
8. `contextPressure` 不是计费/gating 输入；预算 token 为估算，不承诺与模型分词一致。
9. **发布检查当前 BLOCKED**：`docs/evidence/release-check.md` 记录 shadow-window（0.18/14 天）、human-review（缺 `eval/review/answers.human.json`）、coverage-mode（inferred，tier2=false）三项；文档、测试、G01–G10 与 19 能力均已通过；其中任一项不消，生产 active 不得启用。

## 构建与运行

见 `docs/evidence/README.md` 与 `probe/reflex-*.patch.yml`。任何 active 运行必须限定在隔离 scope，且不得写入 OpenViking 生产记忆。
