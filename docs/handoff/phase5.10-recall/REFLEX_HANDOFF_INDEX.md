# Reflex Handoff 索引（G4/G5 移交）— REFLEX_HANDOFF_INDEX.md

- schema：p510-reflex-handoff-index-v1
- 生成：p5104-deploy（Phase 5.10）
- 触发：lead m00419（用户 m08113 重新划分 Phase 5.10）
- 状态：**SCOPE_TRANSFER_RECORDED**；p5101 的 HANDOFF_TO_REFLEX.* 在生成时**尚未找到**（已检索 _work/p510-reflex、_work/p5101-reflex 等路径）
- 原则：本索引只做**指针与证据定位**，不复制 5.9 数据、不重复造数据；HANDOFF_TO_REFLEX.* 生成后以其为主文档。

## 1. 移交范围

| 项 | 内容 |
|---|---|
| 移交门禁 | **G4**（proxy 非默认路径 / autoRecall=false）、**G5**（真实 DSH 召回质量 13/20=65%） |
| 新归属 | dsh-memory-reflex（p5101） |
| 对 memory_ops 上线的影响 | **不再作为阻塞条件**；主动召回不在本阶段上线范围 |
| Recall Proxy 处理 | 暂停进一步召回策略优化；保留为过渡兼容层；**不为召回优化重启/替换 live proxy**，等 service lifecycle 统一迁移时处理 |
| 未移交 | G1/G2/G3（阻塞）、G6/G7/G8/G9/G10/G11、Canary 准备（只准备不执行）、Deployment Manifest |

## 2. p5101 交接文件指针（已生成，2026-11-29 01:52）

实际文件：
- D:/OpenVikingData/_work/p510-recall/HANDOFF_TO_REFLEX.md — 28,217 B，SHA256 4ee117d614bb647f8bf88098f1945fbf0efec14b3af3f145d0bdea5d353f74f1
- D:/OpenVikingData/_work/p510-recall/HANDOFF_TO_REFLEX.json — 115,438 B，SHA256 7dac9523a2382a611b48794230054321a3caea1f021b007a86d57c0fb17ad719
- Reflex 项目副本：D:/OpenVikingData/dsh-memory-reflex/docs/handoff/phase5.10-recall/（README + 两份 HANDOFF + 关键证据 + SHA256SUMS.txt）

p5101 收口状态：task-8 completed；停止 recall_proxy 召回优化；未部署、未重启 live 1939；实验版快照 D:/OpenVikingData/_work/p510-recall/proxy-5.10.1-experimental/；磁盘 recall_proxy 已恢复 5.9.1 baseline（逐文件 SHA 匹配 SHA256_5_9_1.txt）。
This index's other evidence pointers remain valid.

## 3. 权威证据（只引用，不复制）

### 3.1 真实 DSH GUI 20 查询
- 报告：_work/p59-gui/REPORT.md（12,325 B，SHA B9E377AA…05CB）
- 结果：_work/p59-gui/gui20-results.json（31,406 B，SHA D975A1FC…43B1）
- 核心统计：query_projection 19 / native_fallback 1；target_topic_hit 11/20；fact_hit 11/20；content_delivery_miss 9；native_retrievable_but_not_delivered 6；excluded_category_hits 0；strict answer_correct 13/20；partial_stale 2；invalid 2；false_negative 2；premise_abstain 1；proxy_tokens_total 75,911。

### 3.2 失败案例（引用 gui20-results.json 逐 turn 记录）
- partial_stale：Q1、Q7
- target/native 不可检索：Q8、Q19、Q20（Q19/Q20 为 false_negative）
- invalid：Q11（invalid_output，另 1 例 premise_abstain）
- content delivery miss（native 可检索但未注入）：Q7、Q11、Q12、Q13、Q15、Q16、Q17（其中 6 个被标记 native_retrievable_but_not_delivered）
- 概括：target/topic 选择漏 9；6 个 native 可检索但未注入；2 个 false negative；2 个 invalid。

### 3.3 候选选择/投影问题
- proxy 决策顺序与 fallback 规则：_work/p59-proxy/REPORT.md（17,538 B，SHA 64367BC3…D1CE）
- stale registry 影响：live registry 生成于 2026-11-28T14:20:06Z，3 个 stale topic（openviking/dsh-plugin-config.md、openviking/memory-consistency-observability.md、sparklink-eval/release-check-and-coverage.md）→ staleness 保护可能退回 native。
- fresh registry 参考：_work/p510-recall/registry-fresh/manifest.json（688 B，SHA 47F681FF…AE34，facts 9,273 / topics 332）。
- native 可检索性探针：_work/p510-recall/probe_native.json（23,666 B，SHA D5CEF5FB…EEC0）。

### 3.4 Proxy 运行时代码基线/漂移
- 5.9.1 实际运行源码 SHA 清单：_work/p510-recall/baseline_src/SHA256_5_9_1.txt（784 B，SHA 173E2673…6A69）：proxy.py f5535e6e…、assembly.py ec74e866…、projection.py 1a4dd3c8…、config.py 6a9546cb… 等。
- 现状：live proxy 1939 pid 5184 启动于 2026-11-28T22:20:51；工作树在 01:18–01:36 被修改（proxy.py/assembly.py/candidate_pool.py/config.py/projection.py），已加载代码未留档 → 运行时代码不可验证。
- 处置：不为召回优化重启/替换 live proxy；service lifecycle 统一迁移时处理。

### 3.5 Proxy 日志
- live：recall_proxy/logs/requests.jsonl（569,935 B，SHA A9EB71AD…312A；约 1,700 行）。
- p510-recall baseline proxy：port 1940，--log-dir _work/p510-recall/logs-baseline（隔离只读对比）。
- 注意：日志不含请求 body；排除列表证据见 evidence/G9_EXCLUSION_LIST_PROVENANCE.md。

## 4. 明确非目标

- 不在本阶段继续扩展召回策略/40 查询目标。
- 不以 G4/G5 作为 memory_ops 只读维护上线的 FAIL。
- 不复制 5.9 GUI 数据（引用原文件）。
- 不重启/替换 live proxy 以“优化召回”。
