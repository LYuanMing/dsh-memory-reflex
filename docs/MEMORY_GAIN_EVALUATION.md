# MEMORY_GAIN_EVALUATION — 多组选择与边际知识增益

状态：Implemented / Tested / Synthetic-Validated。默认 groupGeneration.enabled=true，knowledgeWeight=0；生产 Active 未放行。
生成时间：2026-11-29T15:53+08:00

## 1. 解决的问题

旧选择器 seedCap=1：先选一个事实，再计算 V，V 只是事后数字，无法比较“单事实组 / 多事实组 / 带依赖组”。m14558 改为：

    Grounding 硬门
      → 适用性
      → 已知知识过滤
      → 有限可行组枚举（单事实 + 2..maxSeedFacts）
      → 依赖闭包
      → 冲突/冗余
      → 边际知识增益
      → V 比较
      → 预算装配（组原子，不截断）
      → 空集允许

实现：core/select/groups.mjs；core/select/value.mjs 增加 knowledgeGain；core/select/pipeline.mjs 使用组排序并使用 claimed 防止跨 need 重复。

## 2. 公式与边界

- 组净收益：V = B - rent - risk；B 由 blocking/evidence/uniqueness/gapCoverage 组成；rent 与事实 token 数相关；risk 含证据/适用性惩罚。
- 边际知识增益：gain = 1 - Π(1 - increment_i)，increment 来自 Context Knowledge Awareness。
- 排序：rank = V + knowledgeWeight × gain；默认 knowledgeWeight=0，避免未校准权重改变生产行为；实验场景用 0.2。
- 仍要求 K(S,q) 覆盖；完全已知组拒绝；预算超限整组拒绝，不截断。

## 3. 场景结果

eval/memory-gain-scenarios.mjs（合成控制）：

| 场景 | 结果 | 说明 |
|---|---|---|
| MG1 两个 need 争同一事实 | 注入 1 次，第二个 already_selected | claimed 生效 |
| MG2 组超注入预算 | abstain，组被拒绝 | 不截断 |
| MG3 组内完全已知 + 新事实 | 已知事实移除，保留新事实 | 组级已知过滤 |
| MG4 依赖闭包 | 组为 [F-dep, F-base] | 依赖被闭合 |
| MG5 组枚举 | 3 组（1/1/2 条），top rank 1.183 | 不再只看第一个 seed |
| MG6 legacy vs group | 本次选择相同 | 单事实场景不足以体现差异 |
| MG7 空候选 | abstain/no_candidates | 允许空集 |

结果：eval/results/memory-gain-scenarios-v1.json，SHA256 47B38680879860639023FFD5D684ADB28B8586617BCF919053B216B9B728F9D4。

## 4. 测试覆盖

test/unit/groups.test.mjs 共 10 条：多 seed、全已知拒绝、pipeline fully_known_context、至少一个新颖仍注入、跨 need 不可重复、旧版本值不注入、预算整组拒绝、部分已知只注入缺失事实、已知依赖不重复注入、packing 按 rank。
test/unit/value.test.mjs 覆盖 decisionUtility 与 legacy V；app 集成测试覆盖 active/shadow 路径。

## 5. 没有证明的事

- MG6 没有出现选择差异：真实收益需要在多候选、多 need、紧预算的真实负载上验证；本轮只证明机制路径存在。
- knowledgeWeight 未校准；0.2 只是实验值，不是生产权重。
- 组枚举上限 maxSeeds=4 / maxSeedFacts=2 / maxGroups=8 是成本控制，不是最优值。
- 合成场景不是人审 benchmark；不能报告“注入率下降”作为成功。
- 未与 Task Success 关联；不能声称提高任务成功率。

## 6. 复现

    cd D:/OpenVikingData/dsh-memory-reflex
    ELECTRON_RUN_AS_NODE=1 "D:/DSHarness/DeepSeek Harness.exe" eval/memory-gain-scenarios.mjs
    ELECTRON_RUN_AS_NODE=1 "D:/DSHarness/DeepSeek Harness.exe" --test test/unit/groups.test.mjs test/unit/value.test.mjs

## 7. 结论

seedCap=1 的路径问题已修复：选择器现在实际比较有限可行组，并在组级执行依赖、已知知识、预算和风险约束。当前只能标记 Implemented / Tested / Synthetic-Validated；生产权重、真实收益与多 Need 负载仍需联合评测。


## 8. Validity 先于 Gain（m23354，2026-11-30）

- Knowledge Validity Gate 在 Memory Gain 之前运行：已确认失效/被取代/不合格的事实不进入组枚举与增益计算，不能因高收益或低租金被注入。
- 选择器内 `validityGate` 在 `necessityGate` 之前；组装配前仍有 `revalidateGroups`，避免并发 generation 变化把旧事实带进事务。
- 本报告此前的 MG1–MG7 结构结果仍然成立，但均未包含真实 lifecycle/supersession；不得把“结构正确”写成“失效知识已被生产验证”。
- 相关证据与限制见 `docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md`。

## 9. KSC v2 real-DSH case (2026-11-30)

In session `session-302255ea-aa96-4eeb-83ed-adb08645abde` (headless, shadow, mock LLM), the v2 Fact API supplied an assertion from `context-notes.md` that was absent from the Topic Top-1 (`maxTopics=1`, Topic Top-1 `dsh-runtime-and-mcp.md`). The selector chose exactly one group: `asrt-3be237853d0e0d3e1808` (local `F061`), 173 framed tokens, step 2. The fact was marked `validityConditional` with reason `evidence_not_current`; the injection block therefore said "条件化参考，使用前需核验" rather than presenting it as a current value. Step 3 had `known=1`, `needs=[]`, and no second injection.

This is a real-path gain case in the narrow sense: a candidate outside Topic Top-1 entered the selector through the v2 path and was chosen as a single atomic group. It is **not** a multi-group competition, not a tight-budget case, and not evidence of task benefit. The LLM was a mock; the session was shadow, so no injection was persisted.

## 10. Limits added by the v2 run

- The v2 corpus is `partial` and the assertion search is lexical; a single successful `max_concurrent` query does not establish general recall.
- No real multi-need, tight-budget case was produced with v2. MG1–MG7 remain synthetic.
- The selected v2 fact was conditional, not current; the gain is for a conditional reference, not a verified current value.
- The observed 173 tokens include the injection frame; the fact statement itself is shorter. Do not compare this number directly with the fact-only token counts in the synthetic scenarios.
- Production `groupGeneration`, `knowledgeWeight`, and Active remain off/unchanged.
