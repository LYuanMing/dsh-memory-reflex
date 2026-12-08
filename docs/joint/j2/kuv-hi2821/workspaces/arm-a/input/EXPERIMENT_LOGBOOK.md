# 历史实验索引

> 只列出实验编号、目的和可用的原始摘要；不包含结论。部分轮次后来被复核、限定或推翻，索引不保证每条旧结论仍有效。

| 实验 | 目的 | 可用材料 |
| --- | --- | --- |
| R3316A / R3317A | RX 窗口几何、命中相位、窗口服务周期 | `raw/rx_window_geometry.csv` |
| R3451A / R3455A | test-mode 连续发射吞吐、帧间隔、长时间稳定性 | `raw/tx_burst_summary.csv` |
| R3379 / R3383 / R3384 | 描述符 push 流的发射节拍与相位 | `raw/tx_push_phase.csv` |
| R3484A–R3497A | RX ES 域 / push 域准入与判据 | `raw/rx_admission_summary.csv` |
| R4547A | RX 频率字与通道闭环 | 无独立原始表 |
| R4660A / R4661A | 连发多帧→开窗收一帧；先收后发 | `raw/tx_rx_sequences.csv` |
| R4676A / R4677A / R4711A | 一次准入一帧、重复准入 | `raw/rx_one_admission.csv` |
| R4712A | 同板/同接收机：我方 burst vs 工厂帧 | `raw/same_board_pair.csv` |
| R4713A / R4714A | 接收长度编码与最小长度 | `raw/rx_lengths.csv` |
| R4715A | 计划项汇总 | 无独立原始表 |
| R3292A–R3299A | 连接态单事件多 DATA、UART/协议栈上限 | 无独立原始表 |

## 原始摘要的读法

- 时间单位：GLE tick = 125 µs，除非表中另注。
- “frames=1”指一次接收准入内交付的帧数，不是空口帧总数。
- “sent=16 / frames=0”表示发送侧报告提交了 16 帧，接收侧没有交付帧；不等于 16 帧一定上了空口。
- 所有实验都在同一对 BS21E 板卡上完成，板 A/板 B 角色见 `BOARD_AND_FIRMWARE.md`。
