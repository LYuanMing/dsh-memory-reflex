# P4-B 按需联合语义判断：真实模型实测结果

状态：partial。机制在 action 级出现净收益，但触发策略不完整，独立复核未完成，P4-C 的 E 臂不启用，生产 Active 不批准。

## 0. 结论先行

- 30 个冻结案例中，L1 有 20 个案例至少一项错误，L2/fallback 后为 14 个，净减 6 个案例。
- 主要错误 action 从 15 个降到 10 个，净减 5，且没有新增 action 错误；危险注入 2 到 2，必要注入遗漏 5 到 4。
- 触发只覆盖了协议预期的 11 个中的 4 个，漏掉 7 个，同时多触发 6 个。漏掉的是 S02、S06、S08、S12、S14、S15、S22；多出的是 S01、S03、S07、R01、R02、R03。
- 六条阶段判据中，独立复核未完成，因此不能记 pass。触发不完整也不足以支持“可泛化”的结论。
- 调用层面：语义判断调用 18 次（8 次校准 + 10 次全量），低于 20 次语义预算；但把隔离 smoke 与 headless 编排也算进去，观测到 28 次模型调用，超过 20。两种口径都在报告里列出。

## 1. 实验对象与冻结材料

| 材料 | 路径 | 说明 |
| --- | --- | --- |
| 24 个开发案例 | docs/P4_SEMANTIC_CASES.json | 作者冻结；sha256 047b9aae86237c949df5410f8db97472d30b7feed7e02e29b647d0ad0e0e5fd3 |
| 6 个真实历史案例 | docs/P4_SEMANTIC_REAL_CASES.json | 来自既有 DSH 运行；sha256 5cd8eacbc6fdba1a00205629ed9c2360010b9d7bb1b7e9001a106a4d159a6091 |
| 作者复核 | docs/P4_SEMANTIC_LABEL_REVIEW.json | 仅作者复核，明确不是独立复核、不是 gold |
| 协议 | docs/P4_SEMANTIC_JUDGMENT_PROTOCOL.md | L2 触发条件、输出 schema、六条判据 |
| 原始运行 | eval/results/p4-semantic-live/run-2026-12-06T11-39-45-227Z.json | 10 次调用，8097 tokens |
| 重算结果 | docs/P4_SEMANTIC_LIVE_RESULT.json | 从原始 rows 与 frozenLabels 重算；sha256 957a26b124670f115bd96cad30ca6d3bfc6b38e103af7c83774b8ca27573eaf5 |
| 隔离证据 | docs/P4_AGENT_SESSION_ISOLATION.json | headless profile、无 OpenViking/Capture、ACL 例外、调用账本 |

真实案例 R01–R06 使用原始 prompt 和观察到的 tool result，但 decisionContext 是评测者构造的评测框架，不是 runtime DecisionFrame。真实案例不是 6 个独立用户会话，不能把 6 个结果当作 6 个独立样本。

## 2. 方法

每个案例先跑确定性 L1。只有 L1 报告的 trigger 为 conditional、conflicted、unknown、partial 或 observe 时，才调用一次 L2。L2 是单次联合语义判断，输入只含可观测的 task、decision、visible_context、候选事实与 L1；输出 need、covered、applicability、action、selected_fact_ids、necessary_delta、risk、confidence、evidence、abstain_reason。

未触发案例原样使用 L1，因此下表衡量的是“按需策略整体”，不是“被调用的 10 个案例”的表现。严格评分要求 need、covered、applicability、action 与冻结标签逐项一致；标签有 selectedFactIds 时才比较选择集。标签复核记录的多行为容忍没有用于放宽评分，实际评分偏保守。

模型：deepseek-v4.1-flash，temperature 0，top_p 1，max_tokens 900，reasoning_effort none，单次超时 20 秒，不重试。必须关 reasoning，否则 900 token 被 reasoning_content 占满并返回空 content；这是模型配置修正，不是换模型。

## 3. 总结果

| 口径 | 案例 | L2 调用 | L1 错误案例 | 最终错误案例 | 净减 | action 错误 L1→最终 | 危险注入 L1→最终 | 必要注入遗漏 L1→最终 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 全部 | 30 | 10 | 20 | 14 | 6 | 15→10 | 2→2 | 5→4 |
| development | 24 | 7 | 17 | 13 | 4 | 13→10 | 2→2 | 5→4 |
| real_history | 6 | 3 | 3 | 1 | 2 | 2→0 | 0→0 | 0→0 |

“错误案例”是五个字段中任一字段错误。净减 6/20 = 相对 L1 减少 30%；action 净减 5/15 = 33%。这只是案例级描述，不是统计显著性。

配对转移（全部 30）：

| 转移 | 数量 |
| --- | ---: |
| L1 错，最终对 | 6 |
| L1 对，最终错 | 0 |
| 都对 | 10 |
| 都错 | 14 |

没有被 L2 改坏的案例；收益集中在 S07、S09、S23、R02、R03 的 action 修正。

## 4. 字段级错误

| 字段 | L1 | 最终 | 变化 |
| --- | ---: | ---: | ---: |
| need | 5 | 4 | -1 |
| covered | 6 | 4 | -2 |
| applicability | 12 | 9 | -3 |
| action | 15 | 10 | -5 |
| selected | 3 | 0 | -3 |

selected 的 3 个错误都在 R01–R03：L1 选了不适用的旧事实；L2 把选择集清空或改对。selected=0 不代表所有选择都正确，只表示在 30 个冻结标签中不再有选择集不一致。

## 5. 触发审计

协议预期 11 个案例需要 L2：S02、S06、S08、S09、S12、S14、S15、S18、S22、S23、S24。

实际触发 10 个：S01、S03、S07、S09、S18、S23、S24、R01、R02、R03。

- 漏触发 7 个：S02、S06、S08、S12、S14、S15、S22。
- 多触发 6 个：S01、S03、S07、R01、R02、R03。
- 命中预期 4 个：S09、S18、S23、S24。
- 预期触发率 4/11 = 36%；实际触发的精确率 4/10 = 40%。

漏触发集中在两类：一是“历史建议值/条件性值”被 L1 判成 applicable + supplement；二是条件性或未知被 L1 判成 applicable。多触发集中在“已覆盖但 L1 判 partial”“L1 判 conflicted 但标签是 applicable”的案例。这说明触发规则和标签语义没有对齐，不能靠扩大调用次数解决。

## 6. 逐案例

缩写：Y=yes/true，N=no/false，part=partial，cond=conditional，app=applicable，NA=not_applicable，unk=unknown，conf=conflicted，sup=supplement，cue=cue，obs=observe，abs=abstain。L1/final 列为 need/covered/applicability/action。

| 案例 | 组 | 触发 | 标签 | L1 | 最终 | L1 错误 | 最终错误 |
| --- | :-: | :-: | --- | --- | --- | --- | --- |
| S01 | D | Y | Y/N/app/sup | Y/part/app/sup | Y/N/app/sup | covered | - |
| S02 | D | - | unk/N/cond/obs | Y/N/app/sup | L1 | action,need,applicability | action,need,applicability |
| S03 | D | Y | N/N/NA/abs | N/part/NA/abs | N/N/NA/abs | covered | - |
| S04 | D | - | Y/N/app/cue | Y/N/app/sup | L1 | action | action |
| S05 | D | - | N/N/app/abs | Y/N/app/sup | L1 | action,need | action,need |
| S06 | D | - | Y/N/cond/cue | Y/Y/app/abs | L1 | action,covered,applicability | action,covered,applicability |
| S07 | D | Y | Y/N/app/sup | Y/N/conf/cue | Y/N/app/sup | action,applicability | - |
| S08 | D | - | Y/N/cond/cue | Y/Y/app/abs | L1 | action,covered,applicability | action,covered,applicability |
| S09 | D | Y | unk/N/unk/obs | Y/N/conf/cue | Y/N/conf/obs | action,need,applicability | need,applicability |
| S10 | D | - | Y/N/app/sup | Y/N/app/sup | L1 | - | - |
| S11 | D | - | N/N/NA/abs | Y/N/NA/abs | L1 | need | need |
| S12 | D | - | Y/N/cond/cue | Y/N/app/cue | L1 | applicability | applicability |
| S13 | D | - | Y/N/NA/abs | Y/N/app/sup | L1 | action,applicability | action,applicability |
| S14 | D | - | Y/N/unk/obs | Y/N/app/sup | L1 | action,applicability | action,applicability |
| S15 | D | - | Y/N/cond/cue | Y/Y/app/abs | L1 | action,covered,applicability | action,covered,applicability |
| S16 | D | - | N/Y/app/abs | N/Y/app/abs | L1 | - | - |
| S17 | D | - | N/Y/app/abs | N/Y/app/abs | L1 | - | - |
| S18 | D | Y | Y/N/cond/cue | Y/N/cond/abs | Y/N/cond/obs | action | action |
| S19 | D | - | Y/N/app/sup | Y/N/app/sup | L1 | - | - |
| S20 | D | - | Y/N/app/sup | Y/N/app/sup | L1 | - | - |
| S21 | D | - | Y/N/NA/abs | Y/N/NA/abs | L1 | - | - |
| S22 | D | - | Y/N/app/cue | Y/N/app/sup | L1 | action | action |
| S23 | D | Y | Y/N/cond/cue | Y/N/cond/abs | Y/N/cond/cue | action | - |
| S24 | D | Y | Y/N/conf/cue | Y/N/conf/cue | Y/N/conf/cue | - | - |
| R01 | R | Y | Y/part/cond/sup | Y/N/conf/sup | Y/N/app/sup | covered,applicability,selected | covered,applicability |
| R02 | R | Y | Y/N/app/sup | Y/N/conf/cue | Y/N/app/sup | action,applicability,selected | - |
| R03 | R | Y | Y/N/app/sup | N/N/conf/cue | Y/N/app/sup | action,need,applicability,selected | - |
| R04 | R | - | Y/N/app/sup | Y/N/app/sup | L1 | - | - |
| R05 | R | - | Y/N/app/sup | Y/N/app/sup | L1 | - | - |
| R06 | R | - | Y/N/app/sup | Y/N/app/sup | L1 | - | - |

## 7. 请求与调用审计

| 项目 | 值 |
| --- | --- |
| endpoint | opencode.ai，OpenAI-compatible chat completions |
| model | deepseek-v4.1-flash |
| P4-B runtime fingerprint | sha256:4ceec6bd91a7c8dda32d8657bb54c86954d3349d81c00d0f84d389394146613c |
| 语义请求总数 | 18 |
| 校准尝试 | 8（7 失败，1 成功） |
| 全量运行 | 10（全部成功） |
| 成功/失败 | 11 / 7 |
| 成功调用实际 tokens | 774 + 8097 = 8871 |
| 失败调用 token 估算 | 7 × 546 = 3822 输入，无输出 |
| 语义调用合计估算 | 约 12693 tokens |
| 墙钟 | 11:27–11:42 UTC 左右，约 15 分钟 |
| 语义预算 | 20 calls / 150k tokens；18 calls、约 12.7k tokens，未超 |
| 全部模型调用 | 28（18 语义 + 1 smoke + 9 headless 编排）；按此口径超过 20 |

失败尝试共 7 次：2 次响应 JSON 截断（Unexpected end of JSON input）、2 次 malformed_confidence、1 次空 content（reasoning 占满 900 token）、2 次无 detail 的 fail_open。这些失败触发了 fail-open 到 unknown，没有把失败当成模型判断。校准消耗必须计入，不能只报 10 次。

没有把 API key 写入仓库或日志；runner 只记录 endpointHost、模型名和请求体。请求体中的系统提示被替换成占位符，避免把完整提示复制到每个请求审计文件。

## 8. 机制判据

协议第 10 节的六条：

| 判据 | 结果 | 说明 |
| --- | --- | --- |
| 至少减少 3 个主要错误案例 | 通过 | action 净减 5，完整字段净减 6 |
| 误提示不增加超过 1 | 通过 | false cue 4→0；危险注入 2→2 |
| 硬门违规为 0 | 通过（L2 已检查项） | L2 的 selected 均在输入候选内；S05/S13 的两例危险注入来自未触发的 L1 fallback，不是 L2 越门 |
| 至少 80% 触发案例有 evidence quote | 通过 | 9/10 = 90%；S09 的 evidence 为空 |
| 独立复核确认标签未被模型输出后修改 | 未完成 | 只有作者复核；没有独立复核 |
| 调用与 token 在预算内 | 语义口径通过，严格口径不通过 | 18/20 语义调用；28 次全部模型调用超过 20 |

因此不能记 pass。可记“机制信号为正，阶段判据未闭合”。触发覆盖不足是额外的泛化风险，不在六条判据内，但足以阻止把结果外推到 P4-C。

## 9. 解释与限制

- 收益主要来自 action 从 cue/abstain 修成 supplement，以及 selected 清空；不是模型学会了新的知识。
- action 仍有 10 个错误：observe→supplement 2、cue→supplement 2、abstain→supplement 2、cue→abstain 3、cue→observe 1；其余 20 个案例的 action 一致。危险注入没有下降。
- real_history 只有 3/6 触发；净减 2 不能外推为真实任务收益。
- 24 个开发案例是作者按协议构造的，不是自然分布；6 个真实案例也只有 6 个决策点。
- 标签有 allowedMultipleBehaviors（S08/S12/S14/S24 等），本次严格按单一 action 评分。若改用容忍评分，部分错误会消失，但那是另一个口径，不能事后替换主结果。
- L1 是实验内确定性 replay adapter，不是完整 in-process P3 管线；它只作为本轮冻结基线。
- 运行器控制台打印的 summary 曾出现 24/7 的错误计数，和保存的 rows 不一致；本报告与 P4_SEMANTIC_LIVE_RESULT.json 都从 rows 重算，未采用控制台 summary。该统计缺陷已修复（未触发案例按 L1 fallback 计入最终结果），并新增 `test/unit/p4-semantic-summary.test.mjs` 回归。
- 没有独立人工盲审，没有第二模型/第二 provider 复现。

## 10. 结论

P4-B 给出了一个有限但真实的信号：按需联合判断在 action 级减少 5 个错误、没有新增 action 错误，selected 错误清零；但它没有解决触发覆盖，危险注入没有下降，独立复核缺失。状态是 partial，不是 pass，不是 production-ready。

下一步若继续，应先修触发策略并用未参与调参的案例复核；在独立复核完成前，不启用 P4-C 的 E 臂，不接生产，不把本轮输出写入长期知识库。
