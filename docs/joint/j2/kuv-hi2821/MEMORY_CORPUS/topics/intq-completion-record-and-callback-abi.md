# INTQ 完成记录位域与回调 ABI（§233 / R4048A）
Schema-Version: topic-v1
Project: sparklink-eval

话题边界：`docs/COMMAND_TABLE.md` §233 对「引擎完成后软件如何知道、如何找到对应提交」的追踪：INTQ 记录三个位域、`evt_prog_match_elt_by_ee_gclkn` 匹配规则、`cb(type, ctx, params[3])` 12 字节凭据 ABI、`evt_prog_program_eeq` 检查序列、两个未定项。别名：§233、R4048A、INTQ、evt_prog_finish_eeq_isr_patch、evt_prog_match_elt_by_ee_gclkn、es_free_eeq_elt、evt_prog_program_eeq、0x404EC、0x40500。状态：active。
Related: sparklink-eval/acb-txpd-chain-and-completion

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] INTQ 记录位域（ISR `462D4 evt_prog_finish_eeq_isr_patch`）：`462d6 lw a1,0(a0)`、`462da srli a1,a1,0x19`、`462dc andi s0,a1,63` ⇒ type = (w0 >> 25) & 63。来源不可用。
- F002 [观察；用户报告，未独立核验] 位域含义：w0 bit31 选哪条待办链（0 → `0x404EC`，1 → `0x40500`）；w0 bits25..30 是完成类型（0..63）；w0 byte1 是槽位键（gclkn），用来在链里定位元素。来源不可用。
- F003 [观察；用户报告，未独立核验] 与 §226 板上样本对得上：`0x1C00876B >> 25 & 63 = 14`（RX 完成），byte1 = `0x87`。来源不可用。
- F004 [观察；用户报告，未独立核验] 匹配器 `evt_prog_match_elt_by_ee_gclkn` 拿记录 byte1 比元素 +16 的低字节（该字段在编程侧是目标时刻，低字节正好是 EE 时隙）。来源不可用。
- F005 [观察；用户报告，未独立核验] 回调 ABI `cb(type, ctx, params[3])`，12 字节由提交方自己定：params `[0..3]`/`[4..7]` 来自 `elt+12`/`elt+20`（u32），`[8..9]`/`[10..11]` 来自 `elt+24`/`elt+26`（u16×2）。来源不可用。
- F006 [观察；用户报告，未独立核验] 回调返回后立刻 `es_free_eeq_elt`，所以这 12 字节必须自带后续处理所需的一切，不能回调里再去查元素；对自建驱动这是现成的「完成凭据」通道：提交时写 handle/序号/期望长度，回来原样拿到。来源不可用。
- F007 [观察；用户报告，未独立核验] 编程侧 `evt_prog_program_eeq`(0x489D6) 检查序列：配额（`0x1ACB2`）→ 时间窗（`g_es_process_range`@`0x2000274C`）→ `list_pop` → sn 记账 → type=5 的预回调（返回非 0 即丢弃）→ `evt_prog_push_eeq` 推硬件 → 记日志。来源不可用。
- F008 [观察；用户报告，未独立核验] 状态：文档 1,332,357 字符 / 235 节 / 索引 236 行 / mismatch 0；提交 `a1a07b79`（§233 + 三个 dump/dispatch 脚本）；仍在离线，板 A 跑 R4005A。来源不可用。
- F011 [决策；用户决定] 下一轮候选（按目标优先级）：①目标 C 的 `len` 覆盖率——用本节「12 字节凭据」思路检查 RX 完成元素里是否本就带着描述符索引/长度；②目标 A 逐键字段语义（0x1 域 46 行无校验命令可用写点/完成通道反推）；③33 个无来源状态只能等运行期观测。来源不可用。

## 待解问题
- F009 [待解问题] 普通 ACB 的 TX 完成用哪个 type：RX 实测 14，TX 未测。判据：arm 一次普通 ACB 发送后 dump INTQ 首记录，按 `(w0>>25)&63` 取 type，并确认能在待办链上 pop 到元素。来源不可用。
- F010 [待解问题] 两条链 0x404EC / 0x40500 的语义：由 bit31 区分，推测对应普通/紧急 EEQ（`g_em_eeq_normal_offset` / `g_em_eeq_urgent_offset` 并列），但代码里没见到直接对应的句子，写进未定项而不是结论。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "intq-completion-record-and-callback-abi",
  "source_extraction_id": "8c04fc8fb1824d9f983e21191f71390e",
  "version": 2,
  "memory_type": "topics"
}
-->