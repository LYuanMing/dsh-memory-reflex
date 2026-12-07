# J0/J1 联合交付报告

生成时间：2026-12-07T10:30:00Z

## 结论

- J0：**通过（有明确限制）**。隔离 OpenViking 1967（strict pre-write guard）、确定性 embedding 1949、记录响应重放 1968 均可用；用户 joint、独立 storage、独立凭证。生产 1934/1939 未连接，生产写入 0，未重启用户 DSH。
- J1：**部分通过**。真实 054c/070c 生命周期已走到 Topic → Registry → Fact API → Reflex。原生写入门审计发现原 MemoryUpdater.apply_operations 未接守恒 guard；把 shipped guard 接入隔离副本后，两笔真实 Commit 在写入前均被拒绝（identity reuse F006/F029、F020/F024），证明原路径的 native_safety_integration_failed，修复后不再静默覆盖。CAS 冲突、stale snapshot、多 Topic 部分失败、幂等、回滚冲突、Publication 失败/恢复均在隔离受控 fixture 上通过。
- Reflex：054 max_tokens 已从历史 F021 改为注入当前 F037（16384）；070 的 combined/status 查询仍 32 候选、0 注入（gap_not_covered）。
- Worker：对 6 个真实隔离事件完成 scan → 唯一 event id → 队列 → lease → 处理，status ok，writes 0，llm_calls 0；两笔 topic 事件均 done_no_actions，没有可执行 Proposal，因此 **Worker 驱动的 proposal 权限/checkpoint/统一 publication 仍未跑通**。
- J2：**未执行**。J3：**未授权**。本轮新增真实模型调用 **0**。

## 写入安全（P0）

- 原路径：D:/OpenVikingData/_work/p510-cas/src/openviking/session/memory/memory_updater.py 的 apply_operations 直接逐 op 调 _apply_upsert，只在 viking_fs.write_file(expected_revision=...) 做 revision CAS；没有语义 Authority Gate 或守恒门。memory_diff.json 只有 before/after。
- 离线复算：用精确 base + recorded patch 构造 054/070 的 ResolvedOperation，调用 shipped native_update_guard.check_operation：两笔均 allowed=false / reject_destructive / removed=0 / identity_reuse=2（054 F006/F029；070 F020/F024）。但未打补丁的 054c/070c 实际写入成功，故 native_safety_integration_failed 成立。
- 隔离修复：新增 prewrite_guard.py，在 memory_updater.py 的 applicable_upserts 循环前做 strict/observe gate；strict 拒绝的 op 不进入 CAS。1967 以 strict+audit 重启后重放：
  - 054：session joint-audit-054-1796635556，task 7931b45a…，failed，error prewrite_guard:reject_destructive；old 37 / candidate 45；写前写后 Topic SHA 相同，BASE_EQUAL=true。
  - 070：session joint-audit-070-1796635721，task f9e2808e…，failed，同样 error；old 24 / candidate 32；写前写后 SHA 相同，BASE_EQUAL=true。
- 证据：evidence/prewrite_guard_audit.jsonl（16,484 B，sha256 3e04d798…82d）、audit_054_run.json、audit_070_run.json。补丁见 patches/memory_ops/prewrite_guard.py 与 memory_updater.py；**未部署生产**。

## CAS / 幂等 / 补偿 / Publication（P0）

受控隔离 fixture 使用真实 Executor/ProposalValidator/RollbackManager，证据 evidence/cas_af_result.json（sha256 6a05dded…019）：

| 场景 | 结果 |
|---|---|
| A 模型读后、执行前并发改 | refused_stale，并发值 157 ms 保留，未写入标记 |
| B 校验后、条件写前并发改 | refused_conflict，revision 1→2，并发值 177 ms 保留，未写入 |
| C 多 Topic 批次，第二个 stale | 第一个 completed，第二个 refused_stale；第一 Topic 已标记，第二 Topic 保留。execute_many 没有跨 Topic 事务，未宣称 all-or-nothing |
| D 事务后并发新写再回滚 | rollback_conflict，新值 199 ms 保留 |
| E 同 proposal 重试 | completed → idempotent_existing，仅 1 次写；不同目标的不同 proposal 正常 completed，未误合并 |

限制：FileBackend 本身无 server CAS；B 使用带整数 revision 的条件后端 fixture，不是生产 API 的真实并发。

Publication 失败/恢复（evidence/publication_fg_result.json，sha256 c411ad80…877）：gen-a → gen-b 成功；缺 facts.json 的 source 触发 PublicationError，CURRENT 保持 gen-b，resolve_current 仍返回完整 gen-b；恢复发布 gen-c 成功，previous=gen-b。未跑“活消费者持旧 generation”的场景；freshness 只由 CURRENT 指针定义。

## 054 / 070 生命周期

- 054c：task 6d444930…，Topic 37→45 facts，新增 F037–F044；before 1610d650…，after ed2145f3…。
- 070c：task cf62d481…，Topic 24→32 facts，新增 F025–F032；before 36409672…，after 0fbc5b53…。
- 两次均为单 Topic 更新、removed=0；但“removed=0”不能证明守恒，真实证明是上面的 pre-write guard 拒绝。
- Registry：generation joint-j0-v5，77 facts / 2 topics；Fact API F037=fact-7bcd732…（16384 tokens）、F001a=fact-482ce7b…。
- F006/F029 已标 superseded，但 superseded_by 为空，文本仅有“见 Fxxx”；治理契约未确认前保持 status-only + review，不机械补关系。
- 070 的 M 引用仍在 statement 文本，未全部提升为结构化 evidence_refs；保持 unresolved/historical_unverified，不伪造。

## Reflex 认知路径（P2）

- 修复：新增 core/facts/values.mjs 的 valueRoles/currentValues，semantics.mjs 的 currentUse，groups.mjs 排序加入 currentUse，conflict.mjs 只对当前值做冲突、跳过历史/变化记录、owner 不交叠不冲突，grounding.mjs 优先用 currentValuesFor。
- 测试：759 total / 741 pass / 18 skip / 0 fail（新增 4 条回归）。
- 054 查询“OpenViking 当前 VLM 的 max_tokens 是多少？”：第二步 1 条注入，选中 F037（current, 16384），不再选 F021，不再产生 F021-vs-F037 假冲突。见 evidence/reflex_054f_result.json（sha256 7ebf506a…df7）。
- 070 combined（“p_run 的 --scenario 如何计算 slotframes，run_meta.json 会写什么？”）：32 候选，top 为 Fbc69ce3029/F95049f0579/Ff5d178d748，但 gap=0/relatedGap=0，abstain gap_not_covered。070 status 同样 abstain。见 evidence/reflex_070c_result.json 与 reflex_070c_decisions.jsonl。
- 限制：api_base 这类 URL/字符串仍无法 grounding；070 多命题组合覆盖仍未实现。没有为 F021/F037 或 G08/G09 加专用规则。

## 身份与证据

- F001a/F001b 同一 fixture：Parser、Registry、Fact API、Reflex 当前 parser 均为 F001/F001a/F001b/F002 四个独立 ID；旧 Reflex 缓存是脏数据，已用当前 parser 重算并替换，cross_component_consistent=true，production writes 0。见 evidence 与 _work/m31535/f001a_reflex_result.current.json（sha256 4fc69a6f…9d6）。
- archive_187：14 条映射、46/46 映射级检查，但仍是 candidate_only_not_authoritative，未接 Reflex，未写生产别名。
- 054/070 的原始响应、适配后响应、原始 base、readback、实际 operations 均保留并分别标注哈希；本轮未覆盖原始证据。

## Worker

- scan：archives=9（3 个 failed audit archive 无 memory_diff，incomplete=3），terminal=6，duplicates=6，enqueued=0，pending=6。
- 6 个真实事件终态：054 empty_diff_observed；054b no_topic_changes；054c done_no_actions；070 empty_diff_observed；070b empty_diff_observed；070c done_no_actions。
- run-20261207T100238Z-13960-202a50：processed 6，writes 0，llm_calls 0，pending 0，dead 0。见 evidence/worker_run_20261207.json（sha256 052a96c6…6f4）。
- 054c 281 条/070c 244 条 consolidation decisions 未产生可执行 proposal；correction 全为 CONSERVATION_NOT_CONSERVED。故 proposal 权限/checkpoint/统一 publication/Fact API reload 未由 Worker 驱动跑通，**不把 NOOP 说成完整维护发布**。

## 隔离环境

1967（OpenViking 0.5.3，strict guard）、1968（recorded replay）、1949（deterministic embedding）均只服务 joint 隔离 storage；production 1934/1939 未连接。Worker state 在 _work/joint-j0/worker-state，CAS/publication fixture 在 _work/joint-j1/{cas,publication}。

## 阻塞与下一步

1. Worker 真实写入路径：需要构造一个能通过 ProposalValidator 的受控隔离事件，跑 enqueue → proposal → checkpoint → 统一 publication → Fact API reload → Reflex；当前真实事件无可执行 proposal。
2. 070 多命题组合覆盖与字符串/URL grounding 仍是产品缺口；不要加项目关键词或专用规则。
3. J2 冻结语料/四臂任务未开始；需要单独授权与真实冻结索引。
4. 独立复核未完成；作者自测、确定性脚本、外部 LLM、人工审查分开记录。
5. Pre-write guard 仅存在隔离副本，生产未部署；生产仍只读。

## 交付

- 8 份状态 JSON：RUNTIME_MANIFEST、ISOLATED_ENVIRONMENT、KNOWLEDGE_LIFECYCLE_E2E、IDENTITY_AND_EVIDENCE_REGRESSION、WRITE_PUBLICATION_SAFETY、COGNITIVE_PATH_REGRESSION、TASK_PILOT_READY、READINESS。
- JOINT_DELIVERY_SHA256.json 列出全部文件与聚合哈希；JOINT_J1_EVIDENCE.zip 为可审查包（状态、evidence、patches、报告）。
- Memory Ops 源码修改见 patches/memory_ops/；Reflex 修改见 patches/reflex/。
