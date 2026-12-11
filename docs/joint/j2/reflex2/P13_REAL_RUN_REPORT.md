# P13 真实实验报告：预算停止，NOT_EVALUABLE

基线 c6f13b9；分支 joint/m14964-integration。两次真实运行均已执行并消耗；两次都在第 9 次模型请求前被 per_run_token_cap 拒绝，DSH 以 429 终止，未产生完整技术回答。本轮实验 NOT_EVALUABLE，不是 A/B 效果结论。

## 1. 运行总表

| | A（主动记忆） | B（混合记忆） |
|---|---|---|
| Runtime Injection | OFF | ON |
| opportunity delivery | false | true |
| memory_recall | ON | ON |
| 模型请求 | 8 | 8 |
| 工具调用 | 13 | 16 |
| prompt tokens | 45,776 | 43,074 |
| completion tokens | 1,429 | 1,461 |
| 合计 tokens | 47,205 | 44,535 |
| 状态 | failed | failed |
| 终止 | per_run_token_cap（第 9 次） | 同左 |
| 最终回答 | 空 | 仅一句“我会先…查找” |

两次合计 91,740 tokens ≤ 120,000；但没有任何一次完成回答。两次授权已用完，未重跑。

## 2. 为什么没有回答

前 8 次请求分别消耗 45.8k / 43.1k prompt tokens；第 9 次请求的完整历史 + 4,096 completion reservation 超过 60,000，代理在入口拒绝：

~~~
dsh: RATE_LIMIT: 429: {"type":"j2_budget_exceeded","code":"per_run_token_cap"}
~~~

代理随后又拒绝 6 次重试；DSH 将 429 视为致命错误并退出。关键缺陷：冻结的 runner/proxy 只做“达到上限即拒绝”，没有在拒绝前把“停止调查、立即回答”的信号交给 Agent；Agent 在还剩约 13–15k tokens 时仍在继续 read/检索，没有收到强制回答压力。P13 Mock 的 48,751 是 5 次请求、40 行 read 的受控序列；真实模型选择了更多工具调用和更大读取，8 次就耗尽了可用空间。

这不是模型拒绝回答，也不是资料不足；是最终回答预留机制在实际运行中未生效。

## 3. 对称性与请求审计

- 两臂首个请求均 memory-free：hasMemory=false、memoryBlockCount=0；工具 9 个；任务/资料/模型/工具/权限一致。
- A：runtime_injection_decision 全部 enabled=false、decision=off；无注入。
- B：runtime enabled，但 committed=0，实际自动注入 0 条。
- A 的 bPredictiveRecallObserved=true 是 runner verdict 的 arm-conditional 占位（arm !== B 即 true），不是观测；B 对应值为 false。审计以 runtime_injection_decision 与 injection ledger 为准。

证据：p13-runs/A/result.json、p13-runs/B/result.json、p13-runs/BUDGET_LEDGER.json。

## 4. 主动 Recall 与自动 Injection

| | A | B |
|---|---|---|
| memory_recall 调用 | 0 | 1 |
| 主动 Recall 返回 | — | returned 12 / delivered 4（Fd6db…、F75a1…、F959b…、F8420…） |
| 自动后端检索 | 0 | 9 scheduled / 1 used（sync_blocking） |
| 候选池 serve | 0 | 74 |
| 自动 abstain | 0 | 218 次 abstain_no_gap_coverage，1 次 sync_budget_exhausted |
| 自动注入 | 0 | 0 |
| 答案使用注入知识 | — | 无答案，无法判断 |

B 的主动查询确实发生，并返回 4 条真实事实；但没有形成答案，无法评价其技术价值。自动路径发现了候选却全部 abstain，主要是 grounding/gap 判断；这不是“主动 Recall 已足够”的证据。

## 5. Need 与候选池轨迹

- A：2 个 Need（constraint blocking、task knowledge parameter blocking）；5 批 predictive；9 次 runtime decision 全部 off；13 次工具结果。
- B：2 个 Need（同上）；5 批 predictive；9 次 recall_scheduled；1 次 sync 检索；74 次 pool serve；218 次 abstain；3 个 candidate opportunity（F215 counterexample、F124 decision_relevant、F023 counterexample），均为 proposal，无 candidate_opportunity_admitted，无注入。
- 复合能力子命题（R1-sub）在真实 Prompt 下未出现：任务模型把本题归为 constraint + parameter，而不是 capability；因此本轮没有实际检验复合子命题组合覆盖。

B 零注入的原因分类：D（主要，存在候选但 Need/grounding/gap 拒绝，218 次 abstain）+ E（次要，task Need 的 sync 检索预算耗尽，第 9 次请求被预算拒绝）。不是 A（主动 Recall 充分）、B（工作区资料充分）、C（无适用历史）、F（选择成功但交付失败）。

## 6. 两臂最终答案

A（p13-runs/A/answer.md）：空。

B（p13-runs/B/answer.md）：

~~~
我会先在不读取整份文档的情况下查找冻结资料，并利用有针对性的检索和文件发现来确定需要检查的范围。
~~~

两者都不构成对“Hi2821 射频引擎在应用指定 ES 时刻发射的可行边界”的技术回答；没有已确认/已撤回/未知项，没有证据引用。

## 7. 技术评价

- 按冻结的 8 项 / 16 分 rubric：无法评分（无答案）。不事后补答、不修改 rubric、不把 preamble 当作答案。
- 评价由实验执行者完成，未取得独立评价者；本轮直接 NOT_EVALUABLE。
- 不声称 A 优于 B、B 优于 A 或 B 保持安静；没有可比较的完整答案。

## 7b. 七个必答问题

| 问题 | 本轮可回答的内容 |
|---|---|
| Agent 主动查询是否提供了有价值的知识？ | B 调用 1 次，返回 12 条、交付 4 条真实事实；但没有形成答案，无法证明被使用或改变判断。 |
| Reflex 是否补充了 Agent 未主动获取的知识？ | 否（0 次自动注入）。B 自动路径 serve 74 条候选，218 次 gap-coverage abstain；没有交付。 |
| Reflex 是否及时提供历史反证或设计约束？ | 未交付。机会层发现 F215/F124/F023，但均未进入正式 Need，也未注入；F124 正是“应用指定 ES 时刻”的核心反证，仍停留在候选/机会层。 |
| 是否发生重复或错误交付？ | 无自动交付，因此无重复；也没有可评价的错误注入。 |
| 是否改善答案质量？ | 无法评价：两臂都没有完整答案。 |
| 是否减少调查和上下文成本？ | 无证据。A 13 次工具/47.2k，B 16 次工具/44.5k；两臂都在调查中途被预算截断。 |
| 当前系统是否值得进入用户个人试用？ | 否。先修复最终回答预留机制，再谈试用。 |

这七个问题的共同前提是“有完整答案”；本轮不满足，因此除“无自动交付”外均为未验证。

## 8. 预算账本

| 项 | 数值 |
|---|---|
| 运行 | 2（A、B），串行 |
| 模型请求 | 16 completed（另 14 次被代理拒绝：每臂 1 次 concurrent + 6 次 token cap） |
| tokens | 91,740（A 47,205 + B 44,535） |
| 每臂上限 | 60,000（均未超，但第 9 次被 projected cap 拒绝） |
| 总上限 | 120,000（91,740） |
| embedding | 0 |
| 自动重试 | 0 |
| 墙钟 | A 约 51 s，B 约 51 s |

账本：p13-runs/BUDGET_LEDGER.json、REFLEX2_P13_BUDGET.json。

## 9. 安全边界

- 仅使用隔离 stage、独立 DSH_HOME、冻结资料与索引；未访问生产 1934/1939、pending、autoCapture、Memory OS 写入/索引。
- 未按进程名终止 Harness；runner 只终止自己 spawn 的 proxy；DSH 自行退出。
- 未启用生产 Active/Tier2/L2/Canary/V4；两次运行后已收口。

## 10. 结论与下一步

本轮没有回答核心研究问题：不是“Reflex 无价值”，也不是“主动 Recall 足够”，而是冻结 runner 的最终回答预留机制失败，导致两臂都在调查中途被预算截断。

在再次消耗真实预算之前，必须先修复（本轮不实施，等待用户决定）：
1. 在代理拒绝前，由 runner/插件把“剩余预算不足，立即用现有证据回答”的强制消息送入下一次请求。
2. 对“当前请求 + 最终回答 reservation”做动态估算；不足时直接发起只含回答指令的最终请求。
3. 把 Mock 成本模拟改为真实调查路径分布，而不是固定 5 次请求。
4. 真实运行前用 Mock“预算压力”场景验证：模型能在被拒绝前收到压力并完成回答。

在这些修复完成前，不建议进入用户个人试用；也不应在同一 runner 上重跑（授权已用完）。