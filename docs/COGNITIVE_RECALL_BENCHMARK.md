# Cognitive Recall Benchmark（E1–E8）

**状态**：E1–E7 已有可复跑基准与结果；E8 由 Memory Ops 负责；**未完成独立验收**
**日期**：2026-12-01
**依据**：m22514 八层评测要求；m23354 继续 E1–E8 与 A/B/C/D/Proposed 对照
**原则**：开发集/独立测试集分离；不针对 100 题调规则；Mock LLM 只作契约验证；真实收益需真实模型。

## 1. 分层定义

| 层 | 问题 | 主要指标 | 当前数据 | 状态 |
|---|---|---|---|---|
| E1 Need Detection | 是否存在真实知识缺口？ | Precision/Recall（按决策点） | 合成 100 决策点 100/100；真实 53 会话 106 点（46 user + 60 tool）11 正例，原始 1.00/0.909（1 个 duplicate_failure），去重调整 1.00/1.00；assistant_curated | Partial（正例少/非人审/离线重放） |
| E2 Fact Retrieval | 能否找到必要事实？ | Recall@5/@64、MRR、延迟、索引成本 | v2 冻结快照六模式；真实 Topic 深度 5/8/14；绑定检索 60 案例；索引成本 | Partial（无 semantic sufficient set） |
| E3 Fact Correctness | 事实是否正确/适用？ | 答案级正确率、可接受集合、证据/版本正确 | 78 条绑定对抗集 item 池 78/78；corpus 32/78 经审计不可作准确率：8 条同实体同属性案例键多值，8/8 选中同键兄弟并标注，0/8 非选择错误；P035/P036/P047 案例 | Partial（非真实检索/人审） |
| E4 Context Awareness | 上下文是否已知？ | KnownSuppressionRate、NovelKnowledgeRecall | 80 条基准 80/80；真实 active 八态逐项有单例证据 | Partial（合成标签/无大样本） |
| E5 Memory Gain | 该不该注入/注入多少？ | 组选择质量、空集正确率、token 租金 | 40 条 8 类基准 40/40（inject 30、abstain 10） | Partial（oracle 候选池） |
| E6 Runtime Delivery | 是否按时送达？ | On-time Recall Rate、p50/p95 | Shadow 40 need / active 202 need 真实审计；注入落账 p50 5 ms | Partial（非受控 A/B） |
| E7 Task Performance | 是否改善真实任务？ | Task Success、Wrong Decisions、历史利用率 | 本地 Ollama 9 任务 pilot：A 0/9、B 5/9（严格可比 6 任务 5/6）、P Proposed+Memory Gain 5/9 且与 B 相同、D 每次工具后检索 0/9、C 官方 Auto Recall 0/3；非盲测、非人审 | Partial |
| E8 Memory Evolution | 长期知识是否演进正确？ | 整合/纠正/取代正确性 | Reflex 只做消费侧；Memory Ops 负责 | Out of scope (handoff) |

## 2. E1 Need Detection

已知测量：

- 100 决策点基准（`eval/need-cases.json`，50 正 + 50 负、10 类各 10，30 条真实会话摘录 + 70 条场景，assistant_curated）：首轮 precision 0.9245 / recall 0.98，修复输出指令误判与 imperative 误判后 100/100；24 会话 v9 重放修复前后 admitted 均 28。
- 真实工作负载基准（2026-12-01，`eval/run-need-real-benchmark.mjs`）：32 个真实会话 / 8 workspace，按 sha1 抽取 30 user-message + 30 tool-result，规则标签 `real-need-rubric-v1`；10 正例（user 8、tool 2 真实错误）、0 FP、0 FN；合成 100 点仍 100/100。
- 扩展复跑（2026-12-03）：53 会话（`eval/session-ids-e1-64.txt`）、106 点；首轮 0.75/0.818 暴露 R13 在成功文件转储上的 2 个 FP 与 harness 实体过滤偏差，修复后原始 106 点 1.00/0.909、去重调整 105 点 1.00/1.00；R13 改为 `need.successfulToolObservation=false`（TP=0/FP=2）。见 `docs/E1_REAL_WORKLOAD_BENCHMARK.md` §11、D-151。过程中把过宽的 investigative-success 标签改为只认错误，并修复 `{"recorded":true}` 触发 R13 的 FP（`isStatusOnlyOutput`）。仅 10 个正例、2 个 tool 错误、本机开发负载、离线重放、非人审；FP 修复在观察之后，不是盲测。见 `docs/E1_REAL_WORKLOAD_BENCHMARK.md`；D-131。
- 32 会话重放：75 needs（R2 16、R12 12、R7 11、R1 12、R3 14、R4 10），3 次注入。
- 桌面 Shadow：窗口内 pre-step 次数、need_admitted 可按工具/用户来源拆分。

缺口：

- 没有“未触发决策点”的完整人工标注，100 决策点也是合成/摘录标签，不能当真实流行率。
- 24 会话重放（`eval/results/workload-replay-v9.json`）：29 needs，1 次注入；修复前 56 needs、0 注入。数字差异受 task frame/去抖影响，不能直接称为“漏检减少”。
- 42% 用户消息是 delegated brief，当前没有结构化区分；需要独立标注集。
- 触发集中在长任务 brief 与工具失败；成功工具结果的窄触发刚接入。

## 3. E2 Fact Retrieval

已有结果（100 任务，2026-11-29/30 快照；真实语料与检索顺序会漂移，跨日期数字不可直接比较）：

| 方法 | Recall@5 | Recall@64 | 备注 |
|---|---|---|---|
| Topic-only | 0.439 | — | 生产默认 route=find Top5 |
| Dense fact | 0.7805 | 0.9756 | 隔离 FactIndex |
| BM25 fact | 1.00 | 1.00 | 关键词泄漏，不作生产证据 |
| Hybrid RRF | 1.00 | 1.00 | 同上 |
| Topic+Hybrid | 1.00 | 1.00 | 544 候选 |

真实 Topic Top5 候选池 A–F/G/H 对照：E_reflex 只注入 17/100 任务、18 事实，task 级注入精度 1.00，但 expected fact 0.70（oracle 候选池口径为 1.00）。

缺口：

- 95.12%/100% 是离线/关键词泄漏结果，不能当生产能力。
- 真实 Fact API v2 的 lexical 检索 recall 仅 1/41（D-104），不作为候选主路径；真实 Topic 深度 5/8/14 recall 0.2927/0.3659/0.6341，与冻结快照 0.439 的差异来自快照漂移。
- 需要冻结同一知识快照、查询与标签，避免候选漂移；尚无 semantic sufficient set 与 held-out 改写。

## 4. E3 Fact Correctness

现有对抗案例：

- P021 元事实（评论里提 topK=5）被标为可注入；已由 assertion/meta 过滤部分处理。
- P033 弱证据；P036 旧值（900→300）；P035 三个 max_concurrent 概念混用；P047 实体归属。
- 40 条 coverage 样本 + 20 条旧人审样本；不是完整 E3 对抗集。

2026-12-01 新增 `eval/binding-cases.json`：78 条合成对抗案例（60 注入 + 18 弃权对照），覆盖同名不同实体、同实体不同属性、单位、版本/当前、当前/建议、配置/物理能力、条件、元事实、否定假设，以及 owner/unit/condition/stale/meta-hypothesis 的明显错配弃权。生产选择器在 oracle 候选池上 78/78；期间修复“整条事实单位污染多键事实”的真实回归，v2 oracle 恢复 1.00。证据 `eval/results/binding-benchmark.json`、`eval/results/selection-v2-20261201-binding-fixed.json`；D-120。

2026-12-01 的 78 条绑定集覆盖 9 类对抗（同名不同实体、同实体不同属性、单位、版本、当前/建议、配置/物理能力、条件、元事实、否定假设）与 18 条弃权对照，生产选择器在 oracle 候选池上 78/78；期间修复“整条事实单位污染多键事实”的真实回归（v2 oracle 恢复 1.00）。

仍缺：

- 需要“可接受事实集合”而不是单一 Fact ID 评分；绑定集只测 oracle 候选池，不测真实检索与歧义问题弃权。
- 50 个 Evolution 序列由 Memory Ops 负责（E8），Reflex 只测消费侧。

## 5. E4 Context Awareness

8 个旧合成场景：8/8（S3“语义等价改写”由窄守卫修复）。2026-12-01 新增 80 条基准（8 态 × 10，assistant_curated，lexical）：修复前 70/80，10 条 partially_known 被误判 fully_known；改为“全部 fact pairs 与 numbers 被覆盖才算 known”后 80/80，KnownSuppressionRate 1.00、NovelKnowledgeRecall 1.00、FalseSuppressionRate 0。真实 active 已逐项取得 unknown/known/语义等价/partial/condition/conflict/outdated/compaction visibility_unknown 的单例证据（`docs/CONTEXT_AWARENESS_EVALUATION.md` §4）。仍缺：真实模型/真实工作负载下的大样本统计，以及 80 条案例的独立人审。证据 `eval/results/context-benchmark.json`；D-121。

## 6. E5 Memory Gain

MG1–MG7 结构场景 7/7；2026-12-01 新增 40 条 8 类基准（multi_need_dedupe、tight_budget、known_overlap、dependency_closure、evidence_ordering、empty_set、rent_ordering、known_dependency），生产选择器 40/40（inject 30、abstain 10、1,274 tokens）。期间修复协调属性问句解析（“默认值和上限分别是多少”）。仍为合成标签 + oracle 候选池，没有真实任务收益；Validity Gate 先于 Gain。

## 7. E6 Runtime Delivery

Shadow 指标已实现：OTR（注入与候选分开口径）、p50/p95、租金、按刺激源分布、工具触发计数。E6 只用真实审计日志：Shadow 40 条 need 候选按时 11/迟到 24/从未 5（OTR 0.275、最终可得 0.875）；active 5 目录 202 条 need 按时 86/迟到 86/从未 30（OTR 0.426、最终可得 0.852），40 次注入落账 p50 5 ms/p95 8 ms。当前窗口按代码版本切分；跨版本不得混算。尚无 14 天完整窗口。

## 8. E7 Task Performance

2026-12-01 扩展为 9 个真实配置问题的 A/B/C/D pilot（`docs/E7_TASK_PERFORMANCE.md`）：A 无记忆 0/9；B Reflex active + FactIndex 5/9（严格可比 6 任务 5/6），6 个会话有注入，5 个 success 均注入期望事实；D 每次工具后无差别检索 0/9（7 个任务有注入，注入 topic 原始片段），说明有检索/有注入本身不等于收益；P Proposed + Memory Gain（knowledgeWeight 0.2）与 B 结果和注入事实完全相同，本组任务未触发增益项差异；C 官方 Auto Recall 只跑 T1/T5/T7，0/3 且 1 次 200 s 超时。B 唯一 wrong 的 T2 无注入（gap_not_covered），属弃权后模型幻觉；T4 注入同一 ambiguous 事实；T6 两臂都答错。每任务每臂 1 次、非盲测、4B 模型、assistant 审计，不是统计 Task Success；仍需 Proposed Reflex+Memory Gain、50 任务与人工判分。

## 9. E8 与 Memory Ops 的边界

Reflex 只提供：知识有效性消费、反馈 handoff、候选失效。知识整合/纠正/演进由 Memory Ops 验证；Reflex 不宣称 E8 结果。

## 10. 当前结论

- 机制链路已实现并有隔离证据；E1–E7 均有可复跑基准，但全部是 Partial：标签多为 assistant_curated 或真实会话摘录，E3/E5/E7 使用 oracle/小样本，E6 非受控 A/B，E8 由 Memory Ops 负责。
- 不能把 100 题 1.00、95.12% 或注入次数当作 Task Success；E7 的 3/6 也不是统计成功率。
- 生产 Active/Tier2 保持关闭。
