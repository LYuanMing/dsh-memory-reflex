# R4678A–R4715A 五项计划测量结果
Schema-Version: topic-v1
Project: sparklink-eval

话题边界：R4678A–R4715A（第 40–78 轮）对实验计划五项（①②③④⑤）的实测结果汇总；纪律/边界/台架状态见 Related。别名：R4678A、R4715A、计划五项测量结果、行为A行为B实测。状态：active。
Related: sparklink-eval/r4678a-r4715a-plan-closure-and-bench-discipline

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] R4678A–R4715A 计划①行为A（连发多帧→开接收窗收一帧）：3/3 循环，每轮 `tx release rc=0` 后 `frames=1 bytes=100`（R4660A）。来源不可用。
- F002 [观察；用户报告，未独立核验] R4678A–R4715A 计划①接收腿可靠性：12 次准入 / 12 帧，覆盖 40、48、64、100 四种长度（R4711A 4/4、R4713A 2/2、R4714A 6/6）。来源不可用。
- F003 [观察；用户报告，未独立核验] R4678A–R4715A 计划②行为B（先收后发）：`frames=1` → `rx release rc=0` → 我方帧 `matches=1`（R4661A）。来源不可用。
- F004 [观察；用户报告，未独立核验] R4678A–R4715A 计划③O1（自有发送→自有接收）：同一接收机二进制下我方 16 帧 burst `sent=16` → `frames=0`，工厂正控 2/2 `frames=1 bytes=100`（R4712A）。来源不可用。
- F005 [观察；用户报告，未独立核验] R4678A–R4715A 计划④O2：接收腿实测——100 B→`0x0C90`（3/3，R4710A）、64 B→`0x0810`、48 B→`0x0610`、40 B→`bytes=40`；AT 层下限在 36–40 之间，16/32/36 均 `ERROR`（R4713A/R4714A）；发射腿无仪器。来源不可用。
- F006 [观察；用户报告，未独立核验] R4678A–R4715A 计划⑤O3：发射侧闭合（`end_known=1` 仅在验证释放后，R4656A/R4657A；20 事件回绕 16 槽，R4650A）；接收侧 = 一次准入一次接收，二次准入不再出帧（R4676A/R4677A）。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "r4678a-r4715a-plan-measurement-results",
  "source_extraction_id": "21d76fb6740e44fcb0f96bd9562b6a81",
  "version": 1,
  "memory_type": "topics"
}
-->