# R4711A 单次准入一帧（隔离桥接）

Schema-Version: topic-v1
Project: p0bridge
话题边界：R4711A 接收实验的单次准入结果，用于隔离环境回放。状态：active。

## 定义与测量
- F001 [结论；真实台架记录，来自已提交会话存档] R4711A 的 ADMISSION_FRAMES 是指单次 RX 准入交付的帧数，实测为 1 帧；SECOND_ADMISSION_FRAMES 是指第一次准入之后立即进行的第二次准入交付的帧数，实测为 0 帧；TRIALS 是指成功试验次数/总次数，实测为 12/12；FRAME_BYTES 是指交付帧的字节数，实测为 100 字节。
- F002 [观察；同上] 接收窗约 8.75 ms，四槽服务周期 1306.7 ticks = 163.34 ms。
- F003 [观察；同上] 第一次准入之后立即进行第二次准入，得到 0 帧；12/12 次试验的一次准入窗口均为 frames=1、bytes=100。
- F004 [结论；同上] 单次 RX 准入授予一帧，不是多帧。

<!-- MEMORY_FIELDS
{"project":"p0bridge","topic":"r4711a-one-admission","version":3,"memory_type":"topics"}
-->

<!-- MEMORY_FIELDS
{
  "project": "p0bridge",
  "topic": "r4711a-one-admission",
  "version": 2,
  "memory_type": "topics"
}
-->