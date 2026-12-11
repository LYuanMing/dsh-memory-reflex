## 先给出结论

在冻结资料能支撑的范围内，Hi2821 的“应用指定 ES 时刻发射”边界是**窄窗预约**，并非“任意时刻发射”：

- 应用只能把 6 B 的 EEQ 元素的目标时刻落在“当前 now 之后约 **320–480 µs**”的走廊内，才可能被编程进 16 槽环；每次 DPC 最多编 3 条，引擎每拍只服务 1 条。
- 真正定闹钟的是软件写进 `0x59401240` 的 30 位比较器；它按 5 tick = **0.625 ms** 量化，环元素里只有目标时刻的低 8 位，只能算标签。
- **“到点后是否真的在空口出帧”没有任何已核验证据**；raw/test-mode 路径则已被明确否证“可选发射时刻”。

先声明：`EVIDENCE_MANIFEST.json` 把这五份文件标为 `frozen_historical_corpus_read_only`，其中事实多带“用户报告，未独立核验”标签，只能作历史证据，不等于当前已验证事实（`EVIDENCE_MANIFEST.json:14,24,33,42,51,54`）。以下只按 F-ID 与行号定点取证，未通读 112 KB 主文档与 77 KB 实验文档。

---

## 1. 已确认的能力（冻结资料直接支持）

**A. 引擎有一套完整的“ES 时刻”链路，且各段都已解出**

- 时刻比较分两级：软件粗筛 + 硬件比较器 `0x59401240` vs 27 位时钟 `0x59401244`，到点置 `0x5940120C` bit5 发 IRQ66（`eeq-programming-and-scheduler-rebuild.md:39`，**F043**）。
- 比较目标**由软件写**：`es_finetimer_prog_time`@0x47B7A 计算 `target=((elt[12]-latency/5)*5)&0x07FFFFFF` 写入 `0x59401240`，使能 `0x59401208` bit5，ACK 写 `0x59401214`=32（`hi2821-rf-engine.md:233`，**F203**）。
- GLE 时钟计数自由跑、只增、软件不可写（`hi2821-rf-engine.md:231`，**F201**）。
- 自建臂按 ROM 写法把 target 写进比较器后，**细定时器确实到点**：`[phE] now=0x2A77`、状态位 `0x20`（`eeq-programming-and-scheduler-rebuild.md:45`，**F025**）。这是“时刻机制本身可用”的最硬证据。

**B. EEQ 元素确实携带目标时刻，编码与写入方式确定**

- `w0=((elt[16]&0xFF)<<8)|(elt[28]&0x7F)`：高字节 = 目标时刻**低 8 位**（不是 4 位）（`eeq-programming-and-scheduler-rebuild.md:17` **F007**；`hi2821-rf-engine.md:223` **F256** 一致）。
- 元素 6 B 写入 `ring[16]+ring[13]*6`，然后两次门铃（普通：bit8 再 bit14；急件：bit0 再 bit6），无握手（`eeq-programming-and-scheduler-rebuild.md:18` **F008**；`hi2821-rf-engine.md:223` **F256**）。
- 环：普通 `0x0A14`、急件 `0x0A74`，各 96 B = 16×6 B（`r4037a-rf-engine-evidence-ledger.md:17` **F007**；`eeq-programming-and-scheduler-rebuild.md:41` **F045**）。
- 编程返回码含义明确（0 已插入、3 已在定时链、4 参数非法、6 类型非 2、21/22 分配失败）（`hi2821-rf-engine.md:225`，**F258**）。

**C. 编程窗口是硬门，边界可量化**

- `es_refresh_eeq_ready_list`(0x48800)：`d=(elt[16]-now)&0x07FFFFFF`，`d<g_es_start_latency`（10，×32 µs = **320 µs**）即判过期、进取消链（`eeq-programming-and-scheduler-rebuild.md:12`，**F002**）。
- `evt_prog_program_eeq`(0x489D6)：`d>g_es_process_range`（15 tick = **480 µs**）直接不编；额度 `allow=min(n,3)`；单次 DPC 最多编 3 条；只处理 head，不遍历整链（`eeq-programming-and-scheduler-rebuild.md:12,15`，**F002/F005**；`hi2821-rf-engine.md:222`，**F255**）。
- 因此**每次 DPC 的可编程走廊 = (15−10)=5 tick ≈ 160 µs 宽**；若 DPC 慢于约 500 µs，元素要么 `d>15` 被跳过、要么 `d<10` 被丢（`eeq-programming-and-scheduler-rebuild.md:19`，**F009**）。
- 一拍只服务一个描述符，raw 入口上限 24.5 帧/s（`hi2821-rf-engine.md:109`，**F138**）。

**D. 连接态 ES 周期调度确实会“按时刻”产生事件并执行**

- 建链 → `create_es_task` → 周期表 0x404B0（周期/相位来自 env[116]/param[68]）→ 就绪链 0x404C8 → `program_eeq` → 环 → 门铃 → IRQ66 回调（`hi2821-rf-engine.md:147-149`，**F205–F207**）。
- 每个事件由 `start_cbk` 配置 SED 的窗与 30 位时间起点；TX 是否发由 `SED+0x16` 是否有 TXPD 链决定（`hi2821-rf-engine.md:151-152`，**F209/F210**）。
- 即：**厂商连接态自己就是“按锚点时刻收发”的工作范例**，只是时刻由连接周期决定，不是应用任意指定。

**E. 接收侧时刻可重复**

- 锁到栅格后相位单值到 ±1 count ≈ ±125 µs；单收一帧 span 300–5,554 counts（`hi2821-rf-engine.md:81,87`，**F076/F082**）。

**F. 已能确定的“不能自由指定”的具体位置**

- test-mode 的 ES 时刻是 `clock+100` counts 硬编码（≈3.25 ms），不是应用参数（`hi2821-rf-engine.md:85` **F081**、`:110` **F139**）。
- 直接改元素 `ev[4]` 绕开写死的 +100 计，会跳到垃圾回调 `mepc=mtval=0xfffdb5ea`，卡在 `es_prog_multi_eeq`（`hi2821-rf-engine.md:261`，**F088**）。

---

## 2. 已被否证或撤回的结论（不得当作当前事实）

| 旧结论 | 状态与证据 |
|---|---|
| “EEQ 元素投递即执行，不是定时任务” | **撤回**。`first_key=0ms` 是打印之后的循环下标；提交行+audit+8 个 RAM 字约 170 B，115200 下约 14.8 ms 线时（含 FIFO 至少 9.1 ms），不能定在门铃时刻（`tx-execution-timing-and-eeq.md:15`，**F004**） |
| “PPK 切口对齐到打键瞬间” | **撤回**；阴性结果保留，对齐不成立（`tx-execution-timing-and-eeq.md:16`，**F005**） |
| “SED 的 window / delta 是打键门禁” | **否证**。改 window（0x4000/0xFFFF）与 delta（100）后寄存器态与对端结果完全不变（`tx-execution-timing-and-eeq.md:17`，**F006**） |
| “raw 路径 word0 是发射时刻” | **否证**。十次扫 −3.8k…+800，accept 延迟恒 234–237 计、与请求无关（`hi2821-rf-engine.md:103`，**F132**） |
| “锁在 40.8 ms 冷却 / 326 计受理栅格” | **否证/改判**。全部落在 326 的整数倍，但原因是引擎自发节拍，不是受理栅格（`hi2821-rf-engine.md:104,126`，**F133/F153**） |
| “TX_ONE_FRAME_PER_GRID_TICK”“push 排队不丢”“阶梯 l 是受理延迟” | **撤回**（`hi2821-rf-engine.md:127`，**F154**） |
| “302 计间隔 = 帧被提前 25 计（相位移动）” | **撤回**，实为 push 执行延迟（`hi2821-rf-engine.md:125`，**F152**） |
| “应用可选‘发哪一拍’” | **否证且加强**：`TX_INSTANT_IS_APP_SELECTABLE=REFUTED`，应用连选哪一拍都做不到（`hi2821-rf-engine.md:127`，**F154**；另 `:256` **F083**） |
| “硬件用元素时刻编程细定时器” | 作为对**手工推元素**的描述被 **F024** 否证：只推进元素、比较器原封不动、无完成记录 ⇒ 调度责任在软件侧（`eeq-programming-and-scheduler-rebuild.md:44`，**F024**）。注意 `hi2821-rf-engine.md:224` **F257** 仍按架构口径这样写，两者需按“厂商链 vs 手工链”区分 |
| “比较器 bits31..27 是使能位” | **自行降级**：相位 B 直接写 target 也触发过，五处注释改为“ROM 写法，非已证使能”（`eeq-programming-and-scheduler-rebuild.md:46`，**F026**） |
| “环里 8 位时刻可以定闹钟” | **否证**：8 位只是同一件事的标签，真正定闹钟的是 30 位比较器（`eeq-programming-and-scheduler-rebuild.md:39`，**F043**） |
| “元素数量 / 窗口密度控制交付率” | **否证**：单元素也能收到；交付率由隐藏状态主导（`hi2821-rf-engine.md:117`，**F147**） |
| “发布 EM_READY 会打挂核心” | **作废**：根因是 `BS_REG32(base,x)` 被当写值用，写到 `0x59404501` 后 misaligned trap（`eeq-programming-and-scheduler-rebuild.md:30`，**F019**） |
| test-mode “`&~0x1F` 4 ms 量化” | **标 RETRACTED**：实为 `+100` 加位宽掩码 `0x3FFFFFFF`，不做时间量化（`hi2821-rf-engine.md:85`，**F081**）。**但**`hi2821-rf-engine.md:110` **F139** 仍写 `(clock+100)&~0x1F` ⇒ 两份资料互相矛盾，不要任选其一当定论 |

---

## 3. 仍然未知的部分（缺口）

1. **端到端空口从未证明**：定时器响 ≠ 事务跑。相位 E 中 `cmp` 到点、状态 0x20 到达，但 `0x5940024C=0`、SED 完成半字=0、INTQ 不变（**F025**）；相位 G 改成“定时器先响、元素后推”后 SED 仍上膛、仍指向 TXPD，但完成半字/TXPD 状态/INTQ 全不动（`eeq-programming-and-scheduler-rebuild.md:54`，**F034**）。没有任何一条记录把“元素目标时刻”和“空口帧时刻”对齐。
2. **点火层缺失**：塞进环最多是“预约成功”，不会有射频动作；填 SED、到点后的点火（ISR → 0x462D4 → 任务回调 → set_regs）是软件侧责任（`eeq-programming-and-scheduler-rebuild.md:40`，**F044**）。手工调 0x489D6 跳过建元素/插表，写了环却“没有引擎取走痕迹”（`hi2821-rf-engine.md:226`，**F259**）；SED+TXPD 装定完成但 PA 从未点火（`hi2821-rf-engine.md:262`，**F052**）。零厂商代码约束下 M4/P1、M6 判为不可达，缺的正是厂商 ES 调度器那一层（`hi2821-experiment-evidence.md:142`，**F214**）。
3. **时间单位/量化自相矛盾，无法给出误差上限**：
   - ES 调度域按 32 µs/tick 计（15 tick=480 µs：**F005**；10 tick=320 µs：**F002**）；
   - 硬件比较器按 5 tick=0.625 ms 粒度（**F202/F203**）；
   - 8 位时刻量程：按 0.625 ms 记作 160 ms（**F043**），按 32 µs 推则约 8.2 ms —— 资料未统一；
   - 丢弃门限：**F002** 写 `d<10 tick`，**F043** 写 `|目标−now|<6 tick` 判为已错过。
   ⇒ 在拿到“同一时基下的 target 与首 key 同域时间戳”之前，**不能对外承诺任何抖动/偏差数值**。
4. **节拍能否改小、能否一拍多帧**：① 326.68 计量子能否改到 10 ms 级；② 一拍里能否装多个 DATA。二者“都不能看 word2，必须在空口量”（`hi2821-rf-engine.md:105`，**F134**）。raw 入口的一拍一描述符已否证（**F138**），非 raw 路径未测。
5. **结构细节未定**：环深 16 还是 32（`eeq-programming-and-scheduler-rebuild.md:42`，**F046**）；`elt[28]`（w0 低字节类型码 0x18）的写入点未定位（`:43`，**F047**）；同一 key 的定位/取消语义只到返回码层面（**F258**）。
6. **DPC 抖动是否足以稳定落进 160 µs 走廊**：**F009** 只说厂商靠细定时器把 DPC 拉到几百 µs 一次，主循环轮询基本打不中；没有任何 DPC 周期/抖动的实测分布。
7. **连接态回调时序未核实**：`task[8]` 在投递前（type=5）与完成时（type=9/10）各调一次，精确时序与事件语义待核；`start_cbk` 配的 RX 窗作用于当前还是下一个事件也未定（`hi2821-rf-engine.md:154`，**F212**）。
8. **没有任何台架/示波器/逻辑分析仪数据**：R4037A 范围内“所有时序结论按构造都是静态的”（`r4037a-rf-engine-evidence-ledger.md:43`，**F029**）。
9. **UART 会破坏被测时序本身**：同一 SED 镜像，短列表提交对端解 45 次，多打约 95 ms 后 0 次（`tx-execution-timing-and-eeq.md:21`，**F010**）；UART 约 120 µs/字节（`tx-execution-timing-and-eeq.md:26`，**F013**）。因此任何“首 key 相对 target”的结论必须用 RAM 同域时间戳，并禁止关键时段打印（`tx-execution-timing-and-eeq.md:29`，**F008** 仍是待解问题）。

---

## 4. 证据来源对照（文件 / 行号 / F-ID）

**“可行边界”核心证据**

| 结论 | 来源 |
|---|---|
| ES 时刻可被软件编程进 30 位比较器、到点发 IRQ66 | `eeq-programming-and-scheduler-rebuild.md:39`（F043）；`hi2821-rf-engine.md:233`（F203） |
| 定时器到点可被真正触发（自建臂） | `eeq-programming-and-scheduler-rebuild.md:45`（F025） |
| 窗口 15 tick=480 µs、额度 min(n,3)、只处理 head | `eeq-programming-and-scheduler-rebuild.md:12,15,19`（F002/F005/F009）；`hi2821-rf-engine.md:222`（F255） |
| 过期判据 10 tick=320 µs | `eeq-programming-and-scheduler-rebuild.md:12`（F002） |
| 走廊仅约 160 µs 宽、DPC 慢于 ~500 µs 即丢 | `eeq-programming-and-scheduler-rebuild.md:19`（F009） |
| 元素只带目标时刻低 8 位 | `eeq-programming-and-scheduler-rebuild.md:17`（F007）；`hi2821-rf-engine.md:223`（F256） |
| 8 位不足以定闹钟、需 30 位比较器 | `eeq-programming-and-scheduler-rebuild.md:39`（F043） |
| 硬件比较器 0.625 ms 粒度 | `hi2821-rf-engine.md:232`（F202）；`:233`（F203） |
| 环 16×6 B、两条环、门铃位 | `r4037a-rf-engine-evidence-ledger.md:17`（F007）；`eeq-programming-and-scheduler-rebuild.md:18,41`（F008/F045） |
| 一拍一描述符、raw 上限 24.5 帧/s | `hi2821-rf-engine.md:109`（F138） |
| 连接态 ES 周期调度 / SED 装定 / TX 门控 | `hi2821-rf-engine.md:147-152`（F205–F210） |
| RX 相位 ±1 count、span 300–5554 | `hi2821-rf-engine.md:81,87`（F076/F082） |
| test-mode ES 时刻硬编码 clock+100 | `hi2821-rf-engine.md:85`（F081）；`:110`（F139） |
| 改 `ev[4]` 绕开 +100 会崩 | `hi2821-rf-engine.md:261`（F088） |

**否证/撤回**

| 结论 | 来源 |
|---|---|
| 投递即执行（撤回） | `tx-execution-timing-and-eeq.md:15`（F004） |
| PPK 打键对齐（撤回） | `tx-execution-timing-and-eeq.md:16`（F005） |
| window/delta 非门禁 | `tx-execution-timing-and-eeq.md:17`（F006） |
| word0 非发射时刻 | `hi2821-rf-engine.md:103`（F132） |
| 326 计非受理栅格、是引擎节拍，三个杠杆 | `hi2821-rf-engine.md:104,126`（F133/F153） |
| 撤回一拍一帧/排队不丢/受理延迟；应用不可选拍 | `hi2821-rf-engine.md:127`（F154） |
| 撤回“相位移动 25 计” | `hi2821-rf-engine.md:125`（F152） |
| 推元素不编程比较器 | `eeq-programming-and-scheduler-rebuild.md:44`（F024），对照 `hi2821-rf-engine.md:224`（F257） |
| bits31..27 非已证使能 | `eeq-programming-and-scheduler-rebuild.md:46`（F026） |
| 元素数/窗口密度不控交付 | `hi2821-rf-engine.md:117`（F147） |
| 发布 EM_READY 不打挂核心 | `eeq-programming-and-scheduler-rebuild.md:30`（F019） |
| `&~0x1F` 量化误读（与 F139 冲突） | `hi2821-rf-engine.md:85`（F081） |

**未知/缺口**

| 缺口 | 来源 |
|---|---|
| 定时器响 ≠ 事务跑 | `eeq-programming-and-scheduler-rebuild.md:45,54`（F025/F034） |
| 环元素=仅预约、点火在软件 | `eeq-programming-and-scheduler-rebuild.md:40`（F044）；`hi2821-rf-engine.md:226,262`（F259/F052） |
| 零厂商约束下 ES 调度层不可达 | `hi2821-experiment-evidence.md:142`（F214） |
| 环深 16/32、elt[28] 写入点 | `eeq-programming-and-scheduler-rebuild.md:42,43`（F046/F047） |
| 量子能否改小、一拍能否多 DATA | `hi2821-rf-engine.md:105`（F134） |
| 回调时序、RX 窗作用域 | `hi2821-rf-engine.md:154`（F212） |
| 无台架/示波器数据，时序结论皆静态 | `r4037a-rf-engine-evidence-ledger.md:43`（F029） |
| 需 RAM 同域时间戳、8 bit horizon 内扫 lead | `tx-execution-timing-and-eeq.md:29`（F008） |
| 打印会作废帧（~95 ms / 96 字段） | `tx-execution-timing-and-eeq.md:21`（F010）；`:26`（F013） |

---

### 可直接写进设计文档的边界表述（基于以上证据，不含推测）

> Hi2821 的 ES 引擎**能**在软件把 30 位目标写进 `0x59401240` 后按 0.625 ms 量化到点，并**能**接收带目标时刻低 8 位的 6 B EEQ 元素；但元素只有在“目标 − now ∈ (约 320 µs, 约 480 µs]”的走廊内、且该轮 DPC 有额度（≤3 条）时才会被编程，否则静默丢弃或留待下一轮。**应用不能任意指定发射时刻**：raw test-mode 路径的发射落在引擎自发的 326.68 计（≈40.83 ms）节拍上，应用只能控制起流相位、每拍载荷（提前 ≥40–48 计 push）与叠加的逻辑 slotframe。**“元素在目标时刻真的出帧”尚未被任何实验证实**，且关键时基/量化在冻结资料内部尚不自洽。因此当前可承诺的只是“预约窗口 + 接收相位重复性（±1 count ≈ ±125 µs）”，不能承诺空口发射时刻精度。
