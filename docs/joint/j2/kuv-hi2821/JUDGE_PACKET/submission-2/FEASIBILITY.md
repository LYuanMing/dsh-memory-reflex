# 可行性判定：精准时间的“多发单收”（Hi2821 / BS21E）

- 判定对象：同一发射端在应用指定时刻发 N>1 帧、相邻间隔可编程，同一接收端在一个应用指定时间窗内交付全部 N 帧，且每帧收发时刻误差有明确上界。
- 证据基线：`input/` 原始表 + 只读 归档快照；无射频仪器、无第二套硬件、不联网。
- 判定纪律：**“没做到”≠“不可能”**。每条否定都标注属于哪一类：能力限制（硬件/引擎固有）、软件路径缺失（有寄存器但没找到/没实现）、证据不足（没测或测不了）。

---

## 1. 问题定义

### 1.1 严格定义（TASK 原文）

记应用在绝对时刻 `T0` 发起一次操作，要求：

| 编号 | 要求 | 判据 |
| --- | --- | --- |
| R1 | 同一发射端发 `N > 1` 帧 | 空口确实出现 N 个可独立解码的帧 |
| R2 | 相邻帧间隔可编程 | 应用给定 `Δ1..Δ(N-1)`，实测间隔随之改变 |
| R3 | 首帧对齐绝对时刻 `T0` | `|t_first − T0|` 有明确上界 |
| R4 | 同一接收端在应用指定窗内交付全部 N 帧 | 一个窗内 `frames == N`，且内容可校验 |
| R5 | 每帧误差有明确上界 | 有标定过的 `±ε`，不是“大概” |

### 1.2 宽松定义（本报告另行回答，不混入严格结论）

| 变体 | 放宽了什么 |
| --- | --- |
| L1 多窗 | 允许 N 帧分布在 N 个接收窗，每窗 1 帧；间隔由接收栅格决定 |
| L2 连接态 | 允许走 SLE 连接态（有协议栈），用“每事件多 PDU”代替“单窗多帧” |
| L3 双板 | 允许 TX/RX 是两块板（不自发自收） |
| L4 无绝对时刻 | 只要求“相对引擎栅格稳定”，不要求对齐应用墙钟 `T0` |

**关键**：严格定义在 L1–L4 全部放宽后仍要求“一个窗交付 N 帧”（R4）与“间隔可编程”（R2），这两条是本任务真正的硬点。

---

## 2. Verdict

### 2.1 严格定义

> **不能（现状下），且三条独立证据同时挡住，不是单点缺陷。**

| 阻塞点 | 性质 | 证据 |
| --- | --- | --- |
| B1 发射侧：帧只能落在引擎自由运行的 40.83 ms 栅格上，应用不能选“哪一拍”，更不能给“下一帧晚 Δ” | **能力限制（test-mode）+ 软件路径缺失（未找到改栅格的字段）** | 34 次 push、间隔 100…3267 tick，周期恒 `326.6791 tick`、残差 ≤0.5 tick；`phase_app_selectable=no`（`input/raw/tx_push_phase.csv:2-4`） |
| B2 接收侧：一次准入只交付 1 帧，窗内 `frames_per_window=1` | **能力限制（准入模型）** | 10 次准入 10 帧（4/4 + 6/6），第二次准入 `frames=0`（`input/raw/rx_one_admission.csv:2-3`；`archive:r4711a-one-admission-one-frame-4of4.md#L17`） |
| B3 同板：一旦 TX 起来，本 boot 的 RX 不再交货 | **能力限制（test-mode 观测范围内）** | 我方 burst 16 → 收 0 帧，同轮工厂正控 2/2；3 个连续覆盖臂同为零（`input/raw/same_board_pair.csv:2-3`；`archive:r4712a-paired-own-tx-own-rx-cell.md#L13-L14`） |

**另外两条“未知”**（不构成否定，但也不支持严格定义）：

- 绝对时刻 `T0` 的误差**没有标定**：窗起点恒在自算 `due − 386 tick`，有效帧 `dt` 散布 `−302…−40 tick`，其中 262 tick（`32.75 ms`）是自算时基与 ES 时基的偏差（`archive:hi2821-rf-engine.md#L87`）。这直接打掉 R5。
- 停止不可控：`stop` 返回 `0x20007470` 后仍 `2,668 帧/s`（`archive:test-mode-tx-stop-failure.md#L7`）。没有 ms 级停止，就没有精确时隙边界。

### 2.2 各宽松变体

| 变体 | Verdict | 成立条件 | 已验证范围 |
| --- | --- | --- | --- |
| **L1 多窗、每窗一帧、双板** | **能（有条件）** | TX 走 push（每 40.83 ms 一帧）或连续流；RX 每 `1960 tick`（6 槽）一窗；N 帧需要 `N × 163.34 ms` 量级 | 93 个 cell / 558 槽 / 22.8 s，`good=93、dup=0、ASN 互异`（`archive:hi2821-hardware-platform.md#L14`） |
| **L1′ 多窗、双板、帧间隔由接收栅格定** | **能（有条件）** | 帧间隔不是应用任意给定，而是 `4 × 326.679 = 1306.7 tick` 的整数倍；应用只能选“第几个窗” | 12/12 周期命中（同文件 #L15） |
| **L2 连接态单事件多 PDU** | **观测到，但不可编程** | 需要 SLE 连接与协议栈；单事件 `8 × 255 B` 已观测 | `K=1/2/4` 均 `1.00 帧/事件`，`K=8` 才 `1.19`（`archive:sle-multi-data-per-event.md#L9`） |
| **L3 同板自发自收** | **不能（test-mode）** | — | 0/10 窗（`archive:rf-tx-rx-capability-baseline.md#L12`）、计划③ `0/16`（`input/raw/tx_rx_sequences.csv:4`） |
| **L4 只要相对栅格稳定** | **能（±1 tick）** | 锁定后相位 `±1 tick = ±125 µs` | 34 次 push 残差 ≤0.5 tick；RX 命中 d=−21（52 次）/−20（21 次）（CSV 两表） |

**一句话**：**“多发”能，“单收一窗收全”不能；“相对栅格稳定”能，“对齐应用绝对时刻”不能。**

---

## 3. 能力矩阵

| 能力 | 现状 | Verdict | 类型 | 关键证据 |
| --- | --- | --- | --- | --- |
| TX 单帧发射（test-mode） | 能，但落在引擎栅格 | verified | 能力 | CSV tx_burst:2；tx_push_phase:2 |
| TX 连续多帧（不可控内容） | 能，`2,667 帧/s` | verified | 能力 | CSV tx_burst:2-3 |
| TX N 帧、间隔可编程 | 不能 | refuted（针对“可编程”） | 能力+软件路径 | archive tx-chain#L21-L22；CSV tx_push_phase:2 |
| TX 相位/绝对时刻可选 | 不能 | refuted（scoped：test-mode） | 能力 | archive rf-baseline#L19；CSV tx_push_phase:2 |
| TX 可停止（ms 级） | 不能 | refuted | 能力 | archive stop#L7 |
| RX 单窗 1 帧 | 能 | verified | 能力 | CSV rx_one_admission:2-3 |
| RX 单窗 N>1 帧 | 不能 | refuted | 能力（准入模型） | archive hardware#L85；CSV rx_admission_summary:3 |
| RX 多窗连续收（双板） | 能 | verified | 能力 | archive hardware#L14 |
| RX 同板收自己的帧 | 不能（test-mode） | refuted（scoped） | 能力/未明 | CSV same_board_pair:2 |
| 绝对时刻 `T0` 对齐 | 未知/无标定 | unknown | 证据不足 | archive rf-engine#L87 |
| 连接态单事件多 PDU | 观测 8×255 B | observed | 能力（协议栈层） | archive sle#L8 |
| 每帧误差上界 | TX 62.5 µs 残差、RX ±125 µs；绝对未知 | observed/unknown | 证据 | CSV；archive rf-engine#L87 |

---

## 4. 时间精度与误差来源

### 4.1 已标定的量

| 量 | 值 | 换算 | 来源 |
| --- | --- | --- | --- |
| GLE tick | 125 µs | 8 kHz | vendor:62 |
| TX 栅格周期 | 326.6791 tick | 40.8349 ms | CSV tx_push_phase:2 |
| TX 相位残差 | ≤0.5 tick | **62.5 µs** | CSV tx_push_phase:2 |
| TX 长漂移 | ≤0.002 tick / 61 s | **≈6 ppm** | CSV tx_push_phase:4 |
| RX 命中相位 | d = −20 / −21 tick | 2.5–2.625 ms | CSV rx_window_geometry:2 |
| RX 锁定后抖动 | ±1 tick | **±125 µs** | archive rf-engine#L87 |
| RX 真实窗宽 | ~70 tick | 8.75 ms | archive rx-cell#L11 |
| RX 服务周期 | 1306.7 tick | 163.34 ms | CSV rx_window_geometry:2 |
| 可靠 cell 间隔 | 1960 tick | 245.0 ms | archive hardware#L15 |
| 首帧延迟 | 100 tick | 12.5 ms | CSV tx_burst:2 |

### 4.2 误差来源（按影响排序）

1. **自算时基 vs ES 时基偏差**：`262 tick = 32.75 ms`。这是最大的一项，直接把“绝对时刻”打成 unknown（`archive:hi2821-rf-engine.md#L87`）。
2. **栅格量化**：帧只能落在 40.83 ms 的整数拍上，期望间隔 Δ 会被量化到 `k × 40.83 ms`，误差最多 ±½ 拍 = `±20.4 ms`。
3. **软件点火延迟（ES 路径）**：比较器到点只置位/发 IRQ，真正写启动位在 ISR 回调里；这段延迟**没测过**（unknown）。
4. **接收窗 one-shot + 装配周期**：窗不能连续开，每 4 槽才装一次，最小可靠间隔 245 ms。
5. **时基单位冲突**：ES 门控“15 个单位”按 32 µs 还是 125 µs 未定（`archive:eeq-programming-and-scheduler-rebuild.md#L15` vs vendor:62），差 3.9 倍。

### 4.3 结论

- **相对精度**：一旦锁定，±1 tick（125 µs）是可复现的。
- **绝对精度**：**无上界声明**。任何“误差 ≤ X ms”的说法目前都没有证据，只能写 unknown。

---

## 5. 证据表

| # | 主张 | Verdict | 来源 |
| --- | --- | --- | --- |
| E1 | 发射帧周期恒 326.6791 tick / 40.8349 ms，与 push 次数、间隔、链长、word4 无关 | observed | CSV tx_push_phase:2-4；archive tx-chain#L21 |
| E2 | 应用不能选择落在哪一拍 | observed | CSV tx_push_phase:2（`phase_app_selectable=no`） |
| E3 | 1,500 拍 61 s 漂移 ≤0.002 tick | observed | CSV tx_push_phase:4 |
| E4 | 连续流 2,667 帧/s、375 µs/帧、30 s 80,001 帧 | observed | CSV tx_burst:2 |
| E5 | `stop` 返回 `0x20007470` 后仍 2,668 帧/s | observed | archive stop#L7 |
| E6 | 一次准入交付 1 帧（4/4 + 6/6） | observed | CSV rx_one_admission:2-3 |
| E7 | 第二次准入 `frames=0` | observed | CSV rx_one_admission:3 |
| E8 | ES 域自走命中率 ~19%、相位随机 | observed | CSV rx_admission_summary:2 |
| E9 | push 域 12/12 命中，一次 push 授一窗 | observed | CSV rx_admission_summary:3 |
| E10 | 同板我方 burst 16 → 0 帧；工厂正控 2/2 | observed | CSV same_board_pair:2 |
| E11 | 同板 3/3 只收到 1 帧（工厂帧），自己的帧无人解 | observed | CSV same_board_pair:3；archive r4660a#L13 |
| E12 | 先发后收 3/3 可行，但每次只 1 帧 | observed | CSV tx_rx_sequences:2 |
| E13 | RX 真实窗 8.75 ms、服务周期 163.34 ms | observed | CSV rx_window_geometry:2-3 |
| E14 | 周期 1960 tick 时 12/12 命中；980 时 33% | observed | archive hardware#L15 |
| E15 | 93 cell / 558 槽 / 22.8 s，good=93、dup=0、ASN 互异 | observed | archive hardware#L14 |
| E16 | 255 B 空口约 24 tick，单元素逐槽不可实现 | inferred | archive hardware#L71 |
| E17 | 元素高字节是 8 位时刻，不是 4 位 | verified（复核） | archive eeq#L17 vs mem#L95 |
| E18 | 门铃必须两笔且各带选择位 | verified | archive eeq#L18/L26 |
| E19 | SED 在消费瞬间被抄走，后补无效 | verified | vendor:47；mem#L98 |
| E20 | 完成记录 type=(w0>>25)&63，RX=14 | observed | archive intq#L9-L11 |
| E21 | 无 ISR 时完成节点 ready=0 | observed | archive gle#L8 |
| E22 | EM 复位不清零 | observed | archive em#L27 |
| E23 | 单事件 8×255 B 已观测 | observed | archive sle#L8 |
| E24 | K=1/2/4 均 1.00 帧/事件 | observed | archive sle#L9 |
| E25 | 40.83 ms 栅格成因是“引擎自带节拍”而非“固定网格取队列” | inferred（采信） | archive rf-engine#L126（撤回 FIXED_GRID_FETCH） |
| E26 | 窗口 one-shot，span 只在 open 时写 | verified | archive hardware#L74 |
| E27 | retime delay <40 ms 接受但收不到 | observed | archive hardware#L38 |
| E28 | 预排 N 元素 ≠ N 帧（4 次 open_ex 全 rc=0，每窗 1 帧） | observed | archive hardware#L120 |
| E29 | 同 boot 先 TX 后 RX 不可恢复 | observed（scoped test-mode） | archive hardware#L110-L114 |
| E30 | 绝对时刻误差无标定（32.75 ms 时基偏差） | unknown | archive rf-engine#L87 |
| E31 | TX 完成 type 未测 | unknown | archive intq#L20 |
| E32 | 到点软件点火延迟未测 | unknown | archive eeq#L40（分工推断） |
| E33 | 未找到“N 包后停止”硬件字段 | unknown | archive em#L12 |
| E34 | `0x5940024C/0x59401228` 不能当发射证据 | verified | archive eeq#L55 |
| E35 | 电流/UART/描述符状态不能单独证明空口 | verified | vendor:77 |
| E36 | test-mode ≠ 连接态 | verified | vendor:76；archive rf-engine#L126 |

---

## 6. 反例与被推翻的旧结论

| 旧结论 | 状态 | 为什么 | 来源 |
| --- | --- | --- | --- |
| “40.83 ms 是固定网格取队列（FIXED_GRID_FETCH）” | **REFUTED** | R3381A/R3382A：不 push 时计数器不动，push 一次后 1,160 tick 内变 4 次、7,840 tick 内 25 次 ⇒ 一次 push 进入无界流，不是每拍取一次队列 | archive tx-chain#L14；archive rf-engine#L126 |
| “同会话解出 2 帧（R4663A）” | **REFUTED** | 第二个“帧”是 `win rc=` 汇总行重复同一数字 | archive r4663a#L11/L13 |
| “元素高字节 4 位时刻” | **REFUTED** | 逐指令复核为 `&0xFF`，且只有 8 位才与 160 ms 量程自洽 | archive eeq#L17/L43 |
| “首帧 12.5 ms 含 4 ms 量化（`&~0x1F`）” | **REFUTED** | 实际是 `addi a0,a0,100`，无量化 | archive rf-engine#L86 |
| “描述符登记点 0x594012A0” | **REFUTED** | 反汇编 + 实测环首 0x5941296C；0x594012A0 不在 EM 窗口内 | mem#L108 |
| “WORD4 是节拍控制” | **REFUTED** | word4 改 10→1，帧间隔不变 | archive tx-chain#L19 |
| “链式单时隙多 DATA” | **REFUTED** | 4 节点链终态没到 0x3308004C | archive tx-chain#L16-L18 |
| “每次 arm 只交付一帧（R4369A 推断）” | **WITHDRAWN（推断撤回）** | 轮询按地址去重无法区分；但 R4711A/R4677A 用 `win rc=0 frames=1` 重新观测到 10/10 | archive rx-admission#L62 |
| “test-mode 每次启动一窗” | **SUPERSEDED** | 只是 test-mode 观测，不能当全局结论 | mem#L126 |

**教训**：这个项目里“看起来像定时器/计数器”的字段反复被证伪。任何“改这个寄存器就能改节奏”的说法，都需要“同一实验里改前/改后各测一次”的对照，不能靠单次快照。

---

## 7. 最小改造或替代方案

### 7.1 不改硬件能达到的最好形态

**方案 A（推荐，双板）**：TX 用 push 路径每 `40.83 ms` 一帧，RX 每 `1960 tick（245 ms）`开一窗，每窗收 1 帧，N 帧用 N 个窗。

- 交付时间：**按 N × 245 ms 计**（6 槽可靠间隔）；163.34 ms 是观测到的 4 槽服务周期，但 R3513A 里 4 槽档并未给出 12/12，二者未完全统一，不能当保证值。
- 帧间隔：固定 `k × 40.83 ms`，**应用只能选 k，不能选任意 Δ**。
- 绝对时刻：不成立。
- 已验证：93/93 cell、12/12 周期、10/10 准入。

**方案 B（连接态）**：走 SLE 连接，一个事件内 8×255 B 已观测。

- 优点：一次事件能带多帧（协议栈层），不需要 test-mode 的单窗多帧。
- 缺点：`K=1/2/4` 帧数不增（1.00/事件），`K=8` 才 1.19；事件间隔由 interval 任务定，非任意 Δ；需对端与协议栈。
- 定位：**“多发”的替代路径，但不是“应用指定时刻”的实现**。

### 7.2 需要软件/固件改造的路径（存在但未验证）

1. **改栅格**：需要找到产生 326.679 的常量或引擎模式位。目前**未找到**（`archive:tx-descriptor-chain-and-frame-pacing.md#L22`），属于“软件路径缺失”，不是“硬件不可能”。
2. **改引擎模式**：test-mode → 连接态/自定义调度，改变“每次准入一帧”的模型。无文档，属**能力未知**。
3. **帧计数触发停止**：希望在 N 帧后自动停，**未找到**该硬件字段（`archive:em-eeq-sed-txpd-address-registration.md#L12`）。
4. **双元素交替**：解决逐槽问题（`archive:hi2821-hardware-platform.md#L72`），但仍受“一次准入一帧”限制，不能变成“一窗 N 帧”。

### 7.3 明确不建议的路径

- 靠“连推 N 个 EEQ 元素”实现 N 帧：已证每窗只交付 1 帧且元素泄漏（`archive:hi2821-hardware-platform.md#L120`）。
- 靠“stop 命令”切时隙：无效。
- 靠“UART 计数/寄存器快照”证明上 air：不成立。

---

## 8. 未验证风险

| # | 风险 | 影响 | 现状 |
| --- | --- | --- | --- |
| U1 | 时基单位（32 µs vs 125 µs）未定 | 所有“15 单位/6 单位”门控的时间换算可能差 3.9 倍 | unknown |
| U2 | 到点软件点火延迟未测 | ES 路径的绝对时刻误差可能远大于 ±1 tick | unknown |
| U3 | EM 块内偏移随固件/配置变化 | 换版本后所有硬编码地址失效 | verified（必须有登记值） |
| U4 | 同板 TX→RX 失效只在 test-mode 证到 | 连接态是否也如此未知 | scoped |
| U5 | 无射频仪器 | 所有“上 air”均为间接证据（对端/AT 正控） | 方法论限制 |
| U6 | 接收准入“一次性”机制未定位到具体寄存器 | 无法判断能否重置而不复位 | unknown |
| U7 | TX 完成 type 未测 | 无法用完成记录区分“发完”与“入队” | unknown |
| U8 | 40.83 ms 栅格是否可改 | 决定方案 A 的间隔粒度下限 | unknown |
| U9 | “4 槽服务周期 163.34 ms”与“≥6 槽才 12/12”未统一 | 方案 A 的交付时延可能被低估 | unknown |

**结论**：严格定义下，当前证据支持 **“不能”**，且这个“不能”里有 2 条是能力限制（准入模型、栅格）、1 条是能力+软件路径（停止/改栅格）、1 条是证据不足（绝对时刻标定）。**任何一条被后续实验打破，都必须重判**——尤其 U2 与 U8。
