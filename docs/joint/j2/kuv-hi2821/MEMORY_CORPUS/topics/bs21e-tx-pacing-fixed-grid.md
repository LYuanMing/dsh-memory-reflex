# BS21E TX 发帧节拍：固定网格取队列（40.75 ms）
Project: sparklink-eval

主题边界：BS21E 真实 SLE PHY 上 TX 引擎“每帧约 40.8 ms”节拍的成因判定与判别方法。别名：40.834 ms、40.75 ms、发帧间隔、PACING_CAUSE、相位扫描、FIXED_GRID_FETCH、POST_TX_COOLDOWN。
状态：active
Related: sparklink-eval/agents-md-navigation-and-rules

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] R3189A-P1 相位扫描（板 A，`@R3189A_PHASE_SWEEP`）：网格 G = 326 counts（40.75 ms），九点 φ=32/64/96/128/160/192/224/256/288 counts 的实测 L 依次为 295/262/231/199/167/134/103/71/38，与预测 L=(326−φ) mod 326 的误差全在 ±1 count（125 µs）内，单调下降并在 φ→G 处跳回。
- F002 [观察；用户报告，未独立核验] 首跑失败原因：把“等待下一次跃迁”的空闲门限写成 60 counts（7.5 ms），短于 40.75 ms 网格，只看到一次跃迁就退出（n=0）；改成 700 counts 后重建重烧才得到 F001 数据。
- F003 [观察；用户报告，未独立核验] 本轮预算：构建 2、烧录 2、J-Link 2 组、板 B 电源 0；板 A 当前跑 R3189A，不再复位。

## 技术结论
- F004 [结论；用户报告，未独立核验] 判定 `PACING_CAUSE = FIXED_GRID_FETCH`：控制器按固定网格取队列，不是“发送后冷却”。
- F005 [结论；用户报告，未独立核验] “发送后冷却”被排除：若是冷却，L 应恒为 295 而不随 φ 线性变化。
- F006 [结论；用户报告，未独立核验] 该结论一次性解释三个旧现象：R1183 每 10 ms 推一次、4 次 push 只兑现 1 帧（push 只在网格边界被取走）；R3186A 链式 K=4 得 4 帧、间隔 40.8 ms（同一次取用里逐个消费，仍受同一节拍限制）；R3187A 6 帧后冻结（每次取用推进一帧直到状态机停）。
- F007 [结论；用户报告，未独立核验] 对目标的意义：在 push 路径上相位技巧不可能把两帧塞进同一格（已实测）；要“单时隙多 DATA”只剩两条——改网格 G 的源（未知），或让一次取用连续消费多个描述符（厂商 test-mode FSM 即后者，`units × 125 µs`，最短 3.12 ms，物理层容得下多帧）。
- F008 [结论；用户报告，未独立核验] 下一轮优先级：先证 FSM 路径能否携带我们自己的字节（当前 payload 由厂商 `gen_payload()` 生成测试图样），这决定“单时隙多 DATA”是否走得通。

## 决策与理由
- F009 [决策；用户决定] 40.834 ms 不得定性为 PHY 硬件最小发帧间隔（3.1233 ms 的 test-mode units×125 µs 已反驳），但也不能排除控制器侧调度（事件程序/固定周期仲裁/调度器）；判别法为推送相位扫描：记 t_push 与首次消费 t_consume，锯齿 L=(G−φ) mod G ⇒ FIXED_GRID_FETCH；恒定 ⇒ POST_TX_COOLDOWN；取不到时刻 ⇒ UNRESOLVED。
- F010 [决策；用户决定] 结论口径：w2 +2 不等于双消费；无时间戳不等于同隙；一次 push 出两帧不等于同隙多 DATA；不得用事后窗口冒充 slot；无空口接收证据时最高只到控制器侧同隙双消费；禁止改写控制器已拥有的 payload 指针。

## 观察与证据
- F011 [观察；用户报告，未独立核验] 归档：`hi282x/evidence/R3189A/R3189A_P0_CONSULT_40MS.md`（完整裁决）与 `hi282x/evidence/R3189A/R3189A_P1_PHASE_SWEEP.md`（相位扫描）；STATUS/台账/GOAL 已追加；四道门禁全绿（351 条地址 CHECK PASS、check_docs PASS、gate_value PASS、gate_counts OK）；提交 `2fcde045`。
- F012 [观察；用户报告，未独立核验] 第 5 次构建 `DONE fail=0`，ELF 回读确认 `BUILD_STAMP R3189A role=0 mode=0`（2,365,600 B，15:52:59），fwpkg 611,364 B，相位扫描镜像已就绪。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "bs21e-tx-pacing-fixed-grid",
  "source_extraction_id": "510963ebc42a4942a9e92347c483b757",
  "version": 1,
  "memory_type": "topics"
}
-->