# Hi2821 / BS21E TX-RX 驱动实现规范（workspace）

- 目标平台：BS21E（Hi2821 无线电引擎），应用核 RISC-V，SDK 自带 `bs21e_rf.c` 参考实现
- 适用路径：**test-mode**（`evt_task_gle_test_mode_tx_*` / `rx_*`）为主；连接态 ACB 的差异单列
- 安全边界：本文所有寄存器/偏移均来自 `input/VENDOR_RF_INTERFACE.md` 与项目反汇编记录；**块内偏移是运行期登记值，不是 ABI**，代码必须读登记字再算地址
- 两条不可违反的红线：
  1. **`rc = 0` 只表示“引擎收下了这个请求”，不表示“空口发生了”**（`input/VENDOR_RF_INTERFACE.md:71`）。驱动必须另设 on-air 判据。
  2. **test-mode 与连接态不是同一条路径**（`input/VENDOR_RF_INTERFACE.md:76`）。test-mode 的连续流、停不下来、一次准入一帧，不能无条件搬到 ACB。

---

## 1. 初始化前置条件

### 1.1 必须先确认的六件事

| # | 前置条件 | 怎么确认 | 不满足的后果 | 证据 |
| --- | --- | --- | --- | --- |
| P1 | EM 窗口可读写 | 读 `0x59410000` 与 `0x59410004`（复位后常见 `0x81000206` 残值） | 写进去的 SED/TXPD 全是垃圾 | mem#L27 |
| P2 | 登记偏移已由 ROM 写好 | 读 `u16[0x41196]`（SED）、`u16[0x411A0]`（TXPD）、`u16[0x411B4]`（RX desc）、`u8[0x411B2]`（RX 环长） | 用硬编码 `0x124C` 在换配置后必错 | vendor:33；mem#L108 |
| P3 | 两个环控制块可读 | `0x404EC` / `0x40500`：`+12` 深度、`+13` producer、`+16` 队列基址偏移 | 用常量槽 0 → 第二次就与硬件 producer 错位 | archive eeq#L41 |
| P4 | 缓冲释放位图已置位 | `0x59400258/25C/260/264` 四字全 1 | 引擎没有可写缓冲，收帧必失败 | mem#L39 |
| P5 | IRQ66 已装 ISR | INTQ 节点从 `1C00001E/ready=0` 变 `9C00001E/bit31=1` | 完成记录永远不被消费，环很快堵死 | archive gle#L8-L9 |
| P6 | 额度字段可读 | `cap=(0x59400204>>24)&0x3F`，`used=(0x59400208>>24)&0x7F` | 盲推会被静默丢弃 | mem#L25 |

### 1.2 初始化顺序（严格）

```c
/* 1. 读登记值，算出本构建的真实地址 */
uint32_t em      = 0x59410000u;
uint16_t off_sed = *(volatile uint16_t *)0x41196u;
uint16_t off_txp = *(volatile uint16_t *)0x411A0u;
uint16_t off_rxd = *(volatile uint16_t *)0x411B4u;
uint8_t  rx_ring_len = *(volatile uint8_t *)0x411B2u;   /* 实测 8 */

/* 2. 先建接收侧：描述符环 + 位图。TX 一旦开跑，本 boot 的 RX 可能再也起不来 */
for (i = 0; i < rx_ring_len; i++) {
    d = em + off_rxd + i*72;
    *(u16*)(d +  0) = (u16)((i+1) % rx_ring_len) * 72;  /* next */
    *(u16*)(d +  2) = 0x0080;                            /* 已释放/可武装 */
    *(u16*)(d + 33) = i; *(u16*)(d + 34) = i;            /* 槽号 */
    *(u32*)(d + 40) = 0x4C;                              /* 上膛标记 */
}
*(volatile u32*)0x59400258 = 0xFFFFFFFFu;  /* 四个 16 位字，按 idx&15 位置 1 */
*(volatile u32*)0x5940025C = 0xFFFFFFFFu;
*(volatile u32*)0x59400260 = 0xFFFFFFFFu;
*(volatile u32*)0x59400264 = 0xFFFFFFFFu;

/* 3. 装 ISR（否则完成环不消费） */
install_irq(66, gle_isr);      /* 0x462D4: 读 INTQ → 匹配 → 回调 → ACK */

/* 4. 再选路径 */
if (mode == TEST_MODE) {
    /* 每次上电只能选一次 TX 或 RX；切换需复位 */
} else {
    /* ACB：interval 任务 + 每事件 SED，不写启动字 */
}
```

**注意**：`open_ex()` 每次调用泄漏约 `0x48 B`（`archive:hi2821-hardware-platform.md#L75`），窗口是 one-shot（`archive:hi2821-hardware-platform.md#L74`）。初始化里**不要**为了“预热”反复 open。

---

## 2. TX 提交流程（push 路径）

适用：`evt_task_gle_test_mode_tx_push` 一类“按拍推一帧”的路径；实测每 `326.6791 tick = 40.8349 ms` 才真正上 air 一帧（`input/raw/tx_push_phase.csv:2`）。

### 2.1 编号步骤

1. **读槽位**：`slot = ring[13]`，`depth = ring[12]`。绝不能写常量 0。
2. **查额度**：`cap = (0x59400204>>24)&0x3F`，`used = (0x59400208>>24)&0x7F`，`allow = min(cap-used, 3)`。
   - `allow == 0` → 返回 `-EAGAIN`，等完成回调释放后再试；**不要**忙推（多推的元素会被静默丢弃或推迟）。
3. **填 TXPD**（`28 B`，槽 j）：
   - `+0x00` = 下一条的块内相对偏移，最后一条写 `0`（链尾）；
   - `+0x02` = 帧标志（LLCP 置 `0x3000`；比特 12..13 由 init 清零）；
   - `+0x04` / `+0x08` = 载荷在 EM 载荷区的偏移；
   - `+0x18` = `(old & 0xF800) | (len & 0x7FF)`，**len 最大 255**（`archive:test-mode-tx-throughput-limit.md#L17`）。
4. **写载荷**到 EM 载荷区（本构建 `0x59411F0C` 起；同样用登记值，不要硬编码）。两字节数据头：`byte0 = ((len-2)&31)<<3 | (old&7)`，`byte1 = ((len-2)>>5)&63`（`archive:txpd-and-data-header-contract.md#L15`）。
5. **填 SED**（`192 B`，槽 k，块内偏移 `off_sed + k*192`）：
   - `+0x00` 类型/方向字（TX：ROM 计算 `(v|0x600)&~0x160|0x40` → `0x0640`；连接态实测 `0x0551` 另有方向位 `0x9C |= 0x400`）；
   - `+0x06/+0x08` 接入地址；`+0x0A/+0x0C` CRC init（`0x5555/0x55`）；
   - `+0x10` bit15 = 已装定（**test-mode 不置**）；
   - `+0x16` = TXPD 链头（块内偏移，`0` = 空）；
   - `+0x18` 间隔（低 7 位）；
   - `+0x7C` 上膛：`(v & ~0xC0) | 0x40`。
   **顺序**：SED 必须全部写完再动 EEQ。引擎在消费元素的瞬间把 SED 抄走，之后补字段无效（`input/VENDOR_RF_INTERFACE.md:47`；`archive:hi2821-registers-and-state.md#L98`）。
6. **组 6 B 元素**：`w0 = ((deadline & 0xFF) << 8) | (type & 0x7F)`（TX type 实测 `0x18`）；`w1 = off_sed + k*192`；`w2 = ((prio & 0xF) << 2) | (desc[28] >> 6)`（TX 实测 mode=2）。
7. **写屏障**（编译器 + 内存），确保载荷/TXPD/SED 对引擎可见后再写元素。
8. **写元素**：`memcpy(em + ring[16] + slot*6, &w, 6)`；6 B 不能半写可见，建议三个 `u16` 写完后一次 `fence`。
9. **推进 producer**：`ring[13] = (slot + 1) % depth`。
10. **敲门铃**：读 `0x59400200` → 写 `(v & ~0xFF00) | 0x0100` → 再读一次 → 写 `(v & ~0x4000) | 0x4000`。**两笔都要带各自的选择位**；第二笔若用第一笔之前的旧值，选择位会丢，整条环都不理（`archive:eeq-programming-and-scheduler-rebuild.md#L26`）。

### 2.2 失败分支

| 现象 | 判据 | 处理 |
| --- | --- | --- |
| 额度耗尽 | `allow == 0` | 等完成回调/退避重试；不要连推 |
| 环满 | `(head+1)%depth == tail` | 同上，说明完成面没消费 |
| 长度非法 | `len > 255` | 返回 `-EINVAL`；分片或换路径 |
| 元素被取消 | 目标时刻已过（`|target-now| < 6` 单位） | 元素进取消链，永远不发；调用方需重算时刻（`archive:eeq-programming-and-scheduler-rebuild.md#L39`） |
| 推完无任何变化 | 环内容对、producer 前进、门铃也敲了 | 检查是否绕过了调度器生命周期（task node / 时钟偏移 / copy helper）；手写 6 B 元素会进环但引擎无活可干（`archive:hi2821-rf-engine.md#L47-L48`） |
| `rc = 0` 但空中无帧 | 无 on-air 证据 | 这是**正常**的：`rc` 只表示入队。见 §7 |

### 2.3 test-mode 连续流（另一条 TX 路径，不要与 push 混用）

若走 `evt_task_gle_test_mode_tx_start`：写启动字 `0x594001E4` bit18、`0x59401280` |=4 再 |=2，并清 `0x59400150` bit12；启动后引擎**自走**，不受 push 节奏约束，实测 `2,667 帧/s`、`375 µs` 一帧、30 s 发 `80,001` 帧（`input/raw/tx_burst_summary.csv:2`）。这条路径：

- 不能逐帧控制内容（同一 SED 反复发）；
- **停不下来**：`stop` 返回 `0x20007470`，之后 500 ms 仍 `2,668 帧/s`（`archive:test-mode-tx-stop-failure.md#L7`）；
- CPU 被 J-Link halt 后仍以 `~28.5 帧/s` 继续发（`archive:hi2821-hardware-platform.md#L43`）。

**结论**：需要“每帧可控 + 能停”的应用，不能用连续流路径；push 路径能控帧但节奏被引擎栅格锁死（§7）。

---

## 3. RX 装窗 / 准入流程

### 3.1 编号步骤

1. **建环**：`rx_ring_len`（8）张 72 B 描述符，`+0` next、`+2` = `0x0080`（bit15=0 表示软件持有）、`+33/+34` 槽号、`+31` = `0x4C` 上膛标记。
2. **归还缓冲**：四个位图字全 1。
3. **填 RX SED**：`+0x00` 类型（实测 `0x0652`，type=0x12）、`+0x24` 收窗长度（test-mode 只写这一项）、`+0x7C` 上膛。**不写** `+0xA0/+0xA2`（test-mode 没有 30 位时间基准；连接态才每事件刷新）。
4. **写启动字**（test-mode RX）：`0x594001E4` bit18 = 1；`0x59401280` |= 4，再 |= 2；`0x59400184` &= ~4。
5. **打开窗口一次**：`open_ex(span=300, lead=386, period≥1960)`。
   - 有效起点约 `arm + 250 tick`（`archive:hi2821-hardware-platform.md#L30`）；
   - 同一 cell 两次打开必须 `≥1960 tick（6 槽）`，否则接收不工作（`archive:hi2821-hardware-platform.md#L15`：周期 980 → 4/12=33%，1960 → 12/12，3920 → 12/12）；
   - 一个元素只能开一次；重复 `open_ex` 每次泄漏 `0x48 B`。
6. **只 retime，不重开**：后续窗口用 retime，`delay ≥ 320 tick`；`< 40 ms` 的 delay 会被接受但**收不到任何东西**（`archive:hi2821-hardware-platform.md#L38`）。
7. **等待一次准入**：
   - push 域：一次 push 授一个窗口（12/12 命中，之后 ES 静默，二次准入无帧）；
   - ES 域：引擎自走，命中率约 `19%` 且相位随机（`input/raw/rx_admission_summary.csv:2`）。
8. **收帧判据**：载荷魔数 + `len = u16(+26) >> 5` + 位图归还位；**不要**只看 `+2 == 0x8080`。

### 3.2 失败分支

| 现象 | 含义 | 处理 |
| --- | --- | --- |
| `frames=0`，`fl=0x0081`，`len=0` | 引擎上膛后放弃（abort），不是“没收到” | 检查窗长/相位/是否同 boot 已 TX 过；重装 SED 再试 |
| `frames=0` 但 `st=0x8080` 曾出现 | 0x8080 只持续一个快照窗口，轮询抓不到 | 用位图 + 魔数判据，不要等 0x8080 |
| 第二次准入 `frames=0` | 三个使能字是一次性门控；一次 push 后 ES 域被切走 | 重新 arm（断电/复位）或接受“一窗一帧” |
| `retime` 成功但零帧 | delay < 40 ms 的已知坑 | 拉长 delay 到 ≥320 tick 且 ≥40 ms |
| `open_ex` 返回 0 但每窗只有 1 帧 | 预排 N 元素 ≠ N 帧；元素泄漏 | 不要预排；按“一次准入一帧”建模（`archive:hi2821-hardware-platform.md#L120`、`#L85`） |
| 同 boot 先 TX 后 RX 全零 | 已证：test-mode 下 TX 一旦起来，本 boot RX 不可恢复（`archive:hi2821-hardware-platform.md#L110`） | 换板/复位；不要在同一 boot 里做自发自收 |

---

## 4. 完成 / 中断 / 轮询

### 4.1 INTQ 记录处理（ISR 内）

```c
w0 = intq->w0;
type  = (w0 >> 25) & 0x3F;      /* RX 完成实测 14；TX 未测 */
chain = (w0 >> 31) & 1;         /* 0 → 0x404EC，1 → 0x40500 */
key   = (w0 >> 8) & 0xFF;       /* 槽位键：与元素 +16 的低字节比对 */
/* 在链上按 key 找到元素 → 取 12 B 凭据 → cb(type, ctx, params) */
*(volatile u32*)0x59401214 = 0x20;   /* ACK 比较器/中断 */
/* 清 bit31、推进环索引、es_free_eeq_elt(elt) */
```

- **回调返回后元素立即被释放**（`archive:intq-completion-record-and-callback-abi.md#L14`）。12 B 凭据里必须自带 handle/序号/期望长度，回调里不能再解引用元素。
- 回调 ABI：`params[0..3]` ← `elt+12`，`[4..7]` ← `elt+20`，`[8..9]` ← `elt+24`，`[10..11]` ← `elt+26`。
- **没有 ISR 就没有消费**：未装 ISR 时节点长这样 `1C00001E / ready=0`；装上后才是 `9C00001E / bit31=1 / irq=2 / disp=2`（`archive:gle-completion-ring-consumption.md#L8-L9`）。消费判据：`irq/disp > 0` 且 `bit31` 置位。

### 4.2 轮询模式（无 ISR 或调试）

- 轮询 INTQ：读 `w0`，`bit31=1` 且 `type` 合法才算一条；清 `bit31` 后推进。
- 轮询 RX：读 `+26>>5` 得长度，读 `+24` bit2 判断“帧已写入”，读 `+2` bit0 判断错误；**0x8080 命中率低，不能当唯一判据**（352 样本里 0x8080 只出现 8 次、每次 run 长度 1）。
- 超时：按窗长 + 服务周期给上限（窗口 `8.75 ms`，服务周期 `163.34 ms`，建议超时 `≥ 2×163.34 ms`）。

---

## 5. 回收与重装

### 5.1 释放一张 RX 描述符

```c
idx  = *(volatile u8*)(desc + 34);        /* 缓冲槽号 0..7 */
*(volatile u32*)(0x59400258 + 4*(idx/16)) |= (0x10000u << (idx & 15));  /* 归还 */
st = *(volatile u16*)(desc + 2);
*(volatile u16*)(desc + 2) = st & 0x7FFF; /* 清 bit15：软件重新持有 */
*(volatile u16*)(desc + 0) = next_off;    /* 软件重链 next，硬件不改 */
```

- **顺序**：先置位图（把缓冲还给引擎），再清 bit15，最后重链。反了会让引擎拿到一张还被软件占用的描述符。
- `next` 永远是软件改的；引擎只改 `+0` 的高 16 位状态（`archive:hi2821-registers-and-state.md#L70`）。
- 槽号来自 `+34`，不要用“我以为是第几张”。

### 5.2 重装 SED / 重开窗

- 窗口是 **one-shot**：`span` 只在 open 时写进 SED，之后 retime 不会改窗长（`archive:hi2821-hardware-platform.md#L74`）。
- 每次重装都要重写 `+0x7C` 上膛位与 `+0x24` 窗长；只改 `+0x24` 不重写上膛位，引擎不会再看这张 SED。
- 装配节奏：观测到的服务周期是每 4 个 TX 槽（`4 × 326.6791 = 1306.7 tick = 163.34 ms`）一次（`archive:rx-cell-grid-and-window-geometry.md#L13`）；但 R3513A 显示 `cell 间隔 ≥6 槽（1960 tick = 245 ms）`才 12/12 全交付、4 槽只 33%–100% 未定（`archive:hi2821-hardware-platform.md#L15`）。**保守按 1960 tick 设计**，把 1306.7 当“最快服务节奏”而非可靠值。
- 真实的 1:1 几何是 `span=300、lead=386、period=1960（6 槽）`；单元素无法逐槽（`span+lead ≤ 326.679` 且 `lead ≥ 320` ⇒ `span ≤ 6.679 tick`，而 255 B 空口约 24 tick），所以逐槽必须双元素交替（`archive:hi2821-hardware-platform.md#L71-L72`）。

---

## 6. 停止 / 复位

| 对象 | 手段 | 实测结果 | 可用性 |
| --- | --- | --- | --- |
| test-mode 连续 TX | `stop` 命令 | `rc = 0x20007470`，之后 500 ms 仍 2,668 帧/s | **无效**；只有断电/复位能停（`archive:test-mode-tx-stop-failure.md#L7`） |
| test-mode TX | `es_stop` | 返回 `0x20007450` | 无效（`archive:hi2821-hardware-platform.md#L59-L60`） |
| test-mode TX | `tx_deinit` / 7 个候选寄存器 | 全部无效 | 无效 |
| RX 环 | 环侧停止 | `nonfree=0`、SED 首字不变 | 部分有效（`archive:rx-stop-contract-and-direction-bit.md#L15`） |
| RX 窗 | 先 disarm 再 quiesce | 契约成立 | 推荐（同文件 #L22） |
| 全部 | 断电/复位 | 有效 | 唯一可靠 |

**关键**：没有 ms 级的“停”，就没有精确的时隙边界；任何“在 T0 开始、在 T1 停止”的方案都受这一条限制。

**复位后注意**：EM 在 CPU 复位后**不清零**（实测 `0x59410000` 仍为 `0x81000206`，`archive:em-eeq-sed-txpd-address-registration.md#L27`）。上电必须显式重建 EEQ/SED/TXPD/描述符/位图，不能假设“复位即干净”。

---

## 7. 不可直接操作与常见误判

### 7.1 绝对不要做的事

| 禁止 | 原因 |
| --- | --- |
| 硬编码 `0x124C / 0x1C0C / 0x296C / 0x2BB4` | 块内偏移是运行期登记值，换固件/EM 配置即失效（vendor:33） |
| 写常量槽 0 | 与硬件 producer 指针错位；第二次推就覆盖未消费的元素 |
| 手工拼 6 B 元素、跳过调度器 | 绕过 task node / 时钟偏移 / copy helper，元素进环但引擎无活可干（archive rf-engine#L47） |
| 预排 N 个元素期待 N 帧 | 一次准入只交付一帧；4 次 `open_ex` 全 `rc=0` 但每窗 1 帧，元素泄漏 |
| 只敲一笔门铃 | 两笔各带选择位，缺一笔整条环被忽略 |
| 在 SED 未写全时推 EEQ | 引擎在消费瞬间抄走 SED，后补无效 |
| 把 `rc=0` 当归一化成功 | 只表示入队 |
| 在 test-mode 同一 boot 里先 TX 再 RX | 已证 RX 不可恢复 |
| 假设 EM 复位清零 | 不会 |

### 7.2 常见误判对照表

| 误判 | 真相 | 证据 |
| --- | --- | --- |
| “命令返回 0，所以发出去了” | 只表示入队；空口要靠接收端/仪器独立证明 | vendor:71 |
| “UART 没打印了，所以停发了” | 只是测量循环停，射频仍 2,668 帧/s | archive stop#L9 |
| “描述符 0x8080，所以有稳定帧” | 0x8080 是瞬时态，352 样本只 8 次、run 长 1 | archive rx-desc#L36 |
| “+2 == 0x0080 就是收到帧” | 0x0080 是释放态；持帧是 0x8080 且极短 | archive rx-desc#L20 |
| “0x5940024C / 0x59401228 变了，所以发了” | 这两个地址不能当发射证据 | archive eeq#L55 |
| “电流上升，所以上 air 了” | 电流/UART/描述符状态都不能单独证明空口 | vendor:77 |
| “test-mode 能连续发，ACB 也能” | 两条人格，调度/启动字/时间基准都不同 | vendor:76；archive rf-engine#L126 |
| “一次 push 能发 N 帧” | 一次 push = 一个准入 = 一帧（12/12） | CSV rx_admission_summary:3 |
| “相位可以由应用选” | 34 次 push、k 扫描 100..3267，残差 ≤0.5 tick，但落在哪一拍不可选 | CSV tx_push_phase:2；archive rf-engine#L124 |

### 7.3 on-air 判据（驱动内应实现）

1. **首选**：对端/仪器收到并解出（本工作区无仪器，只能用工厂 AT 帧做正控）。
2. **次选**：接收端 INTQ 出现 RX 完成（type=14）且载荷魔数/长度/CRC/ASN 都对。
3. **不可用**：`rc`、UART 计数、寄存器快照、电流。——这些只能证明“引擎动了”，不能证明“空口有”。

---

## 8. 最小可用序列（伪代码汇总）

```c
/* TX 一帧（push 路径） */
int tx_one(u8 *payload, u16 len) {
    if (len > 255) return -EINVAL;
    if (em_allow() == 0) return -EAGAIN;
    slot = ring_producer(RING_TX);
    fill_txpd(slot, payload_off, len, /*next=*/0);
    memcpy(em + payload_off, payload, len);
    fill_sed(TX_SED, /*type*/0x0640, /*txpd=*/txpd_off(slot), /*arm*/1);
    build_elt(&w, /*deadline*/t, /*type*/0x18, /*sed=*/sed_off(TX_SED), /*mode*/2);
    wmb();
    em_write6(ring_base(RING_TX) + slot*6, &w);
    ring_advance(RING_TX);
    doorbell_normal();          /* |0x100，再 |0x4000 */
    return 0;                   /* 注意：这是“已入队”，不是“已发射” */
}

/* RX 一个窗口 */
int rx_window(u32 span, u32 lead) {
    if (!rx_armed) { rx_init_ring(); rx_start_words(); rx_open_ex(span, lead); rx_armed = 1; }
    else           { rx_retime(/*delay*/max(320, 40ms_in_ticks)); }
    wait_completion(/*timeout*/ 2*163340 us);
    if (frame_ready()) return rx_deliver();   /* 魔数 + len + 位图 */
    return -ETIMEDOUT;
}
```

---

## 9. 与 FEASIBILITY 的接口

本驱动能提供的能力上限，由 `FEASIBILITY.md` 给出判定：

- **能**：连续发（2,667 帧/s）、按拍推一帧（每 40.83 ms）、单窗收一帧、锁栅格后 ±1 tick 的相位稳定；
- **不能（在现有证据下）**：应用指定绝对时刻 T0、应用指定相邻帧间隔、单窗交付 N>1 帧、同板自发自收。
- **每条“不能”都标注了是能力限制、软件路径缺失还是证据不足**，不要把“我们没做到”读成“硬件不可能”。
