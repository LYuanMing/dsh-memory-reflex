# Memory Evolution Benchmark（Reflex 消费侧边界）

**状态**：Out of Scope for Reflex authority；消费契约与失效路径已测
**日期**：2026-11-30
**依据**：m22514 E8；m23354 第 2、5、7 条
**边界**：知识演进（整合、纠正、取代、生命周期）的权威实现与评测由 Memory Ops 负责；Reflex 只验证“消费演进结果”是否正确。

## 1. 为什么 RefLex 不做 E8 权威验收

按 m23354：

- 统一 Semantic Fact Registry、Knowledge Key Index、生命周期、全局关系、历史演进由 Memory Ops 维护。
- Reflex 不重复这些模块，不写权威长期知识，不做第二套生产 Registry。
- Reflex 的责任是：拿到演进后的 KSC 记录，判断当前任务是否适用，确保旧知识不冒充当前知识。

因此本文件是**联合验收中的 Reflex 侧清单**，不是 Memory Ops E8 报告。

## 2. Reflex 侧必须通过的演进路径

| 路径 | 输入 | 期望 | 当前证据 |
|---|---|---|---|
| 旧事实被取代 | `supersededBy` 非空 | 当前问句 invalid；历史问句 historical + 标记 | unit validity |
| lifecycle 过期 | `validUntil` 过去 | 当前 invalid；历史 historical | unit validity |
| 撤销/不合格 | `eligibility=false`、`revoked`、`retracted` | 硬拒 | unit validity |
| 跨 Topic 取代 | 旧 Topic SHA 未变、新断言取代 | 旧候选失效 | 规则支持，无真实服务样本 |
| Registry 新 generation | generation 变化 | 旧 fact-api 候选清空 | D-079 真机 generation 判例 |
| assertion revision 变化 | revision 不匹配 | 最终复核拒注入 | unit + pipeline |
| 反馈写回 | cited/applied/verified/corrected/contradicted | 交给 Memory Ops；Reflex 不改权威 | feedback handoff v1 审计 |
| 已持久化旧知识 | 已被注入 | 不假设可撤回；显式纠正/标注 | 设计约束，未做真实纠正实验 |

## 3. 已实现与已测

- `core/ksc/contract.mjs`：KSC 投影、必填字段、来源区分。
- `core/select/validity.mjs`：lifecycle/supersession/validity/generation/revision 规则。
- `core/select/pipeline.mjs`：Validity 先于 Necessity；依赖闭包新增事实再校验。
- `core/runtime/app.mjs`：`applyKnowledgeValidity`、`revalidateGroups`、generation 失效。
- `core/feedback/handoff.mjs`：七类反馈、KSC 身份字段。
- 测试：validity 10/10、ksc 5/5、generation 失效集成测试、feedback handoff 测试。

## 4. 联合验收建议（与 Memory Ops）

1. 同一知识键的旧/新断言：旧断言在当前问句拒绝，历史问句允许且标历史。
2. 跨 Topic 移动/重命名/拆分/合并后，旧身份映射可解析，旧候选失效。
3. 取代链 A→B→C：当前问句只允许 C；历史问句可返回 A/B 但标记。
4. 过期但被引用的事实：反馈 audit 可追溯，Memory Ops 可据此提案纠正。
5. Registry 发布/回滚：Reflex 候选随 generation 失效；不能把旧 generation 缓存当当前。
6. 反馈闭环：verified/corrected 进入 Memory Ops 提案队列，事务日志/幂等/回滚可验证。

## 5. 当前缺口

- Memory Ops KSC 已有隔离 v2 端点（1943/1946）并完成 Reflex 消费联调；生产 KSC 端点仍未交付，真实 lifecycle/supersession 样本仍少。
- 跨 Topic 取代链解析未由服务提供；Reflex 只读事实自身字段。
- 已持久化旧知识的“显式纠正”没有真实实验；不能声称可撤回。
- E8 的整合/纠正质量、信息损失、误改率由 Memory Ops 评测；Reflex 不代答。

## 6. 结论

Reflex 侧演进消费链路已实现并有 fixture/单测/隔离 generation 证据；真实演进质量与 E8 验收仍依赖 Memory Ops。生产 Active/Tier2 保持关闭。
