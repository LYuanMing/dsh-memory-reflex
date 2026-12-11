# P13 B 臂 218 次 abstain 逐 Need/候选分析

来源：已消耗的 P13 B 运行 reflex2-p13-1796969770788-f787be4d 的 audit/decisions.jsonl；只读分析，无模型调用、无新实验。

## 1. 数量口径

| 指标 | 值 |
|---|---|
| abstain_no_gap_coverage 行 | 218 |
| 涉及 Need | 32（2 个真实任务 Need + 30 个 predictive Need） |
| 唯一 need-candidate 对 | 788 |
| 重复评估的对 | 785（最多 9 次，正好每个 step 一次） |
| 逐候选拒绝 | 1,646：low_relevance 1,484；entity_mismatch 150；attribute_gap_mismatch 12 |

218 不是 218 个不同候选的判断，而是 32 个 Need 在 9 个 step 上反复评估同一批候选。绝大多数是重复评估。

## 2. Need 表达错误

- need-844e…：R2 constraint / condition / blocking，问题却是实验问题“Hi2821 的射频引擎在应用指定 ES 时刻发射的可行边界是什么？”；把 capability 问题写成 constraint。
- need-19870…：R15 knowledge / parameter / blocking，问题带“在不读取整份文档的前提下，回答：…”前缀，requiredAttribute=parameter；真正的任务是对能力边界做判断，不是查参数。
- 30 个 predictive Need 以 definition 为主，每个拉 64 条通用候选；这些 Need 不是当前执行中真实出现的缺口。

## 3. 关键候选

### F124（native F124；fact F17dba49c9e）

“E2 唯一拦路石：控制器能否在应用指定的 ES 时刻发射，还是每次发射都被吸附到实测 326 计数 ≈ 40.8 ms 的固定准入栅格。PASS = 发射跟随 ES 时刻（TSCH 才立得住）；FAIL = 仍锁栅格，则架构 (ii) 作为 TSCH 载体未被证明，需重新裁决。”

- 出现 64 次；36 次 entity_mismatch，28 次 low_relevance；answersGap 为空。
- entity_mismatch 的 entity 是整句“在不读取整份文档的前提下，回答：Hi2821 的射频引擎在应用指定 ES 时刻发射的可行…”。
- 这是与当前问题最直接相关的决策事实，却被确定性实体/缺口检查拒绝。属于高价值候选的错误拒绝（至少应进入联合语义判断）。

### F215（native F215；fact F0ec07f147e）

“元素只有 6 B，时刻字段只有 (elt[16]&0xFF)<<8 共 8 位，装不下 27 位 GLE 时钟 ⇒ 引擎必须从别处取高位…；若高位来源为空/过期，引擎会算出目标在「过去」而静默丢弃…”

- 出现 8 次，全部 low_relevance（0.069）；answersGap 含 condition/failure_cause/counterexample。
- 这是 ES 时刻能力的直接限制/反证；词面相关性低导致拒绝，语义上应被评估为限制证据。

### F023（native F023；fact Fd4fbb34f78）

“urgent=0：元素插入普通就绪链 0x404C8…插入成功后调用 es_finetimer_refresh，交由 ES 引擎按时间推进。”

- 出现 89 次，全部 low_relevance；answersGap=parameter。
- 是插入路径的支撑参数，不是边界结论；作为顶层回答候选，确定性拒绝可能是正确的；语义判断可作为补充细节而非主证据。

## 4. 确定性 vs 语义

| 候选 | 确定性判断 | 语义上应评估的问题 |
|---|---|---|
| F124 | entity_mismatch（Need 整句当实体） | 它是否直接回答“应用指定 ES vs 固定 326 栅格”，应否改变结论？ |
| F215 | low_relevance 0.069 | 6B/8-bit 高位限制是否构成“不可行/仅条件可行”的反证？ |
| F023 | low_relevance | 插入路径参数是否只是支撑，是否应保持安静？ |

本轮没有启用 L2；以上是确定性审计给出的数据集和判断，不是语义模型的结论。下一步应使用一次联合语义判断（任务目标、当前子任务、Need、候选组合、上下文覆盖）来区分正确拒绝、错误 Need、可组合覆盖与高价值漏交付。

## 5. 结论

218 次拒绝中，大部分是重复 low_relevance 评估，不是 218 个独立判断；真正的错误集中在 Need 表达（constraint/parameter）和实体/缺口匹配（F124 被整句实体拒绝）。F124 与 F215 是下一步语义评估的重点，不能预设它们必须注入，但也不能用当前确定性结果证明它们无价值。
