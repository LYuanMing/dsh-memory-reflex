# R4711A 一次准入一帧 4/4 与描述符里的长度证据
Schema-Version: topic-v1
Project: sparklink-eval

话题边界：R4711A 用`tmp/r4677a_one.py`把⑤接收侧做成可复现（4/4一次准入一帧），并在帧描述符看到长度编码；记录角色约定与“别看result行”教训。别名：R4711A、r4677a_one.py、r4711a_rx1.fwpkg、desc72、w18=0x0C900104。状态：active。
Related: sparklink-eval/r4662a-r4663a-multi-frame-rx-in-one-session

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] 命令：`python tmp/r4677a_one.py r4711a_one 4`。来源不可用。
- F002 [配置；用户报告] 角色约定：A=工厂AT镜像（`probe_at('COM6')`并向A发AT），B=接收臂（`tmp/r4711a_rx1.fwpkg`，sha256 `81618F4E…`）；本轮曾因此浪费两次启动。来源不可用。
- F003 [观察；用户报告，未独立核验] 每循环：给B上电（一次准入）、等3.2s、发`AT+SLETX=76,0,100,0,1,0,0,0,0,5`。来源不可用。
- F004 [观察；用户报告，未独立核验] 结果：循环0-3 AT均`status:0`、接收窗均`frames=1 bytes=100`；循环0描述符`snap try=57 t=1327 st=0x8080 raw_len=0x0C90 len=100 slot=7 bytes=100`、`desc72: 808029B4 F3600000 …`；循环1快照落空记录（`st=0x8081 raw_len=0x0010 len=0`）但窗口仍计到帧；循环2 `st=0x8080 raw_len=0x0C90 len=100`、`desc72: 808029B4 F3100000 …`；循环3 `st=0x8080 raw_len=0x0C90 len=100`、`desc72: 808029B4 F3600000 …`。来源不可用。
- F005 [观察；用户报告，未独立核验] 每循环另有`[evrx] t=0 st=0x0080 w0=0x008029B4 w18=0x0C900104 pay: FF C1 FB E8 4C 90 72 8B`（末次快照载荷与工厂帧前8字节一致）。来源不可用。

## 技术结论
- F006 [配置；用户报告] 仪器规则：别看`result`行（每循环`[evrx] result rc=0 frames=0 …`是事件结果结构体字段，非窗口计数）；权威数字是`win rc=0 polls=240 frames=1 bytes=100`。来源不可用。
- F007 [结论；用户报告，未独立核验] 与R4677A的6/6合计连续10次准入、每次恰好一帧。来源不可用。
- F008 [结论；用户报告，未独立核验] 长度证据：`w18=0x0C900104`即`raw_len=100<<5`、`len=100`（与R4692A同编码）。来源不可用。
- F009 [观察；用户报告，未独立核验] 收尾：提交`evidence: one admission one frame 4/4 with descriptor (R4711A)`，ACCEPTANCE §12⑤已补“4/4复核”；台架A=工厂AT、B=单窗接收臂，目标active。来源不可用。

## 待解问题
- F010 [待解问题] 下一轮：O1闭包仍卡在元素仅6字节结构限制；台架可推进③“包络仪器”——用B单窗接收臂+A我方发射臂同会话做“我方帧进我方接收”直接配对测试（非分别跑两边），并保留同场次工厂帧正控；这是计划③唯一未做过的一格。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "r4711a-one-admission-one-frame-4of4",
  "source_extraction_id": "f3c424ebd0b44d0fb8315139c28a73cd",
  "version": 2,
  "memory_type": "topics"
}
-->