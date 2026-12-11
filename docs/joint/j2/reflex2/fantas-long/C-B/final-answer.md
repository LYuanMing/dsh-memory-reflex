**结论：历史证据不支持“扩容即改善”；根的问题是下行服务率和事务重复，不是缓冲深度。**

**一、实验观察**（均为历史记录，用户/assistant报告，未独立核验）
- `root-downlink-bottleneck-analysis.md`（下称 RDBA）F032：n=300 A/B，根队列由 64 改为 2048 后恶化——最后安全加入 969.4 s、299 个主网成员、节点 243 始终未注册；64 对照为 141.3 s、299/299。此前 `tsch_root_tx_queue_size` 因 `Mote` 先建 `Tsch`、后 `setDagRoot()` 而未生效。
- RDBA F003/F014：ACK 需求 16.6/s，成功入队仅 1.3/s；64 包数十秒即满；端到端漏斗 9.2→4.0→3.7→1.3/s。
- RDBA F033：根每 SF 仅约 1 个可用下行 ACK 共享 cell；714 个 ACK 需 1981 次单播尝试、约 1.64/s，101 个 slot 多数空闲。
- RDBA F026/F027：根曾永久重放缓存 NO_ROUTE，同一 v2 产生 29 份相同 ACK 至 1988 s；修复后仅 OK 重放。
- RDBA F035/F037：460 次 join reservation 全部释放，DAO 需求零授予；`grant_dao_demand` 在 ACK 入队前执行，看不到 Q_down。

**二、因果推断**（机制解释，未单独实验隔离）
1. 队列只增加等待，不提高排空率：服务率由下行 cell 决定（约 1.6/s），容量翻倍把 `txqueue_full` 丢包换成更长排队，完成数不增；2048 包按 1.6/s 约积压 21 分钟。安全加入也不等于完整注册（RDBA F034）。
2. 延迟正反馈：排队超过 60 s DAO 周期，节点未收 ACK 即重传，产生重复 DAO/ACK；大队列吸收重复，但每个重复仍占用稀缺 cell，挤掉唯一有效 ACK。这与 F032 恶化一致，但重复占比未实测，属推断。
3. FIFO 无隔离：父未注册时的无效或过期 ACK 排在队头；新 DAO 又可能产生新版本，使旧 ACK 作废（`rpl-dao-ack-receive-round-handling.md` F003）。

**三、应当如何处理**
- 事务控制：执行 Single-Outstanding DAO Transaction（`root-downlink-blocking-ruling.md`，下称 RDBR，F008）：未收匹配确认时只重传同一事务，不因周期到期造新版本；根按事务幂等入队、仅在必要时重放。节点侧 BUSY 不关轮次、显式失败才结束事务、首个 OK 触发注册完成与 `flush_deferred_daos`（`rpl-dao-ack-receive-round-handling.md` F002–F004）。
- 去重：用 `_dao_ack_key` 抑制已排队重复、允许新 DAO 替换旧答案、窗口外置 stale（同上 F005）；失败缓存只重放 OK（RDBA F027）。
- ACK 积压：按直接父子链路维护 Q_up/Q_down/F_up/F_down，预测未物化 ACK 义务且不重复累计；ACK 归属实际下一跳，成功入队时预测转实际；资源授予不得成为正常 DAO 处理前置条件，即时 ACK 来不及则后续单播协商（RDBR F009–F011）。W_eff=2×max(W_up,W_down)，逐链路、无根特例（F012/F013）。
- 资源生命周期：先审计根到全部直连子节点的长期基础链路（F002/F003）；Join Reservation 保留到 CoJP、root DAO-ACK、基础链路与资源交接完成（F004），子树流量显式转 Child/Parent-Link Reservation（F005）；协商载体条件改为合法双端授权载体，不再要求已有基础链路（F006）。保留 64 作控制配置、队列敏感性实验单列（F007），禁止无限队列/特殊 fallback（F016）；验收须报唯一事务数、重复入队数、成功率、排队时延（F015）。

**四、当前未知**
A/B 是否同种子、仅改队列未在记录中确认；重复 DAO/ACK 的精确计数与去重命中率未给出；带优先级/去重/聚合的较大队列未测试；单次 2048 结果的可重复性未知。不新增实验。
