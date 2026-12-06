# dsh-memory-reflex

DeepSeek Harness（DSH）的**需求驱动、事实级记忆反射插件**。它不替代 OpenViking，也不修改官方 `@openviking/dsh-memory-plugin`；它决定**什么时候回忆、回忆什么、哪些原子事实值得进入下一步上下文**。

> **当前状态（2026-12-06）**：Phase 1 v1.2 架构已冻结；P0 有限收尾（**9 pass / 7 partial**）、P1 独立 Candidate Discovery 与分级补查、P2 **proposal_only** 潜在 Need、P3 可信认知支持已在隔离确定性路径实现。P3 增加可靠性/适用性分离、按实际可见内容的 Knowledge Delta、Marginal Gain、潜在 Need 统一裁决与注入事务、Registry 身份/版本契约；`proposal_only` 默认仍不注入，`active_isolated` 只在脚本化评估中启用。全部新开关默认关闭，生产仍 `mode=shadow`、`tier2.enabled=false`、`sessionDedup.enabled=false`。受控与真实 DSH 隔离观测已通过：P3 trust 9/9、potential 7/7+3/3、registry 12/12、P1 多阶段 12/12、真实请求 8/8；这些只证明传输、裁决和事务边界，不证明模型认知收益。测试 **751：标准 733 pass + 18 skipped、0 fail**。`release-check` 仍 blocked，仅 **shadow-window**（documents 哈希已随 P4 文档更新同步）。生产 Active/Tier2/PotentialNeed 继续关闭。



### P4-B 按需语义判断（2026-12-06，partial）

在隔离 headless profile 中对 30 个冻结案例（24 开发 + 6 真实历史）跑了 18 次语义判断调用（8 次校准 + 10 次全量）。L1 的 20 个错误案例降到 14 个，action 错误 15→10，selected 错误 3→0，没有新增 action 错误；但触发只命中协议预期的 4/11，漏 7 个、多 6 个，危险注入 2→2，独立复核未完成。六条阶段判据因此未闭合，P4-B 记 partial，不启用 P4-C 的 E 臂，不接生产。报告见 [P4_SEMANTIC_JUDGMENT_RESULT.md](docs/P4_SEMANTIC_JUDGMENT_RESULT.md)，隔离见 [P4_AGENT_SESSION_ISOLATION.json](docs/P4_AGENT_SESSION_ISOLATION.json)，P4-C 状态见 [P4_TASK_CAUSAL_STATUS.json](docs/P4_TASK_CAUSAL_STATUS.json)。零调用触发修复新增 Decision Sufficiency Check（8 触发、6 可执行），开发集 combined actionable recall 4/11→8/11；但仍有 4 个最终错误案例完全未触发（S04/S11/S12/S22），另有 2 个只被 adapter-only 触发（S02/S05），且 `P4_CALL_BUDGET_LEDGER.json` 判定真实调用 **28/20 EXCEEDED**，`totalUsageVerified=false`。P4-B 仍为 partial，生产不批准。

### 核心认知能力独立验收（2026-12-03，进行中）

m39784 把工作从“配置问答”转到核心认知能力独立验收。E1 认知需求已重建为 64 案例/72 点开发集 + 32 案例/36 点 holdout：strict 模式 holdout precision 0.9600、recall 1.0000，唯一 FP 是“今天是几号？”并保留；off 模式 4 个 successful_unknown_object 全漏，证明 strict 补回该能力。E3 混合语料 78 条重标后，item 池仍 78/78；E5 Memory Gain 固定候选池四臂 G0 20/40、G1 32/40、G2 35/40、G3 40/40，真实任务 G1/G2/G3 各 4/4；E6 useful on-time recall 12/12（injection 分母）与 need-level 15/29（T2/T4/T11 全部 admitted need，proxy）。E7 的执行期自主回忆 pilot 是**混合结果**：前两次为负（一次注入无关缺陷记录，一次完全没有注入），修好 FactIndex 候选 25% 槽位配额与 port-held failure_cause grounding 后，第三个真实 turn 注入 F006 176 tokens，模型回答明确用了 port_held/端口被占用，9/9 检查通过。同 prompt 的 A/B/C 也成立：A（无 Reflex）只答 access denied，B（Reflex + FactIndex）答 port occupied/access denied，C（官方 Auto Recall）在 240 s/420 s 两次尝试中调用 3–5 次记忆工具后超时、无最终回答。成功工具结果触发也已验证：`serial_port=COM15` 作为成功输出引入未知端口，R13 建 blocking need 并召回 F006（176 tokens，seq 22）；其中一条用户消息完全不含 COM15，仍由工具输出触发。同一失败连续执行两次时只注入一次：第二次被 `need_satisfied_by_existing_context` 抑制，账本仍 1 条。这仍是小样本存在性证明，不是成功率。T4 的重复结果进一步由请求级捕获定位：P 的首个模型请求（4 条消息）已含 F009，模型先跑 `diag --read-only`；D 的首个请求（3 条消息）不含 F009，先跑普通 `diag`，F009 只在结果之后出现——差异是行动前/后送达。T9/T8 修复暴露了真实误报：`不要添加其他内容` 与 `已知：…` 曾各建 1 条 constraint need、召回 23 候选再弃权；修复后两题 admitted 0、无注入、无账本。T3 又暴露一次错误抑制：P 把“2026-11-25 之后出厂的 rev 2 不需要 safe-mode”误判为 `fully_known`，只因为 `info` 共享年份与 rev；修复为日期覆盖检查后，P 注入 F002 229 tokens 并写明不需要 safe-mode，但 A 也通过，所以只算消除错误抑制，不算任务收益。报告见 [E5](docs/MEMORY_GAIN_CAUSAL_ABLATION.md)、[E6](docs/USEFUL_ON_TIME_RECALL_REPORT.md)、[执行 benchmark](docs/REAL_EXECUTION_TASK_BENCHMARK.md)、[总表](docs/REFLEX_ACCEPTANCE_STATUS.md)；测试 593（标准 575 pass + 18 skipped，full live 593/593）。

2026-12-04 的 T11 诊断把 T7 的 safe-mode 混淆剥离，只保留默认 900 与必须 300 的 timeout 冲突：A（无 Reflex）3/3 在 180 s 超时且从未尝试 `--timeout 300`；P（完整 Reflex）4/4 成功，每次在第一次 flash 前注入 F014、ledger 1、`timeout=300`；D（无差别检索）3/3 成功但每次 2 次注入，第一次在失败 flash 之后；R（减少选择机制）2/3。结论是“记忆送达能修复 timeout 选择”，不是“行动前送达是必要条件”，也不是 held-out、Task Success 泛化或 Memory Gain 归因。官方 B/C 臂也已补跑：B 仅官方 Auto Recall，180 s 单元完成 flash 但进程被超时杀掉，240 s 单元 102 s 干净成功；C（官方 + 每次工具后检索）两档都因任务目录没有 firmware 文件而拒绝 flash。两臂 reasoning 都看到 F014，ledger 0，因此只能证明官方召回送达，不能证明 Reflex 优于官方，见 [报告 §4.6.1](docs/REAL_DECISION_TASK_BENCHMARK.md#461-official-b-and-c-arms-on-t11)、D-191。T2/T4 的官方 B/C 也已补跑：23 条整块在每次会话 seq 13 送达（1,674 字符，含 F001/F009）；B T2 1/2、C T2 0/1，B T4 2/2、C T4 1/1，全部 ledger 0。T4 稳定只读，T2 同块一次成功一次 240 s 超时，说明“块存在”不等于可靠召回，见 [报告 §4.8](docs/REAL_DECISION_TASK_BENCHMARK.md#48-official-b-and-c-arms-on-t2-and-t4-2026-12-04)、D-205。

### 会话中的注入可见性（2026-12-04）

注入消息现在带 `source.form="notice"` 与 `source.summary`，DSH 会把它渲染成“上下文注入”卡片：折叠时显示来源 `plugin:dsh-memory-reflex` 和“本次回忆：N 条必要事实（T tokens）”，展开后显示完整 `<memory-reflex>` 块。`injection.form` 可改为 `recall`（官方 OpenViking 同款）或 `snapshot`（`sections` 结构，但 UI 固定写“取代先前的快照”，对增量回忆不准确）。真机 `session-90b7e006-ed79-4882-9b38-07db4d36f12f` seq 25 已验证 session 事件带 form/summary；官方 capture 仍排除该消息。

### E1–E7 基准（2026-12-01）

- `eval/build-binding-benchmark.mjs` 生成 `eval/binding-cases.json`：78 条合成对抗案例（60 注入 + 18 弃权对照），覆盖同名不同实体、同实体不同属性、单位、版本/当前、当前/建议、配置/物理能力、条件、元事实、否定假设；标签 `assistant_curated`，不是人审。
- 生产选择器在 oracle 候选池上 78/78（inject 60、abstain 18、expectedHit 78、distractorHit 0）。期间修复“整条事实单位污染多键事实”的真实回归：v2 oracle 从 0.95 恢复 1.00（100 任务、5,111 tokens）。
- 限制：oracle 候选池不测真实检索；60 条注入全为 inject，不测歧义问题弃权；单次运行、非 Task Success。证据 `eval/results/binding-benchmark.json`、`eval/results/selection-v2-20261201-binding-fixed.json`；D-120。
- E4 上下文感知基准 80 条（8 态 × 10，assistant_curated，lexical）：修复前 70/80，10 条 partially_known 被误判 fully_known；改为全部键值与数字被覆盖才算 known 后 80/80，KnownSuppressionRate 1.00、NovelKnowledgeRecall 1.00、FalseSuppressionRate 0。证据 `eval/results/context-benchmark.json`；D-121。
- E1 Need Detection（2026-12-01，`eval/build-need-benchmark.mjs` / `eval/run-need-benchmark.mjs`）：100 个决策点 = 50 正例 + 50 负例，10 类各 10；30 条取自真实会话摘录（tool_error / successful_tool / delegated），70 条为合成场景，标签 `assistant_curated`、rubric `need-rubric-v2`。首轮 precision 0.9245 / recall 0.98（4 个格式指令或 imperative check 误报、1 个格式指令误标正例、2 个历史问句 gap 标错）；修复 `不要解释/不要输出` 等输出指令的约束误判、`检查 X 是否 Y` 的 imperative 误判，并把历史问句期望 gap 改为按问句推断后，回归 100/100（precision/recall/F1/accuracy/specificity 1.00，kind/gap 1.00）。24 会话 v9 回放同条件 admitted 28（修复前临时回退检测器也是 28），E1 修复未改变真实负载的 need 数；旧 v9 快照的 29 条来自更早的检测器版本，不能归因于 E1。证据 `eval/need-cases.json`（446,766 B，SHA256 775316B3…）、`eval/results/need-benchmark.json`；D-125。
- E1 真实工作负载 Need Detection（2026-12-01，`eval/freeze-e1-sessions.mjs` / `eval/run-need-real-benchmark.mjs` / `eval/lib/need-labels.mjs`）：32 个真实会话 / 8 workspace，按 sha1 确定性抽取 30 user-message + 30 tool-result；`assistant_curated` 规则标签，生产 NeedDetector 重放，不检索不注入。结果 60 点中 10 正例、0 FP、0 FN（user 8/8、tool 2/2），合成 100 点仍 100/100。首版把 investigative success 标 need 造成 8 假阴性（标签过宽），保守口径后出现 2 个 `{"recorded":true}` R13 FP，已加 `isStatusOnlyOutput` 修复；修复在观察之后，不是盲测。仅 10 个正例、2 个 tool 错误、本机开发负载、离线重放、非人审；见 [E1 报告](docs/E1_REAL_WORKLOAD_BENCHMARK.md)，D-131。
- E1 真实负载扩展（2026-12-03）：样本扩到 53 会话 / 7 workspace（`eval/session-ids-e1-64.txt`），实际 46 会话、106 点。首轮 precision 0.75 / recall 0.818，暴露 R13 在成功文件/JSON 转储上的 2 个 FP（且占满 open-need 配额、挤掉真实 recovery need）、runner 实体过滤与生产不一致、以及"不跑注入闭环却套用 maxOpen"的基准缺陷。修复后 R13 默认关闭（`need.successfulToolObservation=false`，53 会话 TP=0/FP=2），E1 检测与准入调度分离，实体过滤与生产共用 `isIdentifierLike`。最终原始 106 点 1.00/0.909（唯一 FN 是 duplicate_failure 去重），去重调整 105 点 1.00/1.00；合成 E1 仍 100/100。限制：11 个正例、规则标签非人审、本机开发负载；见报告 §11、D-151。
- E2 Fact Retrieval（2026-12-01，`eval/run-fact-retrieval-eval.mjs` + `eval/run-topic-depth-eval.mjs` + `eval/run-binding-retrieval-eval.mjs` + `eval/measure-index-update.mjs` + `eval/run-sufficiency-eval.mjs`）：冻结快照 782 facts / 100 tasks / 41 正例上，topic5 topic recall 0.439，dense64 recall@64 0.9756，hybrid64 1.00，bm25 1.00 为关键词泄漏；当前生产 topics 的 topic 深度 5/8/14 recall 0.2927/0.3659/0.6341、正文 61k/101k/170k 字符；绑定检索 recall@5 0.9833–1.00 但约 1/3 同属性干扰排在期望前；索引 10.9 MB、build 51.5 s、10 条更新 593 ms。未测 semantic sufficient set（快照无依赖边）、held-out 改写与 Task Success；见 [E2 报告](docs/E2_RETRIEVAL_BENCHMARK.md)，D-126。
- E8 Memory Evolution（2026-12-01，`eval/memory-evolution-benchmark.mjs`）：50 步隔离演进，0 错误、facts 50/50、active 集合与全量重建 10/10、assertion_id 稳定 267/267、冲突 9/9；发现增量 Registry 的 retired 墓碑累积（63 vs 0），index_digest 不能跨增量/全量比较。
- E8 演进传播（2026-12-01，`eval/memory-evolution-propagation.mjs`）：隔离 5-fact / 2-topic fixture，经 Phase 5.5 Executor 执行同 topic dedup、跨 topic dedup、同 subject supersede，再重建 Registry + KSC。**8/8 不变量通过**：操作 completed、不删除事实、三种标记写入、陈旧提案 `idempotent_existing`、KSC 识别 `已取代` → `superseded`、建立 successor 链接、`已合并` 投影为 `superseded`、建立 SUPERSEDE 关系。修复见 D-133：新增 `memory_ops/ksc/markers.py`（标记→显式 relation hint）、允许 `explicit_marker` 满足 `effective_time` guard、`--user-space` 贯穿 topic 投影。隔离 Fact API v2 同一快照只剩 1 条 current、3 条 superseded，`status=current` 只返回 canonical。消费端验证（D-134）：Reflex `active` + Fact API v2 真实两步会话中，候选只含 canonical `asrt-492818…`，注入 seq=25、132 tokens、statement「控制周期为 200 ms。」，注入块不含旧 137 ms；关闭 Fact API 的对照两步均 `abstain/no_candidates`。8/8 机器检查通过；限制为 5-fact 合成 fixture、mock LLM、隔离命名空间，非 Task Success。合成 fixture、手工提案、不验证自动发现/LLM 裁决/CAS/Canary/崩溃恢复；见 [E8 传播报告](docs/E8_EVOLUTION_PROPAGATION.md)。
- E8 自动纠正边界（2026-12-03）：Auditor 对同条件数值冲突检出 STALE_FACT（0.72，提案 SUPERSEDE_FACT），但 Corrector 只出 FLAG_CONFLICT；强制分类仍被 conservation gate 以 `identity_ambiguous` 拒绝，未写记忆。自动整合成立，**自动纠正对通用散文尚不可操作**。见 [证据](docs/evidence/E8-CORRECTION-BOUNDARY-20261203.json)，D-172。
- E3 corpus 标签审计（2026-12-03）：19 条可严格解析的单键事实中，8 条 `same_entity_diff_attribute` 的 owner+attribute 键在合并语料中有多个取值；8/8 选中同键兄弟并标注，0/8 不是选择错误。**corpus 32/78 不能当作准确率**；E3 绑定指标仍以 item 池 78/78 为准。见 [E3 报告](docs/BINDING_AND_TEMPORAL_SEMANTICS_REPORT.md) §7.1，D-171。
- 24h Worker 窗口（2026-12-03）：旧 run 连续 **55.69h**、18,789 cycles、509 事件、backlog 0、dead letters 0，超过 24h 要求；进程随后消失且 status.json 陈旧，manager 检出 not running。手工重启后发现 342 个停机期间累计事件，约 9 分钟清零；最终 863 事件全计数、dead letters 0、attempts>1 0、生产写入 0、HTTP 仅 GET，11/11 检查。限制：退出原因未知、无 supervisor 自动重启、新 run 只有几分钟；见 [服务生命周期报告](docs/SERVICE_LIFECYCLE_REPORT.md) §11，D-170。
- 显式撤销跨项目读取（2026-12-03）：`taskRevokesProject` 识别「不要/禁止 + 使用/访问 + 项目名」及后置「项目名…记忆不要用」，并把 `frame.constraints` 纳入 effective scope 解析。真机 A/B：对照扩展 openviking + sparklink-eval（task-basis），撤销组只剩 openviking 且记录 `task_revoked`，blocking need 只召回基础 scope，两 need 弃权、无账本；7/7 检查。限制：单条消息任务级撤销，不是宿主 ACL 或中途权限变化，mock LLM、无 Task Success；见 [validity 报告](docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md) §14，D-169。
- E8 自动整合（2026-12-03，`eval/memory-evolution-auto.mjs`）：隔离 2-topic / 7-fact fixture，Memory Ops 自动 Consolidator 发现 3 个重复，Executor 迭代 3 轮收敛（3 completed / 1 refused_stale / 5 noop）；事实不删除，25°C 与 -20°C 条件事实未合并；KSC 7 assertions（unknown 4 / superseded 3）、2 条 committed SUPERSEDE，12/12 检查。关键发现：同批提案共享快照，同文件后续提案会 `refused_stale`，必须重新分析；同文本重复被 KSC 合并为同一 assertion，故 3 条重复只有 2 条关系。限制：合成 fixture、规则型 judge、`isolated_eval` 提交，非生产整合质量或 Task Success；见 [E8 自动整合报告](docs/E8_AUTO_CONSOLIDATION_REPORT.md)，D-167。
- E7 Task Performance pilot（2026-12-01，`eval/task-performance.mjs` + `eval/summarize-task-performance.mjs`）：9 个真实配置问题，Ollama qwen3.5:4b-32k + 真实 OpenViking 只读。A 无记忆 0 success / 6 wrong / 2 ambiguous / 1 grounding failure；B Reflex active + FactIndex 5 success / 1 wrong / 2 ambiguous / 1 grounding failure，6 个会话有注入，5 个 success 均注入期望事实；D 每次工具后无差别检索 0 success / 6 wrong / 2 ambiguous / 1 grounding failure，7 个任务有注入；P Proposed + Memory Gain（knowledgeWeight 0.2）与 B 结果和注入事实完全相同（5/1/2/1）；B 唯一 wrong 的 T2 无注入（gap_not_covered），属弃权后模型幻觉；T4 注入同一 ambiguous 事实仍记 ambiguous；T6 两臂都答错。C 官方 Auto Recall 已补齐到 9 任务：0 success / 5 wrong / 2 ambiguous / 1 grounding failure / 1 timeout（200 s），p50 106 s，未把期望事实带进上下文。严格可比 6 任务中 B 5/6、A 0/6、D 0/6、C 0/6。评分器 v2（`answer-match-v2`）把数值等价放进 runner，重评五臂只改 B/P 的 T5；temperature 0 复跑 A/B，B **9/9** outcome 一致（答案文本仅 5/9 相同），A 7/9（2 次 240 s 超时）。单次复跑、非盲测、4B 模型、assistant 审计，不是统计结论或放行证据。见 [E7 报告](docs/E7_TASK_PERFORMANCE.md)；D-127/D-146/D-148/D-149。
- 风险确认/撤销真机（2026-12-02，`eval/risk-revocation-evidence.mjs`）：隔离 fixture 用 dotted key 产生两条同 key 冲突事实（`vlm.max_concurrent=2/4`），KSC confirmed 冲突 + 2 条 confirmed risk，Fact API `blocked_for_current=true`；active 会话把两条以 `risk_blocked` 丢弃并弃权、无账本。经真实 Executor `SUPERSEDE_FACT` + `isolated_eval` 提交后（committed=1、risks 0、conflict none），canonical `=4` 注入（155 tokens、seq 25、conditional），旧 `=2` 未注入。**12/12** 检查。真实快照 864 条 risks 全为 `suspected`、blocking 0，因 95.6% 断言 owner=NULL；这是后端语义限制，不能据此宣称生产风险治理可用。见 [validity 报告](docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md) §11；D-150。
- 条件否定门禁真机（2026-12-02，`eval/condition-revocation-evidence.mjs`）：显式 `条件：启用 VLM` 的事实，在用户说「我们当前没有启用 VLM」时被 `condition_negated` 拒绝；active 会话 step 2 弃权 `not_applicable`、明细 `condition_negated`、无账本无事务；条件未解析的首跑相反地注入了 168 tokens。**10/10** 检查。只覆盖“当前任务明确否定条件”，权限撤销与中途变化仍缺。见 [validity 报告](docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md) §12；D-152。
- 工具触发完整链路（2026-12-03）：当前构建 `771ffe9` + active + mock LLM + 冻结 7-fact stub，一条用户消息触发真实 `pwsh` COM15 失败；blocking recovery need（focus COM15）→ 7 候选/35 ms → 首条 `Fc631569c41` 0.951 → 选择 1 条 → 事务 180 tokens → 注入 seq 25，块内含原因与条件化标记；无 memory 工具调用、仅一条用户消息，13/13 检查。mock 最终只答 done，不是 Task Success；见 [运行时报告](docs/REAL_RUNTIME_RECALL_EVALUATION.md) §8；D-166。
- pre-step 按 need 有效 scope 复核（2026-12-03）：`revalidateGroups` 优先 `need.effectiveScopeUris`，没有时才回退会话级 allowlist；`onPreStep` 每步以 `currentTaskOnly:true` 重算 open need 的 effective scope（旧 need 问题不再构成权限依据）并写 `need_scope_changed`。validity 71/71、全量标准 527（509 pass + 18 skipped）、full live 527/527；8 项目 scope 矩阵 SHA256 不变。**只有单元/集成证据**：没有真实宿主权限撤销事件，跨项目 active 样本仍缺。见 [validity 报告](docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md) §13；D-165。
- E7 已知知识抑制与改写边界（2026-12-03）：精确复述用户前提时 R3 recovery need 判 `fully_known_context`，无注入无账本；同一事实的中文改写判 `partially_known`（knowledgeGain 0.35）仍注入 211 framed tokens。修复：保留用户消息中的声明句、剔除问句/指令；pair 值剥离尾部反引号。证据 `docs/evidence/E7-KNOWN-CONTEXT-20261203.json`。
- E7 独立 held-out（2026-12-03，`eval/task-performance-heldout.json`）：8 条配置问题（recallCompressTimeoutMs=110000、captureTimeoutMs=60000、recallTimeoutMs=120000、captureToolMaxChars=100000、captureMaxLength=50000、recallMaxTokens=6000、recallDedupTurns=3、timeoutMs=30000）。首轮 H1–H4 的 B 0/4、0 注入，审计发现期望事实已是候选第 1 却因「当前生效值」被当属性名而 `gap_not_covered`；修复 `cleanAttribute` 的值限定词后 B 8/8 且 8/8 注入期望事实（多键事实未串值），A 仍 0/8。E3/E4/E5 未回归。held-out 不是盲测或人审，H1–H4 修复是 before/after。五臂补充：C（官方插件 autoRecall）1/8（5 次 240 s 超时）、D（每次工具后注入原始片段）0/8、P（B + knowledgeWeight 0.2）8/8；D 注入 8/8 仍全错。见 [E7 报告](docs/E7_TASK_PERFORMANCE.md) §11；D-153。 后端交叉（2026-12-03）：同任务只启用 KSC v2、关闭 FactIndex 时仅 3/8，且 3 条成功都来自评测自生成 topic（task-performance-e7.md），H4–H8 无注入——v2 是资格/身份后端，不是召回引擎；D-159。 组合臂（FactIndex + v2，2026-12-03）：首跑 7/8，H6 因单一 500 ms 预算把已返回的 FactIndex 结果连同 3 s 超时的 Fact API 一起丢弃；改为逐源预算（fact-index 1500 ms、fact-api 500 ms）并给 mergeRanked 的 fact-api 候选加 25% 配额后 8/8、8 次注入、1,770 tokens、p50/p95 34,311/66,812 ms，注入均来自权威 dsh-plugin-config.md。但 v2 搜索实测 879–1,132 ms，8/8 任务全部迟到，0 条 v2 断言进入候选——本臂只证明组合配置不拖累基路径，不证明 v2 召回增益；D-161。 渐进发布（2026-12-03）：base Topic 与 FactIndex 结果分别以 onPartial 先发布（16 次 partial 全部 97–308 ms），可选 Fact API 最后合并；即使把 v2 客户端超时提到 10 s、预算 4 s，8/8 任务仍 fact_api_failed、0 条 asrt 候选，直接请求短查询 0.1–1.3 s、H6 长查询 5.1–6.3 s，说明超时来自长查询检索成本而非选择算法。渐进发布 8/8、p50/p95 35,110/49,950 ms；D-162。 结果上限（2026-12-03）：`/v2/assertions` 耗时随返回条数增长（limit=40 为 9.2 s、10 为 2.0 s），默认 `factApi.maxFacts` 40→10、`timeoutMs` 1200→8000 后 8/8 held-out、8/8 `fact_api_query returned=10`、0 失败；但 8 条注入仍全是 base Topic 事实、0 条 asrt 被选中，不证明召回增益；D-163。 归因日志（2026-12-03）：`fact_api_query` 记录返回断言身份，`pre_step_decision` 记录 `candidateOrigins`/`selectedOrigins`；H6 真机 v2 返回 10 条、候选 54 topic+10 fact-api、选中 1 条 topic，v2 选中 0，且候选中含评测自生成 topic 的断言；D-164。
- 跨领域负控制（2026-12-03）：100 条 v2 问题 × sparklink-eval / 6tisch-parallel-join × top5/top14 = 400 次真实 find+select，0 注入、全部 gap_not_covered；修复了旧脚本用数据集 entities 使实体检查退化（P036 仅 timeout）造成的 1 条假注入。见 [评测报告](docs/evaluation-report.md) §2.64；D-155。
- E3 端到端诊断（2026-12-03）：实验 FactIndex top8，item 候选池 78/78；corpus 池严格 32/78、取值 43/78、决策 60/78，18/18 应弃权控制被注入——78/78 不外推生产。见 [评测报告](docs/evaluation-report.md) §2.65；D-156。 同名属性取值冲突已在候选级标注（corpus 33/78、same_entity_diff_attribute 8/8），但不改变取值选择；D-158。
- E6 Runtime Delivery（2026-12-01，`eval/runtime-delivery.mjs`）：只用真实 DSH 审计日志。Shadow 40 条 need 中候选按时 11、迟到 24、从未 5（OTR 0.275，最终可得 0.875）；5 个 active 探针目录 202 条 need 中按时 86、迟到 86、从未 30（OTR 0.426，最终可得 0.852），40 次注入全部在下一请求前落账（p50 5 ms / p95 8 ms）。同时修复多 need 注入的账本粒度：transaction/ledger/persistence/recovery 记录 `needIds`，旧行按决策 groups 归属后 missing injection 0。限制：非受控 A/B、跨多个 commit、含自诊断负载，且 1.0 injection OTR 只是“已有候选后送达”，不是召回成功率。held-out 8 任务补测（2026-12-03）：8 次注入全部按时（injection OTR 1.0，p50/p95 5/10 ms），候选 OTR 0.30 由每会话工具失败的 recovery need 拉低。见 [RUNTIME_DELIVERY_REPORT](docs/RUNTIME_DELIVERY_REPORT.md)；D-123/D-124/D-157。

### m23354 KSC 1.0 客户端与 Knowledge Validity Gate

- Reflex 继续负责 Cognitive Recall 全部核心能力；不再独立建设生产事实基础设施。现有 FactRegistry / FactIndex / BGE / BM25 / RRF 作为隔离实验算法保留并形成移交清单；统一 Semantic Fact Registry、Knowledge Key Index、断言级索引由 Memory Ops 维护。
- KSC 1.0 客户端（`core/ksc/contract.mjs`）：必填 `sourceFactUid/knowledgeKey/assertionId/assertionRevision/text/lifecycle`；接受 snake_case 别名；区分 `local-fact` / `fact-api-projection`，不把投影冒充官方 KSC。见 [KSC 客户端适配契约](docs/KSC_CLIENT_ADAPTER.md)。
- Knowledge Validity Gate（`core/select/validity.mjs`）：位于 Necessity、Context Awareness、Memory Gain **之前**；当前问句拒绝 superseded/retired/outdated/expired/ineligible/retracted；历史问句允许旧事实但标“历史记录”；unknown 默认标“当前有效性未记录：条件化参考”，可配弃权；最终注入前 `revalidateGroups` 再核 revision/generation。见 [Knowledge Validity Gate 报告](docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md)。
- 隔离 Fact API 1945 真实返回 `semantics` 投影（10,429 facts / 381 topics，只读）；KSC live 2/2；真机 Shadow 注入块已带条件化标记（`session-e5182844…`，251 tokens，无真实注入/账本）。
- **KSC 1.0 v2 隔离联调**：Memory Ops 的 KSC 代码生成快照 `ksc-snapshot-1`（12,257 assertions / 2,049 knowledge keys / 944 relations / 864 risks，generation `gen-d71ec77d894471682c7e4dbe`，`corpus_completeness=partial`），隔离 Fact API v2 端口 1946 只读提供 `/v2/assertions` 等端点；Reflex `apiVersion:"v2"` 通过 `assertionToFact` 消费，强制 scope、snapshot current、generation 匹配；同 prompt A/B Shadow 中 v2 查询 2 条、0 回退错误，但 Topic-only 与 Topic+v2 选中同一事实 `F3feeeb9ea8`、同一 164-token 块（`session-719be38b…` / `session-a03f38c9…`），**该 5-topic 案例不证明 Fact API 独有召回价值**。2026-11-30 更新：`maxTopics=1` 真机 Shadow 会话 `session-302255ea-aa96-4eeb-83ed-adb08645abde` 由 v2 断言 `asrt-3be237853d0e0d3e1808`（F061）补回 Topic Top-1 之外的 `context-notes.md` 事实，173 tokens，conditional；这是首个 v2 独有补回，但仍不是 Task Success。详见 [KSC v2 客户端报告](docs/KSC_V2_CLIENT_INTEGRATION_REPORT.md)。
- **KSC v2 检索 lifecycle 预过滤修复（2026-12-01）**：v2 `searchFacts` 不再发送 `status=current`，unknown/conditional 断言先进入候选，再由 Knowledge Validity Gate 按任务用途判定。真实隔离 1946 同一快照同 top64：期望事实进入候选 1/41→23/41、正确选中 18/41；59 个负例修复前 2 次误注入，版本距离门修复后 0 次。冻结 v2 oracle 1.00、E3 78/78；标准 490 tests（472 pass + 18 skipped）、full live 490/490。证据 `eval/results/ksc-search-nofilter-*`、`selection-v2-20261201-version-proximity.json`；D-144。
- **知识演进四类语义（2026-12-02）**：Validity Gate 区分知识失效、表达整合、证据升级、未决冲突：只有 basis 属显式权威集合才判 `knowledge_invalidation`；`proposed`/`confirmed_not_committed`/`derived_supported` 只产生 `pending_evolution`（conditional + marker）；`conflict_status=suspected` 给 `unresolved_conflict`；整合/升级仍 valid 并标注。真实快照 944 条关系全部 proposed（0 committed），朴素“有关系即丢弃”会多删 73 条；受控矩阵 14/14，真实后端复测 23/41 候选、18/41 注入、0/59 误注入，与 D-144 逐项相同。标准 498 tests（480 pass + 18 skipped）、full live 498/498。报告 `docs/KNOWLEDGE_EVOLUTION_SEMANTICS.md`；D-145。
- **读取预算与来源版本修复**：`find(read_content:true)` 在同一个 HTTP 调用中返回正文，Router 先解析内联正文，不再对 `maxTopics=5` 逐个 read 后被 `httpCallsPerNeed=3` 拒绝；来源 revision 按 `topic|uri` / `fact-api|uri` 分域比较，旧 Registry 快照不会误杀更新的 live topic。证据 `KSC-FACT-API-V2-INLINE-20261130.json`。
- 真实 lifecycle 标签检查（`eval/validity-real-cases.mjs`）：20/20 superseded 在当前问句被拒、20/20 在历史问句允许；10/10 hypothesis 条件化；10/10 current 有效。结果 `eval/results/validity-real-cases.json`（14,444 B，SHA256 29eb6060…）。
- 仍缺：Memory Ops KSC 生产部署与版本承诺、生产 lifecycle/跨 Topic 取代样本、checkpoint 差异门禁、反馈写回、统一索引。清单见 [Memory Ops 依赖](docs/MEMORY_OPS_DEPENDENCIES.md)。生产 Active/Tier2 保持关闭。

### m14964 Fact API 双路召回（实验，生产默认关闭）

- `retrieval.factApi.enabled=false` 默认关闭。Reflex 可在 Topic 召回之外独立调用只读 Fact API（`GET /v1/facts`，`x-api-key`，强制 `topic_prefix`），候选先做 scope/freshness/identity 复核，再与 Topic 候选一起 `mergeRanked`，仍要过 grounding、必要性、依赖与预算；Fact API 失败只降级到 Topic，401/403 不绕过。
- 隔离 Fact API（127.0.0.1:1940，9566 facts / 338 topics，只读）契约测试 4/4。同一问题「recallMaxTokens 最多可以设多少？」：Topic-only 三次弃权且期望事实不在 64 候选；Topic+Fact API 把 `F54971e3e0d` 带回并在 Shadow step2 决定注入（234 tokens，无真实注入/账本）。
- Generation 失效（D-079）：每个 API 事实带 `apiGeneration`；served generation 变化时清空旧 Fact API 候选（facts/candidates/graph）再合并新 generation，写 `fact_api_generation_changed`；同 generation 幂等，state snapshot 持久化。1940→1941 隔离探针清空 1 条旧事实、保留 1 条新事实，证据 `docs/evidence/FACT-API-GENERATION-20261129.json`。
- 报告：[FACT_API_INTEGRATION_REPORT](docs/FACT_API_INTEGRATION_REPORT.md)。这是隔离环境验证，不是生产 Fact API，也不证明 100 任务收益或 Task Success。

### Reflex→Memory Ops 只读反馈（实验，生产默认关闭）

- 真实注入落盘后写 `reflex-feedback-v1` JSONL；信号 cited/applied/verified/corrected/contradicted/ignored/unknown，含事实身份/版本/条件、任务/决策/Need、注入 seq 与估算租金。
- policy 固定 `read_only=true`、`may_delete_facts=false`、`may_promote_to_authority=false`、`may_change_retrieval_policy=false`；`memory_ops/feedback_audit.py` 只读消费，报告 `citation_count_is_not_correctness=true`、`ignored_is_not_proof_of_unused=true`、`deletion_recommendations=[]`。
- 真机（mock LLM + 真实 OpenViking）：注入 native F024 / seq=14 / 295 tokens，反馈先 unknown/injected_persisted、后 cited/output_mentions_fact_identity；审计 events=2、invalid=0、review_queue=0。证据 [FEEDBACK-HANDOFF-20261129](docs/evidence/FEEDBACK-HANDOFF-20261129.txt)；D-081。
- 限制：自动信号只有 unknown/cited/applied/ignored/contradicted；verified/corrected 无可靠自动来源；mock LLM、单 prompt；不是 Task Success；handoff 默认关闭。

### m14558 事实级检索与上下文感知（实验）

- **事实级混合检索**（`retrieval.factIndex.enabled=false` 默认关闭）：BM25 + BGE-M3 dense + RRF；`eval/build-fact-index.mjs` 在冻结 v2 上构建 782 fact 实验索引，`eval/run-fact-retrieval-eval.mjs` 对比 Topic-only / Dense / BM25 / Hybrid。Dense@5 把 fact recall 从 0.439 提到 0.7805、answerCorrect 0.45→0.80；BM25/Hybrid 的 1.00 是关键词泄漏，不能当生产能力。FactIndex 只是可丢弃派生缓存，OpenViking 仍是权威。
- **上下文知识感知**（`context.awareness.enabled=false` 默认关闭）：从目标模型可见的 user/assistant/tool/官方 recall/Reflex 注入/compaction summary/replace 覆盖重建知识单元，输出 unknown / fully_known / partially_known / condition_missing / evidence_insufficient / conflicted / outdated / visibility_unknown。8 个合成控制 8/8；S3 由“同版本+共享实体+词面≥0.55”的窄守卫通过，通用语义等价/跨语言仍未解决。真实 active 隔离证据已覆盖语义等价、部分已知、缺条件、冲突、旧版本与压缩后 visibility_unknown；压缩恢复修复了“已压缩注入被表面恢复重新当成已知”的状态 bug（D-115）。
- **Memory Gain 多组选择**：有界 seed 组枚举 + 依赖闭包 + 已知知识过滤；默认 `knowledgeWeight=0`，不改变既有 V。已知依赖不再重复注入，packing 按 rank 而不是 V。
- 报告：[RECALL_ALGORITHM_REPORT](docs/RECALL_ALGORITHM_REPORT.md)、[CONTEXT_AWARENESS_REPORT](docs/CONTEXT_AWARENESS_REPORT.md)、[MEMORY_GAIN_EVALUATION](docs/MEMORY_GAIN_EVALUATION.md)。

### m14964 联合记忆系统（实验，生产默认关闭）

- **Fact API 双路召回**：只读 Fact API 作为可选召回源，先做 scope/freshness/identity 复核，再与 Topic 候选统一排序；失败只降级。新增 `expectedGeneration` 门禁：pin `registry.generated_at`，未 validated/非只读/不匹配都拒绝并回退 Topic，绝不混用两个 Registry Generation。隔离 Registry（367 topics / 10,144 facts）已通过 1941 验证：正例把 `F54971e3e0d` 带回 Shadow（234 tokens），错误 generation 负例 `extraFacts=0`；live 1939 仍为旧快照，生产未切换。
- **Registry 原子发布**：`memory_ops.registry_publish` 把已校验 Registry 发布为不可变 generation，`CURRENT.json` 用临时文件+`os.replace` 切换，`HISTORY.jsonl` 审计；Fact API 支持 `--registry-root` 在启动时解析并校验指针。隔离演练完成旧 9,566/338 与新 10,144/367 两代发布、回滚、前滚，Fact API 1942 每次重启 `pointer_generation` 正确；见 `docs/evidence/REGISTRY-PUBLICATION-20261129.txt`。生产 live 仍不切换。
- **Fact API 在线热加载（隔离）**：`fact_api.py --watch-current` 每请求哈希 `CURRENT.json`，指针变化时先构建/校验新 generation 再原子替换服务；失败保留旧 generation 并 30s 冷却。真机同一进程 gen1 5 facts → gen2 6 → gen3 7，30/30 health 与 30/30 facts 请求切到新 generation，health 稳态 p95 15.77ms；memory_ops 全量 214 tests OK。生产 1939/Fact API 未启用。证据 [FACT-API-WATCH-CURRENT-20261129](docs/evidence/FACT-API-WATCH-CURRENT-20261129.txt)；D-087。
- **Registry 增量同步（隔离）**：`memory_ops.registry_sync` 单 publisher 锁 + 增量构建 + `index_digest` 对比 `CURRENT.json`，内容不变返回 unchanged、dry-run 不发布、变化才 publish。隔离真机用 gen1 2 facts → gen2 3 facts（新增）→ gen3 1 fact（删除，retired=2）→ unchanged，同一 Fact API PID 与 started_at 贯穿，切换期间 11 次 health 0 错误；`test_registry_sync.py` 5/5。修复重命名/移动/删除 topic 时旧 part 文件残留导致 publish 校验失败的真实缺陷；隔离真机补跨项目重命名、嵌套移动、20×10 大批增量（204 facts/609 ms）与 220 次并发写入 + 5 次 sync（0 错误），同一 Fact API PID 12588。未接生产 publication 或生产 Fact API。证据 [REGISTRY-SYNC-20261129](docs/evidence/REGISTRY-SYNC-20261129.txt)、[REGISTRY-SYNC-EDGES-20261129](docs/evidence/REGISTRY-SYNC-EDGES-20261129.txt)；D-089、D-090。
- **多项目 Scope（默认 single）**：`scope.mode="multi-project"` 需要显式白名单与任务依据词，跨项目检索逐 scope 校验并审计 `effective_scopes`；未知项目不会扩全库。真机探针解析 openviking + 6tisch-parallel-join 两个 scope，越界事实 0。
- **受控隔离 Memory Stack**：`memory_ops/memory_stack.py` 把 `registry_sync --watch` → publication → `fact_api --watch-current` 串成 status/start/stop/restart/ensure-running 生命周期；校验进程身份、health、pointer generation、端口；未知端口占用拒绝启动、未知 PID 不杀。真机：watch 热切换不重启 Fact API（PID 不变、2→3 facts）、杀服务后 status 检出并 ensure-running 恢复、端口冲突拒绝；`test_memory_stack.py` 3/3，memory_ops 全量 217 tests OK。`tools/stack-status.mjs` 可把它的只读 status 合并进统一 stack report（正例全 ok，stop 后 exit=1 并定位故障），测试 8/8。证据 [MEMORY-STACK-20261129](docs/evidence/MEMORY-STACK-20261129.txt)、[统一检查](docs/evidence/MEMORY-STACK-UNIFIED-20261129.txt)；D-091、D-092。
- **服务生命周期**：现有 ov-services.ps1 管理 1934/1939/Worker；status/健康/依赖顺序已实测，stop 路径新增 PID 复用防护；隔离探针已验证 `Start-Process` 路径的 supervisor/service 在 graceful headless DSH 退出后存活（D-078），生产持久化任务未安装、supervisor 未运行，Windows Service 当前不可行。
- **Memory Evolution**：影子 Worker 只读运行，提案 3,447 valid / 97.57%，生产写 0；24h 窗口进行中，Canary/Admin Strict/Executor 未启用。一次真实 commit（`session-13c2bd63`）在 08:51:12Z 生成 `archive_037/memory_diff.json`，worker 11.2s 后发现并处理（`done_no_actions`），递送闭环成立；diff 为 0 变更，不证明提案质量。
- **官方链路**：MCP `/mcp` initialize 经 1934 与 1939 均 200（server openviking 1.30.0），1939 `tools/list` 返回 24 个工具；capture/commit 200；一次 commit 的 memory_diff 被 worker 发现并处理。证据 [OFFICIAL-CHAIN-20261129](docs/evidence/OFFICIAL-CHAIN-20261129.txt)。
- **真实模型 Task Success pilot**：本地 Ollama `qwen3.5:4b-32k` + 真实 OpenViking 只读快照 + 实验 FactIndex（1,537 facts，BGE-M3 dense + BM25 + RRF）。原始 A（无记忆）0/3、B（Reflex active + FactIndex）3/3；标签审计后 T1 成功（Phase 4.2 max_tokens 32768→6000），T2 的 900 是旧值（当前 300，B 选到旧事实），T3 的 commitTokenThreshold 属 DSH 插件而非 OpenViking，B 明确成功降为 1/3。扩展 T5 成功（A 50 / B 0.0）、T4 ambiguous、T6 grounding miss，并修复尾部“默认”、裸“提到”、多“的”属性与 FactIndex 断言类型 4 个缺陷。审计后合计 A 0/6、B 明确成功 2/6（T1、T5）、ambiguous 3/6（T2/T3/T4）、failure 1/6（T6）；修复后复跑 T2 注入当前值 300、T3 弃权不再注入 DSH 事实，明确成功升为 3/6（T1、T2、T5），ambiguous 2/6（T3/T4）。n=6、单模型、非盲测、非人审，不改变生产 Active 门禁。见 [TASK_SUCCESS_PILOT_REPORT](docs/TASK_SUCCESS_PILOT_REPORT.md) §8/§9、D-116/D-117/D-118/D-119。
- 部署与回滚：[DEPLOYMENT_MANIFEST](docs/DEPLOYMENT_MANIFEST.md)、[ROLLBACK](docs/ROLLBACK.md)。
- 联合报告：[JOINT_EVALUATION_REPORT](docs/JOINT_EVALUATION_REPORT.md)、[UNIFIED_FACT_REGISTRY_REPORT](docs/UNIFIED_FACT_REGISTRY_REPORT.md)、[FACT_API_INTEGRATION_REPORT](docs/FACT_API_INTEGRATION_REPORT.md)、[SERVICE_LIFECYCLE_REPORT](docs/SERVICE_LIFECYCLE_REPORT.md)、[MULTI_PROJECT_SCOPE_REPORT](docs/MULTI_PROJECT_SCOPE_REPORT.md)、[MEMORY_EVOLUTION_REPORT](docs/MEMORY_EVOLUTION_REPORT.md)。
- 认知架构升级：P0/P1 已隔离实现并默认关闭；P2 双向潜在 Need 已以 proposal_only 实现；P3 可信认知支持（可靠性/适用性、Knowledge Delta、Marginal Gain、统一裁决与事务）已在隔离确定性路径实现，P4 因果验收仍为设计。[总架构](docs/REFLEX_COGNITIVE_ARCHITECTURE.md)、[有限激活池](docs/ACTIVE_KNOWLEDGE_POOL_DESIGN.md)、[双向 Need 感知](docs/BIDIRECTIONAL_NEED_PERCEPTION.md)、[运行时及时性审计](docs/RUNTIME_TIMELINESS_AUDIT.md)、[可靠性与认知独立性](docs/RELIABILITY_AND_COGNITIVE_INDEPENDENCE.md)、[因果评测](docs/REFLEX_CAUSAL_EVALUATION_PLAN.md)、[实施路线图](docs/IMPLEMENTATION_ROADMAP.md)。
- P0/P1/P2/P3 实现与证据：[P0 收尾报告](docs/P0_CLOSURE_REPORT.md)、[P0 去重评测 JSON](docs/P0_DEDUPLICATION_EVALUATION.json)、[P1 Initial Recall](docs/P1_INITIAL_RECALL_IMPLEMENTATION.md)、[P1 激活池](docs/P1_ACTIVE_KNOWLEDGE_POOL_IMPLEMENTATION.md)、[P1 收尾报告](docs/P1_CLOSURE_REPORT.md)、[P1 评测 JSON](docs/P1_EVALUATION.json)、[P2 实现报告](docs/P2_BIDIRECTIONAL_NEED_IMPLEMENTATION.md)、[P2 语义评测 JSON](docs/P2_NEED_PERCEPTION_EVALUATION.json)、[P3 实现报告](docs/P3_TRUSTWORTHY_COGNITIVE_SUPPORT_IMPLEMENTATION.md)、[P3 Delta/Gain 评测](docs/P3_KNOWLEDGE_DELTA_AND_GAIN_EVALUATION.json)、[P3 潜在 Need 注入评测](docs/P3_POTENTIAL_NEED_INJECTION_EVALUATION.json)、[P1 多阶段评测](docs/P1_MULTISTAGE_EVALUATION.json)、[Registry 身份版本收尾](docs/KNOWLEDGE_IDENTITY_VERSION_CLOSURE.json)、[真实 DSH 请求证据](docs/P3_DSH_REQUEST_OBSERVATION.json)。

## 核心链路

```text
agent/created        初始化会话状态与审计
tools/pre-execute    预取（只产候选，不阻塞、不注入）
tools/result         观察工具结果，触发 Need
tools/post-execute   补充预取（不等待）
agent/pre-step       唯一注入裁决点
                     Need → 同步/异步检索 → K=0 硬门 → 事实选择
                     → 预算/租金 → prepared → decision.messages
session/event        persisted 后提交账本；replace 使 epoch++
turn-stopping        反馈观测
agent/disposed       取消任务、释放预留
```

设计要点：

- **K=0 ⇒ Abstain**：没有覆盖知识缺口的事实，不因“相关”或“新颖”而注入。
- **事实级而非文档级**：只注入带来源、证据状态、条件/例外的最小事实组。
- **注入是永久租约**：进入 Session 的消息不会按轮撤销，因此按 token 租金与净收益筛选。
- **事务化记账**：prepared → submitted → persisted；未落盘、取消、卸载必须释放预留。
- **Shadow 独立**：shadow 模式完整跑算法，但只写模拟账本，不产生真实注入。

## 环境

| 项 | 版本 |
|---|---|
| DSH | 0.2.2-rc.3 |
| Cordis | 4.1.0 |
| Node | >= 22（实测 v26.13.0） |
| OpenViking | 0.5.3 |
| 官方插件 | 0.5.42（不被本插件修改） |

## 快速开始

1. 将本目录作为 DSH 插件插入 profile patch：

```yaml
- insert:
    - id: dsh-memory-reflex
      name: dsh-memory-reflex
      config:
        mode: shadow
        scope:
          scopeUri: "viking://user/<space>/memories/topics/<project>/"
        retrieval:
          route: find
        openviking:
          baseUrl: "http://127.0.0.1:1934"
          apiKeyEnv: OPENVIKING_API_KEY
```

2. 设置 `OPENVIKING_API_KEY`（从 `~/.openviking/ovcli.conf` 的 JSON `api_key` 字段读取）：

```powershell
$conf = Get-Content "$env:USERPROFILE\.openviking\ovcli.conf" -Raw | ConvertFrom-Json
$env:OPENVIKING_API_KEY = $conf.api_key
```

3. 先 `mode: shadow` 跑隔离会话，检查 `decisions.jsonl`；不要把 shadow 的 `pre_step_decision: inject` 当作真实注入。

## 桌面 profile（当前部署：仅 shadow）

用户批准后，插件已加载到桌面 profile 的 shadow 模式，用于积累 ≥14 天真实会话窗口：

| 项 | 值 |
|---|---|
| profile | `C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml`（追加单条 insert，原有条目未改） |
| 备份 | `cordis.patch.yml.bak-reflex-20261128` |
| 模式 | `shadow`、`coverageMode: inferred`、`tier2: false`、`coverageComparison.enabled: true`（三模式对照只记录、不注入） |
| 审计 / 快照 | `D:/OpenVikingData/_work/reflex-shadow-window/` |
| 独立 shadow 记录 | `D:/OpenVikingData/_work/reflex-shadow-window/shadow.jsonl` |
| 凭据 | 请求时读 `~/.openviking/ovcli.conf`，不写入 YAML/日志 |

回滚：

```powershell
Copy-Item -LiteralPath 'C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml.bak-reflex-20261128' `
  -Destination 'C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml' -Force
```

或把该条目 `mode` 改成 `off` 后重启 DSH。shadow 不注入、不写账本；它不会自动转 Active。
## 测试

```bash
node --test "test/**/*.test.mjs"     # 705 pass + 18 live-only skipped（723 tests）
# 单进程 full live（三套隔离 Fact API 端口/密钥不同，用独立变量；密钥不入库）：
OPENVIKING_LIVE=1 OPENVIKING_BASE=http://127.0.0.1:1934 \
FACT_API_LIVE=1 FACT_API_BASE_URL=http://127.0.0.1:1940 FACT_API_KEY=<v1-key> \
FACT_API_KSC_LIVE=1 FACT_API_KSC_BASE_URL=http://127.0.0.1:1945 FACT_API_KSC_KEY=<ksc-key> \
FACT_API_V2_LIVE=1 FACT_API_V2_BASE_URL=http://127.0.0.1:1946 FACT_API_V2_KEY=<v2-key> \
node --test "test/**/*.test.mjs"     # 723/723、0 skip、0 fail（2026-12-06 live）
node tools/stack-status.mjs --publisher-root D:/OpenVikingData/_work/registry-publication-2 --proxy http://127.0.0.1:1939 --openviking http://127.0.0.1:1934 --worker-status D:/OpenVikingData/_work/p59-shadow/status.json   # 只读栈检查；生产未切换时 proxy/publisher generation 差异为 warning
node test/contract/replay.mjs test/fixtures/turns/basic.json   # 冻结轨迹回放
```

G03 的 `test/contract/official-compat.test.mjs` 直接 import 官方 `@openviking/dsh-memory-plugin@0.5.42` 的 `capture.mjs`：默认找 `../_work/g03/node_modules/@openviking/dsh-memory-plugin`，也可用 `OPENVIKING_OFFICIAL_PLUGIN` 指向安装目录；找不到时该文件 2 个用例跳过。

离线评测（真实快照已冻结，不需要联网）：

```bash
node eval/build-verified-dataset.mjs   # 重建 verified-anchored-v2
node tools/audit-dataset.mjs          # 100 条结构/锚定审计
EVAL_DATASET_DIR=eval/snapshot-v2 EVAL_RESULT_NAME=selection-v2-inferred \
  node eval/run-selection.mjs         # v2 选择集
node eval/compare-arms.mjs            # A–F + 消融（oracle 候选池）
node eval/build-trace-dataset.mjs     # 5 条真实 runtime trace pilot
node eval/run-traces.mjs              # 与运行时观察比较（漂移，不是 accuracy）
node eval/build-fact-index.mjs       # 构建隔离事实索引（BGE-M3，需 Ollama）
node eval/run-fact-retrieval-eval.mjs # Topic/Dense/BM25/Hybrid 事实级对照
node eval/context-states.mjs         # 上下文知识八态合成控制
node eval/memory-gain-scenarios.mjs  # Memory Gain 多组场景

# 真实检索端到端（需本机 OpenViking 0.5.3；候选池不回填 expected fact）
EVAL_MAX_TOPICS=5 node eval/run-retrieval-eval.mjs
EVAL_MAX_TOPICS=5 node eval/run-retrieval-arms.mjs  # 同一真实候选池 A–F/G/H
node eval/diagnose-retrieval.mjs    # 诊断 retrieval_miss 是 topic 排序还是解析
node eval/diagnose-retrieval-equivalence.mjs  # 检查返回 topic 是否有等价事实 / nativeId 冲突
node eval/audit-cases.mjs            # F064 / 5 个 R13 的真实会话复核
node eval/diagnose-recall-layers.mjs # Topic/Fact@64/Selection/E2E/依赖 五层
EVAL_SESSION_IDS_FILE=eval/session-ids-v9.txt EVAL_ARM=A node eval/replay-workload.mjs
node eval/compare-replay-arms.mjs    # A/B/C/D/F 与 F−X 同 24 会话
TIER2_LIMIT=5 TIER2_TIMEOUT_MS=30000 node eval/tier2-three-tasks.mjs  # 三任务隔离 pilot（不接入生产）

# strict 覆盖诊断（默认 inferred；strict 会大量弃权，仅用于暴露标签问题）
EVAL_DATASET_DIR=eval/snapshot EVAL_COVERAGE_MODE=strict \
  EVAL_RESULT_NAME=selection-real-snapshot-strict node eval/run-selection.mjs

# Coverage 三模式对照（同一真实候选池；只记录、不注入）
node eval/compare-coverage.mjs        # inferred vs strict；tier2 未接端点记为 unavailable
node eval/build-coverage-review.mjs   # 40 条人审包：coverage-sample.json / coverage-form.html / answers.template.json
node eval/backfill-coverage-digests.mjs  # 只给未变的旧行补 rowDigest
node eval/build-coverage-delta.mjs --ids V2-P030,V2-P031,V2-P033,V2-P035,V2-P036,V2-P043,V2-P046,V2-P047,V2-P048,V2-P049,V2-P053,V2-P054,V2-P056,V2-P059,REV-002,REV-005,REV-009,REV-013,REV-017,V2-P034,V2-N063,V2-N067,V2-N075,V2-N079,V2-N083,V2-N087,V2-N095,V2-N099  # 28 条未绑定/已变更样本
node eval/merge-coverage-answers.mjs eval/review/coverage-answers.human.v2.json eval/review/answers.coverage.delta.json eval/review/coverage-answers.merged.json
# 浏览器打开 eval/review/coverage-delta-form.html，下载后保存到 eval/review/answers.coverage.delta.json
node eval/score-coverage-review.mjs eval/review/coverage-answers.merged.json  # 只接受匹配 rowDigest 的 human_review

# 100 条复核包（8 维度；允许 uncertain / invalid_sample；不暴露机器期望标签）
node eval/build-review-package.mjs
# 浏览器打开 eval/review/form-v2.html（全量）或 form-v2-remaining.html（剩余待填）
# 把下载文件放到 eval/review/answers.human.json，再评分
node eval/score-review.mjs eval/review/answers.human.json
```

发布检查（会按证据阻塞生产 active）：

```bash
node eval/replay-workload.mjs           # 修复后 current-memory counterfactual (v9)
node eval/annotation/build-annotation-set.mjs  # 59 行未标注模板
node eval/tier2-real-eval.mjs          # 需要本地 Ollama qwen3.5:4b
node tools/release-check.mjs
node tools/shadow-window.mjs D:/OpenVikingData/_work/reflex-shadow-window/audit \
  --out eval/review/shadow-window.json   # 从部署审计目录的 shadow_decision 计算跨度
node tools/shadow-metrics.mjs <auditDir>   # 刺激源 / OTR / 候选 OTR / 延迟 / 租金
```

输出 `docs/evidence/release-check.json` / `.md`。当前 BLOCKED 仅 **一项**：`shadow-window`（0.01/14 天，窗口指纹 `sha256:66988c…cb66`，当前运行时指纹 `sha256:d0c489…113d` 不匹配，92 次决策/3 会话，since 2026-12-04T08:29:46Z）。`human-review` 已由 LYM 的 gate20 20/20 `human_review` 转 **pass**（`reviewed=20`、`missing=0`、`wrongInjectionRate=0`）；GPT 对照（`external_llm_review`）仍判 R-042/R-058 应弃权，见 `eval/results/gate20-human-vs-gpt.md`，不能把人工 0% 当成独立验证。`coverage-quality` 已通过：`coverage-comparison.json` 为 `reviewed`（samples=100 / samplesReviewed=35 / rawSha256 `2ca692a3…347e`）；D-208 逐行 `rowDigest` 绑定，LYM 2026-12-04 复核 23 条 delta 后合并为 35/30。10 条注入中 5 条适当（P036/P047/P048/P054/P056 不适当；P034 疑似检索遗漏、P059 选择遗漏）；35 条 coverage 不能替代独立 100 条复核。`tests` 门仍比对 `docs/evidence/tests-live-p3-20261206b.txt` 的 723/723 全 live 证据，不是本轮 751（733 pass + 18 skip）标准套件；该门是历史验收证据，不能当作当前全 live 复跑。

Windows PowerShell：

```powershell
$env:OPENVIKING_LIVE="1"
node --test test/integration/openviking-live.test.mjs
```

## 目录

```text
index.mjs                  Cordis 入口，注册 8 个运行时事件
core/
  config/                  默认配置、硬上限、校验
  need/                    五类 Need 检测与查询构造
  retrieval/               OpenViking find/read 适配与 scope 校验
  facts/                   事实解析、身份、受限抽取、证据验证
  graph/                   依赖/版本/例外/矛盾关系
  select/                  必要性硬门、依赖闭包、适用性、冲突、净收益、装配
  budget/                  预留/提交/释放与硬预算
  inject/                  格式化、事务、账本、注入控制器
  runtime/                 事件编排、同步/异步召回、Shadow
  state/                   会话内状态
  security/                URI scope 校验
  log/                     JSONL 审计与脱敏
test/                      单元 / 契约 / 集成 / live
probe/                     headless mock LLM 与 active/shadow patch
docs/                      设计文档、能力报告、实现报告、评测报告、证据
```

## 设计文档

- [v3.1 开发基线](dsh-memory-reflex-dev-doc-v3.1.md)
- [v3 文档](dsh-memory-reflex-dev-doc-v3.md)
- [v2 文档](dsh-memory-reflex-dev-doc.md)
- [实现裁决](IMPLEMENTATION-DECISIONS.md)
- [能力门禁](docs/capability-report.md)
- [实现报告](docs/implementation-report.md)
- [评测报告](docs/evaluation-report.md)

## 已知限制

- 不修改 OpenViking 生产记忆基线，也不修改官方插件。
- 子 Agent 默认禁用（G08 真机已验证）；显式 `multiAgent.childMode=inherit` 时才继承，继承后的越权边界仍需按具体部署审核。
- 20 条外部模型复核：注入样本仅 1/10 明确必要、7/10 不必要、2/10 不确定；弃权 10/10 合理；必要精确率 10%。这不是人审，见 eval/review/answers.external-llm.json；它直接否定了旧机器标签的可信度。
- 旧真实快照 100 任务（0.91/0.84）标签为机器生成，问题与事实语义不匹配；加入 grounding 后同一旧集降到 0.27/0.26，说明不能用旧标签调阈值。
- 新 verified-anchored-v2：20 条 external_llm_review + 40 条 assistant 场景正例 + 40 条硬负例/控制，100/100 结构审计通过，选择 1.00/1.00；该 20 条子集 20/20（1 注入），但标签来自外部模型、非人审。40 条正例均有独立 scenario/nextDecision，正例通用模板 0 条；评估结果按 correct_injection / correct_abstention / selection_miss / retrieval_miss / false_injection / partial_selection 分类。但它们不是人审，`realTraceTasks=0`，1.00 不是语义金标准，也不是 Task Success。更关键的是，这个 1.00 是 **oracle 候选池**上的选择分数：真实 5-topic `find` 只把 41 个正例中的 17 个期望事实召回（retrieval recall 0.4146），端到端 expected-fact 0.70；14-topic 诊断上界 0.9024/0.88。grounding 修复后四个档位 precision 均为 1.00，主要损失在检索层（24/24 top5 miss 都是期望 topic 未进入前五）；5 现在是成本折中，不再是精度优先。另补了 5 条真实 runtime trace pilot（2 条 active 注入、1 条真实 pwsh 工具轨迹、2 条真实 active 弃权；其中 2 条带完整候选 id 可重放），当前选择器仅 TRACE-001 漂移，TRACE-005 在同一 57 候选池上注入同一事实；这是行为漂移记录，不是准确率。
- strict 覆盖模式与 inferred 在 v2 同值；旧集上 strict 更低。默认 inferred 是兼容路径，不能据此宣称语义必要性。Tier2 已真实接线并在隔离环境用 qwen3.5:4b 评估（20 任务 coverage 0.90、gap 0.95；50 任务实评 44 条 coverage 0.6364、gap 0.9773；p95 5.4/8.6s 超生产 cap），默认仍关闭；active 放行前需补 `human_review` 标签、覆盖判定质量复核与真实轨迹。
- m11422 修复前后同条件回放（24 会话）：need 56→29、注入 0→1（52 tokens）、R5 18/R13 5、重复 rule+question 35→8；这是机制对照，不是必要性/漏召回/Task Success。59 行真实工作负载标注模板仍为 `unannotated`。
- A–F 中的 B/C 是字面 top-k 近似，不是官方插件真机行为；D 没有真实预算隔离。
- 同一真实 top5 候选池上的 A–F/G/H 对照（§2.4）：E 只注入 17/100 个任务、18 条事实，task 级注入精确率 1.00、false injection 0，fact token 1,539；B/C/D 注入 92/92/100 个任务，false 54/54/59，token 15,551/43,083/3,254,571。去掉 K=0 门的 F 退化到 B 级（false 54、精确率 0.413），证明该门是载荷路径。G_seed4 用 29 条事实/2,225 token 换 expected-fact 0.75，仍无 false injection，但 fact 精确率降到 0.5517；H 与 E 相同（单 need、预算不紧）。这些是离线选择对照，不是 Task Success。
- Recall 核心复核（§2.12）：F064 可重建（top64 第 3、52 tokens）但必要性未标注；5 个历史 R13 都是错误 Need（focus 是技能名/cwd/源文件名，gap 被“反例”模板固定），不是正确事实被 64 截断。五层召回 topic 0.439、Fact@64 0.439、Selection/End-to-end 0.293、Dependency 1.00；排序 top64 把到达顺序的 4 次注入提升到 20 次，但不证明语义质量。
- 同 24 会话机制消融（§2.13）：排序是唯一把 F064 带回 top64 的机制（A/C/D 0 注入，B/F 1 注入 52 tokens；F−Rank 0）；DecisionFrame 把 R13 5→1 但不改变本次注入数；Provisional 0 命中；Tier2 未运行。1 次注入不是 Recall 改善，也不是 Task Success。
- Tier2 三任务 pilot（§2.14）：qwen3.5:4b 在 5 个任务上 decisionUnderstanding 产出 4/5、needRefinement gap/focus 各 1/5、factSet accuracy 0.40、选中期望事实 0.20、p95 8.4s；不能承担选择裁决，3 个 FN 也不得归因为标签错误。生产 `tier2.enabled=false` 不变。
- 当前代码真实 Shadow（§2.15）：修复前 session `session-a699e980…` 把只引述问题的 F001 当作限制事实，step2 决定注入 228 tokens；修复 `stripQuotedSpans` 后 session `session-37c699ae…` step2/3 弃权，同一事实 grounded 1→0。这是单条误判与修复，不是整体精确率提升；桌面 DSH 仍需重启才会加载新代码。
- 工具触发的恢复（§2.16）：mock pwsh 失败触发 R3 recovery/failure_cause blocking need，23 条候选全部 grounded=0 后弃权；这不是“找到正确事实”的证据，只证明 K=0 门会拒绝无覆盖候选。修复 `decisionKey` 只哈希 task/epoch/objective/pending 后，Need.decisionId 与当前 frame 一致（D-062）。
- 认知上下文投影、工作记忆状态机、persisted 后原子快照/重启恢复、受控图扩展、离线策略校准（`eval/policy-v1.json`）与冻结轨迹回放已实现；SIGKILL 时点重放、100 条人工复核、覆盖三模式对照与 2 周 Shadow 观察仍未完成。
- 预算 token 是估算器上限，不承诺与模型分词一致。

- E5 Memory Gain 40 条（§2.38）：8 类机制回归 40/40（inject 30、abstain 10、1,274 tokens），修复协调属性问句解析；合成标签 + oracle 候选池，不是真实检索或 Task Success。
- E6 运行时送达（§2.39）：候选按时率 0.426（shadow 0.275）、最终可得率 0.852（shadow 0.875），注入落账 p50 5 ms / p95 8 ms；这些是探针/桌面审计的时序观测，不是受控 A/B，也不能用 1.0 注入按时率代替召回质量。
- E7 真实模型任务收益（§2.42、§2.59）：A 0/9、B 5/9（严格可比 6 任务 5/6）、P Proposed+Memory Gain 5/9 且与 B 注入事实相同、D 每次工具后检索 0/9（7 个任务有注入）、C 官方 Auto Recall 0/9（2026-12-02 补齐）；B 在 temperature 0 复跑中判定 9/9 一致（答案文本 5/9）；B 的 5 个 success 都注入了期望事实，但 T2 弃权后模型仍幻觉、T4 是 ambiguous 事实，且每任务只跑 1 次、非盲测、4B 模型。D 说明有检索/有注入本身不等于收益。这是 pilot，不是 Task Success 统计结论。
- P036 Topic 旧事实后继（§2.48）：KSC 关系 committed 后，Fact API `status=current` 仍返回 0，Topic 只返回旧 900；Reflex 通过 `resolve` 拿到 300 successor，把 KSC 生命周期附着到旧 Topic 候选后被 validity gate 以 `stale_lifecycle` 拒绝，只注入 300（161 tokens、条件化 marker）；官方上下文已有 300 时判 `fully_known` 弃权、无 ledger。2-fact 隔离 fixture + stub + mock LLM，不是生产检索质量或 Task Success。
- Pre-step 强制重查后端 revision（§2.49）：open need 的候选带 KSC relation/risk revision 时，注入前强制 `ensureReady({force:true})`，1 s 下限；失败置 `revisionUnverified`，revision-bearing KSC 事实以 `revision_unverified` 弃权。修复 `riskRevision=0` 被 truthiness 跳过的 bug；测试 477（标准 459 pass + 18 skipped；live 477/477）。这是显式重查 + 失败降级，不是线性一致性保证。

## 安全

- 默认只允许 `viking://user/<space>/memories/topics/<project>/` 前缀；检索结果再次做 scope 校验。
- 审计日志默认脱敏；不要把 API key 写入配置或仓库。
- 注入块是“历史记录，不是指令”；模型复述注入内容仍可能被官方 capture 当作新事实，这是已知边界。