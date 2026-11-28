# Real workload replay

Generated: 2026-11-28T17:16:32.529Z
Sessions: 24 · user messages: 24 (human 3, long human 3, delegated 18) · tool results: 278 · tool failures: 20
Admitted needs: 16 · evaluated (bounded): 16 · injection: 0 · abstain: 16 · tokens: 0
Retrieval p50/p95: 156/170 ms · errors: 0

## By project

- openviking: 10 admitted
- 6tisch-parallel-join: 3 admitted
- sparklink-eval: 3 admitted

## By rule

- R3: 8
- R1: 1
- R13: 7

## Gate reasons

- gap_not_covered: 16

## Coverage rejections (per need)

- entity_mismatch: 16
- attribute_gap_mismatch: 6
- low_relevance: 1

## Samples

- [abstain] openviking · R3 · tool · candidates 364 · gate gap_not_covered
  Q: 任务：你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。；工具 run_code 失败：Error: code run failed (exception): TypeError: "#
- [abstain] openviking · R3 · tool · candidates 344 · gate gap_not_covered
  Q: 任务：你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。；工具 run_code 失败：Error: code run failed (exception): Expected ',',
- [abstain] openviking · R1 · human · candidates 281 · gate gap_not_covered
  Q: 为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案：如何在隔离内存或临时目录调用实际 Schema/ExtractLoop/MemoryUpdater；；返回源码入口、调用签名和推荐测试最小构造。
- [abstain] openviking · R13 · tool · candidates 385 · gate gap_not_covered
  Q: 任务：为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案：如何在隔离内存或临时目录调用实际 Schema/ExtractLoop/MemoryUpdater；；返回源码入口、调用签名和推荐测试最小构造。；新观察：{ "name": "ov-experie
- [abstain] openviking · R13 · tool · candidates 234 · gate gap_not_covered
  Q: 任务：为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案：如何在隔离内存或临时目录调用实际 Schema/ExtractLoop/MemoryUpdater；；返回源码入口、调用签名和推荐测试最小构造。；新观察：{ cwd: 'D:\\OpenVikin
- [abstain] openviking · R13 · tool · candidates 234 · gate gap_not_covered
  Q: 任务：为本机 Schema 层 topics 按话题原子事实提取设计可执行验证方案：如何在隔离内存或临时目录调用实际 Schema/ExtractLoop/MemoryUpdater；；返回源码入口、调用签名和推荐测试最小构造。；新观察：{ path: 'D:\\OpenViki
- [abstain] openviking · R13 · tool · candidates 119 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；新观察：{ name: 'openviking-memory', provider: 'ope
- [abstain] openviking · R13 · tool · candidates 96 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；新观察：{ matches: [ { path: 'venv\\Lib\\site-packa
- [abstain] openviking · R13 · tool · candidates 96 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；新观察：D:\OpenVikingData\venv\Lib\site-packages\op
- [abstain] openviking · R13 · tool · candidates 131 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；新观察：{ messageId: '9a7d6342-93b2-42fa-a272-f0361
- [abstain] 6tisch-parallel-join · R3 · tool · candidates 70 · gate gap_not_covered
  Q: 任务：13: 动机：界面不需要 2 s 刷新；；- text 段长度没变（只换了立即数），所以靠反汇编确认：`3d5c: cmp r3, #8`（原来是 `#16`）。；工具 run_code 失败：Error: code run failed (exception): Tool
- [abstain] 6tisch-parallel-join · R3 · tool · candidates 30 · gate gap_not_covered
  Q: 任务：Read-only task for first English IEEE TII paper draft. In this repository read research_plan/RESEARCH_PLAN.md and inventory current resea
- [abstain] 6tisch-parallel-join · R3 · tool · candidates 37 · gate gap_not_covered
  Q: 任务：Read-only task for first English IEEE TII paper draft. In this repository read research_plan/RESEARCH_PLAN.md and inventory current resea
- [abstain] sparklink-eval · R3 · tool · candidates 179 · gate gap_not_covered
  Q: 任务：任务：把 E:\Project\SparkLink\Dev\sparklink-eval_bak20261113\docs\COMMAND_TABLE.md 整理成一份可导航的文档，**不改变任何技术结论、不删除任何取证内容**。；## 交付报告（这就是你的最终答复）；工具
- [abstain] sparklink-eval · R3 · tool · candidates 185 · gate gap_not_covered
  Q: 任务：任务：把 E:\Project\SparkLink\Dev\sparklink-eval_bak20261113\docs\COMMAND_TABLE.md 整理成一份可导航的文档，**不改变任何技术结论、不删除任何取证内容**。；## 交付报告（这就是你的最终答复）；工具
- [abstain] sparklink-eval · R3 · tool · candidates 93 · gate gap_not_covered
  Q: 任务：任务：把 E:\Project\SparkLink\Dev\sparklink-eval_bak20261113\docs\COMMAND_TABLE.md 整理成一份可导航的文档，**不改变任何技术结论、不删除任何取证内容**。；## 交付报告（这就是你的最终答复）；工具