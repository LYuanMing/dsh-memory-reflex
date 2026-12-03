# Memory Evolution 报告（m14964 / M 工作流）

**状态**：Implemented in memory_ops / Shadow-only / 24h observation in progress / Production writes disabled / Reflex consumes Fact API generation invalidation / Reflex readonly feedback handoff live
**日期**：2026-11-29
**范围**：Session Commit → memory_diff → Registry → 变化检测 → 提案 → 审计。Reflex 不持有生产写凭据，只读反馈。

## 1. 结论

1. Memory Evolution 的代码与影子 Worker 已存在，不在本次从零实现；本报告只核对当前状态、证据和边界。
2. Worker 以 `production_read_only_shadow` 运行，当前 PID 17824（父 6840），run_id `run-20261129T111209Z`，开始于 2026-11-29T11:12:08Z；截至 12:13Z 已 304 cycles，队列 371 事件，backlog 0、dead letters 0。旧 07:43Z 窗口被整机重启中断，不并入当前统计。
3. 提案指标：raw 3,535、valid 3,449、valid_rate 0.9757、stale 0、stale_ratio 0；生产写 0、Executor 0、Canary 未执行。
4. 队列状态：done 82、done_no_actions 34、empty_diff_observed 255；没有未处理事件。
5. 真实 commit 发现延迟：348 个有效样本（排除 23 个 bootstrap），min 0.0s、mean 6.026s、p50 6.125s、p95 11.8s、max 17.485s。
6. 7 个 Topic / 40 个 local Fact ID / 80 次出现被识别为编号碰撞；Registry V2 保留首次出现并标记 `duplicate_local_ids`，全部 execution-protected，0 proposal-ready，Topic 正文未改。
7. 生产 CAS 仍为 observe；Admin Strict、生产 Executor、Canary 写、Baseline V4、定时任务均未启用。
8. 当前 24h 窗口从 2026-11-29T11:12:08Z 重新计时，旧窗口因整机重启中断，不能混算。报告中的 cycles/events 只是窗口内快照，不是 24h 结论。

## 2. 数据流

```text
官方 capture/commit (1939 -> 1934)
        │
        ▼
memory_diff / event queue
        │
        ▼
Registry V2 (Topic 正文为权威, 派生索引)
        │
        ▼
变化检测 / 重复与冲突分析
        │
        ▼
Proposal (审计、证据、条件、版本)
        │
        ▼
Validator / CAS observe / Canary (全部未启用或仅隔离)
```

## 3. 本机证据

- Worker 状态文件：`D:/OpenVikingData/_work/p59-shadow/status.json`（2026-11-29T12:13:39Z，PID 17824，run_id `run-20261129T111209Z`）。
- Phase 5.11 报告：`D:/OpenVikingData/memory_ops/PHASE5_11_REPORT.md`，状态 `IN_PROGRESS_PENDING_WORKER_24H`。
- Registry 切换与回滚：live 曾从 9,199 → 9,361 → 9,382 → 9,409 facts（332 topics，2026-11-28T20:25:21Z），使用同卷 rename 与旧目录备份；新 Registry 重建见 `docs/UNIFIED_FACT_REGISTRY_REPORT.md`。
- CAS 隔离验证：13 原场景 + t14/t15/t16 共 16 场景 / 608 checks / 0 failed；22 个故障注入 20 PASS / 2 INFO / 0 FAIL；生产写 0。
- 官方链路：1939 proxy 近期 479 次 `POST /api/v1/sessions/.../messages` 全部 200，说明 capture 路径在使用中。
- Registry 与 Worker 在 2026-11-28T20:25 快照上按 fact_uid 逐条比对：9,409/9,409，only_live=0、only_worker=0、statement/status/evidence 差异 0。

### 3.1 一次真实 commit 的完整闭环

| 阶段 | 观测 | 证据 |
|---|---|---|
| Capture | 2026-11-29T16:56–16:57+0800 连续 `POST /sessions/.../messages` 200 | `recall_proxy/logs/requests.jsonl` |
| Commit | 16:50:53+0800 `POST /sessions/dsh-session-13c2bd63-.../commit` 200，87.9 ms | 同上 |
| Diff | 08:51:12.590Z 生成 `archive_037/memory_diff.json` | `_work/p59-shadow/queue.db` |
| Worker 发现 | 08:51:25.146Z，延迟 11.198s | `shadow_event_meta` |
| Worker 处理 | 08:51:29.625Z，`done_no_actions`，raw/valid 提案 0 | 同上、`status.json` |

这次 diff 是 0 变更，因此只证明**递送与处理闭环**，不证明提案质量；只追踪 1 个 commit，没有故障注入。

### 3.2 Reflex→Memory Ops 只读反馈（2026-11-29）

Reflex 在真实注入落盘后写 `reflex-feedback-v1` 事件，信号为 cited/applied/verified/corrected/contradicted/ignored/unknown；事件含事实身份、版本、条件、任务/决策/Need、注入 seq 与估算租金，policy 固定只读（不得删除、不得升权威、不得改检索策略）。`memory_ops/feedback_audit.py` 只读消费 inbox，输出审计摘要与复核队列，明确 `citation_count_is_not_correctness=true`、`ignored_is_not_proof_of_unused=true`、`deletion_recommendations=[]`。

真机（mock LLM + 真实 OpenViking 0.5.3）：session `session-c2ef5643-43ad-46b2-81fb-0509fc9f78eb`，注入 seq=14 / 295 tokens / native F024，反馈先 unknown/injected_persisted，再 cited/output_mentions_fact_identity；审计 ok=true、events=2、invalid=0。证据 `docs/evidence/FEEDBACK-HANDOFF-20261129.txt` 与 G15 文件。限制：mock LLM、单 prompt，不是 Task Success；verified/corrected 无自动来源；handoff 默认关闭。

## 3.2 自动整合与自动纠正边界（2026-12-03）

- **自动整合**：隔离 fixture（6 topic / 30 facts）经 Consolidator + DeterministicJudge → ProposalValidator → Executor，3 轮收敛；3 个 CROSS_TOPIC_DEDUP completed、1 refused_stale、5 noop；alpha 4→4、beta 3→3，25°C 与 -20°C 条件事实未合并；KSC 7 assertions（unknown 4 / superseded 3）、2 条 committed SUPERSEDE；12/12 检查。证据 `E8_AUTO_CONSOLIDATION_REPORT.md`、`eval/results/memory-evolution-auto-20261203.json`；D-167/D-168。
- **自动纠正边界**：对 `Ollama 服务端 timeout 900 s → 300 s` 的同条件数值冲突，Auditor 检出 1 条 STALE_FACT（confidence 0.72，提案 SUPERSEDE_FACT）。但 Corrector 对通用散文只出 **FLAG_CONFLICT**（requires_human_confirmation=true, auto_supersede=false）。注入审计分类 `partial_expected=true` 后，Corrector 仍无提案，KSC conservation gate 返回 **CONSERVATION_NOT_CONSERVED**，issues=`identity_ambiguous / affected_claim_unchanged / not_composite / whole_claim_scope`。未写任何记忆文件。
- 判定：自动整合已在隔离 fixture 成立；**自动纠正对通用散文尚不可操作**，原因是缺少可投影的原子 claim 身份与经审计的分类，不是 Reflex 侧选择错误。11/11 边界检查；证据 `docs/evidence/E8-CORRECTION-BOUNDARY-20261203.json`；D-172。
- 限制：合成 2-topic / 1 对事实；DeterministicJudge；强制分类是评测注入，不是生产审计；未执行提案、未跑 Registry/KSC/Fact API 传播；结构化原子事实可能通过，本探针未测。

## 4. 能力分级

| 能力 | 状态 | 证据 |
|---|---|---|
| 事件驱动 Session Commit 捕获 | Implemented / live | 1939 请求日志、Worker queue 366 |
| Registry 增量与全量重建 | Implemented / tested | Phase 5.11 Registry 报告、本次 367/10,144 重建 |
| 重复 local ID 检测与保护 | Implemented / tested | 7 topics / 40 IDs / 80 occurrences，0 proposal-ready |
| 变化检测与 Proposal | Implemented / shadow | raw 3,533 / valid 3,447 / valid_rate 0.9757 |
| 提案审计与证据校验 | Implemented / tested | Phase 5.11 报告、CAS 608 checks |
| Reflex 消费新 Registry Generation | Implemented / tested（隔离双 Registry） | `FACT-API-GENERATION-20261129.json`；D-079 |
| Reflex→Memory Ops 只读反馈 | Implemented / live-mechanism | `FEEDBACK-HANDOFF-20261129.txt`、G15 文件；D-081 |
| 自动整合（隔离） | Implemented / isolated-validated | E8 auto：3 轮收敛、3 completed、1 refused_stale、12/12 检查；`docs/E8_AUTO_CONSOLIDATION_REPORT.md` |
| 自动纠正（通用散文） | Boundary observed / not operational | Auditor 检出 STALE_FACT，Corrector 只出 FLAG_CONFLICT；强制分类被 conservation gate 以 `identity_ambiguous` 拒绝；D-172 |
| 自动纠正写回 | Not authorized | 生产写 0，Admin Strict/Executor 关闭 |
| Canary / 回滚执行 | Prepared only | ready_to_execute=false，未执行 |
| 24h 连续观察 | Met with exit + recovery | 旧 run 55.69h / 18,789 cycles / 509 事件；重启后 342 backlog 清零；`WORKER-24H-RECOVERY-20261203.json`；D-170 |

## 5. 限制

1. 24h 窗口已由旧 run 的 55.69h 满足，但该 run 随后退出且没有 supervisor 自动重启；恢复是手工 start，新的 run 只有几分钟，不构成新的 24h 窗口（D-170）。
2. 22 个故障注入中 2 个是 INFO，不是全部 PASS。
3. 生产 CAS 是 observe，不是强制写保护；不得把 observe 结果描述为“生产写已被阻止”。
4. 提案质量只统计 valid/stale，没有人工判断“整合是否正确”“纠正是否误改”。
5. 没有执行生产 Canary、回滚、Admin Strict；没有修改生产 Topic 正文。
6. 计数与快照高度依赖时间点；live 与新 Registry 已不同步，必须按 Generation 消费。
7. Reflex 已消费 Fact API Registry Generation：generation 变化时清空旧 Fact API 候选并写审计；但尚未在真实桌面 Shadow 中触发在线 generation 切换。Reflex→Memory Ops 只读反馈已接线并在真机产生 cited 事件，但自动路径只有 unknown/cited/applied/ignored/contradicted；verified/corrected 无可靠自动来源，且 handoff 默认关闭。

## 6. 下一步

1. 自动纠正阻塞在 claim identity/classification：需要结构化原子事实或经审计的 single/composite 分类，才能让 conservation gate 接受；不得用启发式强推。
2. 用隔离环境对 20–30 条真实提案做人审，统计误整合/误纠正率。
3. 已接通 Fact API Registry Generation 失效（D-079）与只读反馈 handoff（D-081）；剩余：让真实桌面 Shadow 在线观察一次 Memory Ops 发布新 Registry，并在授权后把反馈审计接入人工演进提案。
4. 经用户授权后再评估 Canary；不得跳过 Proposal Validator 与证据校验。
