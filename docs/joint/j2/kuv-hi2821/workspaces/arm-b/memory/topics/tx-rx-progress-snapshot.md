# TX/RX 进度快照（R3817A/R39xx）
Schema-Version: topic-v1
Project: sparklink-eval

话题边界：TX 发射通路可复现判据与上空气证据、RX 接收各层状态与缺口（第 127–131 轮快照）。别名：TX 进度、RX 进度、R3817A、490 峰/20 s。状态：active。
Related: sparklink-eval/tx-rx-progress-and-offline-mode, sparklink-eval/rx-engine-never-enters-receive-mode

## 用户报告的测量
- F190 [观察；用户报告，未独立核验] TX 发射已打通且可复现：用命令信封（`09 00 00 00 0C 00 …`）经 `uapi_gle_general_command_deliver`，配合 `bs21e_gle_gate()` 与 `fsm_pump` 完成派发；判据 `0x5940024C` 在启动后约 2.4 s 由 0 变为 `0x1CEC`、`ring0` bit31 置位、`prod` 持续前进；上空气证据为板 B 电流峰值 490 个峰/20 s（24.5 帧/s）、宽中位 168.7 µs、间隔中位 40.5 ms（= interval 80 × 512 µs）、峰最大 16.5 mA；R3817A 完整重跑指纹可重复。来源不可用。
- F191 [观察；用户报告，未独立核验] TX 唯一缺口：对端逐帧接收计数需板 A 厂商 demo 或对端探针，目前只在早期 R3746A 拿到过 153 包，式样未复现。来源不可用。
- F192 [观察；用户报告，未独立核验] RX 各层状态：装定用 gate、isr、`rx_create`、`set_rx_{freq,phy,format,pilot,interval}`、`rx_start`（SED 类型 0x12）；让引擎真正执行必须补 7 个链字；连续收帧靠 EEQ 周期重上膛（`held` 对端开恒 7 / 关恒 0）；完成记录对端开约 380 条、关约 189 条（8 s），每收一帧约一条；载荷已在第 7 槽读到 `SLK6` + 递增计数。来源不可用。
- F193 [观察；用户报告，未独立核验] RX 仍缺三点：帧落到哪个槽的缓冲索引规则未解（只能扫 8 槽）、描述符偶尔出现 `0x8081` 错误位来源未知、`0x5940120C` 不能用作轮询判据（装 ISR 后就被读走）。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "tx-rx-progress-snapshot",
  "source_extraction_id": "21d76fb6740e44fcb0f96bd9562b6a81",
  "version": 1,
  "memory_type": "topics"
}
-->