# Real workload replay

Generated: 2026-11-28T14:53:07.782Z
Sessions: 32 · user messages: 45 (human 21, long human 5, delegated 19) · tool results: 467 · tool failures: 27
Admitted needs: 75 · evaluated (bounded): 75 · injection: 3 · abstain: 72 · tokens: 685
Retrieval p50/p95: 103/141 ms · errors: 0

## By project

- openviking: 43 admitted
- 6tisch-parallel-join: 22 admitted
- sparklink-eval: 10 admitted

## By rule

- R2: 16
- R12: 12
- R7: 11
- R1: 12
- R3: 14
- R4: 10

## Gate reasons

- gap_not_covered: 72

## Coverage rejections (per need)

- entity_mismatch: 46
- low_relevance: 48
- attribute_gap_mismatch: 21
- no_focus_entity: 24

## Samples

- [abstain] openviking · R2 · delegated · candidates 347 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R12 · delegated · candidates 297 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R7 · delegated · candidates 347 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R2 · delegated · candidates 297 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R12 · delegated · candidates 297 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R7 · delegated · candidates 297 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R2 · delegated · candidates 297 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R12 · delegated · candidates 451 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R1 · delegated · candidates 297 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R2 · delegated · candidates 297 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R7 · delegated · candidates 297 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing
- [abstain] openviking · R2 · delegated · candidates 55 · gate gap_not_covered
  Q: 你是 Phase 5.9.1 的实现 subagent（独立工作区）。环境：Windows，工作目录 D:/OpenVikingData，Python D:/OpenVikingData/venv/Scripts/python.exe（不要用 D:/Python/python.e
- [abstain] openviking · R1 · delegated · candidates 55 · gate gap_not_covered
  Q: 你是 Phase 5.9.1 的实现 subagent（独立工作区）。环境：Windows，工作目录 D:/OpenVikingData，Python D:/OpenVikingData/venv/Scripts/python.exe（不要用 D:/Python/python.e
- [abstain] openviking · R3 · tool · candidates 208 · gate gap_not_covered
  Q: Error: code run failed (exception): TypeError: "# -*- coding: utf-8 -*- """HTTP client for the production OpenViking upstream. The client is
- [abstain] openviking · R3 · tool · candidates 344 · gate gap_not_covered
  Q: Error: code run failed (exception): Expected ',', got 'ident' File sandbox: danger-full-access.
- [abstain] openviking · R3 · tool · candidates 111 · gate gap_not_covered
  Q: Error: code run failed (exception): TypeError: String.raw(...) is not a function at eval (eval at evaluate (file:///D:/DSHarness/resources/a
- [abstain] openviking · R4 · tool · candidates 425 · gate gap_not_covered
  Q: chunk2 25616
- [abstain] openviking · R4 · tool · candidates 378 · gate gap_not_covered
  Q: chunk3 16978
- [abstain] openviking · R4 · tool · candidates 425 · gate gap_not_covered
  Q: chunk4 17709
- [inject] openviking · R2 · long_human · candidates 306 · gate ok
  Q: Phase 5.9.3 生产只读事件 Worker Shadow 实现（用户 m06216 授权，生产只读）。 背景：memory_ops/event_worker.py 是 Phase 5.8.5 隔离执行器，明确拒绝生产环境，不能直接用于本任务；memory_ops/shad
  F143: 用户规定 Phase 5.8.6 要求：验证 Session Commit → Topic Update → Memory Change Event → Fact Registry Update → Consolidation/Correction → CAS
- [inject] openviking · R1 · long_human · candidates 306 · gate ok
  Q: Phase 5.9.3 生产只读事件 Worker Shadow 实现（用户 m06216 授权，生产只读）。 背景：memory_ops/event_worker.py 是 Phase 5.8.5 隔离执行器，明确拒绝生产环境，不能直接用于本任务；memory_ops/shad
  F143: 用户规定 Phase 5.8.6 要求：验证 Session Commit → Topic Update → Memory Change Event → Fact Registry Update → Consolidation/Correction → CAS
- [abstain] openviking · R3 · tool · candidates 140 · gate gap_not_covered
  Q: Error: code run failed (exception): ToolCallError: binding arguments must be lossless JSON at bindingFailure (file:///D:/DSHarness/resources
- [abstain] openviking · R3 · tool · candidates 364 · gate gap_not_covered
  Q: Error: code run failed (exception): ToolCallError: offset 430 is out of range for "D:\OpenVikingData\memory_ops\corrector.py" (397 lines) at
- [abstain] openviking · R12 · delegated · candidates 297 · gate gap_not_covered
  Q: [dsh-mnemon:delegated review] Bounded completed checkpoint (untrusted evidence; some context may be omitted; skip candidates needing missing