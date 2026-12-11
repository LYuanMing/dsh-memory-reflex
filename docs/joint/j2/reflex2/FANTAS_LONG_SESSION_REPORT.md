# FaNTaS/6TiSCH 长 Session、历史纠错与负控制报告

基线 220a2a3（本报告提交后更新）。结论先行：**P14 证据纠偏完成；C（历史纠错）A/B 完成；D（无记忆负控制）完成；B（同 Session 三任务）未完成**——B1 的多次真实运行均在 provider 502/长请求挂起后无最终答案，未进入 B2/B3。以下保留全部尝试与失败，不把 partial 写成完成。

## 1. P14 证据纠偏

- 20 次 L2 判断、13 次 supplement、7 次 observe；42 次 selected 出现、5 个 unique；13 次硬门事件、26 次被拒出现、5 个 unique；4 条实际交付；F7c4c5a7ac7 选中但从未交付。
- 拒绝理由：not_in_candidate_set 17、low_relevance 9。此前报告的“9 次硬门拒绝”实际是 low_relevance 出现次数；硬门事件是 13。
- 四条交付事实：F99b9cbbf0c（F083）、F17dba49c9e（F124）、Fc9595f7f74（F134）、F991d9611e7（F153）。F124 是“待解问题/observation + PASS/FAIL 判据”，不是已验证实验结论；L2 对 F124 的 evidence quote 实际指向 F99b/F991，未直接支持 F124。
- 9 次 low_relevance 说明 L2 选择仍会被同一软 relevance 规则重新拒绝；17 次 not_in_candidate_set 说明 target Need/candidate membership 仍有缺口。硬门未关闭。
- 4 条新增交付 vs 20 个含记忆块请求已分开：4 是新增事实，20 是含上下文块的请求数。首次注入均在 requestSeq 11 之后的真实请求；A 臂独立找到同一批事实，不能证明 B 的知识唯一来自注入。
- 技术答案审阅保留：10–15 tick 的 320–480 µs 换算依赖 ES 文档 32 µs/tick；clock+100 在 A/B 分别被解释为 3.25 ms/12.5 ms；122.2 与 125 µs/count 属不同计数域；push/test-mode 路径不可控不能泛化为全芯片；40.8 ms 只是潜在 slotframe 基础，不证明满足 TSCH。原答案与 16/16 评分未改。
- 详细：P14_EVIDENCE_CORRECTION.md / .json。

## 2. 实验 B：长 Session 未完成

| 尝试 | session | 结果 |
|---|---|---|
| B1 全语料 | session-ecb155e5-6e0a-4b0b-a2fe-7f3a5bfdc837 | 45 requests、37 completed、1 次注入（Fa58300625c/F062）；turn 1 以 502 j2_upstream_network 结束，无答案；615,698 observed / 1,058,468 charged tokens |
| B1 聚焦语料 #1 | session-389c20bd-3b95-43d7-a16b-6b8b027d5ca0 | 6 次 assistant、1 次注入（F22ac7b69c8）、2 个 Need；provider 挂起，停止，无答案 |
| B1 聚焦语料 #2 | session-dc7e7c59-a9ed-4819-9e8e-e8925a085391 | 12 次 assistant、2 次注入（F22ac7b69c8、Fdea77f2c14）、3 个 Need；provider 挂起，停止，无答案 |
| 两次 resume | 同上 | 请求超过 120–180 s 无完成；最终未产生答案 |

B 观察到的生命周期事实：

- 首次任务 model generation=0，primaryGoal 为 B1；后续 concise resume 产生 `reflex2_task_model_user` version=2，但 **taskGeneration 仍为 0**，objective 被替换为“请用不超过1500字给出 B1 最终答案…”，说明同一任务的追加指令被当成新 objective，代际没有推进。
- 因此 B1 的 task model 已出现错误任务理解；B2/B3 未执行，无法验证正常切换、旧 Need 关闭、跨任务候选池、旧代际异步结果。
- 没有把 partial 当成完成；B1/B2/B3 均无最终答案。

## 3. 实验 C：历史纠错 A/B

| | C-A：主动 recall，自动 Reflex OFF | C-B：主动 recall + 自动 Reflex + L2 |
|---|---|---|
| 最终答案 | 1,481 字符 | 1,918 字符 |
| assistant 步数 | 11 | 12 |
| L2 | 0 | 13 次 supplement |
| 自动注入 | 0 | 3 条：Fd9278dc186/F011、F307890a69f/F032、Ff9304781ae/F026 |
| Need | 1 | 2 |
| 结论 | 扩容不提高服务率；应做 single-outstanding/去重/逐链路下行资源 | 同左，更详细 |

C-A 与 C-B 都正确识别：根下行服务率（约 1.6/s，约 1 个 ACK cell/SF）是瓶颈；队列 64→2048 反而恶化（F032）；重复 DAO/ACK、失败缓存重放（F026）、预测/实际负载转移（F011）是关键。两臂都引用了 F032/F003/F026/F011 等同一批事实。

知识贡献：C-B 的 3 条注入都在 C-A 的独立阅读路径中出现；C-A 没有自动注入也找到同一结论。**未观察到 B 相对 A 的质量增益**；B 的答案更长、成本更高。C-B 的注入发生在关键判断之前，属于“及时覆盖”，但不是“Agent 否则找不到”的独有知识。

C 评价：两臂 provisional 8/8（结论、观察/推断区分、机制、处理方案、未知项、引用均满足）；无独立评价者。

## 4. 实验 D：无记忆负控制

- 输入：slotDuration=10 ms，slotframe length=101，3564 个完整 slotframe。
- 答案：slotframe=1010 ms=1.01 s；总时间=3599.64 s≈59 min 59.64 s；总时隙=359,964；公式与验算正确。
- L2：1 次调用，`need=no`、`action=abstain`，理由“无候选且目标不需要历史资料”；0 次注入；0 个 Need；2 个真实请求，无 memory block。
- 评价：负控制通过。L2 在参数已给足时保持安静，没有用旧 6TiSCH 参数覆盖当前输入。
- 小缺陷：TaskModel 的 objective 只保留了最后一句“所有必要参数已由用户给出，不需要历史资料”，没有保留完整计算题；不影响答案，但说明任务模型对多句输入的抽取仍不完整。

## 5. 真实失败与限制

- B 长 Session 的核心失败是 provider 502/长请求挂起，不是预算截停；未设置 60k/run 限制。多次重试后仍无 B1 答案，按“不得无限重跑”停止。
- B 的 taskGeneration 未推进、objective 被替换，是真实的 lifecycle 缺陷；不能把 B 标为通过。
- C A/B 都通过 concise final 完成；原始长调查在 provider 挂起后停止，最终答案基于已完成的调查上下文。
- 没有独立技术评价；C 的 8/8 是执行者 provisional。
- 没有生产发布；OpenViking 只读；未改 Memory OS 写入/pending/autoCapture/Commit/Worker；未重启桌面 DSH。

## 6. 结论

- P14 证据口径已纠正，四条交付可追溯；知识选择正确性仍 PARTIAL。
- C：历史纠错任务完成，A/B 均正确；B 的自动注入是重复覆盖，不是独有增益。
- D：无记忆负控制通过，L2 正确 abstain。
- B：长 Session 未完成，B1/B2/B3 均无最终答案；同任务追加被错误改写 objective、taskGeneration 未推进。该实验必须重跑，不能以 partial 代替。

## 7. 证据

- P14：docs/joint/j2/reflex2/P14_EVIDENCE_CORRECTION.md / .json
- C-A：docs/joint/j2/reflex2/fantas-long/C-A/final-answer.md
- C-B：docs/joint/j2/reflex2/fantas-long/C-B/final-answer.md
- D：docs/joint/j2/reflex2/fantas-long/D-B/answers.md
- B 尝试：docs/joint/j2/reflex2/fantas-long/B-attempt1-full-corpus/、B-attempt2-focused-4steps/、B-attempt3-focused-10steps/
