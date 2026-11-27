# Implementation Report

> 基线：`dsh-memory-reflex-dev-doc-v3.1.md`（SHA256 `c49dbee7…ca2e`）。状态以代码、测试与真机日志为准。
> 本报告记录 2026-11-27 检查点：核心链路可运行，但不是全部 19 项能力已完成。

## 模块状态

| 模块组 | 状态 | 实现位置 | 测试/证据 |
|---|---|---|---|
| 运行时装配与事件 | **已实现** | `index.mjs`、`core/runtime/app.mjs` | 8 事件探针 `G01-G02-events.jsonl`；app 集成 7 用例 |
| 感知与刺激检测 | **已实现** | `core/need/detector.mjs`、`core/need/model.mjs` | `detector.test.mjs` 5/5 |
| 认知状态与 Need | **已实现（基础）** | 同上 + `core/need/query.mjs` | 五类 Need、去抖、maxOpen、R1–R12 规则；Need/Task 双状态机仅部分字段 |
| 检索适配器 A/B/C/D | **A/B/C 可用，D 未启用** | `core/retrieval/client.mjs`、`router.mjs` | live 2/2；项目限定 find+read；全局显式授权路径未做 |
| 事实解析/抽取/验证 | **已实现** | `core/facts/{identity,parser,verify,extract}.mjs` | parser 4、verify 6、extract 2；真实 104 事实解析 |
| 关联图 | **部分实现** | `core/graph/index.mjs` | 解析依赖/版本/例外/矛盾、跨文档 nativeIndex、边数与深度上限；激活扩散/ODE 未实现 |
| 选择流水线（必要性硬门） | **已实现** | `core/select/{necessity,dependency,applicability,conflict,value,pack,pipeline}.mjs` | necessity 3、dependency 4、app 集成；K=0 → Abstain |
| 预算与租金 | **已实现（基础）** | `core/budget/controller.mjs`、`core/config/limits.mjs` | budget 5、contract 1；硬上限与 §4.4 对齐 |
| 注入事务与账本 | **已实现** | `core/inject/{transaction,ledger,controller,format}.mjs` | transaction 2、format 2、app 集成；三阶段 prepared→submitted→persisted |
| 工作记忆与压缩恢复 | **部分实现** | `core/state/store.mjs`、app 的 epoch/injectedSeqs | replace 单测；十状态工作记忆、恢复调度未实现 |
| 反馈与离线自适应 | **未实现** | — | 仅记录审计事件；bandit/离线校准未做 |
| 状态所有权与持久化 | **部分实现** | `core/state/store.mjs` | 会话内内存态；跨重启恢复未做 |
| 安全与隔离 | **部分实现** | `core/security/scope.mjs`、`core/log/redact.mjs` | scope 4、redact 2；子 Agent 默认禁用已实现（见下一行） |
| 多 Agent | **部分实现** | `core/runtime/app.mjs` `childSessionInfo`、`multiAgent.childMode` | 子 Session 按 `origin:subagent`/`delegationDepth` 识别，默认 disabled；显式 inherit 才继承；真实 subagent 运行未测 |
| Shadow | **已实现** | app shadow 分支、`shadowInjections` | app 集成 + 真机 shadow：只写决策，无真实账本/注入 |
| 可观测与审计 | **已实现（基础）** | `core/log/jsonl.mjs` | decisions/failures/injection-ledger；指标聚合未做 |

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
node --test test/                                  # 69 tests, 67 pass, 2 skipped
$env:OPENVIKING_LIVE="1"; node --test test/integration/openviking-live.test.mjs  # 2/2 pass
```

证据：`docs/evidence/tests-full-20261128.txt`、`docs/evidence/tests-live-20261127.txt`。

## 真机运行结果

- Active：`session-67e93a15-d7be-47e1-9a82-d50a67ad4c90`，注入 `reflex-b2b15406-5028-4c4c-bea7-ff2e28293c8a`，seq=12，252 tokens，1 条事实；第二次 pre-step 因 `already_injected` 弃权。
- Shadow：同 prompt 下 step1 产生 `shadow_decision`，step2 `abstain`；审计目录无 `injection-ledger.jsonl`，证明没有真实账本/注入。
- 审计：`docs/evidence/active-decisions.jsonl`、`active-injection-ledger.jsonl`、`shadow-decisions.jsonl`。

## 已知偏差与未完成项

1. **G08 子 Agent 隔离只到“默认禁用”**：无显式交接、无授权继承验证。headless subagent 探针确实产生了 child request，但未观测到本插件的 `agent_disabled` 事件，无法证明子 Agent 走了禁用分支；多 Agent 场景仍不得声称完全隔离。
2. **工作记忆十状态、反馈/离线自适应未实现**：当前只有会话内状态与审计记录。
3. **持久化未实现**：DSH 重启后 need/账本/图缓存丢失；设计允许，但需在报告中声明。
4. **100 任务回归集与 A–F 消融未执行**：`docs/evaluation-report.md` 仍为 pending。
5. **真实压缩 replace、超时/迟到结果、禁用回滚未真机验证**：只有单测构造。
6. **官方插件 capture/auto-recall 兼容未真机验证**：headless profile 未安装 0.5.42。
7. `contextPressure` 不是计费/gating 输入；预算 token 为估算，不承诺与模型分词一致。

## 构建与运行

见 `docs/evidence/README.md` 与 `probe/reflex-*.patch.yml`。任何 active 运行必须限定在隔离 scope，且不得写入 OpenViking 生产记忆。
