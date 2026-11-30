# CONTEXT_AWARENESS_REPORT — 上下文知识感知八态

状态：Implemented / Tested / Synthetic-Validated（8/8）。默认关闭；未用于生产注入裁决。
生成时间：2026-11-29T15:52+08:00
代码：core/context/awareness.mjs；接入：core/runtime/app.mjs（context.awareness.enabled，默认 false）

## 1. 设计

知识感知从当前模型实际可见的会话表面构造，不把 factId/revision/注入账本/embedding 相似度当作“已知”。

来源：
- agent.session.log 的真实 user/assistant/tool/compaction 事件与 surfaceOp replace；
- 当前 pre-step payload.messages；
- 插件注入块（source.kind=plugin:dsh-memory-reflex）；
- 官方 Auto Recall 块（source.kind=plugin:openviking-memory）；
- 压缩摘要（只作 visibility=summary，不能证明正文仍可见）。

八态与知识增量：

| 状态 | 含义 | increment |
|---|---|---:|
| unknown | 可见上下文没有候选 | 1 |
| fully_known | 同一断言/同一值已可见 | 0 |
| partially_known | 提到属性但没有完整值 | 0.35 |
| condition_missing | 事实有适用条件，上下文缺条件 | 0.5 |
| evidence_insufficient | 只有引述/提问/弱证据 | 0.7 |
| conflicted | 同键不同值 | 1 |
| outdated | 上下文版本更新，事实更旧 | 0（旧事实）/1（上下文更旧） |
| visibility_unknown | replace/压缩后可见性不能确认 | 1 |

## 2. 控制变量实验

eval/context-states.mjs 构造 8 个独立场景（合成控制，不是人审）：

| 场景 | 期望 | 实际 | 结果 |
|---|---|---|---|
| S1 无知识 | unknown | unknown | 通过 |
| S2 完全已知 | fully_known | fully_known | 通过 |
| S3 语义等价改写 | fully_known | fully_known | 通过（窄守卫） |
| S4 部分已知 | partially_known | partially_known | 通过 |
| S5 同键冲突 | conflicted | conflicted | 通过 |
| S6 旧版本 | outdated | outdated | 通过 |
| S7 仅压缩摘要 | visibility_unknown | visibility_unknown | 通过 |
| S8 官方召回已提供 | fully_known | fully_known | 通过 |

计数：8 个场景 8 个符合预期。S3 的改写 “v1.4 固件通过 COM15 串口烧录” 与事实 “固件 v1.4 需要串口 COM15” 共享版本与实体，但版本号被 extractNumbers 的字母边界排除，原实现只把它判为 partially_known。修复采用窄守卫：只有 **同版本 + 共享实体 + 词面分数 ≥0.55** 才把语义等价视为 same assertion；它不是通用语义蕴含，也不使用 embedding 或模型判定。跨语言、无版本/无共享实体的改写仍不做保证。

结果：eval/results/context-states-v1.json，SHA256 85854C9D5A56B3B371FCB6667F484847211F82B0CD32B9A552B034426B9E4E2E。

## 2.1 官方 Auto Recall 去重（真机 stub 共存，2026-11-29）

目的：验证「官方已提供的知识不重复注入」。本地 `probe/ov-stub.mjs` 同时服务官方 0.5.42（autoRecall=true）与 Reflex（active + context awareness=true），两者读同一 topic 事实。

- 会话 `session-9bc90258-1825-4668-a6bd-440591d7b7b4`，prompt「合成消息指的是什么？」。
- 官方 recall 在 seq=13 写入 `plugin:openviking-memory` 块，其中包含 F005「合成消息指的是 source.kind 为 plugin 前缀的 user-role 消息…」。
- Reflex step1 `no_candidates`；step2 召回 F343274549d（native F005，内容相同），ContextKnowledge 判 `fully_known`，选择器以 `fully_known_context` 拒绝，**无 Reflex 注入**；step3 无 need。
- 官方 5 次 capture 只提交真实 prompt、两次 assistant tool call、两次 tool result；不含 seq=13 的官方 recall 块，也不含任何 `<memory-reflex>` 块（`capturedSynthetic=false`）。

这个真机案例暴露并修复了一个冲突判定 bug：多事实官方块中同一键出现多个值时，旧逻辑把「值集合不完全相等」当成冲突；现在只有值集合不相交才判 `conflicted`（D-076）。

证据：`docs/evidence/G13-official-reflex-awareness.txt`；stub 请求记录 `D:/OpenVikingData/_work/ov-stub-awareness/requests.jsonl`（本地临时）。

## 3. 单元测试覆盖

test/unit/awareness.test.mjs 共 12 条：完全已知、冲突、版本过时、条件缺失、replace 可见性未知、压缩摘要可见性未知、embedding-only 不得宣告已知、弱提及部分已知、引述问句证据不足、无候选未知、同版本+共享实体的改写（窄守卫）、多事实官方 recall 块不与其包含的事实冲突。
其中 replace/compaction 的可见性使用 surfaceOp 与 sourceKind 判定，不假设历史消息仍然可见。

## 4. 运行时接入

pre-step 在 context.awareness.enabled 时调用 buildContextKnowledge：
- 合并 session.log 与当前 payload.messages；
- 生成 ContextKnowledge；
- 选择器在每组候选上调用 classify；
- fully_known 或 increment<=0.05 的事实从组中移除；整组已完全已知则拒绝并记录 fully_known_context；
- 上下文不可见时 increment=1，不抑制注入。

app 集成测试 “a fact already asserted in the visible context is not injected again” 通过；默认配置关闭，避免改变生产行为。

## 5. 限制

- 不是语义蕴含系统：同义改写、跨语言、否定/条件/例外仍依赖规则与数值/键检查；S3 只覆盖“同版本+共享实体+词面接近”的窄情况。
- embedding 只用于候选发现，相似度高不会自动判 known；这是设计约束。
- 官方 Auto Recall 的联合验证目前只覆盖 stub + 单会话 + “候选事实与官方块同值”这一条路径；生产 OpenViking 的多种 recall 形态、不同格式与跨语言仍未知。
- 只做了合成八态控制；没有真实任务的人审标签，不能报告“已知知识抑制率”的生产值。
- 未实现多轮上下文增量（每步重建），成本随 session.log 增长；尚未做长会话性能测试。

## 6. 结论

八态框架可运行，8/8 合成场景符合预期；它已经能区分“可见/压缩不可见/冲突/旧版本/官方已提供”，并在窄守卫下识别同版本+共享实体的改写；通用语义等价与跨语言仍未解决。因此标记 Implemented / Tested / Synthetic-Validated，不标记 Validated 或 Released。


## 8. Knowledge Validity Gate 的前置关系（m23354，2026-11-30）

- Validity Gate 现在先于 Context Awareness：`app.applyKnowledgeValidity` 在 `buildContextKnowledge` 之前过滤候选，防止已失效事实被八态误判为“已知/可复用”。
- 选择器内部再次在 `necessityGate` 前执行 `validityGate`；最终注入前 `revalidateGroups` 二次校验。
- 这解决的是“失效事实污染已知判断”，不等于八态质量已验收：当前仍为 7/8 场景通过，S3 语义等价仅部分修正；生产样本与人工标注仍缺。
- 证据与限制见 `docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md`。
