# RX 停止契约（C6）与方向位阴性结案（R4156A–R4158A）
Schema-Version: topic-v1
Project: sparklink-eval

话题边界：第 10–11 轮（R4156A–R4158A）的停止契约实现与板级验收、R4151A 播种自伤事故的定位与订正、RX/TX 方向位三个候选寄存器全阴性的结案。别名：R4156A、R4157A、R4158A、C6、bs_rx_disarm、bs_rx_ring_quiesce、bs_rx_stop、bs_rx_direction_is_rx、F-RXARM-019、F-RXARM-020、F-RXARM-021、F-EM-006、0x59400184、0x59400150、0x594001FC、0x421B4。状态：active。
Related: sparklink-eval/rx-test-mode-sed-and-descriptor-path

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] R4156A 上板 `[rx52] init rc=6`，即 `bs_rx_ring_init_layout()` 返回 STATE；反汇编 0x42182 逐条核对，三个范围检查（`(x-0x1000) <= 0x2C00`、`1 <= len <= 16`）对传入的 `0x296C/0x2BB4/8` 全都该通过。来源不可用。
- F002 [观察；用户报告，未独立核验] R4156A 真因：R4151A 那段“给 RAM 布局全局量播种”写 `0x41000 + 0x411B4 = 0x421B4`，而镜像在 0x40000 处从 RAM 运行、`.text` 一直铺到 ~0x47080 —— 写的正是 `bs_rx_ring_init_layout` 自己的指令字节；当时“写进去能读回来”被当成“播种成功”，其实是改到了自己的代码。来源不可用。
- F003 [观察；用户报告，未独立核验] R4157A（`348f0064`，板 A）：`[rx52] init rc=0 len=8`、`[rx55] push rc=0`、`[rx56] pre=0x00200140 stop rc=0 nonfree=0 bm=0x00000000 arm=0x00200140 dir_rx=1 sed0=0x19000652 was=0x19000652`、`[rx56] rearm arm=0x00200140 dir_rx=1`、`SELFTEST PASS (13/14, 1 unsupported)`。来源不可用。
- F004 [观察；用户报告，未独立核验] R4158A（`69cfe517`，板 A）`[rx57]` 三段采样（同一次开机、紧接 stop 之后，arm 态 / disarm 态 / re-arm 态各读三个候选寄存器）：`A 150=0x00001000 1fc=0x00004304 184=0x00200140`、`D` 与 `R` 三行逐字相同。来源不可用。

## 技术结论
- F005 [结论；用户报告，未独立核验] F-RXARM-019：环侧停止契约成立——`nonfree=0`（8 条全回 `0x0080`）、SED 首字停前停后都是 `0x19000652`（停止不清 SED）、返回 0。来源不可用。
- F006 [结论；用户报告，未独立核验] F-RXARM-020（阴性）：方向位没证到——disarm 前、stop 后、re-arm 后三次读 `0x59400184` 都是 `0x00200140`，bit2 从不出现；不排除方向由 `0x59400150` bit12 / `0x594001FC` 承载。来源不可用。
- F007 [结论；用户报告，未独立核验] F-RXARM-021（CONFIRMED 板级 / 阴性）：`0x59400150` bit12、`0x594001FC`、`0x59400184` bit2 三个候选在 arm/disarm/re-arm 三态下逐字相同，一个都不动 ⇒ RX/TX 方向在这个镜像上没有可读表征，`0x59400184` bit2 要么是写触发型、要么方向根本不由这三位承载。来源不可用。
- F008 [结论；用户报告，未独立核验] C6 记为 DONE（环）/ UNVERIFIED（方向位），理由从“没测”变成“测过、三个候选全阴性”；`bs_rx_arm()` 的写本身也没有被独立证实（`F-RXARM-005` 里“消费者会取元素”的现象不依赖它）；不阻塞别的里程碑，但以后真出现收发方向异常，第一嫌疑就是这里。来源不可用。
- F009 [结论；用户报告，未独立核验] F-EM-006 就地订正：此前记的两个“野值”（0xA703 / 0x5940）就是指令位，不是野值；STATUS 里 R4151A 那行标为推翻。来源不可用。

## 配置与约束
- F010 [配置；用户报告] 停止契约实现（`bsp/src/rx_arm.c` / `rf_ring.c`）：`bs_rx_disarm()` 置 `0x59400184` bit2（不动模拟域）；`bs_rx_direction_is_rx()` bit2 为 0 即 RX；`bs_rx_ring_quiesce(r)` 缓冲回位图 → 链路重播为 `0x0080` → 游标归零；`bs_rx_stop(r)` = disarm then quiesce（顺序不可换，先放环会与引擎抢描述符）。状态常量 `BS_RX_ST_FREE/HELD/HELD_BIT/FLAG_FRAME` 从 `rf_ring.c` 提升到 `rf_ring.h`；宿主测试加 5 条断言（含“持帧描述符被 stop 收回 0x0080”、“末项 next 回绕”、“位图 8 槽”）⇒ `257 passed, 0 failed`。来源不可用。
- F011 [配置；用户报告] 文档：C6 行、U-006 行、`facts/RX_ARM.md` 两行新事实、`F-EM-006` 订正、STATUS 三行证据（R4156A 失败 + R4157A 修复）、PLAN 整篇重写；`rf_doc_check.py` `problems=0`，证据归档到 `docs/rf_engine/evidence/`；提交 `348f0064`（主体）+ 清理提交、`69cfe517`（M3q）+ `0c5cba21`（证据归档/忽略 scratch）。来源不可用。

## 待解问题
- F012 [待解问题] PLAN 把“换寄存器验方向位”从待办移到已排除表，下一步只剩调度元素（`bs/rf_task`）这一条可独立推进的，判据仍是成对样本。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "rx-stop-contract-and-direction-bit",
  "source_extraction_id": "70460cd234a6468e976c9bac210523f1",
  "version": 1,
  "memory_type": "topics"
}
-->