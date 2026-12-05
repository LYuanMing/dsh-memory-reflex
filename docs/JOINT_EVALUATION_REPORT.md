# 联合评估报告（m14964 / R+M+I+E）

**日期**：2026-11-29
**状态**：Architecture Complete / Implementation Complete / Runtime Verification Passed with limitations / Quality Evaluation In Progress / Production Release Blocked
**范围**：Reflex Recall（R）、Memory Ops（M）、生命周期与 Scope（I）、评估与证据（E）四条工作流的联合状态。生产 Active、Tier2、Admin Strict、生产 Executor、Canary 均未启用。

## 1. 一句话结论

系统已经具备“形成—索引—检索—选择—注入—演进”的完整可运行链路，并在真实 OpenViking、真实会话、真实工具失败、真实 Shadow 中验证了关键机制；但**质量评估没有完成**：人审 0 条、Task Success 无模型凭据、14 天 Shadow 未满、Coverage 质量未复核。因此当前只能发布为研究/隔离版本，不能宣称通用生产收益。

## 2. R：Recall 与注入

| 指标 | 结果 | 证据 |
|---|---|---|
| 100 任务 v2（oracle 候选池） | decision 1.00 / expected-fact 1.00 / precision 1.00 | `eval/results/selection-v2-*` |
| 真实 Topic top5 端到端（2026-11-30） | retrieval recall 0.4146、decision 0.76、expected-fact 0.70、precision 1.00、1,899 tokens | `selection-v2-retrieval-top5.json` |
| 真实 Topic top5 端到端（2026-12-01 当前代码） | retrieval recall 0.2927、decision 0.73、expected-fact 0.67、precision 1.00、1,563 tokens、avg candidates 352.15；语料漂移，不与 11-30 直接比较 | `selection-v2-retrieval-top5-20261201.json` |
| top14 上界 | recall 0.9024、decision 0.96、expected 0.88、precision 1.00、4,453 tokens | 同上 |
| 真实检索 miss 归因 | 24/24 是期望 Topic 未进前 5；0 条等价事实；21/24 同 nativeId 不同内容 | `retrieval-miss-diagnosis-top5.json`、`retrieval-equivalence-top5.json` |
| A–F/G/H 臂（2026-11-30） | E reflex：17/100 任务、18 事实、task 精确率 1.00、false 0、1,539 token；B/C/D false 54/54/59 | `arms-retrieval-top5.json` |
| A–F/G/H 臂（2026-12-01 当前代码） | E reflex：14/100 任务、14 事实、task 精确率 1.00、false 0、1,251 token；B/C/D false 53/53/59、16,104/46,206/3,328,805 token；G seedCap=4 与 E 相同（groupGeneration 已取代 seedCap 路径）；H 与 E 相同（本数据集租金不绑定预算） | `arms-retrieval-top5-20261201.json` |
| 真实工作负载回放 | 24 会话：29 need / 1 注入 / 52 tokens；重复 rule+question 35→8 | `workload-replay-v9.json` |
| Fact API 双路召回 | Topic-only 3 次弃权；Topic+Fact API Shadow 注入 `F54971e3e0d`（234 tokens） | `G11-*.jsonl` |
| Fact API Generation 失效 | 1940→1941 generation 变化时旧候选全部清空、新候选保留；同 generation 幂等 | `FACT-API-GENERATION-20261129.json`；D-079 |
| Fact API v2（KSC 1.0）真实接线 | 1943 快照 11,148 assertions / 367 topics，`corpus_completeness=partial`；客户端默认 v2，8 个 v2 路由真实 HTTP 全 200；真机 Shadow `session-302255ea…` 由 v2 断言 `asrt-3be237853d0e0d3e1808` 补回 Topic Top-1 之外的 `context-notes.md` 事实，173 tokens，conditional；**仍非 Task Success** | `KSC-V2-CLIENT-HTTP-1943-20261130.json`、`KSC-V2-REAL-DSH-20261130.json`；D-102/D-103/D-104 |
| Context Awareness | 8 合成场景 8/8；S3 由同版本+共享实体+词面≥0.55 的窄守卫通过，通用语义等价仍未解决 | `context-states-v1.json`（SHA256 85854C9D…） |
| Memory Gain | 7 场景结构符合；known dependency 不再重复注入；packing 按 rank | `memory-gain-scenarios-v1.json` |
| Shadow | 2026-11-29 重启后第三窗口 1.43/14 天（截至 2026-11-30T21:28Z，6,652 次 shadow pre-step，27 个 session，code 4ecc01b）；40 条 admitted need（tool-result 18、user-message 22）、0 注入、候选 OTR 35/40=0.875、answered 0.875、异步召回 p50/p95 181/753ms、租金 0；Coverage 对照 341 次、inferred/strict 均弃权、0 分歧。11:08:53–11:12:08 热身期排除；旧窗口 0.14 天（9572a2f）与 0.21 天只作历史 | `shadow-window.json`、`shadow-metrics.desktop-latest.json`、`coverage-shadow-postreboot.json` |
| 工具触发正向召回 | 修复 focus 后 active 注入 F006（seq=25、157 estimated tokens、ledger 1）；修复前 `Write-Error` 误当主体而弃权 | `G14-tool-triggered-positive.txt`；D-077 |
| Reflex→Memory Ops 只读反馈 | 注入 seq=14 / 295 tokens 后先写 unknown，模型提到 native F024 后写 cited；审计 2 事件 / 0 无效 / review_queue 0，registry_mutation=false | `FEEDBACK-HANDOFF-20261129.txt`、G15 文件；D-081 |

**未证明**：注入必要性、Task Success、真实用户收益、跨模型泛化。0.4146 和 1.00 都是“与机器/assistant 标签一致”或“精确率”，不是语义正确率。

## 3. M：事实、Registry 与演进

| 指标 | 结果 | 证据 |
|---|---|---|
| 统一 Registry 重建 | 367 topics / 10,144 facts，corpus_digest `9815c67a…`，validated=true | `UNIFIED_FACT_REGISTRY_REPORT.md` |
| 原子发布/回滚 | 旧 9,566/338 与新 10,144/367 两个 generation 均 verified；CURRENT 指针发布→回滚→前滚；Fact API 1942 每次重启解析到对应 generation 并 validated=true；演练后停止 | `REGISTRY-PUBLICATION-20261129.txt`；D-083 |
| Fact API 在线热加载 | `--watch-current` 同一 Fact API 进程 gen1 5 → gen2 6 → gen3 7 facts；30/30 health + 30/30 facts 请求 pointer/total 与期望一致；PID/started_at 不变；health p95 15.77ms；46 tests OK | `FACT-API-WATCH-CURRENT-20261129.txt/.json`；D-087 |
| 回滚新鲜度边界 | 指针回滚到 gen1、corpus 仍 gen2 时 health counts=5 但 served total=0/stale_excluded=5；恢复 corpus 后 total=5。指针回滚不等于数据回滚 | `FACT-API-ROLLBACK-FRESHNESS-20261129.txt/.json`；D-088 |
| 增量同步→发布→热加载 | `registry_sync.py`：gen1 2 → gen2 3（新增）→ gen3 1（删除，retired=2）→ unchanged；同一 Fact API PID/started_at，切换期间 11 次 health 0 错误；4/4 单测 | `REGISTRY-SYNC-20261129.txt/.json`（JSON SHA256 `6B81FAA2…`）；D-089 |
| 增量同步拓扑边界 | 重命名/移动后 facts 4、retired 2/4；大批增量 204 facts（609 ms）；220 次并发写入 + 5 次 sync 0 错误；同一 Fact API PID 12588；修复孤儿 part 文件缺陷；5/5 单测 | `REGISTRY-SYNC-EDGES-20261129.txt/.json`（JSON SHA256 `30EA2C86…`）；D-090 |
| live 1939 | 332 topics / 9,409 facts（旧快照，未切新） | `service_manager status` |
| Fact API 只读 | health 200、401、scope 隔离、fresh/stale/identity；4/4 live | `fact-api-live.test.mjs` |
| Worker | 重启后新窗口 run_id `run-20261129T111209Z`，started_at 11:12:08Z；371 events / backlog 0 / last_error null；旧 24h 窗口在重启时中断，不并入 | `_work/p59-shadow/status.json`、`REBOOT-RECOVERY-20261129.txt` |
| Proposal | raw 3,533 / valid 3,447 / valid_rate 0.9757 / stale 0 | 同上 |
| 重复 local ID | 7 Topic / 40 ID / 80 次；全部 execution-protected，0 proposal-ready | Phase 5.11 报告 |
| CAS 隔离 | 16 场景 / 608 checks / 0 failed；22 故障注入 20 PASS / 2 INFO / 0 FAIL | Phase 5.11 报告 |
| 生产写 | 0（Topic 正文未改，Executor 0，Canary 未执行） | Phase 5.11 报告 |
| Reflex 只读反馈 | 2 事件（unknown/cited）、invalid 0、review_queue 0；handoff 默认关闭 | `FEEDBACK-HANDOFF-20261129.txt`；D-081 |

**未证明**：24h 窗口（进行中）、提案正确率、纠正误改率、Canary 回滚、Reflex 自动感知发布事件与历史身份映射、增量同步的生产调度与大语料追赶。

## 4. I：生命周期与多项目 Scope

| 指标 | 结果 | 证据 |
|---|---|---|
| 3 服务健康 | 重启后手动 start-all：openviking 1934 pid 11800 / recall_proxy 1939 pid 22304 / memory_worker pid 6840，均 healthy | `SERVICE_LIFECYCLE_REPORT.md`、`REBOOT-RECOVERY-20261129.txt` |
| 依赖顺序 | openviking → recall_proxy / memory_worker；重启后按序 24s / 3s / 18s 达到 healthy | 同上 |
| 进程存活 | 3 个服务的父链已断开仍健康，说明独立于 DSH | 同上 |
| PID 复用防护 | stop 路径新增名称+命令行匹配；未匹配写 `stop.pid_reuse_ignored` | 本轮修改 |
| 单实例锁 | start/stop/restart/start-all/stop-all 用 state 排他锁；并发 A/B 区间不重叠，死 PID 锁可回收 | `SERVICE-LOCK-20261129.txt` |
| 持久化 | 生产未安装任务、supervisor 未运行；隔离探针已验证 supervisor/service 可跨 graceful DSH 退出存活；Windows Service 不可行 | 同上 / `JOB-OBJECT-20261129.txt` |
| 隔离 Memory Stack 控制器 | `memory_stack.py`：start/status/stop/restart/ensure-running；watch sync 热切换不重启 Fact API（PID 不变、2→3 facts）；杀服务后 status 检测并 ensure-running 恢复；端口冲突拒绝且不杀 listener；3/3 单测；全量 memory_ops 217 tests。统一只读检查接入 `tools/stack-status.mjs`，正例全 ok、stop 后 exit=1 并定位到 `sync_not_running`/`fact_api_unreachable` | `MEMORY-STACK-20261129.txt/.json`、`MEMORY-STACK-UNIFIED-20261129.txt/.json`、`MEMORY-STACK-UNIFIED-FAILURE-20261129.json`；D-091、D-092 |
| Job Object / DSH 退出 | 隔离 headless DSH 中由 `ov-services.ps1` 启动 supervisor/service；DSH exit 0 后均存活；`stop`/`supervisor-stop` 可清理 | `JOB-OBJECT-20261129.txt` |
| 冷启动（整机重启） | 用户重启后 3 服务全部停止、端口空闲；手动 `start-all` 全部恢复，1934/1939 健康 200，worker backlog 0；**不证明开机自启** | `REBOOT-RECOVERY-20261129.txt`；D-080 |
| 多项目 Scope | 8/8 单测；8 个真实项目各一次只读 find（11–243 facts/项目，越界 0）；跨项目问题解析 2 scope、125/62 facts；sibling/未知/跨 space/穿越均拒绝 | `multi-project-matrix.json`、`MULTI_PROJECT_SCOPE_REPORT.md` |

**未证明**：开机自启（无计划任务/Windows Service/supervisor）、强制杀 DSH、注销/关机变体、跨项目授权语义；整机重启后的手动冷启动已实测，graceful DSH 退出已由探针覆盖。单实例锁只覆盖同一 StateDir，不是内核 mutex。隔离 Memory Stack 只验证单控制器、Windows detach 路径，未接入生产服务管理器或 DSH 插件。

### 4.2 官方 Auto Recall 与 Reflex 去重（stub 真机）

| 项 | 结果 | 证据 |
|---|---|---|
| 同事实不重复 | 官方 recall seq=13 已含 F005；Reflex step2 判 `fully_known` 并以 `fully_known_context` 拒绝，无 Reflex 注入 | `G13-official-reflex-awareness.txt` |
| 官方捕获 | 5 次 capture 只含真实 prompt/tool call/tool result，不含 recall 块或 Reflex 块 | 同上 |
| 冲突判定修复 | 多事实块中同键多值不再误判 `conflicted`，只有值集合不相交才冲突 | D-076；awareness 12/12 |

**边界**：stub 服务端、单会话、mock LLM；只覆盖“官方已提供同一 F005”这一条路径，不证明所有 recall 形态。生产 `context.awareness.enabled=false`，需显式开启。

### 4.1 官方链路恢复（capture / commit / MCP）

| 项 | 结果 | 证据 |
|---|---|---|
| MCP 边界 | `POST /mcp` initialize 在 1934 与 1939 均 200，server openviking 1.30.0；`tools/list` 24 个工具；`tools/call health` 返回 healthy，`tools/call find` 返回 3 条 openviking topic（首条 memory-type-ownership.md 83%）；未调用写工具 | `docs/evidence/OFFICIAL-CHAIN-20261129.txt`、`MCP-READONLY-20261129.txt` |
| Capture | 官方插件经 1939 连续 `POST /sessions/.../messages` 全部 200（16:56–16:57+0800） | `recall_proxy/logs/requests.jsonl` |
| Commit | `POST /sessions/dsh-session-13c2bd63-.../commit` 200，87.9 ms | 同上 |
| Commit → memory_diff → Worker | commit 08:51:12Z → `archive_037/memory_diff.json` → worker 08:51:25Z 发现（11.2s）→ 08:51:29Z 处理，`done_no_actions`，0 提案 | `_work/p59-shadow/queue.db`、`status.json` |

**边界**：这次 diff 为 0 变更，只证明递送与处理闭环，不证明提案质量；只追踪了一个 commit，没有故障注入；MCP 已做 initialize + tools/list + 只读 health/find，未调用写工具，也未验证 DSH UI 是否注册 MCP。没有为验证而写生产记忆。

## 5. E：评估与发布门禁

| 门禁 | 状态 | 说明 |
|---|---|---|
| G01–G10 | pass | 均有代码/真机/测试证据 |
| 19 能力 | 19/19 full（机制口径） | 不等于生产收益 |
| 单元/集成/live | 605 tests：标准 587 pass + 18 skipped；单进程 full live 605/605 pass、0 skip、0 fail（OpenViking + v1 1940 + KSC 1945 + v2 1946） | `tests-full-20261204ah.txt` / `tests-live-20261204ah.txt` |
| memory_ops 测试 | 214 tests OK（含 registry_publish 6、watch-current 3、registry_sync 5） | `tests-memoryops-20261129edges.txt` |
| Tier2 本地模型（隔离） | 未参与生产 | qwen3.5:4b：20 任务 coverage 0.90/gap 0.95；50 任务实评 44 条 coverage 0.6364/gap 0.9773；p95 5.4/8.6s > 1.5s cap；`tier2.enabled=false` 不变；D-096 |
| 文档哈希/测试计数 | pass | `tools/release-check.mjs` |
| Shadow ≥14 天 | **blocked** | 当前运行时指纹 `sha256:66988c…cb66` 的新窗口为 0.01/14 天（92 次决策、3 个 session，since 2026-12-04T08:29:46Z）；旧 0.19 天窗口 `0a97b3c` 和重启前 4 决策窗口已归档；需真实时间 |
| human_review ≥20 | **pass** | 2026-12-04 LYM 完成 gate20 固定 20 条（10 inject / 10 abstain）`human_review`：reviewed=20、missing=0、malformed=0、wrongInjectionRate=0、agreement=1.0；但 dependencyComplete 仅 5 yes/1 no/4 uncertain，GPT 对照判 R-042/R-058 应弃权（wrong-injection 20%）。门禁机械通过，不等于注入质量验收；另有 100 条 v2 已由 LYM 在 ChatGPT 预填基础上逐条确认（`ai_prefill`、`independent=false`），不是独立盲审；独立 100 条仍为 0 |
| coverage-quality | **pass** | 2026-12-04 LYM 复核 23 条 delta（去掉 5 条 REV-*），与 12 条既有有效答案合并为 **35/30 逐行 human_review**；`status=reviewed`、0 分歧、rawSha256 匹配。10 条注入中 5 条适当（P033/P035/P043/P046/P049），P036/P047/P048/P054/P056 不适当；P059 为选择遗漏，P034 高度疑似 Topic 级检索遗漏。D-097/D-208 |
| Task Success | pilot（n=6，标签审计 + 修复后复跑） | 本地 Ollama qwen3.5:4b-32k：A 0/6；B 明确成功 3/6（T1、T2、T5）、ambiguous 2/6（T3/T4）、failure 1/6（T6）；T2 已注入当前值 300，T3 不再注入 DSH 事实但仍无正确答案；非盲测、非人审，不解除门禁 |
| Task Success（E7 held-out） | pilot（n=8，assistant_curated，非盲测） | A 0/8；B 8/8；C（官方 autoRecall）1/8（5 次 240 s 超时）；D 0/8（8/8 注入原始片段）；P 8/8——D 注入量相近但全错；p50/p95 B 23.9/42.3 s；D-153 |
| 100 条全量人审 | 未完成独立盲审 | 100 条已有 AI 辅助确认（LYM 逐条确认 ChatGPT 预填，`assistance=ai_prefill`、`independent=false`）；独立盲审仍为 0 |
| 真实多步轨迹 | pilot 5 条 | 2 注入/3 弃权，非生产样本 |

## 6. 能力分级

| 层 | 已实现 | 已测试 | 已验证 | 已发布 |
|---|---|---|---|---|
| Need/DecisionFrame/选择 | 是 | 是 | 隔离+真实检索 | 否 |
| 注入事务/持久化/压缩恢复 | 是 | 是 | 真机 | 否 |
| Fact API 双路召回 | 是 | 是 | 隔离 Shadow | 否 |
| 统一 Registry/Fact API | 是（memory_ops） | 是 | 隔离；Generation 失效 + 原子发布/回滚 + 在线热加载 + 增量同步已演练 | 否（live 未切） |
| Memory Evolution | 是 | 是 | Shadow；Reflex 消费 Fact API generation + 只读反馈 | 否 |
| 服务生命周期 | 是 | 是（锁并发测试） | 真机状态 + 整机重启手动冷启动 | 否 |
| 上下文八态/官方去重 | 是 | 是 | 合成 8/8 + stub 真机单路径 | 否 |
| 多项目 Scope | 是 | 是 | 单探针 | 否 |
| 生产 Active | — | — | — | 否 |

## 7. 结论与下一阶段

1. 可以把当前状态描述为：**研究级完整系统 + 隔离可运行 + 关键机制真机验证 + 质量评估未完成**。
2. 不得用“605 tests”“1.00 precision”“97.57% valid proposals”替代真实用户收益或人审。
3. 发布前必须消除最后一项 block：14 天 Shadow（当前 0.01/14 天，指纹匹配）。human-review 已由 gate20 20/20 `human_review` 通过，但人工与 GPT 对 R-042/R-058 的判断分歧必须保留；独立 100 条全量复核仍未完成，coverage 35 条也不替代它。coverage-quality 35/30 已通过，但 5/10 注入适当说明覆盖判定质量仍有明显缺陷；Task Success 已有 n=6 本地模型 pilot，仍需独立盲测集、更大样本与人工标注，不能用它替代门禁。工具触发正向召回只证明机制闭环，不解除任何质量门禁。
4. 下一步优先级：真实桌面 Shadow 继续积累（尤其工具触发）→ 独立 100 条人审 → 扩大真实模型 Task Success/盲测 → 才讨论生产 Active。Coverage delta 已完成，但 P034/P059 暴露的检索/选择遗漏应作为下一轮修复项，不得因门禁通过而忽略。

## 7. m23354 职责调整与 KSC 1.0 接入（2026-11-30）

### 7.1 职责边界

- Reflex 继续负责全部 Cognitive Recall 与真实 Agent 收益评测；不再独立建设生产事实基础设施。
- 现有 FactRegistry/FactIndex/BGE/BM25/RRF 保留、提交、形成移交说明（`docs/REFLEX_FACT_INFRA_HANDOVER.md`）；后续统一 Semantic Fact Registry、Knowledge Key Index、断言级向量索引、RRF 由 Memory Ops 维护。
- Reflex 不重复 Memory Ops 的语义身份、生命周期、全局关系与历史演进；不把实验索引升级为第二套生产 Registry。

### 7.2 已接入

- KSC 1.0 客户端契约：`core/ksc/contract.mjs`（`ksc-1.0`，必填六字段，snake_case 归一化，投影来源区分）。
- Knowledge Validity Gate：`core/select/validity.mjs`，位于 Necessity、Context Awareness、Memory Gain 之前；`revalidateGroups` 在注入前最终复核。
- 双路召回保留：Topic + Fact API；Fact API 可独立于 Topic Top-K 发现知识；失败只降级，401/403 不绕过。
- 反馈 handoff v1 增补 KSC 身份、assertion revision、registry generation、lifecycle、resolution、risk overlay 字段。
- 隔离 Fact API 1945 真实返回 `semantics` 投影（10,429 facts / 381 topics，只读）；KSC live 测试 2/2。

### 7.3 尚未交付

- 官方 KSC 记录端点、权威 lifecycle/supersession/relation revision、index/semantic checkpoint、corpus completeness、反馈写回、统一断言级索引。
- 隔离 Fact API 的真实 lifecycle 标签已补一轮：20/20 superseded 在当前问句被拒、20/20 历史问句允许；10/10 hypothesis 条件化；10/10 current 有效（`eval/results/validity-real-cases.json`，SHA256 29eb6060…）。这不是 Memory Ops 正式 KSC，也不是生产样本；生产 Active 继续 blocked。

### 7.4 当前状态

| 项目 | 状态 |
|---|---|
| Reflex 核心能力 | Implemented / Tested / Shadow-Observed with limitations |
| KSC 客户端 | Implemented / Tested / Isolated-Validated |
| Knowledge Validity Gate | Implemented / Tested / Shadow-Observed (unknown lifecycle) |
| Fact API 真实集成 | Isolated live (1945), production disabled |
| Recall 算法 | Isolated-Validated, 不作为生产权威 |
| 生产 Active / Tier2 | 关闭/未授权 |
| Shadow 14 天 | 进行中，需按代码版本切分 |
| 100 条 human_review | 门禁 20 条已完成（LYM，human_review）；100 条 v2 已有 AI 辅助确认（`ai_prefill`、`independent=false`），独立 100 条仍为 0；旧 20 条为 external_llm_review |
| Coverage 人工复核 | 35/30 通过；10 条注入中 5 条适当 |
| Task Success | pilot：A 0/6；B 明确成功 3/6、ambiguous 2/6、failure 1/6（标签审计 + 修复后复跑，非盲测） |

### 7.5 测试与证据

- 标准：605 tests / 587 pass / 18 skipped；live：605/605 pass、0 skip、0 fail。
- 证据：`docs/evidence/tests-full-20261201ai.txt`（32,860 B）、`tests-full-20261201aj.txt`（32,776 B）。
- KSC 真机 Shadow：`docs/evidence/KSC-VALIDITY-20261130.json`；Fact API KSC：`docs/evidence/FACT-API-KSC-20261130.json`。


### 7.6 真实模型 Task Success pilot（2026-12-01）

- 环境：本地 Ollama qwen3.5:4b-32k（num_ctx=32768）+ 真实 OpenViking 0.5.3 只读快照 + 实验 FactIndex（1,537 facts，BGE-M3 dense + BM25 + RRF）；DSH headless，真实 working_directory 工具。
- 第一批 3 个任务：原始标签 A 0/3、B 3/3；标签审计后 T1 成功、T2（旧值 900，当前 300）与 T3（DSH 插件属性误写成 OpenViking）降为 ambiguous，B 明确成功 1/3；B 都是 step 1 弃权 → 工具成功 → step 2 注入。
- 扩展 3 个任务：T5 pathlock_acquire_* timeout_secs 成功（A 50 / B 0.0，注入 F052）；T4 recall_intent_timeout_s ambiguous（注入 F054，事实同时含默认 5.0 与后来 30.0）；T6 健康检查端口 grounding miss（A 8081 / B 80，未注入）。
- 修复 4 个真实缺陷：尾部“默认”被当属性名、裸“提到”被误判 comment、多“的”属性名捕获、FactIndex 旧元数据不重算 assertionType。
- 证据：docs/evidence/TASK-SUCCESS-OLLAMA-20261201.json（8,010 B，SHA256 7867a59d…）、…-extension.json（4,052 B，SHA256 0402ec19…）、…-decisions.jsonl、…-ledger.jsonl；报告 docs/TASK_SUCCESS_PILOT_REPORT.md §8；D-116/D-117。
- 标签审计（2026-12-01）：原始 T2/T3 不成立，扩展 T4 ambiguous、T5 成功、T6 grounding miss；合计 A 0/6，B 明确成功 2/6（T1、T5），ambiguous 3/6，failure 1/6。证据 `docs/evidence/TASK-SUCCESS-LABEL-AUDIT-20261201.json`；D-118。
- 修复后复跑（2026-12-01，D-119）：T2 注入当前值 F059 并输出 300；T3 知识 need 弃权、不再注入 DSH 事实（问题仍无效）。B 明确成功改为 3/6（T1、T2、T5），ambiguous 2/6（T3、T4），failure 1/6（T6）。证据 `docs/evidence/TASK-SUCCESS-FIX-20261201.json`。
- 限制：n=6、单模型、非盲测、非人审、部分任务依赖 stub/工具错误；不能作为统计收益或生产放行依据。

### 7.7 当前代码的联合检索复核（2026-12-01）

同一批 v2 100 任务、真实 OpenViking 0.5.3 `find`（top5、`read_content:true`、scope `viking://user/admin/memories/topics/openviking/`），候选池不回填 expected fact；A–H 臂在同一候选池上运行。

| 臂 | decision | expected-fact | fact precision | fact recall | 注入率 | false inject | facts | fact tokens |
|---|---|---|---|---|---|---|---|---|
| A_none | 0.59 | 0.59 | – | 0 | 0 | 0 | 0 | 0 |
| B_native_top1 | 0.44 | 0.14 | 0.0879 | 0.1951 | 0.91 | 53 | 91 | 16,104 |
| C_native_top3 | 0.44 | 0.17 | 0.0410 | 0.2683 | 0.91 | 53 | 268 | 46,206 |
| D_indiscriminate | 0.41 | 0.12 | 0.0003 | 0.2927 | 1.00 | 59 | 35,215 | 3,328,805 |
| E_reflex | 0.73 | 0.67 | 0.5714 | 0.1951 | 0.14 | 0 | 14 | 1,251 |
| F_reflex_no_gap | 0.44 | 0.14 | 0.0879 | 0.1951 | 0.91 | 53 | 91 | 15,816 |
| G_seed4 | 0.73 | 0.67 | 0.5714 | 0.1951 | 0.14 | 0 | 14 | 1,251 |
| H_no_rent | 0.73 | 0.66 | 0.5000 | 0.1707 | 0.14 | 0 | 14 | 1,295 |

- 检索层：avgTopics 4.97、avgCandidates 352.15、errors 0、retrievalRecall 0.2927。
- E 的 task 级注入精确率 1.00、false 0；B/C/D 注入 91/91/100 个任务、false 53/53/59、token 16,104/46,206/3,328,805。去掉 gap 门的 F 退化到 B 级，说明知识缺口门仍是主要载荷路径。
- G 不再是与 E 可分离的 seedCap 消融：`select.groupGeneration.enabled=true` 后 group 路径取代 legacy seedCap；旧 11-30 的 G 结果（29 facts / 2,225 token）只作历史。H 与 E 相同是因为该数据集每任务一个 need、预算不紧，租金未绑定。
- 限制：100 条标签为 v2 机器/assistant 标签，不是人审或 Task Success；语料和检索顺序漂移，跨日期数字不可直接比较；fact token 是 statement 估算，不含注入块框架。
- 证据：`eval/results/selection-v2-retrieval-top5-20261201.json`、`eval/results/arms-retrieval-top5-20261201.json`。
## 7.8 E5 Memory Gain 基准（2026-12-01）

- 40 条 = 8 类 × 5：多 need 去重、紧预算整组拒绝、已知 sibling 抑制、依赖闭包、证据排序、空集、租金排序、已知依赖审计。
- 首次 35/40，known_overlap 0/5；根因是协调属性问句解析，不是 Memory Gain 算法。修复 `attributeTokens`/`parameterSupport` 后 40/40（inject 30、abstain 10、1,274 tokens）。
- 这是机制回归基准：合成标签、oracle 候选池、单次运行；不替代 E6 运行时送达、E7 Task Success 或真实 Shadow。
- 证据：`eval/results/memory-gain-benchmark.json`、`eval/memory-gain-cases.json`；D-122。

### 7.9 E6 Runtime Delivery：候选按时率与注入送达（2026-12-01）

- 真实审计日志（`eval/runtime-delivery.mjs`）：Shadow 40 条 need 中候选按时 11、迟到 24、从未 5（OTR 0.275，最终可得 0.875）；5 个 active 探针目录 202 条 need 中按时 86、迟到 86、从未 30（OTR 0.426，最终可得 0.852）。
- 40 次注入全部在下一请求前落账（p50 5 ms / p95 8 ms）；但注入 OTR 1.0 是“已有候选后送达”，不是召回成功率。blocking need 的候选按时率（59/102）高于 non-blocking（27/100），与每回合 1 次同步调用一致。
- 修复多 need 事务的账本粒度：transaction/ledger/persistence/recovery 记录 `needIds`；旧单 need 行按决策 groups 归属后 missing injection 为 0（39 条 ledger 行覆盖 40 个 need 级注入）。
- 限制：非受控 A/B，active 跨多个 commit 且含自诊断负载；不测事实正确性/使用率，不满足 14 天 Shadow 门禁。报告 `docs/RUNTIME_DELIVERY_REPORT.md`；D-123/D-124。

### 7.10 E1 Need Detection 基准：100 个决策点（2026-12-01）

- `eval/need-cases.json`：50 正例 + 50 负例，10 类各 10；30 条真实会话摘录 + 70 条合成场景；labelSource=assistant_curated。
- 首轮 precision 0.9245 / recall 0.98；4 个格式指令/imperative check 误报、1 个格式指令误标、2 个历史问句 gap 标错。修复 R2 输出指令负向前瞻、R1 imperative 守卫与历史 gap 期望后回归 100/100（kind/gap 1.00）。
- 同 24 会话 v9 只跑检测：修复前后 admitted 均 28，E1 修复未改变真实负载 need 数；旧 v9 的 29 条来自更早检测器版本。
- 限制：合成占比 70%、assistant_curated、非独立验证；不测检索/选择/注入/Task Success。证据 `eval/results/need-benchmark.json`；D-125。

### 7.11 E2 Fact Retrieval：六模式、Topic 深度与绑定检索（2026-12-01）

- 冻结快照（782 facts / 100 tasks / 41 正例）：topic5 topic recall 0.439；dense64 recall@64 0.9756；hybrid64 1.00；bm25 1.00 为关键词泄漏。topic5+hybrid64 候选均值 544.62、p50 101 ms。
- 当前生产 topics 的 topic 深度 5/8/14：recall 0.2927/0.3659/0.6341，正文 61k/101k/170k 字符；与冻结快照 0.439 的差异是快照漂移。
- 绑定检索（138 facts / 60 案例）：dense/bm25/hybrid recall@5 0.9833/1.00/0.9833，但约 1/3 的同属性干扰排在期望前；检索不能替代 grounding/owner/单位/版本选择。
- 索引：10.9 MB、build 51.5 s、load 97 ms、10 条更新 593 ms（embedding 591 ms）、删除 8 ms。
- 未测 semantic sufficient set（快照无依赖边）、held-out 改写与 Task Success。报告 `docs/E2_RETRIEVAL_BENCHMARK.md`；D-126。

### 7.12 E7 Task Performance：真实模型 A/B/C/D/P pilot（2026-12-01）

- 9 个真实配置问题，Ollama qwen3.5:4b-32k + 真实 OpenViking 只读。A 无记忆 0 success/6 wrong/2 ambiguous/1 failure；B Reflex active 5 success/1 wrong/2 ambiguous/1 failure，6 个会话有注入，5 个 success 均注入了期望事实；D 每次工具后无差别检索 0 success/6 wrong/2 ambiguous/1 failure，7 个任务有注入。
- B 唯一 wrong 的 T2 没有注入（gap_not_covered），是弃权后模型幻觉；T4 注入 ambiguous 事实仍记 ambiguous；T6 两臂都答错，与 grounding miss 一致。
- C 官方 Auto Recall 已补齐到 9 任务（2026-12-02）：0/9 success（wrong 5、ambiguous 2、failure_grounding 1、timeout 1，p50/p95 106,164/200,050 ms），未把期望事实带进上下文；仍不证明官方插件整体无效。
- D 证明“每次工具后检索+原始 topic 片段注入”本身没有带来收益；本 pilot 的 B 收益来自事实级选择与克制注入。
- P Proposed + Memory Gain（knowledgeWeight 0.2）与 B 在 9 任务上结果和注入事实完全相同，本组任务没有触发增益项差异；不能据此评价 Memory Gain。
- 限制：单样本、非盲测、4B 模型、assistant 审计；严格可比 6 任务中 B 5/6、A 0/6、D 0/6、P 5/6；未测 token/重复工具/历史利用率。报告 `docs/E7_TASK_PERFORMANCE.md`；D-127。
- 评分器 v2 与复跑（2026-12-02）：数值等价移入 runner（`answer-match-v2`），重评五臂只改 B/P 的 T5；temperature 0 复跑 A/B 18 行，B **9/9** outcome 一致（答案文本 5/9）、A 7/9（2 次 240 s 超时）。这说明 B 的 5/9 不是单次采样偶然，但答案文本不稳定。D-148、D-149。

### 7.13 E2 语义充分集：引用闭包检索（2026-12-01）

- 40 条同 topic 引用闭包案例：claim 查询 set recall topic5 0.425 / hybrid 0.95 / 并集 0.975；entity 查询 0.40 / 0.65 / 0.775。
- hybrid seed recall 1.00，但 entity 查询 35% 只返回 seed、缺支撑证据；Topic5 单独漏 59%。
- 限制：`见 Fxxx` 不等于语义证据、required_condition 样本为 0、案例自动生成、非人审、语料子集。报告 `docs/E2_RETRIEVAL_BENCHMARK.md` §4.5；D-129。

### 7.14 E8 Memory Evolution：50 步 Registry/KSC 演进（2026-12-01）

- 50 步隔离演进：0 错误；facts 50/50；active 集合与全量重建 10/10；assertion_id 稳定 267/267；冲突 9/9；删除 5/5。
- 关键发现：index_digest 10/10 不等而 active 集合相等——增量 Registry 保留 retired 墓碑（63），全量重建 0；需 active digest 与墓碑压缩。
- 限制：合成语料，只测 Registry/KSC 不变量；未跑 Fact API/Reflex active/自动整合/CAS/崩溃恢复。报告 `docs/E8_MEMORY_EVOLUTION_BENCHMARK.md`；D-130。

### 7.15 E1 真实工作负载 Need Detection（2026-12-01）

- 32 个真实会话 / 8 workspace，60 个决策点（30 user、30 tool），`assistant_curated` 规则标签；生产 NeedDetector 重放，不检索不注入。
- 结果：10 正例、0 FP、0 FN，precision/recall 1.00；合成 100 点仍 100/100。
- 过程中修正过宽标签（成功读取≠need）并修复 2 个 R13 状态 JSON FP（`{"recorded":true}`）；修复在观察之后，不是盲测。
- 限制：10 个正例、2 个 tool 错误、本机开发负载、离线重放、非人审。报告 `docs/E1_REAL_WORKLOAD_BENCHMARK.md`；D-131。

### 7.16 E8 演进传播：Executor → Registry → KSC → Fact API（2026-12-01）

- 隔离 5-fact fixture，Executor 执行同 topic dedup、跨 topic dedup、同 subject supersede；重建 Registry + KSC 后 **8/8** 不变量通过。
- 修复（D-133）：新增 `memory_ops/ksc/markers.py` 把 `已取代/已合并` 标记解析为显式 SUPERSEDE hint，被标记断言投影为 `superseded`，canonical 目标保持 current；修 user-space 不一致（`--user-space` 贯穿 registry_sync/ksc.pipeline/project_registry）。
- 消费端：隔离 Fact API v2 同一快照 4 条 assertion 中仅 1 条 current，3 条 superseded，`status=current` 只返回 canonical，`superseded_by` 可跟随；证据 `docs/evidence/E8-KSC-MARKERS-FACTAPI-20261201.json`。
- 限制：合成 fixture、手工提案、不验证自动发现/LLM 裁决/CAS/Canary/崩溃恢复；`已合并`→SUPERSEDE 是消费端语义选择，不等于 Consolidator 质量已验证。报告 `docs/E8_EVOLUTION_PROPAGATION.md`；D-132/D-133。
### 7.17 E8 消费端：Reflex 运行时只注入 KSC canonical（2026-12-01）

- 隔离 Fact API v2 + Reflex `active`（mock LLM，两步会话 `session-015c29ec…`）：对「控制周期」只召回 1 条 current assertion（200 ms），step2 注入 seq=25、132 tokens；注入块不含旧 137 ms。
- Fact API 全量查询 4 条（1 current、3 superseded），旧断言的 `superseded_by` 指向 canonical；`status=current` 只返回 canonical。
- 对照：关闭 Fact API 的同 prompt 会话两步均 `abstain/no_candidates`，无注入无账本；本案例原生 Topic 路径对隔离命名空间 403，结论限于 Fact API 路径。
- 证据 `docs/evidence/E8-CONSUMER-REFLEX-20261201.json`（8/8 检查，SHA256 c34975aa…3251）；限制：5-fact 合成 fixture、mock LLM、非 Task Success。

### 7.18 工具失败后的阻塞需求同步兜底（2026-12-01）

- 真实工具失败回合 `session-f74af6a4-71e6-41e2-86d4-d39454207f21`：用户 need 已有 64 候选，同一回合由工具结果新建的 blocking recovery need 候选为 0；旧 `anyCandidates` 全局门跳过 bounded sync recall，异步在 turn end 被取消，`no_candidates` 弃权。
- 修复 `core/runtime/app.mjs`：只对自身无候选的 blocking need 执行同步兜底；新增 app 集成回归用例（48/48）。
- 修复后 `session-0c11b2cf-7bd1-4d67-8d3d-825a3d34c594` 的异步结果在决策前到达（181 facts、64 候选），`gap_not_covered` 弃权；同步分支未在真机触发。
- 证据 `docs/evidence/TOOL-SYNC-FALLBACK-20261201.json`（3,217 B，SHA256 0550f575…d09a）；D-142；标准 484 / 466 pass + 18 skipped，full live 484/484。
- 限制：同步分支只有集成测试；延迟后端 200/450/550 ms 仍为异步先到；mock LLM、固定工具命令。

### 7.19 理想冻结事实 vs 真实 KSC v2 后端（2026-12-01）

- 理想冻结事实 41/41；KSC 精确解析 37/41 可解析、35/37 注入命中；4 个 404（后端语料/Generation 不完整），2 个 `non_assertion_fact`（KSC 把决策事实分类为 hypothesis）。
- KSC 真实检索 top64：仅 1/41 正例期望事实进入候选，1 个正确注入，40 个后端检索漏召回，Reflex 选择漏召回 0；负例 0 误注入，但 52/59 弃权发生在后端空候选，不能算 Reflex 正确。
- 37 条精确断言全为 unknown/conditional，35 条按条件化参考注入；目的化资格矩阵 32/32；修复局部 fact `eligibilityStatus` 未投影（ineligible 曾被当 valid）。
- 证据 `eval/results/ksc-attribution-20261201.json`、`eval/results/purpose-eligibility-20261201.json`；报告 `docs/KSC_IDEAL_VS_REAL_ATTRIBUTION.md`；标准 485 / 467 pass + 18 skipped，full live 485/485。
- 限制：assistant_curated；KSC corpus partial；oracle 精确解析；词项检索；不是 Task Success，生产 factApi 未切换。

### 7.20 知识演进四类语义（2026-12-02）

- Validity Gate 区分知识失效 / 表达整合 / 证据升级 / 未决冲突：只有可验证 basis 的“不同值取代”判失效；`proposed`/`confirmed_not_committed`/`derived_supported` 只产生 `pending_evolution`（conditional + marker）；`conflict_status=suspected` 给 `unresolved_conflict`；同值重述/更强证据仍 valid 并标注。
- 真实快照 `_work/ksc-snapshot-1`：944 条关系（641 CONTRADICT + 303 COEXIST）全部 proposed、0 committed；gate 普查 valid 68 / conditional 11,914 / invalid 275；朴素“有关系或旧生命周期即丢弃”会丢弃 348 条，其中 73 条被误删。
- 受控矩阵 14/14；真实 KSC 检索 top64 复测：候选 23/41、正确注入 18/41、选择漏 5、后端漏召回 18、负例误注入 0/59，与 D-144 的 2026-12-01 逐项相同；理想 oracle 仍 1.00。
- 证据 `eval/results/evolution-semantics-20261202.json`、`ksc-search-evolution-20261202-{pos,neg}.json`；报告 `docs/KNOWLEDGE_EVOLUTION_SEMANTICS.md`；D-145；标准 498 / 480 pass + 18 skipped，full live 498/498。
- 限制：Memory Ops 关系裁决未独立验收；不覆盖跨语言改写；78 条 successor_unresolved 来自标记型取代且替代未解析；不是 Task Success，生产 factApi/Active/Tier2 未切换。

### 7.18 跨领域负控制（2026-12-03）

- 100 条 v2 记忆插件问题打到 sparklink-eval 与 6tisch-parallel-join 两个不相交语料，top5/top14 共 400 次真实 find+select：**0 注入**、全部以 gap_not_covered 弃权，无检索错误。
- 旧脚本使用数据集 `entities`（P036 仅 timeout）导致实体检查退化，6tisch top14 出现 1 条假注入；改用生产 `extractQuestionEntities` 后同一候选被 entity_mismatch 拒绝。
- 这只证明域外不注入，不证明召回或任务收益；v2 标签为 assistant_curated。证据 `eval/results/cross-corpus-{prod,6tisch-prod,prod-top14,6tisch-prod-top14}-20261203.json`；D-155。

### 7.19 E3 端到端绑定诊断（2026-12-03）

- item 候选池 78/78；corpus 候选池（跨案例近重复）严格 32/78、取值 43/78、决策 60/78，检索漏 0；18/18 应弃权控制被注入。
- 根因：同名属性不同取值/同值不同 ID 的跨文档近重复，选择器无取值冲突检测；KSC lifecycle 元数据只在 Fact API v2 路径。E3 的 78/78 不外推生产。证据 `eval/results/binding-end-to-end*.json`；D-156。

### 7.20 E6 held-out 送达（2026-12-03）

- 第 52 轮 held-out B 臂 8 个审计目录：70 条 admitted need，候选 OTR 0.30（最终可得 0.9286）；8 次注入全部按时（OTR 1.0，p50/p95 5/10 ms），缺失 0。
- 低候选 OTR 由每会话 `working_directory` 失败产生的 recovery/constraint need 造成；8 个答案事实均在下一次模型请求前落账。
- 限制：仅 B 臂、同一 8 条任务、真实 Ollama、非受控；注入 OTR 是候选已存在后的条件指标。证据 `eval/results/runtime-delivery-heldout-20261203.json`；D-157。

### 7.21 同名属性取值冲突的候选级标注（2026-12-03）

- `crossCandidateConflicts` 只比较问题询问属性的数值绑定；选中事实与其它已 grounding 候选冲突时，在注入块标注另一个取值，不否决、不改选择。
- E3 corpus 78 例中 33 例标注；`same_entity_diff_attribute` 8/8、`version_current_vs_old` 7/8、`current_vs_recommended` 6/6；严格正确仍 32/78，说明标注只提升透明度，不修复取值选择。
- item 池 78/78、E4 80/80、E5 40/40、v2 oracle 1.00 未回归。证据 `binding-end-to-end.json`（70,147 B，38aa3e4d…4e8e）；D-158。

### 7.22 E7 后端交叉：FactIndex 8/8 vs KSC v2-only 3/8（2026-12-03）

- 同一 8 条 held-out，B 臂只启用 Fact API v2（关 FactIndex）：3/8 成功、5/8 wrong，p50/p95 60,986/112,490 ms。
- H1–H3 的唯一注入事实来自评测自生成 topic `task-performance-e7.md`（列出期望值），H4–H8 无注入；3/8 是污染而非权威召回。
- 对照 FactIndex B 8/8、官方 C 1/8、D 0/8。结论：KSC v2 不是候选召回引擎，FactIndex 仍是工作路径。证据 `task-performance-heldout-factapi-v2-20261203.json`；D-159。

### 7.23 FactIndex + Fact API v2 组合臂：8/8，但 v2 全部迟到（2026-12-03）

- 组合臂首跑 7/8：H6 失败，因为单一时限的 `Promise.all` 在 Fact API 3 s 超时时把已完成的 FactIndex 结果一并丢弃。
- 修复逐源预算（fact-index 1500 ms、fact-api 500 ms）后 8/8，8 次注入、1,770 tokens，p50/p95 34,311/66,812 ms；注入均来自权威 `dsh-plugin-config.md`。
- 但 v2 搜索在 1946 上耗时 879–1,132 ms，8/8 任务 `recall_extra_late fact-api`，0 条 v2 断言进入候选。本结果证明“组合配置不拖累基路径”，不证明 v2 的召回增益；FactIndex 是实际工作路径。证据 `TASK-PERFORMANCE-HELDOUT-FACTINDEX-V2-20261203.json`；D-161。

### 7.24 渐进发布解耦可选源延迟（2026-12-03）

- 基路径（Topic ~100 ms、FactIndex ~200–300 ms）通过 `onPartial` 先发布，可选 Fact API 到达后再增量合并；16 次 partial 发布 97–308 ms，8/8 success、p50/p95 35,110/49,950 ms。
- 即使把 v2 客户端超时提到 10 s、可选预算 4 s，8/8 任务仍 `fact_api_failed`，0 次 query、0 条 asrt 候选；直接请求短查询 0.1–1.3 s、H6 长查询 5.1–6.3 s，属长查询检索成本接近 8 s 上限，不是选择算法。
- 结论：渐进发布解决“可选源拖慢基路径”，但 v2 在该隔离服务上的长查询耗时（5.1–6.3 s）仍使其超时；FactIndex 是实际召回路径。证据 `TASK-PERFORMANCE-PROGRESSIVE-20261203.json`；D-162。

### 7.25 Fact API v2 结果上限 10 后的 held-out（2026-12-03）

- 直接探测：`/v2/assertions` 同一长查询 limit=40 为 9,164 ms、10 为 1,958 ms、3 为 845 ms、1 为 526 ms；默认 40 条是 8 s 超时的直接原因之一。
- 修改 `retrieval.factApi.maxFacts` 40→10、`timeoutMs` 1200→8000；复跑 8 条 held-out **8/8 success**，8/8 `fact_api_query returned=10`、0 次失败，v2 partial 4.2–5.7 s。
- 限制：8 条注入全部是 base Topic 事实，0 条 `asrt-` 被选中；只证明 v2 在预算内可用，不证明召回增益。证据 `V2-LIMIT10-HELDOUT-20261203.json`；D-163。

### 7.26 E8 自动整合：3 轮收敛、条件保留（2026-12-03）

- Consolidator 自动发现 3 个重复，Executor 迭代执行：3 completed / 1 refused_stale / 5 noop；第 1 轮同文件第二个提案 stale，第 2 轮重新分析后完成，第 3 轮 no_progress。
- 事实不删除；条件事实 25°C 与 -20°C 保持独立；KSC 7 assertions、2 条 committed SUPERSEDE。12/12 检查。
- 限制：规则型 judge、2-topic 合成 fixture、isolated_eval 提交；不是生产整合质量或 Task Success。证据 `eval/results/memory-evolution-auto-20261203.json`；D-167。

### 7.27 用户显式撤销跨项目读取（2026-12-03）

- `taskRevokesProject` 识别前置/后置撤销语句，`resolveEffectiveScopes` 纳入 `frame.constraints`；真机对照扩展 openviking + sparklink-eval，撤销组只保留 openviking 并记录 `task_revoked`。
- 撤销组 blocking need 的召回只读基础 scope，两 need 均弃权、无账本；7/7 检查。
- 限制：单消息任务级撤销，不是宿主 ACL、中途权限变化或 Task Success；mock LLM。证据 `docs/evidence/SCOPE-REVOCATION-REAL-20261203.json`；D-169。

### 7.28 24h Worker 窗口与恢复（2026-12-03）

- 旧 worker run 连续 55.69h、18,789 cycles、509 事件、backlog 0/dead letters 0，超过 24h 要求；随后进程消失、status.json 陈旧，manager 检出 not running。
- 手工重启后恢复 342 个停机期间事件，约 9 分钟清零；863 事件全计数、dead letters 0、生产写入 0、HTTP 仅 GET，11/11 检查。
- 限制：退出原因未知、无自动 supervisor、新 run 只有几分钟，不是新的 24h 窗口。证据 `docs/evidence/WORKER-24H-RECOVERY-20261203.json`；D-170。

### 7.29 E3 corpus 标签歧义审计（2026-12-03）

- corpus 池严格 32/78 曾被当作选择失败。键级审计显示 19 条可解析单键事实中，8 条 `same_entity_diff_attribute` 的 owner+attribute 键在合并语料中有多个取值（timeout 100/207，max_concurrent 10/101/200），期望值只是 item 池任意保留的一个。
- 这 8 条全部选中同键不同值的兄弟事实并带冲突标注，0 条选中期望值；因此 **0/8 不是选择错误**，32/78 不能当作准确率。同批 8 条不同实体案例键单值，8/8 正确。
- E3 绑定指标仍以 item 池 78/78 为准；corpus 只观察冲突标注。证据 `eval/results/binding-corpus-ambiguity.json`（16,260 B，SHA256 `2d90a399…5bd2`）；D-171。

### 7.30 E8 自动纠正边界（2026-12-03）

- 隔离 fixture 的同条件数值冲突：Auditor 检出 1 条 STALE_FACT（confidence 0.72，提案 SUPERSEDE_FACT）；Corrector 只出 FLAG_CONFLICT（requires_human_confirmation=true, auto_supersede=false）。强制注入 `partial_expected=true` 后，conservation gate 仍以 `identity_ambiguous / affected_claim_unchanged` 拒绝。
- 判定：自动整合成立，**自动纠正对通用散文尚不可操作**；未写记忆。11/11 检查；证据 `docs/evidence/E8-CORRECTION-BOUNDARY-20261203.json`（3,177 B，SHA256 `baef3d75…a928`）；D-172。
- 限制：合成 fixture、DeterministicJudge、强制分类是评测注入、未执行提案；结构化原子事实可能通过，未测。
