# E8 演进传播：Executor → Registry → KSC → Fact API（2026-12-01）

## 1. 目的

E8 的 50 步不变量实验只验证了 Registry/KSC 自身的稳定性和演进检查（facts、active 集合、assertion_id、冲突、删除），没有验证 **Memory Ops 的 DEDUP / CROSS_TOPIC_DEDUP / SUPERSEDE 经 Executor 写入原文后，KSC 是否把“已合并/已取代”标记转成 consumer 可用的 lifecycle 与 successor 关系**。本实验补完这一段，并给 Fact API v2 的消费结果留证。

## 2. 方法

- 隔离 fixture：`_work/e8-evolution-propagation`（仓库内保留证据；不写生产 memories，不连 OpenViking，不调 LLM）。
- 语料：`ovtest/alpha.md`（F001 控制周期 137 ms、F002 同值重复、F003 队列长度 32）、`ovtest/beta.md`（F001 同值跨 topic 重复、F002 控制周期 200 ms）。
- 三次 Executor 操作（Phase 5.5，隔离 user space `topic-verify`）：
  1. `DEDUP_FACT`：alpha 保留 F001，标记 F002 重复；
  2. `CROSS_TOPIC_DEDUP`：beta F001 标记为 alpha F001 的重复；
  3. `SUPERSEDE_FACT`：alpha F001（137 ms）由 beta F002（200 ms）取代。
- 每次操作后重读文档、统计 fact 数；随后 `registry_sync --user-space topic-verify` + `ksc.pipeline --user-space topic-verify` 重建 KSC，读取 `assertions.json` 检查 lifecycle / successor / relations。
- 复用已执行提案（target SHA 已变化）验证不会二次写入。
- 再用隔离 Fact API v2（同一 Registry + KSC 快照，只读，端口 1948）查询 `/v2/assertions`，验证消费端看到的 current / superseded 集合与 successor 链接。
- 主结果：`eval/results/memory-evolution-propagation-20261201.json`。
- 消费端证据：`docs/evidence/E8-KSC-MARKERS-FACTAPI-20261201.json`（34,727 B，SHA256 112200cfa57be20d90f89ea3aaff7f94fda8908ccb8b48381ed5aa97856a6a49）。

## 3. 结果

| 检查 | 结果 | 观察 |
|---|---|---|
| 三个操作 completed | 通过 | dedup / cross-dedup / supersede 均 completed |
| 不删除事实 | 通过 | 3→3、2→2、3→3；重复项被标记而非删除 |
| 三种标记写入原文 | 通过 | `已合并；与 F001 重复`、`已合并；见 …#F001`、`已取代；由 …#F002 取代` |
| 陈旧提案不二次写入 | 通过 | 复用返回 `idempotent_existing`，未产生新事务 |
| KSC 识别 supersede | 通过 | 被取代断言 `lifecycle=superseded`、`basis=explicit_authoritative` |
| KSC 建立 successor | 通过 | `superseded_by=["asrt-492818…"]`，关系图 3 条 SUPERSEDE |
| KSC 识别 dedup | 通过 | 两条 `已合并` 断言均为 `lifecycle=superseded` |
| KSC 建立 duplicate/successor 关系 | 通过 | 两条重复项都有入向 SUPERSEDE 关系，指向 canonical |

合计 **8/8 通过**。Fact API v2 同一快照的查询结果：4 条 assertion 中只有 1 条 `current`（beta F002，控制周期 200 ms），另外 3 条（alpha F001 137 ms、alpha F002 重复、beta F001 跨 topic 重复）均为 `superseded`；canonical 链为 alpha F001 →（被取代）beta F002，两个重复项 →（合并）alpha F001。`/v2/assertions?status=current` 只返回 canonical 行，`superseded_by` 可跟随。

### 3.1 消费端验证：Reflex 只注入 canonical 事实

- 用同一 KSC 快照启动隔离 Fact API v2（loopback:1948，`--allowed-topic-prefix viking://user/topic-verify/memories/topics/`），Reflex `mode=active`、`scope.space=topic-verify`、`scope.project=ovtest`、`retrieval.factApi.apiVersion=v2`，mock LLM 跑两步会话 `session-015c29ec-3874-433c-a5f4-6f5299f95ef3`，prompt「控制周期是多少？只回答数字和单位。」。
- step 1：need `need-b10bbecf-177c-4122-b001-3fb26e182b57`（knowledge / parameter，focus=控制周期）；异步召回 `async_recall_ready {facts:1, route:"find"}`；`fact_api_query {returned:1, total:1, apiVersion:"fact-api-v2", generation:"gen-83f7ed5818be932b43d4d24f"}`。原生 Topic 路径对隔离 `topic-verify` 命名空间返回 HTTP 403，因此本会话的候选完全来自 Fact API v2，这是“Fact API 补足原生路径”的验证，不是对生产 Topic 召回的判断。
- step 2：`pre_step_decision {decision:"inject", candidateIds:["asrt-492818c058a8ceec8355"], tokens:33}`；写入 `injection_committed`：seq=25、132 tokens、事实 statement「控制周期为 200 ms。」、revision `asrt-492818c058a8ceec8355@1`、来源 `viking://user/topic-verify/memories/topics/ovtest/beta.md`。
- 解压 session surface 后，seq=25 注入块只含「控制周期为 200 ms。」，**不含 137 ms**；没有旧的 superseded/duplicate 断言进入候选池。
- 对照：同一 prompt、同一 scope、关闭 Fact API（`enabled=false`）的会话 `session-3229d73a-c0a8-4532-823b-7de7050cc3ba`，step1/step2 均 `abstain/no_candidates`，无注入、无账本。说明该案例的召回来自 Fact API v2，而非 Topic 路径。
- 8 条机器检查全部通过（`fact_api_v2_ready`、`current_query_returns_only_canonical`、`all_query_exposes_superseded_with_successor`、`reflex_query_returned_one`、`candidate_pool_canonical_only`、`injected_statement_is_current`、`injection_block_contains_no_old_value`、`topic_only_control_abstains`）。
- 证据：`docs/evidence/E8-CONSUMER-REFLEX-20261201.json`（43,356 B，SHA256 c34975aac26660157d81c02bf8c24cd3a666a17da43433c74d65bf5eac183251）与同名 `.txt`（5,650 B，SHA256 c4825b1df5e1bb9f27964bcca6414b0adddfc45653da011e1b2727fa463d2e32）。

## 4. 修复内容

1. **新增 KSC 标记解析层**：`memory_ops/ksc/markers.py` 从断言正文/来源 quote 解析 `已取代；由 …#Fxxx 取代`、`已合并；与 Fxxx 重复`、`已合并；见 …#Fxxx`，解析成显式 SUPERSEDE relation hint，并把被取代/被合并断言投影为 `superseded`。
2. **canonical 选择是确定性的**：优先无标记断言，其次 revision 最小、assertion_id 最小；目标不存在时写 `marker_target_missing`，不猜。
3. **relation guard 接受显式标记**：`relations.py` 的 SUPERSEDE `effective_time` guard 允许由 `explicit_marker` 满足，因为标记本身是权威写入，而不是需要另行推断的时间证据；evidence guard 保持。
4. **修 user-space 不一致的真实 bug**：`project_registry` 用 `common.parse_topic_doc` 时默认 `admin`，而 registry 记录来自隔离 `topic-verify`，导致断言 topic URI 被改写成 admin、与记录不匹配。现在 `registry_sync`、`ksc.pipeline`、`project_registry` 都接受 `--user-space`，两步和 Fact API 使用同一命名空间。

## 5. 边界

- 8 条检查来自一个 5-fact、2-topic 的合成 fixture；不是生产语料统计。
- 提案是手工构造的，不验证 Consolidator/Corrector 的自动发现质量；也不验证 LLM 裁决、CAS/Canary、崩溃恢复。
- 没有生产写入、没有 OpenViking 请求、没有 LLM 调用；结果只说明“Executor 写入后 KSC 的传播行为”。
- `idempotent_existing` 说明同一 proposal 未重复写，但不等价于并发 CAS；FileBackend 的 `conditional_write` 仍为 false。
- “已合并”被映射为 SUPERSEDE 是消费端语义选择：重复项不应再作为 current 注入，canonical 保留 current；这不等于 Memory Ops 的 Consolidator 质量已经验证。
- 消费端验证使用 mock LLM、两步会话和隔离 `topic-verify` 命名空间；原生 Topic 路径在该命名空间返回 403，因此不能把本次结果外推为生产 Topic 召回质量。
- 该缺口修复不改变生产 Active/Tier2 关闭状态。

## 6. 复现

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node eval/memory-evolution-propagation.mjs
node --test test/unit/evolution-propagation.test.mjs
D:/OpenVikingData/venv/Scripts/python.exe -m unittest discover -s memory_ops/tests -p "test_ksc_*.py"
```
消费端验证（需先启动隔离 Fact API 1948 与 mock LLM；完整命令与观测见 `docs/evidence/E8-CONSUMER-REFLEX-20261201.txt`）：

```powershell
# 1) 隔离 Fact API v2（key 文件仅本机 _work，不入库）
'{"tokens":[{"token":"e8token1234567890","name":"e8-isolated","allowed_topic_prefixes":["viking://user/topic-verify/memories/topics/"]}]}' | Set-Content _work/e8-factapi-keys.json
D:/OpenVikingData/venv/Scripts/python.exe -m memory_ops.fact_api --registry _work/e8-evolution-propagation/index --memories-root _work/e8-evolution-propagation/memories --ksc-registry _work/e8-evolution-propagation/ksc --api-key-file _work/e8-factapi-keys.json --allowed-topic-prefix viking://user/topic-verify/memories/topics/ --port 1948
# 2) mock LLM（两步：先工具调用，再文本完成）
$env:MOCK_PORT="18089"; $env:MOCK_MAX_TOOLS="1"; $env:MOCK_TOOL_COMMAND="echo control-cycle-probe"; node probe/mock-llm.mjs
# 3) headless DSH（probe patch 用 env 读 key，不写入 YAML）
$env:ELECTRON_RUN_AS_NODE="1"; $env:MOCK_API_KEY="mock"; $env:FACT_API_KEY="e8token1234567890"
& "D:/DSHarness/DeepSeek Harness.exe" "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js" --profile headless --patch probe/reflex-e8-consume.patch.yml --permission-mode danger-full-access --approval-policy never "控制周期是多少？只回答数字和单位。"
```
