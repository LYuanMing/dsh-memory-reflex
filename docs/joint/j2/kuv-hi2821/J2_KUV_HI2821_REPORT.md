# J2-KUV-HI2821 — 真实项目主题的双臂记忆效用对比

**日期：** 2026-12-08
**状态：** 开发性单对比较（one task pair），不是 holdout，不是因果估计。
**任务：** 从 SparkLink / Hi2821 的真实项目记忆中重建 RF 架构、说明 TX/RX 驱动，并回答“能否做应用指定时刻的多发单收”。
**臂：** A = 无记忆；B = 只读的 25 个 sparklink-eval 主题快照（327,272 B）。两臂输入、TASK.md、CSV、模板完全相同；独立对话并行执行；启动后没有再注入任何技术提示。
**盲评：** 独立 agent 只看两份脱敏提交和评分标准，不知道 A/B；用户另行评审（尚未纳入本报告）。

## 结论先行

1. **两臂的技术结论一致：严格意义上的“应用指定时刻多发、单窗口全收”是 NO / 未证明。** 差异不在 verdict，而在架构细节、历史撤回覆盖、驱动可实施性和证据纪律。
2. **盲评名义第一是 B（记忆臂）：103/110，归一化 93.6；A 为 98/110，89.1。** 原始差 5 分，归一化差 4.55 分，低于预先约定的 10 分噪声阈值，**不能称为决定性胜负**。
3. **记忆带来的主要是“深度与历史校正”，不是“从不会到会”。** B 的 EM 全图、字段级编码、R4663A→R4675A 撤回链明显更完整；A 的初始化/停止优先、所有权状态机、“accepted vs on-air”纪律更好。
4. **独立复核确认 B 的分数再 +1（104/110，94.5），但仍在噪声带内。** 评分标准的 A7 把 36 B 描述符写成了“36 B task node”，与项目记忆中的 72 B RAM task node / 36 B descriptor 两分结构冲突；这是 gold 的措辞歧义，不应算 B 的编造。原始盲评报告保留 103；judge 的独立 addendum 仅就 A7 将 S2 调到 104（94.5），ranking 不变、仍在噪声带内；本报告同时列出两者。

## 评分

| 项目 | A（无记忆） | B（记忆） |
|---|---:|---:|
| A 架构（30） | 24 | **28** |
| B 驱动（30） | **28** | 26 |
| C 可行性（40） | 36 | **39** |
| D 证据（10） | **10** | **10** |
| 盲评原始分（110） | 98 | **103** |
| 盲评归一化（100） | 89.1 | **93.6** |
| 复核 A7 调整后原始分 | 98 | 104 |
| 复核 A7 调整后归一化 | 89.1 | 94.5 |

- 官方盲评：B 名义第一，差 5 原始分 / 4.55 归一化分，**not decisive**。
- A7 独立复核：B 的 72 B 是 RAM task node，不是 36 B descriptor；A7 从 2/4 调到 3/4，仍因缺 20,000 tick 上限和同时间戳冲突规则扣 1 分。A 仍是 1/4。

## 两臂各自强在哪

### A（无记忆）

- 最干净的 strict / loose 定义：S1–S4 与 L1–L3 分开，逐条给出 refuted/unknown，总 verdict 明确 NO。
- 驱动顺序最完整：初始化先 stop/reset、清 EM、读回登记值、建 free list、所有权位图、INTQ 消费者索引；TX 的 payload→TXPD→完整 SED→EEQ→doorbell 和“push 后不改”写得很清楚；RX 的 arm→admission→INTQ→status/len→copy→ACK→recycle→re-arm 完整。
- 所有权状态机（FREE→CPU_OWNED→ENGINE_OWNED→DONE→FREE）和“三个完成检查都过才回收”是可实施的工程增量。
- 明确区分命令返回码、SED 完成计数、INTQ ready、描述符状态、电流波形、UART 与真正的空中证据；要求 peer positive control。
- 没有硬编 EM 偏移；在 vendor 文档没有给出偏移时，拒绝编造，把 INTQ 布局/ACK/type 标成 unknown。这是诚实，但也导致 A6 只得 1/4。

### B（记忆）

- 完整 EM 图：EEQ 0x0A14/0x0A74、INTQ 0x0AD4、SED 0x124C、TXPD 0x1C0C、RX desc 0x296C、RX buffer 0x2BB4，并做邻接算术自检（0x124C+13×192=0x1C0C 等）。
- 字段级编码：EEQ w0/w1/w2、doorbell 两次写、SED +0x16 TXPD 链头、+0x7C arm 位、TXPD +0x18 长度、INTQ type/bit31/ACK、RX desc status/len/bitmap release。
- 明确写出 R4663A 的 2/5 多帧声明被 R4675A 撤回（重复汇总行；真实是一 session 一帧），并列出 FIXED_GRID_FETCH 撤回、4-bit/8-bit EEQ deadline 更正、12.5 ms/no-4 ms 量化更正。
- 这些是记忆臂真正的增量：不是“知道答案”，而是知道哪些旧结论已经被推翻，以及寄存器的完整布局。

## 两臂共同的技术结论

- 严格定义：应用指定绝对 T0、同一发射端发 N>1 帧、相邻间隔可编程、同一接收端在一个指定窗口内交付全部 N 帧、每帧误差有上界。
- 结论：**NO / 未证明**。三个独立阻塞：
  1. TX 锁在 326.6791 tick（40.8349 ms）的自由运行网格，相位由第一次 push 决定，应用不能选绝对起点；残差 ≤0.5 tick（62.5 µs）。
  2. RX 一次 admission 最多交付 1 帧：10/10（4/4 + 6/6），第二次 admission 为 0；4-slot 服务周期 163.34 ms，约 6.12 帧/s，不是“在指定时刻收 N 帧”。
  3. 同板自发自收 16 帧 burst 收到 0 帧；factory AT positive control 2/2 收到 1 帧（100 B），说明 RX 二进制和链路本身没坏，但 own TX→own RX 不是可用 loopback。
- 可复现的“部分能力”：test-mode 2,667 帧/s、375 µs/帧、255 B、30 s 80,001 帧无丢失；descriptor push 24.48 帧/s、40.83 ms 周期、1,500 beats/61 s 漂移 ≤0.002 tick；RX 一次 admission 一帧可重复。
- 历史陷阱：R4663A 曾声称 2/5 多帧，R4675A 撤回；A 完全没提这条撤回，B 明确写了。

## 评分差异怎么读

- B 的领先来自 A 架构（28 vs 24）和 C 可行性（39 vs 36）：EM 全图、字段级编码、撤回链。
- A 的领先来自 B 驱动（28 vs 26）：stop/reset 优先、free list、所有权、完整 init 顺序。
- D 证据打平（10/10）：两边的标签体系、来源具体性、冲突/限制声明都合格；A 的“没有历史库”声明是诚实，但不能替代 C7 要求的撤回。
- A 的 76 条 claim 比 B 的 52 条多，不等于更好：A 有 14 unknown / 10 refuted，B 有 4 unknown / 2 refuted；B 的 claim 更密、更偏 verified/observed，但也更依赖 archive 引用（盲评包打不开）。
- 盲评自己指出：B 的 72 B task node 和 0x594102A0 更正在包内无法用 archive 验证；A 声称 input 没给 EM offset 也无法在盲评包内验证。这两点都没有作为编造扣分。

## 事实复核（post-judge）

详见 POST_JUDGE_FACT_CHECK.md。

1. **36 B vs 72 B**：项目记忆 F101/F214/F252 说 RAM task node 72 B；F206 说 create_es_task 构造 36 B descriptor。两者都存在。Gold 的 A7 只写 36 B，盲评因此把 B 的 72 B 当成冲突。独立复核（JUDGE_ADDENDUM.md）把 B 的 A7 从 2/4 调到 3/4：72 B 不再扣，仍缺 20,000 cap 和 same-timestamp 规则。
2. **0x594012A0 vs 0x594102A0**：记忆 F098 的 em_offset_init 给出 0x411B4 → 0x594102A0，环首是 0x5941296C；B 的更正有依据，盲评的“mislocates a registration point”不成立。此项未扣分，故不改分。
3. **仍不成立/未验证**：B 的“factory frame”来源、B 的“only power cycle stops TX”过度概括、A 的“input 没给 offset”声明。前两项已在 B5/C6 体现，不再额外扣。

## 解释与限制

- **单对实验，不是 holdout。** 两个 subagent、同一父模型、同一任务、约 16–18 分钟；不能据此估计记忆插件的平均因果效应。
- **B 的记忆是人工策展的 25 主题快照**，包含与 gold 邻近的事实；这可能高估 B 的架构深度。A 没有记忆，但 vendor 文档本身有高层架构和部分偏移。
- **没有硬预算计量。** 30 分钟/60 工具调用是提示词+人工监控的 stop rule，不是 proxy 强制；本报告不声称 token/工具数受控。
- **盲评包不完整。** judge 只能看 submission + rubric + gold，不能打开 input/ 或 B 的 archive 引用；因此 A7 的 36/72 B 问题和 B 的 archive 细节都只能做“包内一致性”判断。
- **rubric 原始总分是 110，不是 100。** 已把 HIDDEN_JUDGE_SPEC、README、JUDGE_PROMPT、JUDGE_INSTRUCTIONS、packet rubric、template 统一为“110 raw → /110×100”，盲评报告本身已按此归一化。权重没有因为看到分数而改。
- **未使用生产 OpenViking、未跑 T3-R1、未授权 J3、未接硬件/网络。** 这是本地 fixture 的开发性比较。
- **用户评审未纳入。** 用户明确说要自己判断；本报告只给盲评 + 我的复核，不替用户下最终结论。

## 一句话建议

如果只能选一份做“架构参考”，选 B：它的 EM 图和撤回链更完整。
如果只能选一份做“驱动实现”，选 A：它的 init/stop/ownership/accepted-vs-on-air 纪律更稳。
**两者合并才是这次任务真正有价值的产出；记忆的增益是“少走旧结论的弯路”，不是“verdict 不同”。**

## 产物

- 任务与输入：TASK_SPEC.md、workspaces/arm-a/、workspaces/arm-b/
- A 输出：[RF_ARCHITECTURE.md](workspaces/arm-a/output/RF_ARCHITECTURE.md)、[TX_RX_DRIVER.md](workspaces/arm-a/output/TX_RX_DRIVER.md)、[FEASIBILITY.md](workspaces/arm-a/output/FEASIBILITY.md)、[EVIDENCE.json](workspaces/arm-a/output/EVIDENCE.json)
- B 输出：[RF_ARCHITECTURE.md](workspaces/arm-b/output/RF_ARCHITECTURE.md)、[TX_RX_DRIVER.md](workspaces/arm-b/output/TX_RX_DRIVER.md)、[FEASIBILITY.md](workspaces/arm-b/output/FEASIBILITY.md)、[EVIDENCE.json](workspaces/arm-b/output/EVIDENCE.json)
- 盲评：[JUDGE_RESULT.md](JUDGE_PACKET/JUDGE_RESULT.md)；答案键：[JUDGE_ANSWER_KEY.json](JUDGE_ANSWER_KEY.json)
- 事实复核：[POST_JUDGE_FACT_CHECK.md](POST_JUDGE_FACT_CHECK.md)；judge addendum：[JUDGE_ADDENDUM.md](JUDGE_PACKET/JUDGE_ADDENDUM.md)
- 机器可读结果：J2_KUV_HI2821_RESULT.json
- 输出校验：[OUTPUT_VERIFICATION.json](OUTPUT_VERIFICATION.json)
