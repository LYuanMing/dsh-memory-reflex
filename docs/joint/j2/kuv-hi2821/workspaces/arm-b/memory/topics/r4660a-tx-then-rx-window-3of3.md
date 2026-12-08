# R4660A 先发后收 3/3：发射释放后立刻开接收窗可行
Schema-Version: topic-v1
Project: sparklink-eval

话题边界：R4660A（第 127 轮）在自有驱动上完成实验计划第①项“先发后收”的硅上测量（3/3），并记录 `--rf-bench-txrx` 构建/烧录两个坑。别名：R4660A、先发后收、`--rf-bench-txrx`、`--rf-bench-event-rx`、r4660a_behA.py、last_is_rx 守卫。状态：active。
Related: sparklink-eval/r4659a-tx-leg-end-evidence

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] R4660A 构型 B（COM5）：`--rf-bench-txrx` 臂（包 `DD044BE7…`），见证形态 SED `+0x04=0x0007`、ch76、8 字节 tag 载荷、tables 窗口、vendor RX SED、2000 polls × 8 重复。来源不可用。
- F002 [观察；用户报告，未独立核验] R4660A 构型 A（COM6）：工厂 AT 镜像（臂前验过 `version: BS2X 1.0.12`），由新 runner `blank/tmp/r4660a_behA.py` 在每次 B 上电后 +9.0 s 发 `AT` / `AT+SLEFACCALLBACK` / `AT+SLEENABLE` / 一条 `AT+SLETX=76,0,100,…`；三个上电循环。来源不可用。
- F003 [观察；用户报告，未独立核验] R4660A 每轮顺序三次一致：`[ev] txpd after fetch: 00=0x00001CEC 04=0x00001F0C 08=0xB608004C 18=0x00000008 payload0=3352`、`[txrx] tx release rc=0`、`[evrx] win rc=0 polls=240 frames=1 bytes=100 reclaimed=7..8 armed=1 ended=1 last=-11 recorded=1..2`。来源不可用。
- F004 [观察；用户报告，未独立核验] R4660A 判读：在我们的驱动上“发—释放—开窗接收”可行，3/3——每个循环都提交一帧、按厂商方式释放（rc=0），随后接收窗解到对端的 100 字节帧；既是计划第①项双腿齐备的测量，也压过了 O3 里“发射释放之后立刻开接收窗”的次序（R4631A 的 `last_is_rx` 守卫要保护的路径）。来源不可用。
- F005 [观察；用户报告，未独立核验] R4660A 边界：收到的帧是工厂的（我们自己的帧仍无人解，O1 未动）；AT 序列按固定偏移发送，所以窗口/重复数必须够宽（这里 8 次重复）。来源不可用。
- F006 [观察；用户报告，未独立核验] R4660A 坑 1：`--rf-bench-txrx` 缺 `--rf-bench-event-rx` 会被拒，被拒的构建把默认包留在 `out/pair.fwpkg`，第一次运行就烧了默认包（只有 21 行、无 `[txrx]` 行）——该次作废，未采用。来源不可用。
- F007 [观察；用户报告，未独立核验] R4660A 坑 2：正式臂在烧录前核对了包哈希 `DD044BE7…`。来源不可用。
- F008 [观察；用户报告，未独立核验] R4660A 收尾：提交 `a445b7eb`；证据 `blank/evidence/R4660A/`；STATUS 标题更新为 R4660A；台架 B 已复原默认包、A 仍是工厂 AT；目标保持 active。来源不可用。

## 待解问题
- F009 [待解问题] R4660A 下一轮：计划第②项——行为B（连续收多帧→发一帧），用同一 runner 的反向调度：B 先开多窗收工厂帧，再发一帧并由见证判读。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "r4660a-tx-then-rx-window-3of3",
  "source_extraction_id": "e8ef3acd9d92442f97ca45445e0eed7c",
  "version": 1,
  "memory_type": "topics"
}
-->