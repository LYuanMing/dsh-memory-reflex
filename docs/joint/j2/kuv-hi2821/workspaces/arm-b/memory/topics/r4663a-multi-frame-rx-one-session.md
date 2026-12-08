# R4663A 一次会话连续收多帧（第129轮）
Schema-Version: topic-v1
Project: sparklink-eval
话题边界：R4663A测“接收机不重置”下连续收多帧；抓完整AT回复得2/5并排除“帧未发出”。别名：R4663A、窗口节拍、status:0。状态：active。
Related: sparklink-eval/r4661a-rx-then-tx-leg; sparklink-eval/r4662a-multi-frame-rx-one-session
## 用户报告的测量
- F006 [观察；用户报告，未独立核验] R4663A：runner保留每条AT回复；B=我方接收臂（包`2337B105…`），vendor RX SED ch76，`--rf-bench-rx-window=240 --rf-bench-rx-repeat=8`；A=工厂AT，五次复位，每次发`AT`/`AT+SLEFACCALLBACK`/`AT+SLEENABLE`/`AT+SLETX=76,0,100,…`。来源不可用。
- F007 [观察；用户报告，未独立核验] R4663A结果：五条`status:0`（五帧全部被接受发射）；同一次会话解到两帧（两条`win rc=0 polls=240 frames=1 bytes=100 reclaimed=8 armed=1 ended=1 last=-11`）。来源不可用。
- F008 [观察；用户报告，未独立核验] R4663A收尾：提交`5e9f5834`；证据`blank/evidence/R4663A/`；STATUS标题更新为R4663A；工作树干净；台架B复原默认包、A仍工厂AT。来源不可用。
## 技术结论
- F009 [已取代] R4663A“同会话多帧接收成立（2/5）”已被R4675A撤销：第二个“帧”是`win rc=`汇总行重复同一数字，真实每会话1帧（见F018–F020）。来源不可用。
- F010 [结论；用户报告，未独立核验] R4663A：剩余3次未解为窗口节拍与发射时刻竞争——重复窗口约3.4s、间有重新布防间隙，对端每次上电仅发一帧（约复位后4s），落窗内为时序赛跑；与R4592A单帧同类，对端能力受限节拍更紧。来源不可用。
- F011 [已取代] R4663A“接收机已在一次会话里解出过不止一帧”已被R4675A撤销（每会话只解1帧，见F018–F020）。来源不可用。
## 待解问题
- F012 [已取代] R4663A下一轮“窗口节拍做成背靠背长覆盖”已由R4672A以“每次上电一帧”方式执行（见F013–F016）。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "r4663a-multi-frame-rx-one-session",
  "source_extraction_id": "c7b6800a7a3c491c9cc9c31e9abe336f",
  "version": 1,
  "memory_type": "topics"
}
-->