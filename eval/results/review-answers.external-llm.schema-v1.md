# Review score

- 样本：`eval/review/sample.json`（20 条）
- 已复核：20；缺失：0；非法：0
- 复核人：external-llm-reviewer（labelSource=external_llm_review，非人审）；时间：2026-11-28T05:55:00.000Z
- schemaVersion 1：仅 3 个维度，无法在 v2 下重算

| 指标 | 值 |
|---|---|
| 注入事实必要率 | 12.5% |
| 依赖完整率 | 100.0% |
| 不应注入率 | 90.0% |
| 弃权正确率 | 100.0% |
| 与系统决策一致率 | 55.0% |

> 这是离线抽样判定，不是 Task Success，也不是人工复核；缺失或非法答案不进入分母。该文件由 v1 评分器生成，仅作历史记录，v2 评分器不接受它。