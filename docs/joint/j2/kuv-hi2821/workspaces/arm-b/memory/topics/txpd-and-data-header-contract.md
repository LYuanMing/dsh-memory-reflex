# 普通 DATA 帧的 TXPD 与两字节头合同
Schema-Version: topic-v1
Project: sparklink-eval

话题边界：普通 DATA 路径 `fill_txpd`/`fill_data_header`/`init_txpd`/`push_txdn`/`prog_update_sed`/`set_txpd_phy_info`/`send_acb_data` 的指令级解码、零尾链与 PDU 类型选择、MIC ±4 判据，以及自有驱动的缺口表。别名：fill_txpd、fill_data_header、零尾链、TXPD+0x12、PDU 类型选择器、MIC ±4。状态：active。
Related: sparklink-eval/acb-sed-field-writers

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] 用户要求阶段 2 追入队、分片、TXPD 构造、选头与 ACK 回收，交付新鲜 TXPD/PDU 合同与有限零尾链模型。来源不可用。

## 观察与证据
- F002 [观察；未独立核验] R4407A `fill_txpd`（0x901350AE）：`901350c6` TXPD = EM + `g_em_comm_txpd_desc_offset`(0x411A0) + 28*idx；`901350ca` type = `lbu(sub+0)`。type==1 时 `+0x02 |= 0x3000`，若 `len!=0` 且 ROM `0x1a992(sed_instance)!=0` 则 `len += 4`（MIC 上线）；其它类型 `+0x02` 清 bits 12..13，`+0x04 = lhu(sub+4) - 2 + lhu(*(sub+8)+4)`（payload EM 偏移由缓冲对象算出），再调 `fill_data_header`。来源不可用。
- F003 [观察；未独立核验] R4407A `fill_txpd` 公共尾：`+0x18 = (old & 0xF800) | (len & 0x7FF)`、`+0x1A` 低 12 位清零、`+0x0A` bit7 清零、`+0x02` 低 12 位清零后交给 `set_txpd_phy_info`（该 setter 本轮未解码，标 [U]）。来源不可用。
- F004 [观察；未独立核验] R4407A `fill_data_header`（0x9013502A）：payload 地址 = `EM + lhu(4(txpd))`；类型来自模式选择器 `(lw(0(a0)) >> 9) & 3`——模式 0 由 `pbflag_complete` 决定；模式 1 `lhu(4(a0))!=0` → `|4`（start）否则 `|2`（continuation）；模式 2 `|4`；模式 3 `lbu(1(a0))&1` 置位 → 清低 3 位再 `|4`，清零 → `|6`。来源不可用。
- F005 [观察；未独立核验] R4407A 公共写与自有 `bs_rf_event_data_header()` 完全同式（已验证 16→`84 00`、100→`24 03`）：`byte0 = ((len-2)&31)<<3 | (old&7)` 且清 bit0，`byte1 = ((len-2)>>5)&63`。来源不可用。
- F006 [观察；未独立核验] R4407A MIC 判据两端相反：`prog_hci_data` 里 `s1 = lhu(240(ctx))`，同一 `rom_0x1a992` 非零时 `s1 -= 4`（上报数减 MIC），而 `fill_txpd` 里是 `len += 4`（上线含 MIC）；该 ROM 函数语义只记调用点，命名保持 [U]。来源不可用。
- F007 [观察；未独立核验] R4408A `init_txpd`（0x9018B500）：`9018b518 sh zero,0(a0)` 清 TXPD `+0x08` 低半；`9018b51e andi a4,a4,-32` 清 `+0x0A` bits0..4；`9018b522 sb zero,11(a5)` 清 `+0x0B` ⇒ R4231A dump 里的 `C9080009` 不是模板值，其低半在此被显式清零（不移植运行后快照的第三个独立理由）。来源不可用。
- F008 [观察；未独立核验] R4408A `push_txdn`（0x90134848）：`txpd[idx_tail] + 0x00 = txpd_offset + 28*idx_new`，再 `rom_0x160da(queue,node)` 入队；单帧即 `+0x00 = 0`，三帧即 `A→B→C→0`，与 R4371A 的 `0x1D94→0x1DB0→0x1D24→0` 一致。来源不可用。
- F009 [观察；未独立核验] R4408A `prog_update_sed`（0x901348CA）：`a0 = rom_0x160ae(ctx+296)` 取队列首节点；`a0==0` 时 `SED+0x16 = 0` 返回；`lhu(txpd_node+0x0A) & 0x80` 已置则 `a0 = lw(0(a0))` 跳过；`SED+0x16 = txpd_offset + 28*idx`。bit7 是软件跳过标记，`fill_txpd` 末尾清它。来源不可用。
- F010 [观察；未独立核验] R4408A `set_txpd_phy_info`（0x90134720）：门控 SED `+0xA8` bits 10..11，为 0 时仅清 `TXPD+0x12` 低半字节后返回；否则 `+0x12` bits0..1 = `(SED+0x5C >> 13) & 3`，bits2..3 = `SED+0x7E & 0x0C`。来源不可用。
- F011 [观察；未独立核验] R4408A `send_acb_data`（0x90135BE8）：关中断 → 节点压入 `ctx+244` → `prog_tx` → `ctx+0xC4` 计数加一 → `ctx+150==1` 时置 2 并调 `refresh_next_peripheral_time`；纯 CPU 队列管理，不触碰任何 RF/PHY MMIO。来源不可用。

## 技术结论
- F012 [结论；未独立核验] R4407A 对照自有写入器的关键差异：`+0x04` 厂商由缓冲对象算出而我们由调用者直接给 `payload_off`（形状不同）；`+0x02` PHY/format 我们恒 0（缺）；PDU 类型 2/4/6 由模式位选而我们恒 4（缺）；MIC ±4 我们无（缺）；`+0x18`/`+0x1A`/`+0x0A` 我们置零，仅当前值高位为零时才等价。来源不可用。
- F013 [结论；未独立核验] R4408A 缺口表：链由 `push_txdn` 建、末节点 `+0x00=0` 与我们默认 `next_off=0` 单帧等价；`init_txpd` 清 `+0x08`/`+0x0A[4:0]`/`+0x0B` 与描述符整体清零在新鲜描述符上等价；SED `+0x16` 应为首个 bit7 清零的候选否则 0，我们由调用者直接指定（缺扫描与零尾规则）；`TXPD+0x12` 应由 SED `+0x5C`/`+0x7E` 生成而我们恒 0（缺）；使用后置 `+0x0A` bit7 我们从不置位（缺，无法标记已用）。来源不可用。

## 配置与约束
- F014 [配置；用户报告] R4407A/R4408A 全程离线；宿主仍 1,355 checks 0 failed；默认交付物未变；`git add -A` 暂存 790 项未 commit；STATUS 改 R4408A、BLOCKERS B8、`MODE_PROFILE_TABLE` 第 13/14 行改为 partial 并写明选择器与 `+0x12`/MIC。来源不可用。
- F015 [配置；用户报告] R4407A 产物 `evidence/R4407A/README.md` + `txpd_and_header_slices.txt`（8,430 B，三个函数原样切片）；R4408A 产物 `evidence/R4408A/README.md` + `txpd_queue_slices.txt`（五个函数原样切片）。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "txpd-and-data-header-contract",
  "source_extraction_id": "4ba1c087130c410b98d56a108d0e8547",
  "version": 1,
  "memory_type": "topics"
}
-->