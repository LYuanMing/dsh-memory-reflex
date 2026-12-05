# m31928 验证状态对照

生成时间：2026-12-01，更新 2026-12-03。目的：把 m31928 的六项要求映射到已提交的实现、真机证据与未完成项，避免用单一测试数量替代验证。

## 1. 不信任裸 current

- 实现：`core/select/validity.mjs` 区分 lifecycle、basis、证据等级、用途 eligibility；source-backed current 在当前状态问句中降为 conditional（`source_backed_current_only`），`ineligible` 硬拒，`conditional` 保留条件化标记。
- 真机：`session-048fcc4b…` 从隔离 KSC v2 取到 85 条 source-backed current 中的一条（F061，`max_concurrent=2`），注入块写“当前值仅有来源支持……作为条件化参考”，没有写成确定当前值；8/8 检查。
- 证据：`docs/evidence/SOURCE-BACKED-CURRENT-REAL-20261201.json`；D-137。
- 状态：**已真机验证（有限）**。仍不是确定性值；未验证所有 weak-evidence 类型。

## 2. 实际有效性门禁与后继解析

- 实现：`resolveFactApiSuccessors`、`resolveTopicSuccessors`、`usableSuccessor`、`revalidateGroups`、KSC `successorFor`；旧 Topic 900 只返回时可由 Fact API resolve→current 补回 300。
- 真机：P036 会话 `session-bd54c814…` 只注入 300（条件化标记、块内无 900）；`session-ccfc8841…` 上下文已有 300 时 `fully_known_context` 弃权、无 ledger；`session-3723d72d…` pre-step 刷新 relation/risk revision。
- 证据：`docs/evidence/P036-TOPIC-SUCCESSOR-REAL-20261201.json`、`PRE-STEP-REVISION-REFRESH-REAL-20261201.json`；D-135、D-136。
- 已注入历史纠正（新增）：`session-fc061bd0…` 旧 300 注入后后端纠正为 500；修复前因 nativeId 相同被误判已注入，修复 factUid/statement 身份后 turn5 注入 500，recover 补充 statement 后 turn8 判 already_injected、无重复；6/6 检查。证据 `docs/evidence/INJECTED-HISTORY-CORRECTION-REAL-20261201.json`；D-141。
- 状态：**部分验证**。后继链接、generation 边界、已注入历史纠正已有真机观测；risk 确认/撤销已有 D-150 真机样本；显式任务级撤销见 D-169；宿主 ACL 撤销与会话中途权限变化仍缺。

## 3. pre-step 版本复核

- 实现：`refreshBackendRevisions` 强制 health，比较 relation/risk revision 与 generation；缺失计数器降级为 conditional；generation 切换清旧 `fact-api` 候选；异步 onReady 按 `apiGeneration` 丢弃旧结果。
- 真机：`session-7ec84ef2…` step1 gen-027、step2 外部换到 gen-a310，`generationChanged:true`、`removedFacts:1`、候选清空、abstain/no_candidates、无注入。
- 后端限制：同 Topic 内容的 ksc3/ksc2 `relation_revision` 都是 1，但 risk_revision 0→1、generation 不同、committed 才有 successor link；说明不能只信 relation_revision。
- 证据：`docs/evidence/PRE-STEP-GENERATION-SWITCH-REAL-20261201.json`、`BACKEND-VERSION-GUARANTEE-20261201.json`；D-138、D-139、D-140。
- 状态：**部分验证**。真实 generation 切换与已注入历史纠正已验证；异步跨代际只有 fake 调度器集成测试；真实并发竞态仍缺；条件否定见 D-152、显式任务级撤销见 D-169；宿主 ACL/中途权限变化仍缺。

## 4. 认知算法独立开发

- E1 Need Detection：合成 100 点 100/100；真实 106 点（46 会话）原始 precision 1.00 / recall 0.9091，去重调整 105 点 1.00/1.00（assistant_curated）。
- E2 Fact Retrieval：topic5 recall 0.2927（真实生产语料）/0.439（冻结快照）；dense/hybrid@64 0.9756/1.00；绑定压力测试 hybrid recall@5 0.9833。
- E3 绑定：78/78；E4 上下文八态：80/80；E5 Memory Gain：40/40；E6 Runtime Delivery：shadow 40 needs candidate OTR 0.275/eventually 0.875；active 202 needs 0.426/0.852；E8 演进：50 步 0 错误、8/8 传播检查。
- 状态：**机制与合成集已验证**；标签为 assistant_curated，不是人审，也不是 Task Success。

## 5. 真实 DSH 任务

- E7 pilot：9 个配置问题，Ollama qwen3.5:4b-32k + 真实 OpenViking；A 0/6 严格可比成功，B Reflex 5/6，D 每次工具后检索 0/6，P 5/6；C 官方 Auto Recall 已补到 9 个任务，0/9（5 wrong、2 ambiguous、1 failure_grounding、1 timeout）。held-out 8 题：B 8/8、C 1/8、D 0/8、A 0/8、P 8/8。
- 工具触发自主回忆：真实 pwsh 失败后 `R3 recovery` need 聚焦 COM15，step2 active 注入 F006（seq=25，157 tokens）；无新用户消息。
- 工具失败后的调度：真实回合暴露 `anyCandidates` 全局门会跳过 blocking recovery need 的 bounded sync recall（`session-f74af6a4`，recovery 候选 0、弃权 `no_candidates`）；已修复并加 app 集成回归（48/48）。修复后真机 `session-0c11b2cf` 异步在决策前到达（64 候选），`gap_not_covered` 弃权；同步分支仍只有集成测试证据（D-142）。
- 状态：**pilot，不是统计结论**。单模型、非盲测、assistant 审计；C 样本过小；真实任务收益仍需更大独立集；同步兜底尚未有真机慢后端样本。

## 6. 报告交付

已有：`KSC_V2_CLIENT_INTEGRATION_REPORT.md`、`KNOWLEDGE_VALIDITY_GATE_REPORT.md`、`PRE_STEP_REVALIDATION_REPORT.md`、`CONTEXT_AWARENESS_EVALUATION.md`、`MEMORY_GAIN_EVALUATION.md`、`REAL_RUNTIME_RECALL_EVALUATION.md`、`BACKEND_CLIENT_ATTRIBUTION_MATRIX.md`，以及 E1–E8 基准报告、`E7_TASK_PERFORMANCE.md`、`TASK_SUCCESS_PILOT_REPORT.md`。

## 发布状态

`release-check` 当前 `{"ok":false,"blocked":["shadow-window"]}`（2026-12-04：coverage-quality 已 35/30 通过；gate20 20/20 `human_review` 通过，human-review 转 pass；shadow 0.01/14 天且当前指纹匹配）。生产 Active/Tier2/Admin Strict/Executor/Canary 保持关闭；14 天 Shadow 前不放行。独立 100 条盲审仍未完成（100 条 v2 仅有 LYM 对 ChatGPT 预填的逐条确认，`ai_prefill`、`independent=false`），且 GPT 对照对 R-042/R-058 有相反判断。

## 7. 理想 vs 真实知识后端归因（2026-12-01）

- 理想冻结事实 41/41；KSC 精确解析 37/41 可解析、35/37 注入命中；4 个 404 属后端语料/Generation 不完整，2 个 `non_assertion_fact` 属 KSC 断言分类错误。
- KSC 真实检索 top64 仅 1/41 正例命中，40 个后端检索漏召回、0 个 Reflex 选择漏召回；59 个负例 0 误注入，但 52 个空候选弃权不能算 Reflex 正确。
- 37 条精确断言全为 unknown/conditional；35 条按条件化参考注入，未当 current；目的化资格矩阵 32/32；修复局部 fact `eligibilityStatus` 投影缺陷。
- 结论：真实 KSC 路径当前主要受后端检索/语义投影限制；Reflex 独立缺陷已修复。生产 Fact API 仍未切换 v2，Active/Tier2 关闭。

## 8. 风险确认/撤销（2026-12-02 补齐）

- 已完成：真实隔离后端 + 真实 DSH active 的成对样本。确认阶段两条冲突断言都被 `risk_blocked` 丢弃并弃权、无注入；经真实 Executor SUPERSEDE 并以 `isolated_eval` 提交后，canonical `vlm.max_concurrent=4` 注入（155 tokens、seq 25、条件化），旧 `=2` 未注入。
- 12/12 检查；证据 `docs/evidence/RISK-REVOCATION-REAL-ACTIVE-20261202.json`；报告 `docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md` §11、`docs/evaluation-report.md` §2.60。
- 仍缺：权限/条件在运行时变化、生产语料产生 confirmed risk（当前 864 条 risks 全 suspected、blocking 0，因 95.6% owner=NULL）；不能把隔离样本当生产风险治理已验收。

## 9. 条件被当前任务否定（2026-12-02）

- 要求 ③ 的「条件变化」取得真实执行证据：事实带显式条件「启用 VLM」，用户当前任务说「我们当前没有启用 VLM」。
- 修复：parser 抽取 `条件：`；applicability 增加 `conditionRevoked`；runtime 传 `taskText`；groups 暴露 `condition_negated` 明细。
- 真机：`session-3669e8e9-e650-458f-baf3-2d8047e7c933` step 2 弃权 `not_applicable`、明细 `condition_negated`、无注入无账本；条件未解析的首跑实际注入 168 tokens，作为反证。
- 证据：`docs/evidence/CONDITION-REVOKED-REAL-ACTIVE-20261202.json`（10/10 检查）、`CONDITION-REVOKED-decisions.jsonl`；validity 报告 §12、evaluation §2.62、D-152。
- 仍缺：权限撤销、条件在会话中途变化（本轮只覆盖“当前任务否定”）；stub + mock，不是 Task Success。

## 10. 按 need 有效 scope 的 pre-step 复核（2026-12-03）

- 实现：`revalidateGroups` 优先 `need.effectiveScopeUris`；`onPreStep` 每步以 `currentTaskOnly:true` 重算 open need 的 effective scope，只认当前任务，旧 need 问题不再构成权限依据；变化写 `need_scope_changed`。
- 验证：validity 71/71；全量标准 527（509 pass + 18 skipped）、full live 527/527；8 项目 scope 矩阵 SHA256 不变。
- 状态：**单元/集成验证**。没有真实宿主权限撤销事件，不能宣称运行时权限变化已有真机证据。D-165；validity 报告 §13。

## 11. 24h Worker 连续性与恢复（2026-12-03）

- 旧 run（`run-20261129T111209Z`）实际运行 **55.69 小时**（18,789 cycles、509 events、backlog 0、last_error null），超过 24h 观察要求；但进程随后退出且没有 supervisor 自动重启。
- 恢复：按命令行核验后手工启动新 run；旧队列 342 条 backlog 在 261 秒内清零，事件 509→863，无重复/无丢失。
- 证据 `docs/evidence/WORKER-24H-RECOVERY-20261203.json`；D-170。限制：新 run 只有数分钟，不构成新的 24h 窗口；恢复是手工 start，不是自愈。

## 12. E3 corpus 标签歧义（2026-12-03）

- E3 corpus 池的严格 32/78 不是选择准确率：8 条 `same_entity_diff_attribute` 的 8 个 owner+attribute 键全部多值（如 `OpenViking|timeout` 100/207），问句无法区分期望值；8/8 选中同键不同值兄弟并带冲突标注，0/8 选中期望值。`same_name_diff_entity` 8/8 正确，`current_vs_recommended` 0/3 是真实模态问题。
- 判定：E3 绑定指标仍以 item 池 **78/78** 为准；corpus 32/78 只作冲突标注观察，不得当准确率。
- 证据 `eval/results/binding-corpus-ambiguity.json`（16,260 B，SHA256 `2d90a399…5bd2`）；D-171；绑定报告 §7.1。

## 13. E8 自动整合与自动纠正边界（2026-12-03）

- 自动整合：隔离 fixture 3 轮收敛，3 个 CROSS_TOPIC_DEDUP completed、1 refused_stale、5 noop；12/12 检查；D-167/D-168。
- 自动纠正：Auditor 对同条件数值冲突检出 STALE_FACT（0.72，提案 SUPERSEDE_FACT），Corrector 只出 FLAG_CONFLICT（requires_human_confirmation=true）；强制分类后 conservation gate 以 `identity_ambiguous / affected_claim_unchanged` 拒绝，未写记忆。11/11 检查。
- 判定：自动整合 isolated-validated；**自动纠正对通用散文尚不可操作**，阻塞在 claim identity/classification，不是 Reflex 选择。证据 `docs/evidence/E8-CORRECTION-BOUNDARY-20261203.json`（3,177 B，SHA256 `baef3d75…a928`）；D-172。
- 仍缺：生产提案人审、Canary、结构化原子事实下的纠正通过样本。
