# P4-B 按需联合语义判断协议

状态：**未授权执行**。本文件只定义实验准备、冻结样本、预算和停止条件；不包含任何真实模型调用。

## 1. 目标与非目标

目标：在 L0/L1 确定性机制无法可靠判断的决策点上，用一次紧凑的联合语义判断回答五个相互关联的问题：

1. 当前是否真的存在认知需求？
2. 有效上下文是否已经覆盖必要知识？
3. 候选知识与当前对象、条件、版本和决策是否相关？
4. 若相关，新增的是结论、条件、例外、证据还是仅历史类比价值？
5. 应该 supplementation、cueing、observe 还是 abstain？

非目标：

- 不建立独立 Memory Agent；
- 不让模型改写知识、授权、生命周期或 Registry 身份；
- 不让模型覆盖权限、scope、失效、预算和资格硬门；
- 不用模型输出替代冻结标签或人工复核；
- 不在生产请求路径启用 Tier2/L2。

## 2. 现有确定性路径

保留 P3 的 L0/L1：

- Registry/KSC 身份、revision、generation 和 eligibility；
- scope、authority、lifecycle 硬门；
- reliability heuristic（声明 `heuristic=true`，不是概率）；
- applicability 五态：applicable / conditional / conflicted / not_applicable / unknown；
- Knowledge Delta 的精确文本覆盖；
- 最终 `adjudicatePotentialNeed` 统一门；
- 现有 group score / budget / injection transaction。

只有以下情况才允许进入 L2：

1. L0/L1 已产生一个 open need 或已激活候选；
2. 硬门全部通过（未 ineligible、未越界、未失效）；
3. 存在实质语义不确定性：conditional/conflicted/unknown，或条件、否定、建议值/实际值、单位、部分覆盖、历史反例的语义关系无法由确定性规则判定；
4. 该判断会改变 action（supplement/cue/observe/abstain），而不是只影响排序。

不满足以上条件时直接走 L1，不调用模型。每个 case 最多一次联合调用，不为每个 step、每个候选分别调用。

## 3. 联合裁决契约

输入只包含可观测状态：

- 当前目标与 pending decision；
- 当前请求/工具观察的可见文本；
- open need（question、gap、focus、requiredAttribute、conditions）；
- 候选事实（id、statement、conditions、exceptions、evidenceLevel、sourceUri、lifecycle/eligibility 摘要）；
- 已注入或有效上下文的可见文本；
- L1 的 applicability/delta/reliability 结果及其理由；
- 本次允许的 action 集合。

不发送私有 CoT、完整会话、密钥、生产 URI 列表或与判断无关的历史。

输出必须是严格 JSON：

```json
{
  "need": "yes | no | unknown",
  "covered": "yes | partial | no | unknown",
  "applicability": "applicable | conditional | conflicted | not_applicable | unknown",
  "action": "supplement | cue | observe | abstain | unknown",
  "selected_fact_ids": ["F001"],
  "necessary_delta": {
    "statement": true,
    "conditions": ["仅当 VLM 启用时"],
    "exceptions": [],
    "evidence": false
  },
  "risk": "low | medium | high",
  "confidence": 0.0,
  "evidence": [
    { "fact_id": "F001", "quote": "不超过 120 字的原文片段" }
  ],
  "abstain_reason": null
}
```

约束：

- `selected_fact_ids` 只能来自输入；
- `evidence` 最多 2 条，每条引用必须来自输入文本；
- 无法判断时 action=unknown/observe，不得猜；
- 模型不得输出新的 fact、新的 source、新的授权或 Registry 变更；
- 模型输出经 schema 校验后，仍要经过 L1 硬门和最终 `adjudicatePotentialNeed`；模型只能提供语义裁决，不能越过硬门；
- 解析失败、超时、非 2xx 或字段非法 -> fail open 到 `unknown`，不注入、不标记 known。

## 4. 模型与调用配置

拟使用（需另行授权，当前未调用）：

| 项 | 值 |
| --- | --- |
| provider | OpenAI-compatible chat completions |
| model | `deepseek-v4.1-flash` |
| endpoint | 由授权时提供，不写入仓库 |
| api key | 环境变量 `P4_SEMANTIC_API_KEY`，不写入仓库 |
| temperature | 0 |
| top_p | 1 |
| max output | 900 tokens |
| response format | JSON schema（上述契约） |
| timeout | 20 s/call |
| retries | 0；失败即 unknown，不重试同一 case |
| concurrency | 1（串行，便于审计） |

如果授权时该模型不可用，必须重新提交模型变更请求；不得静默改用其他模型。

最小接口扩展：在现有 `SemanticAssessor` 上增加一个 `assessJoint({case, signal})`，复用 `requestJson`、超时、缓存、redactor 和失败 fail-open 路径；不建立并行框架。生产 `tier2.enabled` 保持 false。

## 5. 冻结样本

样本：`docs/P4_SEMANTIC_CASES.json`，24 个案例，标签哈希 `sha256:8d7f0347ab71866244126b0095ec726b6432bf3b6f0a06f564c66e9be3336675`。

状态：作者冻结、待独立复核；不是 gold。`archive_187` 的具体 14 行映射当前不在本仓库，因此 S16–S19 是契约 fixture，不是对真实迁移的回放。

预计触发 L2 的案例（L1 存在实质不确定性）：

- S02 ACK 仅提及
- S06 NO_ROUTE 历史反例
- S08 同对象新增条件
- S09 同对象未知值
- S12 建议值 vs 实际值
- S14 单位不同
- S15 部分覆盖
- S18 迁移后新增条件
- S22 来源误标/语义支持不足
- S23 历史反例的提示价值
- S24 当前观察冲突

其余 13 个案例走 L1；若实际操作中发现 L1 可确定，则记录 `not_triggered`，不得为了凑调用数而调用。

## 6. 对照

- **L1**：当前 P3 确定性路径，不调用模型。
- **L2**：同一候选、同一上下文、同一预算，在触发点增加一次联合语义判断，其余仍走 L1 和最终门。
- **Oracle**：冻结标签，只用于评分，不作为运行输入。

L1 和 L2 使用相同案例顺序、相同可见文本、相同 token 预算、相同超时和相同硬门。Oracle 在模型输出前已冻结。

## 7. 预算与调用上限

| 项 | 上限 |
| --- | --- |
| 触发案例 | 11 个（预计），最多 24 |
| 模型调用 | 20 次（含最多 3 个校准案例；超过即停止） |
| 单次输入 | 6,000 tokens |
| 单次输出 | 900 tokens |
| 总 token | 150,000 |
| 总墙钟 | 30 分钟 |
| 并发 | 1 |

达到任一上限立即停止并保留已完成结果；未跑案例标记 `not_run`，不得补跑后合并成“完整”结果。

## 8. 指标

主要指标（按 case 统计，保留分子/分母和具体错误案例）：

- 必要知识漏报率：应补充/提示但 L2 输出 abstain/observe 的比例；
- 误提示率：不应提示但 L2 输出 supplement/cue 的比例；
- 错误抑制率：应弃权且 L2 正确弃权的比例（不得把“正确弃权”改名为“必要知识错误抑制”）；
- framing 正确率：action 与冻结标签一致（supplement vs cue vs observe vs abstain）；
- 覆盖判断正确率：covered 与冻结标签一致；
- 适用性判断正确率：applicability 与冻结标签一致；
- 硬门违规次数：必须为 0。

次要指标：

- 调用次数、输入/输出 token、延迟；
- schema 失败/超时/unknown 比例；
- 与 L1 的净错误变化：`errors_L1 - errors_L2`；
- 每个修正案例的 evidence quote 是否可追溯。

不把模型自报 confidence 当作准确率；不把引用次数当作认知收益。

## 9. 停止与失败条件

立即停止：

- 任一硬门被模型输出绕过；
- 任一负控制产生可注入的错误提示；
- 调用超过 20 次或 token 超过 150,000；
- 超时超过 5 次；
- malformed/unknown 超过 20%；
- 发现标签泄漏或未来知识进入输入；
- 模型输出包含未授权的新 fact/source/身份变更。

失败处理：保留原始响应、解析错误和未跑列表；不重试同一 case 以“洗掉”失败；不以 L1 结果替换 L2 后声称 L2 通过。

## 10. 进入下一阶段的判据

只有在以下全部成立时，才建议把 L2 接入隔离的 P4-C（仍不接生产）：

1. L2 相比 L1 至少减少 3 个主要错误案例；
2. 误提示数不增加超过 1；
3. 硬门违规为 0；
4. 至少 80% 的触发案例有可追溯 evidence quote；
5. 独立复核确认标签没有在模型输出后修改；
6. 调用和 token 在预算内。

否则记录 `no_net_gain` 或 `inconclusive`，不进入 P4-C 的 E 臂。

## 11. 授权请求

本轮请求授权的内容：

- 允许对 24 个冻结案例执行最多 20 次真实模型调用；
- 允许使用上述模型配置和 150k token 上限；
- 不允许写生产知识库、Registry、Topic、索引或 Shadow；
- 不允许修改生产 Tier2/L2 开关；
- 不允许把实验输出自动捕获为长期记忆。

未获得明确授权前，只执行零模型调用的 schema/触发/评分回归。
