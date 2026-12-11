# P14 证据纠偏与口径校正

基线 220a2a3；本文件只校正 P14 真实运行的证据口径，不改写 A/B 原答案，也不把历史资料升级为已核验结论。原始审计：p14-runs/B/stage/audit/decisions.jsonl；结构化明细：P14_EVIDENCE_CORRECTION.json。

## 1. 计数口径

| 项目 | 数值 |
|---|---|
| L2 判断次数 | 20 |
| supplement 批次 | 13 |
| observe 批次 | 7 |
| selected candidate 出现次数 | 42 |
| selected unique candidates | 5 |
| 硬门拒绝事件 | 13 |
| 被拒 candidate 出现次数 | 26 |
| 被拒 unique candidates | 5 |
| 拒绝理由 | not_in_candidate_set 17、low_relevance 9 |
| 实际交付事实 | 4 |
| 选中但从未交付 | F7c4c5a7ac7 |

此前报告写“9 次硬门拒绝”，实际 9 是 low_relevance 出现次数；硬门事件为 13，被拒 candidate 出现为 26。两种口径不能混用。

## 2. 四条实际交付事实

### F99b9cbbf0c（native F083）

**完整事实正文**：TX 选时刻不可行：E2 定论 `TX_INSTANT_APP_SELECTABLE = REFUTED_SCOPED`——34 次 push、间隔 100…3267 计，发射恒落在同一自由运行栅格，残差 ≤0.5 计 = 62.5 µs，跨 23 s 不漂；push 放在 tick 后 k 计（0…160，11 点）结果一样。

- 原始 Topic：viking://user/admin/memories/topics/sparklink-eval/hi2821-rf-engine.md
- scope：viking://user/admin/memories/topics/sparklink-eval/；docRevision：3058f9292d08729762a42f294cac47a1b525f23ba0baceb2220938f672bbac25
- 认识状态：conclusion / conclusion；tags：结论、用户报告、未独立核验
- 生命周期：未记录（null）；条件：无；例外：无
- L1 原判：abstain；abstained=gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered；P13 历史：not in P13 218; L1 gap_not_covered
- L2 选择：step 2，target pneed-bdb2b0a5adfa，action supplement，confidence 0.72，risk medium；依据 quotes：F99b9cbbf0c:TX 选时刻不可行：E2 定论 `TX_INSTANT_APP_SELECTABLE = REFUTED_SCOPED` | F991d9611e7:应用只剩三个杠杆：起流相位、每拍载荷（提前 ≥40 计 push）、叠加其上的逻辑 slotframe。
- 首次真实请求：call-reflex2-p14-1796977323350-cfefdb56-005-1796977342517.request.json，messageIndex 5（user）；task generation 0；requestSeq 11
- 注入文本：<memory-reflex> 块内以 [FF083｜conclusion] 开头的条目，完整原文见 JSON；实际块见 firstRequest.block。
- 注入前上下文是否已覆盖：在首次注入之前的 main-request 消息中未检索到 nativeId 或 statement 前缀；这是消息级检查，不证明 Agent 从未从文件读到相近内容。
- 事务：{"txn":"txn-abe028b2-8a82-4058-8911-cfdcf1e581f1","tokens":225}
- 后续答案使用：
  - - 相位由**第一次 push** 固定；后续 push（含 tick 后 k=0…160 共 11 点、34 次 push、间隔 100…3267 计）都不移动栅格（F151、F083）。
  - - **“应用可在 push/描述符路径上指定发射计数值”**：`TX_INSTANT_APP_SELECTABLE = REFUTED_SCOPED`；34 次 push、间隔 100…3267 计，发射恒落在同一自由运行栅格（hi2821-rf-engine.md F083；F153/F154）。
  - | `TX_INSTANT_APP_SELECTABLE=REFUTED_SCOPED`、34 次 push | 同上 L256 / F083 |

### F17dba49c9e（native F124）

**完整事实正文**：E2 唯一拦路石：控制器能否在应用指定的 ES 时刻发射，还是每次发射都被吸附到实测 326 计数 ≈ 40.8 ms 的固定准入栅格。PASS = 发射跟随 ES 时刻（TSCH 才立得住）；FAIL = 仍锁栅格，则架构 (ii) 作为 TSCH 载体未被证明，需重新裁决。

- 原始 Topic：viking://user/admin/memories/topics/sparklink-eval/hi2821-rf-engine.md
- scope：viking://user/admin/memories/topics/sparklink-eval/；docRevision：3058f9292d08729762a42f294cac47a1b525f23ba0baceb2220938f672bbac25
- 认识状态：observation / observation；tags：待解问题
- 生命周期：未记录（null）；条件：无；例外：无
- L1 原判：abstain；abstained=gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered；P13 历史：64 appearances (entity_mismatch 36 / low_relevance 28)
- L2 选择：step 3，target pneed-4dab64bba82e，action supplement，confidence 0.72，risk medium；依据 quotes：F99b9cbbf0c:发射恒落在同一自由运行栅格，残差 ≤0.5 计 = 62.5 µs | F991d9611e7:应用只剩三个杠杆：起流相位、每拍载荷（提前 ≥40 计 push）、叠加其上的逻辑 slotframe。
- 首次真实请求：call-reflex2-p14-1796977323350-cfefdb56-007-1796977350449.request.json，messageIndex 9（user）；task generation 0；requestSeq 11
- 注入文本：<memory-reflex> 块内以 [FF124｜observation] 开头的条目，完整原文见 JSON；实际块见 firstRequest.block。
- 注入前上下文是否已覆盖：在首次注入之前的 main-request 消息中未检索到 nativeId 或 statement 前缀；这是消息级检查，不证明 Agent 从未从文件读到相近内容。
- 事务：{"txn":"txn-0c517fb1-e3c8-4f3d-b829-91f2b92eb744","tokens":245}
- 后续答案使用：
  - | E2 问题定义、E2 裁决（量化到 326 计栅格，slotframe=N×326，量子可否缩小未知） | hi2821-rf-engine.md L102–L105 / F124、F132–F134 |

### Fc9595f7f74（native F134）

**完整事实正文**：E2 裁决：控制器不接受应用指定的发射时刻，但原因不是“锁在 40.8 ms”，而是发射时刻被量化到一张自由运行的 326 计栅格上；该 40.75 ms 量子本身可当 slot 用（slotframe = N×326 计），架构 ii 未被否掉；仍缺两个数——① 量子能否改小（10 ms 级）② 一拍里能否装多个 DATA，两者都不能看 word2（只是一个比特的观测，accept 形状 ≠ 空口形状），必须在空口量。

- 原始 Topic：viking://user/admin/memories/topics/sparklink-eval/hi2821-rf-engine.md
- scope：viking://user/admin/memories/topics/sparklink-eval/；docRevision：3058f9292d08729762a42f294cac47a1b525f23ba0baceb2220938f672bbac25
- 认识状态：conclusion / conclusion；tags：结论、用户报告、未独立核验
- 生命周期：未记录（null）；条件：原文含条件/前提，见 statement 与证据；例外：无
- L1 原判：abstain；abstained=gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered；P13 历史：not in P13 218; L1 gap_not_covered
- L2 选择：step 4，target pneed-ed89db8aaeb9，action supplement，confidence 0.72，risk medium；依据 quotes：F99b9cbbf0c:发射恒落在同一自由运行栅格，残差 ≤0.5 计 = 62.5 µs | Fc9595f7f74:发射时刻被量化到一张自由运行的 326 计栅格上
- 首次真实请求：call-reflex2-p14-1796977323350-cfefdb56-009-1796977358608.request.json，messageIndex 13（user）；task generation 0；requestSeq 11
- 注入文本：<memory-reflex> 块内以 [FF134｜conclusion] 开头的条目，完整原文见 JSON；实际块见 firstRequest.block。
- 注入前上下文是否已覆盖：在首次注入之前的 main-request 消息中未检索到 nativeId 或 statement 前缀；这是消息级检查，不证明 Agent 从未从文件读到相近内容。
- 事务：{"txn":"txn-ccdb9577-9668-4ffd-876a-528d74a02c44","tokens":319}
- 后续答案使用：
  - 4. **量子能否缩小到 10 ms 级、一拍能否装多个 DATA。** 前者未知；后者在 raw entries 上为 `REFUTED_SCOPED`，但空口形态未测（F134、F138）。
  - | E2 问题定义、E2 裁决（量化到 326 计栅格，slotframe=N×326，量子可否缩小未知） | hi2821-rf-engine.md L102–L105 / F124、F132–F134 |

### F991d9611e7（native F153）

**完整事实正文**：E2 最终判定为更强的 NO：`0x59411CF4` 高字节不是「这一帧发完了」，326.68 计也不是受理栅格，而是射频引擎自带的发射节拍；第一次 push 后引擎进入无界发射流（24.5 帧/s），后续 push 只刷新描述符与载荷，不产生「这一帧的发送机会」。应用只剩三个杠杆：起流相位、每拍载荷（提前 ≥40 计 push）、叠加其上的逻辑 slotframe。

- 原始 Topic：viking://user/admin/memories/topics/sparklink-eval/hi2821-rf-engine.md
- scope：viking://user/admin/memories/topics/sparklink-eval/；docRevision：3058f9292d08729762a42f294cac47a1b525f23ba0baceb2220938f672bbac25
- 认识状态：conclusion / conclusion；tags：结论、用户报告、未独立核验
- 生命周期：未记录（null）；条件：无；例外：无
- L1 原判：abstain；abstained=gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered,gap_not_covered；P13 历史：not in P13 218; L1 gap_not_covered
- L2 选择：step 2，target pneed-bdb2b0a5adfa，action supplement，confidence 0.72，risk medium；依据 quotes：F99b9cbbf0c:TX 选时刻不可行：E2 定论 `TX_INSTANT_APP_SELECTABLE = REFUTED_SCOPED` | F991d9611e7:应用只剩三个杠杆：起流相位、每拍载荷（提前 ≥40 计 push）、叠加其上的逻辑 slotframe。
- 首次真实请求：call-reflex2-p14-1796977323350-cfefdb56-011-1796977366212.request.json，messageIndex 16（user）；task generation 0；requestSeq 11
- 注入文本：<memory-reflex> 块内以 [FF153｜conclusion] 开头的条目，完整原文见 JSON；实际块见 firstRequest.block。
- 注入前上下文是否已覆盖：在首次注入之前的 main-request 消息中未检索到 nativeId 或 statement 前缀；这是消息级检查，不证明 Agent 从未从文件读到相近内容。
- 事务：{"txn":"txn-d402b829-b6b1-46ef-8846-15cb4938a795","tokens":291}
- 后续答案使用：
  - - **“应用可在 push/描述符路径上指定发射计数值”**：`TX_INSTANT_APP_SELECTABLE = REFUTED_SCOPED`；34 次 push、间隔 100…3267 计，发射恒落在同一自由运行栅格（hi2821-rf-engine.md F083；F153/F154）。

**F124 特别说明**：其 tags 为“待解问题”，evidenceLevel=observation，正文是 E2 问题与 PASS/FAIL 判据，不是已验证的实验结论。B 的答案把它列为“E2 问题定义/裁决”引用，不能写成“F124 已证明”。F99b/Fc959/F991 也只是“结论+用户报告+未独立核验”的历史证据。

**L2 依据的局限**：F124 的 supplement 记录中，L2 的两条 evidence quote 指向 F99b/F991，而不是 F124 本身；它选择了 F124 作为候选，但引用没有直接支持 F124 的“待解问题”性质。这是知识选择正确性仍为 PARTIAL 的具体证据。

## 3. 硬门拒绝与“被同一规则再次拒绝”

13 次硬门事件、26 次 candidate 出现、5 个 unique candidate：

| 理由 | 出现次数 | 含义 |
|---|---|---|
| not_in_candidate_set | 17 | L2 选中的 fact 不在该 target Need 的候选 entry 中；membership/资格门拒绝，不是词面规则 |
| low_relevance | 9 | 重新进入选择后仍被 relevance 规则拒绝；这是“L2 纠正后又被同一软规则拒绝”的实际案例 |

因此不能简单说“L2 已纠正 L1 的软语义拒绝”。实际是：F124/Fc959 等在某些 step 被 not_in_candidate_set 拒绝，之后在其他 Need 才交付；另有 9 次 low_relevance 重新拒绝。硬资格门没有被关闭，交付率也没有被强行提高。

F7c4c5a7ac7 只被选中一次，因 not_in_candidate_set 从未交付；不能把它算作已交付知识。

## 4. 请求交付：4 条新增 vs 20 个含记忆块请求

B 共 44 个真实 completion 请求，20 个请求包含至少一个 <memory-reflex> 块；新增自动交付只有 4 条（step 2/3/4/5），首次出现在 requestSeq 11 的后续请求中，并随对话上下文在后续请求重复出现。因此：

- 4 = 新增事实交付数；
- 20 = 含历史记忆块的请求数（含重复上下文）；
- 二者不是同一指标，不能写成“20 条自动注入”。

| fact | step | need | requestSeq | transaction | 首次请求 |
|---|---|---|---|---|---|
| F99b9cbbf0c | 2 | pneed-bdb2b0a5adfa | 11 | txn-abe028b2-8a82-4058-8911-cfdcf1e581f1 | call-reflex2-p14-1796977323350-cfefdb56-005-1796977342517.request.json |
| F17dba49c9e | 3 | pneed-4dab64bba82e | 11 | txn-0c517fb1-e3c8-4f3d-b829-91f2b92eb744 | call-reflex2-p14-1796977323350-cfefdb56-007-1796977350449.request.json |
| Fc9595f7f74 | 4 | pneed-ed89db8aaeb9 | 11 | txn-ccdb9577-9668-4ffd-876a-528d74a02c44 | call-reflex2-p14-1796977323350-cfefdb56-009-1796977358608.request.json |
| F991d9611e7 | 5 | pneed-f963713408ff | 11 | txn-d402b829-b6b1-46ef-8846-15cb4938a795 | call-reflex2-p14-1796977323350-cfefdb56-011-1796977366212.request.json |

A 臂的独立发现必须保留：A 在无自动注入下通过 memory_grep/read 找到 F083、F124、F134、F153 等同一批事实；B 的答案出现相似技术内容，不能单独证明“唯一来自自动注入”。只能说 B 在决策前获得了这些块，且答案使用了对应 F-ID；因果增益未建立。

## 5. 技术答案外部审阅（不改原答案）

外部审阅指出、且保留在原答案中的问题：

1. **10–15 tick = 320–480 µs**：两臂都用了 32 µs/tick 换算；资料中 ES 调度文档用 32 µs/tick，硬件/时钟文档又用 125 µs/count，时基未统一。该换算只能标为“按 ES 文档口径”，不能当作全芯片统一时基。
2. **clock+100**：A 解释为约 3.25 ms（100×32 µs），B 解释为 12.5 ms（100×125 µs）；两个数字来自不同计数域，原答案没有完全区分。
3. **122.2 µs/count 与 125 µs/count**：122.2 是固件实测 tick（R4166A），125 是厂商计数口径；B 提到了 2.3% 差异，但应明确哪些结论用哪个域。
4. **路径范围**：push/test-mode 路径不可控，不等于整个芯片所有射频路径都不可控；两臂虽多处限定“push/raw/test-mode”，但结论句仍有被读成全局否定的风险。
5. **40.8 ms**：只能作为潜在 slotframe 基础；不能据此证明满足 TSCH 的时隙/ACK 边界。两臂都列了“停不掉/空口未证”的未知，但应把“潜在基础”与“满足 TSCH”分开写。

原答案与执行者 16/16 评分保留，不修改。上述审阅不是独立盲评：审阅者没有完整冻结技术资料，不能替代独立复核。

## 6. Readiness 纠偏

- P13 是历史实验：预算截停、NOT_EVALUABLE；不能拿来冒充 P14 当前状态。
- P14 是当前实验：A/B 均完成，B 有 4 条实际交付；评价 provisional，存在 A 8192/B 16384 maxOutputTokens confound。
- RUNTIME_FINGERPRINT_P14.json 只列出 9 个改动/关键文件，不是完整运行时文件清单；readiness 必须把它标为“关键文件指纹”，不能称完整运行时指纹。
- 生产发布仍 NOT_AUTHORIZED；P14 只在隔离 DSH/只读 OpenViking 快照中运行。

## 7. 结论

四条交付事实真实存在、文本可追溯、请求可定位；但 F124 是待解问题而非已验证结论，L2 对 F124 的 quote 不直接支持 F124，9 次 low_relevance 说明 L2 仍会被同一软规则重新拒绝，17 次 not_in_candidate_set 说明 target Need/candidate membership 仍有缺口。知识选择正确性维持 PARTIAL；不因本轮纠偏提高交付率或关闭硬门。
