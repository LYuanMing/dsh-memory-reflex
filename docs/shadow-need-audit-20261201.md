# Shadow 需求质量审计（2026-12-01）

**范围**：`D:/OpenVikingData/_work/reflex-shadow-window/audit`，since `2026-11-29T11:12:08Z`，codeVersion `4ecc01b`，截至 `2026-11-30T21:28Z`。  
**口径**：40 条 `need_admitted`；匹配对应 `pre_step_decision` 的候选池与弃权原因；候选 ID 按 `eval/snapshot-v2/facts.jsonl` 映射（620 个唯一 ID 中 341 个可映射，55%）。  
**标签来源**：assistant_curated，不是人审。

## 1. 汇总

| 项目 | 数量 |
|---|---|
| admitted need | 40 |
| 注入 | 0 |
| 弃权原因 `no_candidates` | 29 |
| 弃权原因 `gap_not_covered` | 11 |
| focus 为通用/临时词（`code`、`TypeError`、`danger-full-access`、`LYM`、`这里` 等） | 18 |
| 自动标记的潜在选择遗漏 | 3 |
| 人工复核后成立的选择遗漏 | **0** |

## 2. 3 个自动标记案例的复核

| need | focus | 自动标记原因 | 复核结论 |
|---|---|---|---|
| `need-c6159fea-372b-4d94-bf9d-8fac58a3e49e` | `danger-full-access` | 候选事实含该词 | **假阳性**：候选事实讲的是 `ov language` 在 danger-full-access 下仍报 os error 5，与 run_code 语法错误无关 |
| `need-94ea4f34-6e69-4b50-bd09-90fbf8b10a53` | `LYM` | 候选事实含用户路径 | **假阳性**：路径片段不是知识主题；该 need 是 pwsh 读会话文件的 JS 异常 |
| `need-ec5330c8-1032-434a-9716-0e7830fb2f0b` | `danger-full-access` | 候选事实含该词 | **假阳性**：同上，语法错误没有知识库覆盖 |

三例的 need 都是本 agent 自己的代码/命令语法错误，focus 从错误文本里抽到的是环境词或路径，不是可检索实体。没有发现“知识存在但被选择器丢弃”的证据。

## 3. 29 条 `no_candidates` 的机制

以 `need-092a5962-66e2-4403-a196-a9713c854569` 为例（turn 41 / step 62–63，blocking recovery）：

- step 62 工具失败，R3 准入 recovery/failure_cause，focus `code`。
- 同一回合已有 3 条 blocking need；`sync_turn_suppressed` 记录 `why=budget_exhausted`（每回合同步后端调用上限 1 次，§4.4）。
- 异步召回 3,122 ms 后才就绪（`async_recall_ready` 108 facts），此时 step 63 的 pre-step 已经用空候选池做了 `no_candidates` 弃权。
- 下一步 `abstain_no_gap_coverage` 记录 64 个候选，说明候选池后来确实存在，不是“知识库没有”。

因此 `no_candidates` 主要是**决策时点与异步召回/同步预算的时序差**，不是检索层空结果，也不是选择器把已到候选全部拒绝。该行为符合 v3.1 的“异步只产候选、pre-step 唯一注入、同步每回合最多 1 次”约束；它同时说明：blocking need 在同步预算耗尽时无法在当步获得知识，这是设计限制，不是本窗口能证明的质量缺陷。

## 4. 结论

- 本窗口 0 注入**不能**被解释为“正确弃权率 100%”：29/40 在决策时点没有候选，18/40 的 focus 是通用/临时词，窗口主要是本 agent 自己的诊断负载。
- 也没有证据表明存在系统性选择遗漏：3 个自动标记全部是 focus 词面子串造成的假阳性；11 个 `gap_not_covered` 的候选池里没有覆盖 failure_cause 的当前知识。
- 需要真实用户工作负载、更多 blocking need 和更长窗口，才能估计“正确弃权/必要注入”比例；不能用本审计给生产 Active 放行。
- 生产 Active/Tier2 保持关闭。

## 5. 证据

- `eval/audit-shadow-needs.mjs`：审计脚本。
- `eval/results/shadow-need-audit-20261201.json`：40 条逐条记录（need、focus、candidateCount、mappedCandidates、reason、candidatePreview、flags）。
- `eval/review/shadow-window.json`：1.43 天 / 6,652 决策 / 27 session。
