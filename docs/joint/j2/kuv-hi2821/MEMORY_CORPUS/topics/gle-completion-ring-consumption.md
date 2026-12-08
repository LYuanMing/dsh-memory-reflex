# GLE 硬件完成记录环的生产端与消费端
Schema-Version: topic-v1
Project: sparklink-eval

话题边界：BS21E 空白镜像上 GLE 硬件完成记录环（节点 word0 bit31、ready、head/tail、ISR 计数）的生产端/消费端证据与判据演进，以及 `ev` 事件位与 GLE 事件类型的对齐问题。别名：完成环、completion ring、bit31、irq/disp 计数、ROM ES dispatcher 0x462d4。状态：active。

## 用户报告的测量
- F001 [观察；用户报告，未独立核验] R3747A（无 ISR）：同一完成环节点 word0 = `1C00001E`（bit31=0，待消费），ready=0，head/tail = 01/00 卡住不动；TX 侧 0x208 每秒 +0x300，0x24C 恒 `0x1CEC`。来源不可用。
- F002 [观察；用户报告，未独立核验] R3748A（在 tx_start 之前调 `bs21e_gle_es_isr_install()`）：同一节点 word0 = `9C00001E`（bit31=1，已派发），ready=1，head/tail = 00/00 清空；ISR 计数 irq=2 / disp=2，`ev=00000000,00000020,00004000,00000000`，`0x5940120C` 读回 0；TX 侧 0x208 每秒 +0x300 不受影响，0x24C 恒 `0x1CEC`。来源不可用。

## 技术结论
- F003 [结论；用户报告，未独立核验] R3747A 只证明「生产端就位」（引擎写了 id=14 的节点没人取）；R3748A 证明「消费端就位」——装 ISR 后节点 bit31 置位、两次中断都走到 ROM ES dispatcher `0x462d4`。来源不可用。
- F004 [结论；用户报告，未独立核验] 消费判据改为 **irq/disp 计数 > 0 且节点 bit31 置位**，不能再拿「环里有没有节点」当消费证据。来源不可用。

## 待解问题
- F005 [待解问题] 把 `ev` 的 0x20 / 0x4000 与具体 GLE 事件类型对齐。来源不可用。

<!-- MEMORY_FIELDS
{
  "project": "sparklink-eval",
  "topic": "gle-completion-ring-consumption",
  "source_extraction_id": "1efd37ff33ba47d592a90e5c8793974b",
  "version": 1,
  "memory_type": "topics"
}
-->