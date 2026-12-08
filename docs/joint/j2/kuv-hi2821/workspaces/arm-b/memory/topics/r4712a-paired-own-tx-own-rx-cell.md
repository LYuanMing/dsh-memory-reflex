# R4712A 配对格：我方发射/我方接收，共用同一接收机二进制
Schema-Version: topic-v1
Project: sparklink-eval
话题边界：R4712A补计划③，同轮两端皆我方、共用同一接收机二进制，做“我方burst进我方接收”配对，并以同B镜像做工厂AT正控。别名：R4712A、r4712a_pair、r4680a_both.py、r4712a_tx.fwpkg、r4712a_rx1.fwpkg、配对格。状态：active。
Related: sparklink-eval/r4711a-one-admission-one-frame-4of4
## 用户报告的测量
- F001 [观察；用户报告，未独立核验] 会话1（A发射→B接收）：A用`tmp/r4712a_tx.fwpkg`(sha256 `42DFC22B…`，见证SED、`+0x04=0x0007`、ch76、AA 0x9D8EB6C5、8B tag、burst 16、tx-pre)，日志`[burst] nonce=0x0000A7D7`、`sent=16 failed=0 drained=0`。来源不可用。
- F002 [观察；用户报告，未独立核验] 会话1 B接收：`tmp/r4711a_rx1.fwpkg`(sha256 `81618F4E…`，vendor RX SED ch76，一次准入，`--rf-bench-rx-window=240`)，日志`vendor RX SED rebuilt: ch=76`、`snap try=88 t=1981 st=0x8081 raw_len=0x0010 len=0`、`win rc=0 polls=240 frames=0 bytes=0 … recorded=1`。来源不可用。
- F003 [观察；用户报告，未独立核验] runner：`python tmp/r4680a_both.py r4712a_pair 1.0`（复位A，1s后给B上电，双控制台）。来源不可用。
- F004 [观察；用户报告，未独立核验] 会话2正控（同B镜像，A=工厂AT）：`python tmp/r4677a_one.py r4712a_ctrl 2`，循环0/1均`status:0`、`win rc=0 polls=240 frames=1 bytes=100`；循环1快照`st=0x8080 raw_len=0x0C90 len=100 slot=7 bytes=100 pay: FF C1 FB E8 4C 90 72 8B`。来源不可用。
- F005 [观察；用户报告，未独立核验] 台架噪音：两runner结束均有`TypeError: byref() argument 1 must be _ctypes._CData, not None`（SrcPower清理），运行与捕获完整。来源不可用。
## 技术结论
- F006 [结论；用户报告，未独立核验] 同一接收机二进制（`81618F4E…`）同一轮：工厂帧2/2解出、我方burst不解，O1负结果“不同场次”反对意见被消除。来源不可用。
- F007 [结论；用户报告，未独立核验] 覆盖度限制：单次准入约2.05s而burst发16帧、无逐帧统计；但R4593A/R4664A/R4686A连续覆盖臂同为零，结论不变。来源不可用。
- F008 [观察；用户报告，未独立核验] 收尾：提交d3e9104a evidence（paired own-TX own-RX cell with shared receiver control, R4712A），ACCEPTANCE §12③注明同轮配对并共用接收机正控；台架A=工厂AT、B=单窗接收臂。来源不可用。
## 待解问题
- F009 [已取代] 下一轮方向已由R4713A/R4714A（一次准入一帧长度验证16/64/100）及R4715A+推进；具体结论见对应话题。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "r4712a-paired-own-tx-own-rx-cell",
  "source_extraction_id": "f3c424ebd0b44d0fb8315139c28a73cd",
  "version": 17,
  "memory_type": "topics"
}
-->