# Phase 5.9.1 真实 DSH GUI 事实级召回验证（20 个独立查询）

生成时间：2026-11-28 23:52 +08:00；会话：session-cb4bcbcb-3403-41cd-9d59-e71d283fe3f8（headless Chrome CDP 驱动真实 DSH Web GUI，新会话）

配置：临时 autoRecall=true、autoCapture=false；测试后已按备份 atomic 恢复为 autoRecall=false、autoCapture=true（sha 32556510...）。检索经代理 1939 → 生产 1934；query projection。

## 汇总

- 自动召回块：20/20（query_projection 19，native fallback 1）；排除类别注入 0 次。
- 目标 Topic Hit：11/20；Fact Hit：11/20；Content Delivery Miss：9/20。
- 其中 6 个 miss 的目标 Topic 能被独立 native 检索取到，但最终注入 Context 未包含 → 投影/选择层问题，不是知识不存在。
- 注入事实行合计 759，涉及 topic 条目 74；proxy 最终 token 均值 3995.3（native 均值 3824.4），总 75911。
- proxy 检索延迟 mean 309.3 ms / p95 610.1 ms / max 614.9 ms；GUI turn 墙钟 mean 10662.5 ms / max 20779 ms。
- stale Topic 保护 3 条；truncated 5/20；为守住总 token budget 丢弃非 topic 原生块 11 个（Q1/Q4/Q6/Q8/Q16/Q18），topic 块丢弃 0。
- 注入内容分区：Current 19 次、Hypotheses 3 次、Historical 2 次、Conflicts 0 次；没有出现已失效事实被当作 current 的标记。
- 回答判定：correct 13；partial/stale 2；invalid_output 2；false_negative 2；premise_abstain 1。严格正确率 13/20 = 65%。

## 逐查询

| # | Query | Mode | Facts | Topics | Target | Native可检索 | Proxy tok | ms | Answer |
|---|-------|------|-------|--------|--------|--------------|-----------|----|--------|
| 1 | 目前 OpenViking 自定义话题记忆架构有哪些已知限制？ | query_projection | 79 | 7 | Y | Y | 5947 | 376.0 | partial_stale |
| 2 | sparklink-eval 的 BS21E 测试模式收发链路的关键约束是什么？ | query_projection | 67 | 7 | Y | Y | 5397 | 372.5 | correct |
| 3 | 6TiSCH battery-free 的 perf3 实验里，负载轴为什么要由固件… | query_projection | 51 | 5 | Y | Y | 5984 | 297.1 | correct |
| 4 | Hi2821/BS21E 的 SLE 数据路径目前卡在哪一步？ | query_projection | 77 | 6 | Y | Y | 5986 | 491.5 | correct |
| 5 | 6TiSCH parallel join 的合并请求为什么容易丢？ | query_projection | 21 | 2 | Y | Y | 3742 | 215.5 | correct |
| 6 | A 股盘前日报的外部市场数据取数有哪些硬约束？ | query_projection | 85 | 5 | Y | Y | 5748 | 276.4 | correct |
| 7 | OpenViking 的 Baseline V3 冻结了哪些内容？ | query_projection | 18 | 1 | N | Y | 2434 | 201.3 | partial_stale |
| 8 | DSH OpenViking 插件当前 recallExcludeUris 排除了哪… | query_projection | 67 | 2 | N | N | 5963 | 417.8 | correct |
| 9 | r4537a window program minimal radiating se… | query_projection | 36 | 4 | Y | Y | 3495 | 283.2 | correct |
| 10 | BS21E 烧录正确判断有哪些可靠信号？ | query_projection | 39 | 7 | Y | Y | 3463 | 614.9 | correct |
| 11 | 6TiSCH perf3 的功率模型为什么要改成单 cell？ | native_fallback | 0 | 0 | N | Y | - | 153.0 | invalid_output |
| 12 | OpenViking 记忆类型职责边界 Phase 4 规定 topics 主存什么… | query_projection | 4 | 2 | N | Y | 1015 | 332.9 | correct |
| 13 | Hi2821 射频引擎的发送停止是怎么解出来的？ | query_projection | 6 | 1 | Y | Y | 1321 | 163.4 | invalid_output |
| 14 | sparklink-eval 的 libbgtp blob 分层结构是什么？ | query_projection | 43 | 6 | Y | Y | 3426 | 281.1 | correct |
| 15 | 6TiSCH perf3 图 A 的纵轴是什么？ | query_projection | 5 | 1 | N | Y | 4131 | 181.8 | correct |
| 16 | A 股复盘里 8 月 28 日涨停占比为什么不可得？ | query_projection | 75 | 3 | N | Y | 5983 | 304.5 | premise_abstain |
| 17 | OpenViking Context Search 的 topics quota 是… | query_projection | 12 | 3 | N | Y | 970 | 253.3 | correct |
| 18 | BS21E 的 UART 探测顺序有什么真实 bug？ | query_projection | 43 | 5 | Y | Y | 5964 | 519.6 | correct |
| 19 | DSH 插件 autoCapture 的 commit 触发阈值是什么？ | query_projection | 21 | 6 | N | N | 1864 | 277.8 | false_negative |
| 20 | OpenViking Fact Registry V2 的字段有哪些？ | query_projection | 10 | 1 | N | N | 3078 | 172.3 | false_negative |

## 关键失败

### Q1 目前 OpenViking 自定义话题记忆架构有哪些已知限制？
- mode=query_projection target=['openviking/topic-memory-schema', 'openviking/topic-recall-capacity'] target_hit=True native_retrievable=True
- answer_verdict=partial_stale：回答覆盖大部分限制，但重复已修复的旧限制「部分配额式检索默认不含 topics」，属陈旧事实未 SUPERSEDED
- answer: 已知限制包括：话题生命周期管理尚未实现；动态话题的划分与边界质量存在已知缺陷，例如 Nova 被错误并入 Orion；跨记忆类型去重与历史重复事实清理仍待优化；部分配额式检索默认不含自定义 topics，且 topics 的实际注入数量受总槽位、跨类别排序和候选池大小约束；话题正文存在事实编号非单调、Related 缺反向链接等结构问题；Phase 5 的 Consolidation 目前仅 Report Only，尚未自动改写或清理生产记忆。

### Q7 OpenViking 的 Baseline V3 冻结了哪些内容？
- mode=query_projection target=['openviking/memory-type-ownership', 'openviking/topic-recall-capacity', 'openviking/legacy-events-20261127'] target_hit=False native_retrievable=True
- answer_verdict=partial_stale：按 V3-RC1 描述，仍称「两项验证通过后才正式冻结」；正式 V3 已冻结，属陈旧
- answer: 



冻结的是 Baseline V3-RC1：它包含 Baseline V2 的全部内容、新的 admin Memory Policy（`memory_types` 只留 topics）、脱敏的 `ovcli.conf`、召回排除列表、兼容补丁、验收报告以及完整的 SHA256 manifest，同时保留现有生产配置，不改动 Schema、服务端源码、DSH 插件与检索参数，等两项生产验证通过后才正式冻结 Baseline V3。

### Q8 DSH OpenViking 插件当前 recallExcludeUris 排除了哪些类别？
- mode=query_projection target=['openviking/dsh-plugin-config'] target_hit=False native_retrievable=False
- answer_verdict=correct：类别列表正确；目标 Topic dsh-plugin-config 因 registry stale 被排除，答案来自其他事实/先验
- answer: 


当前 `recallExcludeUris` 排除的是 `viking://user/admin/memories/` 下 topics 之外的旧类别目录，例如 entities、events、cases、trajectories、experiences；它们就是已停止自动提取的历史低质量记忆。而 topics 仍正常自动召回，preferences 与 resources 依旧参与召回、继续被观察。

### Q11 6TiSCH perf3 的功率模型为什么要改成单 cell？
- mode=native_fallback target=['6tisch-battery-free/firmware-and-flash', '6tisch-battery-free/power-and-performance'] target_hit=False native_retrievable=True
- answer_verdict=invalid_output：答案输出为工具调用标记文本，非有效回答；目标 Topic 未被投影（native fallback）
- answer: 
<｜DSML｜ parameter name="description" string="true">Nothing</｜DSML｜ parameter>
</｜DSML｜ invoke>
</｜DSML｜ calls>

### Q12 OpenViking 记忆类型职责边界 Phase 4 规定 topics 主存什么？
- mode=query_projection target=['openviking/memory-type-ownership'] target_hit=False native_retrievable=True
- answer_verdict=correct：与召回事实一致
- answer: 



Phase 4 的职责边界把 topics 定为唯一的主存类型，用来保存按话题组织的跨会话可复用项目技术知识；它只保存结论或事实本身，以及成立条件、证据等级和来源；它不保存身份画像与用户偏好，因为这两类分别归 profile、preferences，由人工维护；它也不保存一次性的会话流水和实体流水账，因为 events、entities、cases、trajectories、experiences 已停止自动提取。

### Q13 Hi2821 射频引擎的发送停止是怎么解出来的？
- mode=query_projection target=['sparklink-eval/test-mode-tx-stop-failure'] target_hit=True native_retrievable=True
- answer_verdict=invalid_output：答案输出为工具调用标记文本，非有效回答；回忆事实正确
- answer: 
</｜DSML｜ invoke>
</｜DSML｜ calls>

### Q15 6TiSCH perf3 图 A 的纵轴是什么？
- mode=query_projection target=['6tisch-battery-free/power-and-performance'] target_hit=False native_retrievable=True
- answer_verdict=correct：与召回事实一致
- answer: 



图 A 的纵轴是 goodput（有效吞吐，包/分钟），横轴是 offered load λ_req，每个功率档一条线，回答“这一档能跑多快”。

### Q16 A 股复盘里 8 月 28 日涨停占比为什么不可得？
- mode=query_projection target=['a-share/daily-review'] target_hit=False native_retrievable=True
- answer_verdict=premise_abstain：记忆无 8/28 事实；回答指出无记录并建议核对，未回答「为什么不可得」
- answer: 




据我记忆，2026-08-28 的涨停占比没有记录；按现在的算法，涨停占比（尤其 M8 尾盘涨停占比）只能从上游复盘日报 4.1 节的涨停时间分布中算出——缺那份日报或该节就没有来源，只能按纪律标“数据缺失”；而工作区已确证缺失的是 9/21 与 9/23 两份复盘日报，不是 8/28，所以如果你问的是 8/28，我需要先在 E:\Document\trade 里核对当天是否真有这份日报。

### Q17 OpenViking Context Search 的 topics quota 是否真是硬上限？
- mode=query_projection target=['openviking/topic-recall-capacity'] target_hit=False native_retrievable=True
- answer_verdict=correct：与召回事实一致
- answer: 



不是。默认 `topics quota=1` 并非硬上限：实测实际注入 3–5 条 topics。真正的约束来自总 10 条槽位、跨类别排序和候选池大小，不由单个 quota 决定。

### Q19 DSH 插件 autoCapture 的 commit 触发阈值是什么？
- mode=query_projection target=['openviking/dsh-plugin-config', 'openviking/context-notes'] target_hit=False native_retrievable=False
- answer_verdict=false_negative：记忆中存在 commitTokenThreshold=8000 及相关不确定事实，但未被召回，回答称「没有记下」
- answer: 




我记忆里只记下了自动捕获与 Commit 存在这一事实，以及它们的验收情况（6 个 Session 各约 15–20 s 完成，无显式 Session Policy 的会话在 Commit 时读取最新用户策略），没有记下 autoCapture 的具体触发阈值（条数或轮数）。要准确给出这个数值，需要查已安装的 @openviking/dsh-memory-plugin 的 config schema 或源码，我不猜。

### Q20 OpenViking Fact Registry V2 的字段有哪些？
- mode=query_projection target=['openviking/memory-consistency-observability'] target_hit=False native_retrievable=False
- answer_verdict=false_negative：记忆中存在 Fact Registry 字段清单，但未被召回，回答称「没有记录」
- answer: 





我记忆里没有「Fact Registry V2」的字段记录，只能确认现存 topics 事实条目的书写形态是 `Fxxx | status(type) | evidence-level | 正文 | conditions | 来源 URI`（如 `F001 | current | conclusion:reported | ... | viking://...`）；所以在不查对应代码或文档的情况下，我给不出 V2 的字段清单。


## 结论

- 真实 DSH GUI 自动注入 Fact-level Recall 已成立：19/20 查询 query_projection，1 次 native fallback；无排除类别注入，stale Topic 被保护。
- 大型 Topic 的事实进入实际 Context 已验证；但 Topic 选择/投影仍会漏掉目标 Topic：本批 9 个 miss，其中 6 个目标 Topic 能被独立 native 检索取到，说明单靠事实投影不能修复 Stage-1/投影选择错误。
- 回答不总是由记忆支撑：13/20 严格正确，另有 2 个部分陈旧、2 个无效工具输出、2 个存在事实却回答没有记录、1 个前提不成立。
- 事实级召回 token 均值 3,995（native 均值 3,824）并保留 Fact ID/条件/证据等级，但没有达到「稳定按目标 Topic 注入」；Phase 5.9.1 只能判为有条件通过，不能据此宣称召回准确率达标。