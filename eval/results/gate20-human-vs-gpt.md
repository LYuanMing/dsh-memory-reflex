# Gate20 human vs GPT review comparison

- 样本：`eval/review/gate20-sample.json`（20 条，10 inject / 10 abstain，SHA256 `3b0f15a381ef83bf5d06c6807f469035a17155d8aa3f86f1d320eba56a1a0422`）
- 人工答案：`eval/review/answers.gate20.human.json`（LYM，SHA256 `9b644b7380488b40ea9a4cdbcb40ed4e0e7d71a1e9d8e69588b769ecd63a6c0e`）
- GPT 答案：`eval/review/answers.gate20.gpt.json`（ChatGPT GPT-6.2，`external_llm_review`，SHA256 `6145d4066b86a19f31ac1ed8f11929b656506f972bd3fc6fdde359be71259bf3`）
- 计分：`eval/results/review-answers.gate20.human.json` / `review-answers.gate20.gpt.json`；本文件由脚本生成，不修改原始答案

## 计分对照

| 指标 | 人工（human_review） | GPT（external_llm_review） |
|---|---:|---:|
| 有效复核 / 缺失 / 非法 | 20 / 0 / 0 | 20 / 0 / 0 |
| 注入样本 | 10 | 10 |
| 弃权样本 | 10 | 10 |
| 注入事实正确率 | 100.0% | 100.0% |
| 注入事实必要率 | 100.0% | 100.0% |
| 依赖完整率（yes/(yes+no)） | 83.3% | 50.0% |
| 不应注入率（注入样本） | 0.0% | 20.0% |
| 弃权正确率 | 100.0% | 100.0% |
| 问题可回答率 | 93.3% | 56.3% |
| 与系统决策一致率 | 100.0% | 89.5% |
| 低可信占比 | 0.0% | 0.0% |

## 逐行差异

20 行中 **0 行完全一致**；差异按字段计数：问题有效 10、应弃权 3、可信度 6、决策效用 4、依赖完整 9、事实正确 2、事实必要 1。

| 编号 | 系统 | 问题 | 人工 vs GPT 差异 |
|---|---|---|---|
| R-003 | abstain | DSHarness 对应哪个版本？ | 问题有效：yes / uncertain；应弃权：yes / uncertain；可信度：high / medium |
| R-010 | abstain | turn 的操作步骤是什么？ | 决策效用：uncertain / yes |
| R-016 | abstain | ZZZ-UNKNOWN-6 是什么？ | 问题有效：yes / no；决策效用：uncertain / yes |
| R-022 | inject | 评分截断时，scoreThreshold 应设为多少？ | 依赖完整：yes / uncertain；可信度：high / medium |
| R-026 | inject | 单次 recall 最多分配多少 token（maxTokensPerRecall）？ | 依赖完整：yes / uncertain；可信度：high / medium |
| R-030 | inject | 单条 capture 最多保留多少字符（captureMaxLength）？ | 依赖完整：uncertain / yes |
| R-034 | inject | recall 超时，recallTimeoutMs 应设为多少毫秒？ | 依赖完整：uncertain / yes |
| R-038 | inject | 自动提交前 message_count_threshold 应设为多少条消息？ | 依赖完整：yes / uncertain；可信度：high / medium |
| R-042 | inject | commitTokenThreshold 应设为多少 token？ | 事实正确：yes / uncertain；决策效用：yes / uncertain；应弃权：uncertain / yes |
| R-046 | inject | 长文档 embedding 的 max_input_tokens 应降到多少？ | 依赖完整：uncertain / yes |
| R-050 | inject | pathlock 获取租约时 timeout_secs 默认取多少秒？ | 依赖完整：yes / uncertain；可信度：high / medium |
| R-054 | inject | 在什么条件下事实才进入上下文？ | 依赖完整：yes / no；可信度：high / medium |
| R-058 | inject | 记忆提取失败的原因是什么？ | 问题有效：yes / uncertain；事实正确：yes / uncertain；事实必要：yes / uncertain；依赖完整：uncertain / no；决策效用：yes / uncertain；应弃权：no / yes |
| R-062 | abstain | 配置项 OpenVikingData 的 topK 应设为多少？ | 问题有效：yes / uncertain |
| R-068 | abstain | 配置项 Agent 的 commitTokenThreshold 应设为多少？ | 问题有效：yes / uncertain |
| R-074 | abstain | timeoutMs 的操作步骤是什么？ | 问题有效：uncertain / no |
| R-080 | abstain | 相关性阈值 的操作步骤是什么？ | 问题有效：uncertain / no |
| R-086 | abstain | ZZZ-UNKNOWN-6 的版本是什么？ | 问题有效：uncertain / no |
| R-092 | abstain | ZZZ-UNKNOWN-12 的版本是什么？ | 问题有效：uncertain / no |
| R-098 | abstain | ZZZ-UNKNOWN-18 的版本是什么？ | 问题有效：uncertain / no |

## 关键分歧

- **R-058（记忆提取失败原因）**：人工判 `factCorrect=yes`、`factNecessary=yes`、`shouldAbstain=no`，即接受该注入；GPT 判 `uncertain/uncertain/yes`，认为历史 `datetime is not JSON serializable` 故障不能证明当前故障根因。若人工判断有误，注入不适当率应为 10% 而不是 0%。
- **R-042（commitTokenThreshold）**：双方都认为依赖不完整；人工 `shouldAbstain=uncertain` 且接受事实正确，GPT `shouldAbstain=yes` 且事实正确性 uncertain。人工的 uncertain 未被计为错误注入，因此人工 `wrongInjectionRate=0%`；GPT 将其计为 20% 中的一条。
- **R-054（事实进入上下文的条件）**：双方都接受注入；人工认为依赖完整，GPT 认为只覆盖必要条件、不是完整运行时契约。
- **问题有效性口径**：人工对未知实体/泛化问题更多判 yes/uncertain，GPT 更常判 no；这直接造成可回答率 93.3% vs 56.3%，但不是发布门禁的决策指标。

## 结论

- 人工 20/20 复核满足 `human-review` 门禁的机械条件：`reviewed=20`、`missing=0`、`malformed=0`、`labelSource=human_review`、reviewer 非模型。
- 门禁通过不等于注入质量完美：人工仍给出 4 条依赖不确定、1 条依赖不完整、1 条弃权不确定；GPT 对 R-042/R-058 给出相反判断。发布报告应同时保留这两组标签，不能只引用 0% wrong-injection。
- GPT 标签只作对照，不进入 `human_review` 门禁。
