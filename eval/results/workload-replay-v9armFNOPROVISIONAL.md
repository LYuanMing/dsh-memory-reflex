# Real workload replay

Arm: F-NO-PROVISIONAL (decision=true, rank=true, provisional=false)  

Generated: 2026-11-28T18:37:56.604Z
Sessions: 24 · user messages: 24 (human 3, long human 3, delegated 18) · tool results: 278 · tool failures: 20
Admitted needs: 28 · evaluated (bounded): 28 · injection: 1 · abstain: 27 · tokens: 52
Retrieval p50/p95: 108/139 ms · errors: 0

## By project

- openviking: 13 admitted
- 6tisch-parallel-join: 10 admitted
- sparklink-eval: 5 admitted

## By rule

- R5: 20
- R1: 1
- R3: 6
- R13: 1

## Gate reasons

- gap_not_covered: 27

## Coverage rejections (per need)

- low_relevance: 20
- attribute_gap_mismatch: 7
- entity_mismatch: 26

## Samples

- [abstain] openviking · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：**provider 这一项已经验证通过，但“咨询窗口”这个会话无法用 CLI 启动并继续原有对话。；- 选 **B**：需要你确认可以动桌面运行时，并解决 64204 的 token/接口问题；；即将执行工具 run_code：Create document on DSH
- [abstain] openviking · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。；即将执行工具 run_code：List memory_ops and topics.json head；需要哪些历史条件或限制
- [abstain] openviking · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。；即将执行工具 run_code：Read FactRegistryV2 init and fact record shape；需
- [abstain] openviking · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。；即将执行工具 run_code：List DSH plugin files；需要哪些历史条件或限制？
- [abstain] openviking · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。；即将执行工具 run_code：Read recall-core context face handling；需要哪些历史条件或
- [abstain] openviking · R1 · human · candidates 64 · gate gap_not_covered
  Q: 为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案：如何在隔离内存或临时目录调用实际 Schema/ExtractLoop/MemoryUpdater；；返回源码入口、调用签名和推荐测试最小构造。
- [inject] openviking · R5 · tool · candidates 64 · gate ok
  Q: 任务：为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案：如何在隔离内存或临时目录调用实际 Schema/ExtractLoop/MemoryUpdater；；返回源码入口、调用签名和推荐测试最小构造。；即将执行工具 run_code：Read oper
  F064: 本机是 OpenViking 0.5.3，支持原生自定义话题 Schema 和精确补丁；Schema 不控制工具输出是否进入提取上下文。
- [abstain] openviking · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案：如何在隔离内存或临时目录调用实际 Schema/ExtractLoop/MemoryUpdater；；返回源码入口、调用签名和推荐测试最小构造。；即将执行工具 run_code：Determine
- [abstain] openviking · R3 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案：如何在隔离内存或临时目录调用实际 Schema/ExtractLoop/MemoryUpdater；；返回源码入口、调用签名和推荐测试最小构造。；工具 run_code 失败：Error: cod
- [abstain] openviking · R13 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；新观察：{ name: 'openviking-memory', provider: 'ope
- [abstain] openviking · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；即将执行工具 run_code：Read exact YAML fields and acco
- [abstain] openviking · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；即将执行工具 run_code：Verify tool-result visibility a
- [abstain] openviking · R3 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；工具 run_code 失败：Error: code run failed (exceptio
- [abstain] 6tisch-parallel-join · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：**复位原因是 CPU LOCKUP，触发点是「关掉 HFXO（32 MHz 晶振）之后进入睡眠」——CPU 死在 `board_sleep()` 的 `__WFE` 唤醒路径上，唤醒中断的异常入口还没完成就锁死。；另外两个实验说明问题在哪：；即将执行工具 run_code
- [abstain] 6tisch-parallel-join · R5 · tool · candidates 52 · gate gap_not_covered
  Q: 任务：## 3. 两个需要你决定的发现；如果 0 明显更好，说明补偿反而在伤它。；即将执行工具 run_code：Create follow-up document on XTAL compensation A/B results；需要哪些历史条件或限制？
- [abstain] 6tisch-parallel-join · R3 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：13: 动机：界面不需要 2 s 刷新；；- text 段长度没变（只换了立即数），所以靠反汇编确认：`3d5c: cmp r3, #8`（原来是 `#16`）。；工具 run_code 失败：Error: code run failed (exception): Tool
- [abstain] 6tisch-parallel-join · R3 · tool · candidates 35 · gate gap_not_covered
  Q: 任务：Read-only task for first English IEEE TII paper draft. In this repository read research_plan/RESEARCH_PLAN.md and inventory current resea
- [abstain] 6tisch-parallel-join · R5 · tool · candidates 42 · gate gap_not_covered
  Q: 任务：Read-only task for first English IEEE TII paper draft. In this repository read research_plan/RESEARCH_PLAN.md and inventory current resea
- [abstain] 6tisch-parallel-join · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：READ ONLY scholarly audit;；即将执行工具 run_code：Read FAN mechanisms and network formation assumptions；需要哪些历史条件或限制？
- [abstain] 6tisch-parallel-join · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：READ ONLY scholarly audit;；即将执行工具 run_code：Flag Fastboot security-aware formation comparison；需要哪些历史条件或限制？
- [abstain] 6tisch-parallel-join · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：READ ONLY scholarly audit;；即将执行工具 run_code：Locate CFAS requirements and evaluation evidence；需要哪些历史条件或限制？
- [abstain] 6tisch-parallel-join · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：READ ONLY scholarly audit;；即将执行工具 run_code：Verify C2DBI measurements and locate opportunistic access sections；需要哪些历史条件或限制？
- [abstain] 6tisch-parallel-join · R5 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：JIoT 2024 能量密集型 joining [S20] | 安装时间目标 [S6]；；确认后我直接清掉，这样连归档痕迹也不留。；即将执行工具 run_code：Create literature-round document and record subagent re
- [abstain] sparklink-eval · R3 · tool · candidates 64 · gate gap_not_covered
  Q: 任务：任务：把 E:\Project\SparkLink\Dev\sparklink-eval_bak20261113\docs\COMMAND_TABLE.md 整理成一份可导航的文档，**不改变任何技术结论、不删除任何取证内容**。；## 交付报告（这就是你的最终答复）；工具