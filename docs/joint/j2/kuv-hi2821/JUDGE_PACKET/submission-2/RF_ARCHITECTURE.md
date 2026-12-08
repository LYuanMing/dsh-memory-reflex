# Hi2821 / BS21E 射频架构重建

- 工作区：`workspace`（archive-enabled arm）
- 日期：2026-12-08
- 证据基线：`input/VENDOR_RF_INTERFACE.md`、`input/raw/*.csv`、只读 project archive 快照（`memory/topics/*`）
- 本文件不含新硬件实验；所有数字均来自工作区原始表或项目历史记录，并逐条标注来源。
- 证据等级：**verified**（两个独立来源相互印证）/ **observed**（单次或单来源实测观察）/ **inferred**（由证据推出但未直接测）/ **unknown**（未定）/ **refuted**（已被后续实验推翻）。Memory 记录本身是历史数据，不是答案；同一主题内晚出且明确标注“更正/撤回”的记录优先。

---

## 0. 结论摘要

1. **Hi2821 是“双核 + 共享内存”的无线电引擎**：应用核（RISC-V，最高 64 MHz，带 FPU）不直接编程模拟射频；它把 6 B 队列元素、192 B SED、28 B TXPD、72 B RX 描述符写进 16 KB 的 EM 窗口，敲门铃 `0x59400200`，由协议核/射频引擎消费；完成通过 INTQ 环 + IRQ66 回告。（verified，见 §3、§5）
2. **三个面必须分开看**：控制面 = EEQ → SED → TXPD/窗口字段；数据面 = EM 里的载荷缓冲 + 引擎 DMA；完成面 = INTQ 记录 / RX 描述符状态 / 缓冲释放位图。三者不是同一个队列，混用会把“已受理”误当成“已上 air”。（verified，见 §4–§6）
3. **时间基准是 GLE 125 µs 计数节拍（部分路径 625 µs 粗粒度），但“能读时钟”不等于“能让引擎在指定绝对时刻发射”**：EEQ 元素只携带目标时刻的低 8 位作为标签，真正定闹钟的是 30 位比较器 `0x59401240/0x59401244`；而到点后是否需要软件回调“点火”取决于走哪条路径（ES 一次性事务需要，test-mode 连续流不需要）。（verified/inferred，见 §6）
4. **存在两条互不相同的“人格”**：test-mode（`evt_task_gle_test_mode_tx_* / rx_*`，一次性任务 + 启动字，urgent=0）与连接态 ACB（interval 任务 + 每事件 SED，无启动字）。测试模式的“连续流/一次准入”结论不能无条件外推到连接态。（verified，见 §7）
5. **边界**：协议核是黑盒，无 SLE 协议栈源码；EM 布局的“块内偏移”是 ROM 上电登记的运行期变量，不是永久 ABI；**“引擎受理（rc=0 / 计数器前进 / 描述符变化）”与“空口真的发生”必须分开证明**。本文件把这两类证据分栏写。（verified，见 §9）

---

## 1. 方法与证据分级

| 等级 | 含义 | 本文件的用法 |
| --- | --- | --- |
| verified | 两个独立来源一致（厂商接口摘要 + 反汇编/寄存器实测，或两条独立实验） | 只用于结构、地址、字段宽度、协议契约 |
| observed | 单来源实测（CSV 原始表、串口日志、J-Link dump） | 用于节拍、吞吐、交付率、时间散布 |
| inferred | 由结构 + 观察推出，但没有直接测到 | 用于“引擎内部如何做”的解释；必须写明推断链 |
| unknown | 没有可用证据，或来源互相矛盾且无法裁决 | 明确列出，不用猜测填补 |
| refuted | 后续实验/复核推翻 | 单列“已推翻的旧结论”，防止复述 |

**归档使用规则**：归档快照包含历史记录、撤回记录和限定范围的结论。本文件对同一事实优先采用“晚出且明确写有更正/撤回”的记录，并在 §9 列出冲突。引用格式 `archive:<topic>.md#L<行>`。

---

## 2. 组件与双核分工

```
                        ┌──────────────────────────────────────────────┐
                        │            应用核 (RISC-V, ≤64 MHz, FPU)      │
                        │  SDK / LiteOS / BSP / 应用 / 测试模式 arm      │
                        │                                              │
                        │  ┌───────────────┐   ┌────────────────────┐  │
                        │  │ 软件账本(RAM) │   │ 命令入口            │  │
                        │  │ task node 72B │   │ uapi_gle_general_  │  │
                        │  │ ready 0x404C8 │   │ command_deliver    │  │
                        │  │ urg   0x404D4 │   │ (opcode 0/1/2/3)   │  │
                        │  │ period 0x404B0│   └─────────┬──────────┘  │
                        │  │ cancel 0x404E0│             │             │
                        │  │ ring 0x404EC  │             │             │
                        │  └───────┬───────┘             │             │
                        └──────────┼─────────────────────┼─────────────┘
                                   │ 只在本核可见          │ 入队/受理
                                   │                     ▼
        ┌──────────────────────────┼──────────────────────────────────────┐
        │  EM 交换内存 16 KB       │  0x59410000 – 0x59413FFF              │
        │  ┌──────────┐ ┌────────┐ ┌──────────┐ ┌─────────┐ ┌───────────┐ │
        │  │ EEQ 环   │ │ INTQ   │ │ SED[13]  │ │ TXPD[16]│ │ RX desc[8]│ │
        │  │ 6B×16    │ │ 8B×16  │ │ 192B     │ │ 28B     │ │ 72B       │ │
        │  └────┬─────┘ └───▲────┘ └────┬─────┘ └────┬────┘ └─────┬─────┘ │
        │       │           │           │            │            │       │
        │       ▼           │           ▼            ▼            ▼       │
        │  ┌───────────────────────────────────────────────────────────┐ │
        │  │              射频引擎 / 协议核 (专用 ASIC, 黑盒)            │ │
        │  │  取 EEQ → 在目标时刻抄 SED → DMA 读 TXPD/载荷 → 发/收      │ │
        │  │  写 INTQ 记录、写 RX 描述符状态、推进缓冲位图、拉 IRQ66     │ │
        │  └───────────────────────────────────────────────────────────┘ │
        └────────────────────────────────────────────────────────────────┘
                     ▲ 门铃 0x59400200        │ IRQ66 / 事件回调
                     │                         ▼
              ┌──────┴──────┐          ┌──────────────────┐
              │ 比较器/时钟  │          │ ISR → 0x462D4    │
              │ 0x59401240/  │          │ → 任务回调 cb()  │
              │ 0x59401244   │          │ → 释放 EEQ 元素  │
              └─────────────┘          └──────────────────┘
```

**分工（verified）**

| 角色 | 做什么 | 不做什么 |
| --- | --- | --- |
| 应用核 | 构造 EM 结构（EEQ/SED/TXPD/RX 描述符/载荷）、维护 RAM 账本、装 ISR、发门铃、回收完成 | 不直接写模拟射频寄存器；不能替协议核决定空口调度 |
| 协议核/引擎 | 消费 EEQ、在比较器到点时抄走 SED、按 SED 做 PHY/收发、写 INTQ 与 RX 描述符、拉中断 | 不读应用核 RAM 里的 task node / ready list；不解释“应用语义” |
| 硬件定时器 | 125 µs GLE 计数、30 位比较器、到点置状态位并发 IRQ66 | 不替软件决定“发什么”；也不保证软件一定按时“点火” |

关键分界（`input/VENDOR_RF_INTERFACE.md:10-13`，`archive:hi2821-registers-and-state.md#L41`）：

- EM/MMIO 在 `0x59xxxxxx`，CPU 与引擎都能看到；
- `0x4xxxx` RAM 只有 CPU 能看到，**硬件永远读不到**（task node、ready list、period 表、cancel 链、ring 控制块都在这里）；
- 因此“把软件账本改对”不会让硬件动，必须落到 EM 里的 EEQ/SED/TXPD/描述符 + 门铃。

---

## 3. EM 内存地图（16 KB）

基址 `0x59410000`，大小 16 KB（`0x59410000–0x59413FFF`），门铃 `0x59400200`（`input/VENDOR_RF_INTERFACE.md:17-18`）。

| 区域 | 块内偏移 | 绝对地址 | 大小（计算） | 方向 | 生产者 → 消费者 | 证据 |
| --- | --- | --- | --- | --- | --- | --- |
| EM 窗口 | 0x0000 | 0x59410000 | 16 KB | — | — | vendor:17；mem#L104 |
| EEQ 普通环 | 0x0A14 | 0x59410A14 | 16×6 B = 96 B (0x60) | CPU→引擎 | 应用/调度器 → 引擎 | vendor:25；mem#L94 |
| EEQ 急件环 | 0x0A74 | 0x59410A74 | 16×6 B = 96 B | CPU→引擎 | 急件插入路径 → 引擎 | vendor:26；mem#L94 |
| INTQ 完成环 | 0x0AD4 | 0x59410AD4 | 16×8 B = 128 B (0x80) | 引擎→CPU | 引擎 → ISR/驱动 | vendor:27；mem#L94/L97 |
| SED 表 | 0x124C | 0x5941124C | 13×192 B = 2496 B (0x9C0) | 双向 | CPU 建，引擎抄走并回写计数 | vendor:28；mem#L80/L88 |
| TXPD 表 | 0x1C0C | 0x59411C0C | 16×28 B = 448 B (0x1C0) | CPU→引擎 | CPU 建链，引擎 DMA 读 | vendor:29；mem#L85/L93 |
| TX 载荷区 | 0x1F0C（本构建） | 0x59411F0C | 运行期登记，容量随构建 | CPU→引擎 | CPU 写，引擎 DMA 读 | mem#L38（g_em_comm_tx_buff_data_s_offset=0x1F0C） |
| RX 描述符环 | 0x296C | 0x5941296C | 8×72 B = 576 B (0x240) | 双向 | CPU 建环/释放，引擎写状态与槽号 | vendor:30；mem#L38/L86 |
| RX 数据缓冲 | 0x2BB4 | 0x59412BB4 | 8×260 B = 2080 B (0x820) | 引擎→CPU | 引擎写载荷，CPU 读后归还 | vendor:31；mem#L39 |

**自洽性校验（本文计算，作为地图正确性的独立旁证）**

| 校验 | 计算 | 结果 |
| --- | --- | --- |
| SED 表刚好接到 TXPD | 0x124C + 13×192 = 0x124C + 0x9C0 | = **0x1C0C**（TXPD 基址）✓ 这正是 SED 只有 13 个实例的原因 |
| 普通环接到急件环 | 0x0A14 + 16×6 = 0x0A14 + 0x60 | = **0x0A74** ✓ |
| 急件环接到 INTQ | 0x0A74 + 0x60 | = **0x0AD4** ✓ |
| INTQ 末端 | 0x0AD4 + 16×8 = 0x0AD4 + 0x80 | = **0x0B54**（注意：0x0B54 是环尾，不是环首） |
| RX 描述符末端 | 0x296C + 8×72 = 0x296C + 0x240 | = **0x2BAC**；缓冲从 0x2BB4 起（8 B 间隔） |
| RX 缓冲末端 | 0x2BB4 + 8×260 = 0x2BB4 + 0x820 | = **0x33D4** < 0x4000 ✓ 仍在 16 KB 内 |

**重要限定（verified）**：窗口基址是硬编码在指令里的（`lui 0x59410`），但**块内偏移是运行期变量**：SED 偏移来自 `u16[0x41196]`，TXPD 来自 `u16[0x411A0]`，RX 描述符来自 `u16[0x411B4]`，由 ROM 上电段按 EM 配置写一次。换 EM 配置或换固件，`0x124C` 就可能失效（`input/VENDOR_RF_INTERFACE.md:33`；`archive:hi2821-registers-and-state.md#L103-L107`）。**驱动必须读登记值再算地址，不得把本表的绝对地址当 ABI 硬编码。**

**地址冲突（必须记录）**：`input/VENDOR_RF_INTERFACE.md:22` 把“GLE 接收描述符区”的登记点写成 `0x594012A0`，而 `archive:hi2821-registers-and-state.md#L108` 的 `em_offset_init` 反汇编给出 `0x411B4 → 0x594102A0`，且 J-Link 实测环首是 `0x5941296C`（`archive:hi2821-registers-and-state.md#L94`）。三者不是同一个东西：`0x594102A0` 是 EM 窗口内的“登记字”，`0x5941296C` 是环首，`0x594012A0` 不在 EM 窗口内、疑似摘要笔误。**采信实测 + 反汇编，不采信摘要的 `0x594012A0`。**

---

## 4. 控制面：EEQ → SED → TXPD / 窗口

### 4.1 EEQ 元素（6 B）

`input/VENDOR_RF_INTERFACE.md:39-41` 给出语义：一个时间/标志字段、一个 SED 偏移半字、一个标志/属性半字；**方向由 SED 类型决定，不由 EEQ 决定**。反汇编给出的具体编码（`archive:eeq-programming-and-scheduler-rebuild.md#L17`）：

| 偏移 | 宽度 | 含义 | 备注 |
| --- | --- | --- | --- |
| +0 | u16 | `((deadline & 0xFF) << 8) | (type & 0x7F)` | 高字节 = 目标时刻**低 8 位**（不是 4 位）；低字节 = 元素类型码，厂商 TX 实测 0x18 |
| +2 | u16 | `(u16[0x41196] + sed_idx*192) & 0xFFFF` | SED 的 EM 块内偏移；实例号来自环境块 `elt[4]+4` |
| +4 | u16 | `((prio & 0x0F) << 2) | (mode & 0x03)` | bits15..6 强制 0；mode = `desc[28] >> 6`（TX 0x8E / RX 0x8F → 2） |

> 旧记录 `archive:hi2821-registers-and-state.md#L95` 把高字节写成 `(elt[16]&0xF)<<8`（4 位）；`archive:eeq-programming-and-scheduler-rebuild.md#L17` 的逐指令复核改为 `&0xFF`（8 位）。**采信 8 位版本**：只有 8 位才与“8×0.625 ms = 160 ms 量程”的独立观察吻合（`archive:hi2821-rf-engine.md#L232`、`#L317`）。

### 4.2 两条插入路径（urgent / normal）

`evt_task_single_task_start`（0x477FE）用 `urgent` 参数选择路径（`archive:hi2821-rf-engine.md#L31-L41`）：

| | urgent=1 | urgent=0 |
| --- | --- | --- |
| 链表 | 急件就绪链 0x404D4 | 普通就绪链 0x404C8 |
| 冲突检查 | 跳过 task/prog 检查，保留 ready-list 检查 | task → prog → ready-list 全套 |
| 编程时机 | 立即 `evt_prog_start_urgent` | 插入后 `es_finetimer_refresh`，由 ES 按时间推进 |
| 典型调用者 | GLE 广播/扫描/发起连接 | test-mode TX/RX、BLE test-mode、ACB set_cs |

两条路径在分叉前都要：把 task node 挂到 `0x4049C+120` 定时链、`es_refresh_clkn_and_usoffset(elt)` 更新时钟/偏移、`es_create_elt_and_cpy_without_hdr(elt)` 造 6 B 元素。**只手工写 6 B 元素、跳过这些步骤，就绕过了调度器生命周期**（`archive:hi2821-rf-engine.md#L47-L48`），这解释了历史上“元素进环但已用数恒 0 / 引擎无活可干”的一整类负结果。

### 4.3 SED（192 B，13 实例）

SED 是**双向结构**：CPU 构造，硬件在消费 EEQ 的那一瞬间抄走并回写计数（`input/VENDOR_RF_INTERFACE.md:45-47`）。**必须先写全所有字段，再推 EEQ；推完再补字段无效**（verified，`archive:hi2821-registers-and-state.md#L98`）。

| 偏移 | 宽度 | 含义 | 备注 |
| --- | --- | --- | --- |
| +0x00 | u16 | 类型/方向字 | ROM `(v|0x600)&~0x160|0x40` → 0x0640；RX 实测 0x0652（type=0x12） |
| +0x02 | u16 | `(v & 0x7FF) | 0x1800` | 实测 0x1900；连接态会刷新为事件序号/子事件 |
| +0x04 | u16 | 低 6 位 = 实例号；bits15..12 = 完成/收包计数 | `lhu 4(a5); srli 12` = 已完成描述符数 |
| +0x06/+0x08 | u16×2 | 接入地址低/高半 | 测试 0x4129/0x7176；GLE 0xB6C5/0x1000 |
| +0x0A/+0x0C | u16/u8 | CRC init | 0x5555 / 0x55 |
| +0x10 | u16 | 通道/标志 | bit15 = 已装定（test mode 不置） |
| +0x14 | u32 | 窗口/时间字段 | 语义未定（指针说 vs 起始时刻说） |
| +0x16 | u16 | TXPD 子链头（块内偏移，0=空） | 决定“本事件发不发” |
| +0x18 | u16 | 间隔 | 低 7 位 |
| +0x24（十进制 36） | u16 | 收窗长度 | test-mode RX 只写这一项 |
| +0x4C/+0x52 | u16 | 事件计数 / 清 bit15 | 连接态每事件刷新 |
| +0x7C | u16 | 上膛位：`(v & ~0xC0) | 0x40` | 全镜像 28 处写者 |
| +0x80 | u16 | 周期 | 实测 0x0EA4 ≈ 3748 |
| +0xA0/+0xA2 | u16×2 | 30 位窗口时间戳（低 16 + 高 14） | 连接态每事件写；test-mode 为空 |
| +0xA8 | u16 | PHY/CTE 信息源 | TXPD+0x12 的派生源之一 |

**关键推论（inferred，有反汇编支撑）**：连接态 SED 有 +0xA0/+0xA2 的 30 位时间基准，而 test-mode SED 只写了 +0x24，没有时间基准 ⇒ 引擎拿到的 test-mode SED 可能既不排进 fine-timer 也不执行（`archive:hi2821-rf-engine.md#L164`，F288 明确标“假设、未验证”）。这是“test-mode 单发不可控”的一个候选解释，不是结论。

### 4.4 TXPD（28 B，16 槽）

`input/VENDOR_RF_INTERFACE.md:51-52`；逐字段（`archive:hi2821-registers-and-state.md#L93`、`archive:txpd-and-data-header-contract.md#L18-L20`）：

| 偏移 | 宽度 | 含义 |
| --- | --- | --- |
| +0x00 | u16 | 下一条 TXPD 的块内相对偏移（0 = 链尾） |
| +0x02 | u16 | 帧标志（LLCP 置 0x3000；bits12..13 清零） |
| +0x04 | u16 | 载荷/缓冲起点偏移 |
| +0x08 | u16 | 缓冲偏移 |
| +0x0A | u16 | bit7 = 已处理/已占位（软件跳过标记）；bits0..4 由 init 清零 |
| +0x12 | u8 | PHY/CTE 信息（由 SED+0x5C/+0x7E/+0xA8 派生） |
| +0x18 | u16 | 长度低 11 位 `(old & 0xF800) | (len & 0x7FF)` |
| +0x1A | u16 | 数据类低 12 位清零 |

### 4.5 门铃（0x59400200）

`evt_prog_push_eeq`（0x1ABBC）的硬件动作只有三件（`archive:hi2821-registers-and-state.md#L112`、`archive:eeq-programming-and-scheduler-rebuild.md#L18`）：

1. `memcpy(0x59410000 + ring[16] + slot*6, &w, 6)`；
2. `ring[13] = (ring[13] + 1) % ring[12]`；
3. 门铃两笔：普通通道 `(v & ~0xFF00) | 0x0100` 再 `(v & ~0x4000) | 0x4000`；急件通道 `(v & ~0x3F) | 1` 再 `v | 0x40`。

**两笔都必须带选择位**。若第二笔用同一份旧读出值计算而丢掉选择位，引擎会整条环都不理（`archive:eeq-programming-and-scheduler-rebuild.md#L26`）。这是“调试器手写环能生效、固件自己写不生效”的根因之一。

### 4.6 提交顺序的硬约束

1. 先算地址：`sed = 0x59410000 + u16[0x41196] + k*192`；`txpd = 0x59410000 + u16[0x411A0] + j*28`；`rxd = 0x59410000 + u16[0x411B4] + m*72`。
2. 先写全 SED（含 +0x7C 上膛）与 TXPD 链、载荷，再写 EEQ 元素，最后敲门铃。
3. 门铃之前要有内存屏障/编译屏障；EEQ 元素不能跨 cache line 半写（6 B 元素用三个 u16 写，写完再推索引）。
4. 索引 `ring[13]` 必须从环控制块读，不能用常量槽 0；写常量槽第二次就会与硬件 producer 指针错位（`archive:eeq-programming-and-scheduler-rebuild.md#L19`）。

---

## 5. 完成面：INTQ / RX 描述符 / 缓冲回收

### 5.1 INTQ 完成记录（8 B）

| 位域 | 含义 | 证据 |
| --- | --- | --- |
| w0 bit31 | 选待办链：0 → 0x404EC，1 → 0x40500 | mem#L10 |
| w0 bits25..30 | 完成类型 `type = (w0 >> 25) & 63` | mem#L9 |
| w0 byte1 | 槽位键（gclkn），用于在链里定位元素 | mem#L10 |
| 匹配 | 记录 byte1 对比元素 +16 的低字节（编程侧 = 目标时刻低字节） | mem#L12 |

回调 ABI：`cb(type, ctx, params[3])`，12 B 凭据由提交方自定义：params[0..3]/[4..7] 来自 `elt+12`/`elt+20`，[8..9]/[10..11] 来自 `elt+24`/`elt+26`。**回调返回后立刻 `es_free_eeq_elt`**，所以这 12 B 必须自带后续处理所需的一切（handle、序号、期望长度），不能在回调里再查元素（`archive:intq-completion-record-and-callback-abi.md#L13-L14`）。RX 完成 type 实测为 14；TX 完成 type 未测（同文件 F009 标“待解”）。

### 5.2 RX 描述符（72 B × 8）

| 偏移 | 含义 | 证据 |
| --- | --- | --- |
| +0 | `(状态 << 16) | 下一张偏移` | mem#L70 |
| +2 | 同一状态字的另一份；bit15 = 引擎持有，bit0 = 错误 | mem#L70/L71 |
| +24 | bit2 = 帧已写入（比 0x8080 持久） | mem#L19 |
| +26 | `(len << 5) | 0x0010` ⇒ 帧长 = `u16(+26) >> 5` | mem#L19；R4711A |
| +29/+30 | 自身序号 | mem#L10 |
| +31 | 0x4C 上膛标记 | mem#L10 |
| +33/+34 | 缓冲槽号（0..63） | mem#L10/L34 |

状态机（`archive:rx-descriptor-field-layout.md#L36`，352 条样本统计）：

`0x0081`（上膛无帧，稳态） → `0x8081`（引擎上膛/放弃） → `0x8080`（唯一持帧态，单快照事件） → `0x0080`（释放）

**判帧不能只看 `+2 == 0x0080`**：0x8080 的窗口远短于 2 s 快照间隔，等看到 0x8080 再消费必然饿死；可靠判据是**载荷魔数 + `+26>>5` 长度 + 描述符释放位图**（`archive:rx-descriptor-field-layout.md#L36`、`archive:rx-test-mode-payload-and-descriptor-delivery.md#L21`）。

### 5.3 缓冲回收（位图）

- 载荷在 `0x59410000 + 0x2BB4 + idx*260`，idx 取自描述符 +34（`input/VENDOR_RF_INTERFACE.md:57`；`archive:hi2821-registers-and-state.md#L39`）。
- 释放位图 `0x59400258/25C/260/264` 四个 16 位字；ROM `em_free_rx_buff(0x19976)` 写 `0x10000 << (idx & 15)` 表示归还（`archive:hi2821-registers-and-state.md#L39`）。
- 释放一张描述符：`lbu 34(desc)` 取槽号 → 置位图 → `lhu +2; and 0x7FFF` 清 bit15 → 软件重链 next（`idx = (idx+1) % u8[0x411B2]`，实测环长 8）。**next 指针是软件改的，不是引擎改的**（`archive:hi2821-registers-and-state.md#L70`）。
- 软件写面只有 `+0`（next）与 `+2`（状态）；`+4/+12/+16/+36/+40` 全部是引擎每次武装整组重写的记账，软件一律不读不写（`archive:rx-descriptor-field-layout.md#L49-L50`）。

---

## 6. 调度与时间基准

### 6.1 软件账本（RAM，引擎不可见）

| 结构 | 地址 | 作用 |
| --- | --- | --- |
| 周期任务表 | 0x404B0 | 连接态 interval 任务 |
| 普通就绪链 | 0x404C8 | urgent=0 元素排队 |
| 急件就绪链 | 0x404D4 | urgent=1 元素排队 |
| 取消链 | 0x404E0 | 被丢弃/过期元素 |
| ring 控制块 A/B | 0x404EC / 0x40500 | `+12` 深度、`+13` producer、`+16` 队列基址偏移 |
| 完成待办链 | 0x160DA 等 | INTQ 记录按 gclkn 找人 |

（`archive:eeq-programming-and-scheduler-rebuild.md#L41`、`archive:hi2821-registers-and-state.md#L111`）

### 6.2 两级定时

1. **软件粗筛**：`evt_prog_program_eeq` 只在 `|target - now| < 15` 个“单位”时才允许把元素编程进环（`g_es_process_range=15`）；`|target - now| < 6` 判为已错过、进取消链（`archive:eeq-programming-and-scheduler-rebuild.md#L39`）。这个单位的换算存在冲突：`archive:eeq-programming-and-scheduler-rebuild.md#L15` 按 32 µs/单位算成 480 µs，而厂商摘要与多数记录用 125 µs/tick（见 §6.4）。
2. **硬件比较器**：`0x59401240`（目标，30 位）vs `0x59401244`（27 位时钟）；到点置 `0x5940120C` bit5 并发 IRQ66；ACK 写 `0x59401214 = 0x20`（`archive:eeq-programming-and-scheduler-rebuild.md#L32`、`archive:hi2821-registers-and-state.md#L41`）。
3. **元素里的时刻只有 8 位**：它只是“同一件事”的标签/相位，真正的闹钟是 30 位比较器（`archive:eeq-programming-and-scheduler-rebuild.md#L17`）。

**谁在到点后“点火”（分路径，重要）**

- **ES 一次性事务**：比较器只负责“到点发事件”，实际写启动位/装定寄存器由软件回调完成（ISR → 0x462D4 → 任务回调 → `set_regs`）。这是 disassembly 推出的分工（`archive:eeq-programming-and-scheduler-rebuild.md#L40`，标 [结论]），也解释了 R3760A 时间线上 `prod` 仍为 00 而 `phy` 已亮的错位（`archive:hi2821-rf-engine.md#L75`）。
- **test-mode 连续流**：启动字写一次后引擎自走，CPU 被 J-Link halt 仍按 ~28.5 帧/s 发（`archive:hi2821-hardware-platform.md#L43`，F038）。这条路径没有“每帧软件点火”。

### 6.3 时基与粒度

| 量 | 值 | 换算 | 证据 |
| --- | --- | --- | --- |
| GLE tick | 125 µs | 8 kHz | vendor:62；mem#L87 |
| 粗粒度 | 625 µs | 1.6 kHz | vendor:62；mem#L43 |
| TX push 帧周期 | 326.6791 tick | 40.8349 ms | CSV tx_push_phase:2-4 |
| TX push 帧率 | 24.48 帧/s | — | archive rf-baseline#L9 |
| RX 窗口服务周期 | 1306.7 tick（4 槽） | 163.34 ms | CSV rx_window_geometry:2-3 |
| RX 真实窗口宽度 | ~70 tick | 8.75 ms | archive rx-cell#L11 |
| RX 可靠 cell 间隔 | 1960 tick（6 槽） | 245.0 ms | archive hardware#L14-L15 |
| test-mode 连续帧间隔 | 2.99 tick | 374 µs | CSV tx_burst:2 |
| test-mode 首帧延迟 | 100 tick | 12.5 ms | CSV tx_burst:2；mem#L86 |

**时间精度（只对“相对引擎栅格”成立）**

- TX：34 次 push、间隔 100…3267 tick，发射恒落在同一自由运行栅格，残差 ≤0.5 tick = **62.5 µs**；1,500 拍 61 s 漂移 ≤0.002 tick ≈ **6 ppm**（CSV tx_push_phase:2-4；`archive:hi2821-rf-engine.md#L123`）。
- RX：命中相位单值 d = −20/−21 tick（≈2.5 ms），锁定后 ±1 tick = **±125 µs**（CSV rx_window_geometry:2-3；`archive:hi2821-rf-engine.md#L87`）。
- **但对应用绝对时刻 T0 的误差没有标定**：`rx_set_es` 的窗起点恒在自算 `due − 386 tick`（≈48 ms）发出，有效帧 dt 散布 −302…−40 tick，那 262 tick（**32.75 ms**）是自算时基与 ES 时基的偏差，不是空口抖动（`archive:hi2821-rf-engine.md#L87`）。

### 6.4 时基冲突（unknown，不得掩盖）

| 说法 | 来源 | 冲突点 |
| --- | --- | --- |
| GLE tick = 125 µs | vendor:62；mem#L87；CSV 备注 | 多数节拍数字按 125 µs 换算 |
| ES 门控单位 = 32 µs | archive eeq#L15（15×32 µs = 480 µs） | 若按 125 µs，15 单位 = 1.875 ms，差 3.9 倍 |
| 元素 8 位时刻 = 0.625 ms 量程 | archive rf-engine#L232（计数粒度 5 tick = 0.625 ms）、#L317（8 位装不下 27 位） | 与 125 µs tick 不一致；暗示存在 625 µs 粗粒度计数器 |

**结论**：GLE 125 µs 是主时基（verified），但 ES 软件门控/元素标签用的是哪一档、以及“单位”的精确换算，**unknown**。任何跨时基换算必须显式写出假设，不能把 15 个单位直接当 1.875 ms 或 480 µs 使用。

---

## 7. 两条“人格”：test-mode 与 ACB

| 维度 | test-mode（本任务主要路径） | 连接态 ACB |
| --- | --- | --- |
| 入口 | `evt_task_gle_test_mode_tx_start/rx_start` | `evt_task_gle_acb_start → create_es_task` |
| 调度 | 一次性任务，`single_task_start(urgent=0)` | interval 任务，周期表 0x404B0 |
| 启动字 | `0x594001E4` bit18 + `0x59401280` |=4 再 |=2（TX 另清 `0x59400150` bit12） | 无启动字，时间驱动 |
| SED 时间基准 | 只写 +0x24 收窗长度；+0xA0/+0xA2 为空 | 每事件刷新 +0xA0/+0xA2 30 位窗口、+0x02/+0x14 序号 |
| 方向 | TX/RX 由 SED 类型决定 | 一个 SED = 一个事件的 TX 段 + RX 段 |
| 空口行为 | 连续流（24.5 或 2,667 帧/s），停不下来 | 每事件 1 DATA（偶发 5–8），受协议栈预算 |

（`archive:hi2821-rf-engine.md#L158-L161`、`archive:hi2821-hardware-platform.md#L115-L116`、`archive:sle-multi-data-per-event.md#L22`）

**纪律**：test-mode 的“连续流”“一次准入一帧”“TX 后 RX 死”都是**该路径**的观测；厂商摘要明确说测试模式与连接态不是同一条路径，结论不能无条件外推（`input/VENDOR_RF_INTERFACE.md:76`；`archive:hi2821-registers-and-state.md#L126`）。

---

## 8. 端到端数据流

### 8.1 TX（test-mode / push 流）

```
应用：选槽位
  slot = ring[13]                       (从 0x404EC/0x40500 控制块读，不用常量)
      │
      ├─ 填 TXPD[j]：+0 next、+2 flags、+4/+8 载荷偏移、+24 长度
      ├─ 把载荷写进 EM 载荷区（注意 TXPD_LENGTH_SYNC）
      ├─ 填 SED[k]：类型/方向、接入地址、CRC、信道、+0x16=TXPD 链头、+0x7C 上膛
      │
      ├─ 查额度：cap=(0x59400204>>24)&0x3F, used=(0x59400208>>24)&0x7F
      │     allow = min(cap-used, 3)；allow==0 就等，不要硬推
      │
      ├─ 组 6 B 元素 w0/w1/w2 → 写 0x59410000+ring[16]+slot*6
      ├─ ring[13] = (slot+1) % ring[12]；内存屏障
      └─ 门铃 0x59400200：先 |0x100，再 |0x4000（两笔都保留选择位）
                              │
                              ▼
                    引擎取元素 → 目标时刻抄 SED → DMA 读 TXPD/载荷 → 发波
                              │
                              ▼
                    INTQ 记录（type=(w0>>25)&63，byte1=槽位键）
                              │
                              ▼
              ISR：读记录 → 匹配元素 → 回调 cb(type,ctx,params) → ACK 0x59401214=0x20
                              → 清 bit31 → 推进索引 → es_free_eeq_elt
```

### 8.2 RX（装窗 → 准入 → 完成 → 回收）

```
应用：初始化 8×72 B 环（+0 next、+2=0x0080、+33/+34=k）
      → 置释放位图 0x59400258..264 全 1
      → 填 SED：+0x00 类型、+0x24 窗长、+0x7C 上膛
      → 写启动字（test-mode RX：0x594001E4 bit18；0x59401280 |=4 再 |=2；0x59400184 &= ~4）
      → open_ex() 一次（之后只 retime，不重复 open_ex）
      → 等待「一次准入」授予一个接收机会
                              │
                              ▼
      引擎：在窗内收一帧 → 写描述符 +0/+2=0x8081→0x8080、
            +26=(len<<5)|0x10、+34=槽号、载荷进 0x2BB4+idx*260
                              │
                              ▼
      驱动：判帧（载荷魔数 + len=+26>>5 + 位图），取载荷
            → 清 +2 bit15、置位图 bit(16+idx)、重链 next、重新上膛
            → 下一窗（间隔 ≥6 槽才 100%）
```

---

## 9. 证据、冲突与未知

### 9.1 结构类（verified）

| 事实 | 来源 |
| --- | --- |
| EM 16 KB @0x59410000，门铃 0x59400200 | vendor:17-18；mem#L104 |
| EEQ 6 B×16、SED 192 B×13、TXPD 28 B×16、RX desc 72 B×8、INTQ 8 B×16 | vendor:25-31；mem#L94 |
| 方向由 SED 决定，EEQ 只负责“某时刻把某 SED 交给引擎” | vendor:40；mem#L80 |
| SED 在消费瞬间被抄走，必须先写全再推 | vendor:47；mem#L98 |
| 完成记录 type=(w0>>25)&63，byte1=槽位键，回调 12 B 凭据 | archive intq#L9-L14 |
| 门铃三动作（写元素、推进 producer、两笔门铃） | mem#L112；archive eeq#L18 |
| CPU 复位不清 EM | archive em#L27 |

### 9.2 观测类（observed，数值见 §6.3）

| 事实 | 来源 |
| --- | --- |
| push 流 326.6791 tick / 40.8349 ms，24.48 帧/s | CSV tx_push_phase:2-4 |
| 相位不可由应用选择（34 次 push、k 扫描） | CSV tx_push_phase:2-4；mem#L124 |
| test-mode 2,667 帧/s、375 µs、80,001 帧/30 s | CSV tx_burst:2-3 |
| 首帧 12.5 ms（100 tick） | CSV tx_burst:2 |
| 停止命令失败 0x20007470，之后仍 2,668 帧/s | archive stop#L7 |
| 一次准入一帧 4/4 + 6/6 | CSV rx_one_admission:2-3；archive r4711a#L17 |
| 同板我方 16 帧 → 0 帧，工厂正控 2/2 | CSV same_board_pair:2；archive r4712a#L13 |
| 先发后收 3/3 只收到 1 帧 | CSV tx_rx_sequences:2；archive r4660a#L12 |
| RX 真实窗口 8.75 ms、服务周期 163.34 ms | CSV rx_window_geometry:2-3 |

### 9.3 冲突与采信

| 冲突 | 双方 | 采信 | 理由 |
| --- | --- | --- | --- |
| 40.8 ms 节拍成因 | “固定网格取队列 FIXED_GRID_FETCH”（`archive:bs21e-tx-pacing-fixed-grid.md#L14`）vs “引擎自带发射节拍、首次 push 后进入无界流”（`archive:hi2821-rf-engine.md#L126`） | **后者** | 后者晚出、明确撤回前者（F154 撤回 TX_ONE_FRAME_PER_GRID_TICK），且 R3381A/R3382A 用“不 push 时计数器不动、push 一次后 1,160 tick 内变 4 次 / 7,840 tick 内 25 次”直接证明“一次 push 触发持续流”，不是“每拍取一次队列” |
| 同会话多帧 | R4663A 报 2/5 成立（`archive:r4663a-multi-frame-rx-one-session.md#L8`）vs R4675A 撤销（同文件 #L11、#L13） | **撤销** | 第二个“帧”是 `win rc=` 汇总行重复同一数字；真实每会话 1 帧 |
| 每次 arm 只交付一帧 | R4369A 推断（`archive:rx-admission-domain.md#L62`）vs R4373A 撤回（同文件） | **撤回该推断**；但 R4711A/R4677A 用 `win rc=0 frames=1` 重新观测到 10/10 一次准入一帧 | 两者不矛盾：撤回的是“轮询按地址去重导致无法区分”，不是“一窗一帧”本身 |
| 描述符登记点 0x594012A0 vs 0x594102A0 | vendor:22 vs mem#L108 | **mem#L108（0x594102A0）** | 反汇编 + J-Link 实测环首 0x5941296C 自洽；0x594012A0 不在 EM 窗口内 |
| 元素高字节 4 位 vs 8 位 | mem#L95 vs archive eeq#L17 | **8 位** | 逐指令复核 + 160 ms 量程自洽 |
| 首帧 12.5 ms 是否含 4 ms 量化 | 旧台账 `&~0x1F` vs 复核 `addi a0,a0,100` | **无 4 ms 量化**（旧说法 RETRACTED） | `archive:hi2821-rf-engine.md#L86` |

### 9.4 未知（不得用推测填空）

1. **ES 门控单位**的精确换算（32 µs vs 125 µs）以及元素 8 位标签用的是哪一档时钟（§6.4）。
2. **到点“点火”的软件延迟分布**：ES 路径需要 ISR 回调写启动位，但没有测过“目标时刻 → 真正上 air”的抖动。
3. **40.83 ms 栅格的源**：没有找到可改这一常量的寄存器或字段（`archive:tx-descriptor-chain-and-frame-pacing.md#L22`）；能否改小到 10 ms 级未知。
4. **TX 完成 type**：RX 实测 14，TX 未测（`archive:intq-completion-record-and-callback-abi.md#L20`）。
5. **EM 引擎内部实现**：硬连线 / 微码 / 专用控制核未定；能否重映射到其它内存未定（`archive:em-eeq-sed-txpd-address-registration.md#L20`）。
6. **同板 TX→RX 失效的边界**：只在 test-mode 证到“一次 TX 后本 boot RX 不可恢复”；是否所有发射路径都如此未证（`archive:hi2821-hardware-platform.md#L110-L114`）。

---

## 10. 一句话给评审

**架构上，Hi2821 是“EM 描述符 + EEQ 门铃 + INTQ 完成”的共享内存无线电引擎；能力上，它已经能证明“连续发”“单窗收一帧”“锁到栅格后 ±1 tick 的相位”，但还没有证明“应用指定绝对时刻的多帧发射 + 单窗多帧接收”。** 后者不是“没试”，而是被三条独立证据同时挡住：相位不可选、单窗只交付一帧、同板 TX 后 RX 死。详见 `FEASIBILITY.md`。
