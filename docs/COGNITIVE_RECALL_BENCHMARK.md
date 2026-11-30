# Cognitive Recall Benchmark（E1–E8）

**状态**：Benchmark design + partial measurements；E7 已加入本地模型 pilot；**未完成独立验收**
**日期**：2026-11-30
**依据**：m22514 八层评测要求；m23354 继续 E1–E8 与 A/B/C/D/Proposed 对照
**原则**：开发集/独立测试集分离；不针对 100 题调规则；Mock LLM 只作契约验证；真实收益需真实模型。

## 1. 分层定义

| 层 | 问题 | 主要指标 | 当前数据 | 状态 |
|---|---|---|---|---|
| E1 Need Detection | 是否存在真实知识缺口？ | Precision/Recall（按决策点） | 32 会话 / 75 needs 的重放；无全量标注 | Partial |
| E2 Fact Retrieval | 能否找到必要事实？ | Recall@5/@64、MRR、延迟、索引成本 | v2 100 任务 Topic/Dense/BM25/Hybrid；隔离 Registry | Partial |
| E3 Fact Correctness | 事实是否正确/适用？ | 答案级正确率、可接受集合、证据/版本正确 | 40 场景 + 20 人审样本；P035/P036/P047 案例 | Partial |
| E4 Context Awareness | 上下文是否已知？ | KnownSuppressionRate、NovelKnowledgeRecall | 8 状态合成场景 8/8；真实 active 八态逐项有单例证据；无大样本 | Partial |
| E5 Memory Gain | 该不该注入/注入多少？ | 组选择质量、空集正确率、token 租金 | MG1–MG7 结构场景 7/7 | Partial |
| E6 Runtime Delivery | 是否按时送达？ | On-time Recall Rate、p50/p95 | Shadow 观测（视窗口） | Partial |
| E7 Task Performance | 是否改善真实任务？ | Task Success、Wrong Decisions、历史利用率 | 本地 Ollama 真实模型 pilot：A 0/6，B 修复后明确成功 3/6（T1/T2/T5）、ambiguous 2/6、failure 1/6；非盲测、非人审 | Partial |
| E8 Memory Evolution | 长期知识是否演进正确？ | 整合/纠正/取代正确性 | Reflex 只做消费侧；Memory Ops 负责 | Out of scope (handoff) |

## 2. E1 Need Detection

已知测量：

- 24 会话重放（`eval/results/workload-replay-v9.json`）：29 needs，1 次注入；修复前 56 needs、0 注入。数字差异受 task frame/去抖影响，不能直接称为“漏检减少”。
- 32 会话重放：75 needs（R2 16、R12 12、R7 11、R1 12、R3 14、R4 10），3 次注入。
- 桌面 Shadow：窗口内 pre-step 次数、need_admitted 可按工具/用户来源拆分。

缺口：

- 没有“未触发决策点”的完整人工标注，无法计算真实 Recall。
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
- 真实 Fact API 检索的 recall 尚未在独立标注集上测。
- 需要冻结同一知识快照、查询与标签，避免候选漂移。

## 4. E3 Fact Correctness

现有对抗案例：

- P021 元事实（评论里提 topK=5）被标为可注入；已由 assertion/meta 过滤部分处理。
- P033 弱证据；P036 旧值（900→300）；P035 三个 max_concurrent 概念混用；P047 实体归属。
- 40 条 coverage 样本 + 20 条旧人审样本；不是完整 E3 对抗集。

2026-12-01 新增 `eval/binding-cases.json`：78 条合成对抗案例（60 注入 + 18 弃权对照），覆盖同名不同实体、同实体不同属性、单位、版本/当前、当前/建议、配置/物理能力、条件、元事实、否定假设，以及 owner/unit/condition/stale/meta-hypothesis 的明显错配弃权。生产选择器在 oracle 候选池上 78/78；期间修复“整条事实单位污染多键事实”的真实回归，v2 oracle 恢复 1.00。证据 `eval/results/binding-benchmark.json`、`eval/results/selection-v2-20261201-binding-fixed.json`；D-120。

仍缺：

- 80 条 Knowledge Awareness、40 条 Memory Gain、100 个 Need 决策点、30 个 Runtime、50 个 Task、50 个 Evolution 序列。
- 需要“可接受事实集合”而不是单一 Fact ID 评分；绑定集目前只测 oracle 候选池，不测真实检索与歧义问题弃权。

## 5. E4 Context Awareness

8 个旧合成场景：8/8（S3“语义等价改写”由窄守卫修复）。2026-12-01 新增 80 条基准（8 态 × 10，assistant_curated，lexical）：修复前 70/80，10 条 partially_known 被误判 fully_known；改为“全部 fact pairs 与 numbers 被覆盖才算 known”后 80/80，KnownSuppressionRate 1.00、NovelKnowledgeRecall 1.00、FalseSuppressionRate 0。真实 active 已逐项取得 unknown/known/语义等价/partial/condition/conflict/outdated/compaction visibility_unknown 的单例证据（`docs/CONTEXT_AWARENESS_EVALUATION.md` §4）。仍缺：真实模型/真实工作负载下的大样本统计，以及 80 条案例的独立人审。证据 `eval/results/context-benchmark.json`；D-121。

## 6. E5 Memory Gain

MG1–MG7：双 need 去重、紧预算整组拒绝、已知事实移除、依赖闭包、3 组枚举、legacy/group、空集弃权。结构正确，但没有真实任务收益；Validity Gate 现在先于 Gain。

## 7. E6 Runtime Delivery

Shadow 指标已实现：OTR（注入与候选分开口径）、p50/p95、租金、按刺激源分布、工具触发计数。当前窗口按代码版本切分；跨版本不得混算。尚无 14 天完整窗口。

## 8. E7 Task Performance

已用本地 Ollama `qwen3.5:4b-32k` 做 n=6 pilot（`docs/TASK_SUCCESS_PILOT_REPORT.md`）：A 无记忆 0/6；B Reflex active + FactIndex 在标签审计后明确成功 2/6，修复 T2/T3 暴露的机制缺陷后复跑为 3/6（T1/T2/T5），ambiguous 2/6（T3/T4），failure 1/6（T6）。这不是统计 Task Success，也不是官方 Auto Recall 基线；仍需 A 无记忆 / B 官方 Auto Recall / C 官方+主动检索 / D 每次工具后检索 / Proposed Reflex+Memory Gain 的同条件真实模型对照、50 任务与人工判分。

## 9. E8 与 Memory Ops 的边界

Reflex 只提供：知识有效性消费、反馈 handoff、候选失效。知识整合/纠正/演进由 Memory Ops 验证；Reflex 不宣称 E8 结果。

## 10. 当前结论

- 机制链路已实现并有隔离证据；E1–E7 均为 Partial（E7 仅有 n=6 本地模型 pilot，E8 由 Memory Ops 负责）。
- 不能把 100 题 1.00、95.12% 或注入次数当作 Task Success；E7 的 3/6 也不是统计成功率。
- 生产 Active/Tier2 保持关闭。
