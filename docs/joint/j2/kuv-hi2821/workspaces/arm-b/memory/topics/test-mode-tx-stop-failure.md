# test-mode 高吞吐发射无法停止
Project: sparklink-eval

主题边界：BS21E test-mode 连续发射（长发）的停止能力、停止失败证据与对 TSCH 时隙边界的影响。别名：长发停不下来、es_stop 失败、UART 静默≠空口静默。状态：active。

## 用户报告的测量
- F001 [观察；用户报告；未独立核验] R3455A（5.4401 Mbit/s 那次）采集文件 `hi282x/evidence/R3455A/R3455A_P0_THROUGHPUT.bin` 第 34–35 行记录 `[raw] r3451 p3 stop rc=536900720`，即停止命令返回 0x20007470 失败；随后 4,000 计（500 ms）窗口计数器仍递增 1,334 次 = 2,668 帧/s，与停止前 p1 各窗 2,667 帧/s 一致。
- F002 [观察；用户报告；未独立核验] 调用点 `hi282x/application/samples/modem_raw/arms/arm_r3451a.c:125` 调 `bs21e_rf_es_stop(bs21e_rf_fsm_tx_started_id())`；实现 `hi282x/bsp/boards/bs21e/bs21e_rf.c:4143` 向 ROM timer 发 `(TIMER_ID, ES_VAL_BASE|id, 2)` 再发 FSM 消息，ROM 侧拒绝（0x20007470）。
- F003 [观察；用户报告；未独立核验] 该实验的“结束”只是测量循环与 UART 输出停止（`arm_r3451a.c:128-129` 进入 `for(;;) osal_msleep(1000u)`），射频仍在发射；真正停止来自人为断电重启板 B。

## 技术结论
- F004 [结论；用户报告；未独立核验] UART 静默 ≠ 空口静默；任何“停止”结论必须由第二块板或发射计数器证明。
- F005 [结论；用户报告；未独立核验] 已试停止手段全部失败：7 个候选寄存器（R515–R517）、`es_stop`（R3455A）、`tx_deinit`（R3541A，之后环境崩溃）；唯一可靠停止是芯片复位或断电。
- F006 [结论；用户报告；未独立核验] 对 TSCH 的直接后果：没有微秒/毫秒级“停”就没有精确时隙边界，一个 cell 发完 DATA 立刻转收 ACK 做不到；这比“选不了发射时刻”更根本。

## 待解问题
- F007 [开放问题] test-mode 长发长收 API 由 ROM 还是射频核心提供，尚未定论（用户 2026-11-13 提问）。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "test-mode-tx-stop-failure",
  "source_extraction_id": "7f21528aec4f45938492082a1d14c8d8",
  "version": 1,
  "memory_type": "topics"
}
-->