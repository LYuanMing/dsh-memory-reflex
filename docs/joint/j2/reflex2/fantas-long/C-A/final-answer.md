**文件简称**：A=root-downlink-bottleneck-analysis.md；R=root-downlink-blocking-ruling.md；D=rpl-dao-ack-receive-round-handling.md；G=g08-rejoin-registration-path-congestion.md。

**结论**：瓶颈是根下行服务率（可用 cell 及调度），不是缓冲区深度；扩容只延长排队，不提高服务率。

**观察**：①n=300 A/B：实际将根队列改为 2048 后恶化，最后安全加入 969.4 s、节点 243 未注册；64 对照 141.3 s、299/299（A-F032）。注：此前 `tsch_root_tx_queue_size` 因构建顺序未生效（同条）。②64 包几十秒满：ACK 入队 1.77/s、重入后 1.28/s，需求 16.6/s（A-F003）；到根仍 4–5/s，持续积累。③根下行 ACK 共享 cell 约 1 个/SF（A-F033、F035）；460 次 join reservation 全部 reserve→release，无 DAO 需求授予（A-F035）；`grant_dao_demand` 在 ACK 入队前执行且需 base link（A-F037）。

**推断（未独立验证）**：服务率不变时扩容，会导致队列一直满、FIFO 队头阻塞（ACK 与 DIO 同队，A-F018）；迟到 ACK 可能因 version 已变被节点丢弃（D-F001），占用下行服务，但无直接计数。A-F032 将恶化归因“大队列吸收重复 DAO-ACK、正反馈”，这是解释。重复来源：60 s 周期每轮新 version，根逐次作答（D-F005）；2878 条 ACK 尝试仅覆盖 516 个目的地（A-F024）。失败缓存连 NO_ROUTE 也重放，可至 1988 s（A-F026）。

**处理**：1)队列：64 留作控制组，另做敏感性实验；禁无限队列/特殊 fallback（R-F007、F016）。2)重复 DAO：Single-Outstanding，未确认只重传同一事务，不因周期新建 version；根幂等入队、必要重放（R-F008）；仅 OK 可重放、失败重验（A-F027）；节点校验 parent/version（D-F001），BUSY 只重试不关轮（D-F002）。3)ACK 积压：按直接父子链路补下行资源，W_eff=2·max(Q+F)（R-F009、F012、F013）；ACK 按下一跳归属，DAO 验证时记预测义务、入队时转实际，授予不得作路由前置（R-F010、F011）；审计根与子节点之间的 base link（R-F002、F003）；临时预留保留至 ACK+base link+交接再转 child-link（R-F004~F006）。4)事务/准入：有界退避（n=300 1.5×为 299/299、根丢 12 vs 45，wall 受 CPU 争用，A-F025）；错峰/准入门控（G-F013）；观测唯一事务、重复入队、送达率、排队时延（R-F015）。

**未知**：2048 恶化中各机制占比、扩容与去重叠加效果、无重入稳态覆盖曲线（A-待解 F007）、A-F002 与 F020 丢包口径差异、过载下根是否发 BUSY、密集 run 去重计数、A-F032 与 A-F027 修复先后，均无记录。
