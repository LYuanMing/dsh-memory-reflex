# Real workload replay

Generated: 2026-11-28T17:05:35.463Z
Sessions: 24 · user messages: 24 (human 3, long human 3, delegated 18) · tool results: 278 · tool failures: 20
Admitted needs: 17 · evaluated (bounded): 17 · injection: 0 · abstain: 17 · tokens: 0
Retrieval p50/p95: 148/157 ms · errors: 0

## By project

- openviking: 11 admitted
- 6tisch-parallel-join: 3 admitted
- sparklink-eval: 3 admitted

## By rule

- R1: 1
- R13: 3
- R2: 1
- R3: 12

## Gate reasons

- gap_not_covered: 17

## Coverage rejections (per need)

- low_relevance: 2
- entity_mismatch: 15
- attribute_gap_mismatch: 11
- no_focus_entity: 1

## Samples

- [abstain] openviking · R1 · delegated · candidates 300 · gate gap_not_covered
  Q: 你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。
- [abstain] openviking · R13 · tool · candidates 366 · gate gap_not_covered
  Q: 任务：你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。；工具 run_code 的结果：=== recall_proxy exists? === False === p58 proxy
- [abstain] openviking · R13 · tool · candidates 359 · gate gap_not_covered
  Q: 任务：你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。；工具 run_code 的结果：=== fact_proxy.py (240 lines) === 1 # -*- coding
- [abstain] openviking · R13 · tool · candidates 529 · gate gap_not_covered
  Q: 任务：你是 Phase 5.9.1 的实现 subagent（独立工作区）。；完成后返回：文件清单+SHA256、测试结果、如何启动/停止、已知限制。；工具 run_code 的结果：=== D:/OpenVikingData/memory_ops/fact_recall.py 
- [abstain] openviking · R2 · human · candidates 250 · gate gap_not_covered
  Q: 不要修改文件、发 LLM 请求、重启服务或写任何记忆。；返回源码入口、调用签名和推荐测试最小构造。
- [abstain] openviking · R3 · tool · candidates 337 · gate gap_not_covered
  Q: 任务：不要修改文件、发 LLM 请求、重启服务或写任何记忆。；返回源码入口、调用签名和推荐测试最小构造。；工具 run_code 失败：Error: code run failed (exception): ToolCallError: grep pattern rejected
- [abstain] openviking · R3 · tool · candidates 217 · gate gap_not_covered
  Q: 任务：不要修改文件、发 LLM 请求、重启服务或写任何记忆。；返回源码入口、调用签名和推荐测试最小构造。；工具 run_code 失败：Error: code run failed (exception): ToolCallError: glob search failed (e
- [abstain] openviking · R3 · tool · candidates 35 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；工具 run_code 失败：Error: code run failed (exceptio
- [abstain] openviking · R3 · tool · candidates 35 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；工具 run_code 失败：Error: code run failed (exceptio
- [abstain] openviking · R3 · tool · candidates 35 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；工具 run_code 失败：Error: code run failed (exceptio
- [abstain] openviking · R3 · tool · candidates 35 · gate gap_not_covered
  Q: 任务：只读核对 D:/OpenVikingData/venv/Lib/site-packages/openviking 的原生记忆 Schema 实现。；返回带源码路径行号的具体推荐。；工具 run_code 失败：Error: code run failed (exceptio
- [abstain] 6tisch-parallel-join · R3 · tool · candidates 55 · gate gap_not_covered
  Q: 任务：当前任务；工具 run_code 失败：Error: code run failed (exception): ToolCallError: result.result is required at bindingFailure (file:///D:/DSHarness/
- [abstain] 6tisch-parallel-join · R3 · tool · candidates 43 · gate gap_not_covered
  Q: 任务：Read-only task for first English IEEE TII paper draft. In this repository read research_plan/RESEARCH_PLAN.md and inventory current resea
- [abstain] 6tisch-parallel-join · R3 · tool · candidates 37 · gate gap_not_covered
  Q: 任务：Read-only task for first English IEEE TII paper draft. In this repository read research_plan/RESEARCH_PLAN.md and inventory current resea
- [abstain] sparklink-eval · R3 · tool · candidates 85 · gate gap_not_covered
  Q: 任务：任务：把 E:\Project\SparkLink\Dev\sparklink-eval_bak20261113\docs\COMMAND_TABLE.md 整理成一份可导航的文档，**不改变任何技术结论、不删除任何取证内容**。；## 交付报告（这就是你的最终答复）；工具
- [abstain] sparklink-eval · R3 · tool · candidates 179 · gate gap_not_covered
  Q: 任务：任务：把 E:\Project\SparkLink\Dev\sparklink-eval_bak20261113\docs\COMMAND_TABLE.md 整理成一份可导航的文档，**不改变任何技术结论、不删除任何取证内容**。；## 交付报告（这就是你的最终答复）；工具
- [abstain] sparklink-eval · R3 · tool · candidates 85 · gate gap_not_covered
  Q: 任务：任务：把 E:\Project\SparkLink\Dev\sparklink-eval_bak20261113\docs\COMMAND_TABLE.md 整理成一份可导航的文档，**不改变任何技术结论、不删除任何取证内容**。；## 交付报告（这就是你的最终答复）；工具