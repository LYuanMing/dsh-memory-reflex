# Fact API 集成报告（m14964 / R 工作流）

**状态**：Implemented / Tested / Live-validated in isolation / Production disabled
**日期**：2026-11-29
**范围**：Reflex 侧只读 Fact API 客户端、同步与异步双路召回、scope 与 freshness 复核；不改 OpenViking 生产 Schema/Embedding/索引，不改官方 0.5.42 插件，不把 Fact API 当写入口。

## 1. 结论

1. Reflex 已具备独立于 Topic Top-K 的事实级召回路径：Topic 召回与 Fact API 检索并行或顺序执行，候选经同一 `mergeRanked`、scope/freshness 复核、grounding 与 Memory Gain 后进入选择；Fact API 失败只降级，不阻塞回合。
2. 隔离 Fact API（127.0.0.1:1940，fact-api-v1，只读）真实契约通过：health、带 key 检索、401、topic_prefix 隔离均验证。
3. 真机 Shadow 对照中，同一问题 `recallMaxTokens 最多可以设多少？`：
   - Topic-only：3 个 pre-step 全部弃权；step2/3 有 64 个候选但期望事实 `F54971e3e0d` 不在其中，reason=gap_not_covered。
   - Topic+Fact API：step1 `fact_api_query` 返回 40 条；step2 Shadow 决定注入 `F54971e3e0d`（234 tokens），无真实注入、无 ledger。
   这证明 Fact API 能补回 Topic Top-K 未带入的事实；不证明生产 Task Success。
4. 生产默认仍 `retrieval.factApi.enabled=false`；生产 Active、Tier2、Admin Strict、Executor、Canary 均未授权。

## 2. 实现

- `core/retrieval/fact-api.mjs`
  - `factFromApiRecord(record,{scopeUri,allowStale,requireFresh})`：拒绝 not_object / scope_mismatch / malformed_record / stale_source / freshness_unknown；用 `factIdentity` 生成与 Topic parser 相同 identity/revision。
  - `FactApiClient`：`GET /v1/health`、`GET /v1/facts?q=&topic_prefix=&status=current`、`GET /v1/facts/resolve`、`GET /v1/facts/{uid}`；使用 `x-api-key`，401/403 原样抛 `RetrievalError`，不退化成空成功；空 query 不发请求；loopback 默认强制。
- `core/config/schema.mjs`：`retrieval.factApi` 默认关闭；timeoutMs 100..60000、maxFacts 1..200；`allowRemote=false` 时 baseUrl 必须 loopback。新增 `expectedGeneration`（空=接受服务端 generation 但仍要求 validated/read-only）、`requireValidated`、`requireReadOnly`、`healthTtlMs`（0..600000）。
- `core/retrieval/fact-api.mjs`：`ensureReady()` 在检索前校验 `registry.validated`、`registry.read_only` 与 `expectedGeneration == registry.generated_at`；不匹配抛 `fact_api_not_ready` / `fact_api_generation_mismatch`，由 app 降级到 Topic，绝不混用两个 Registry Generation；health 结果按 TTL 缓存。
- `core/runtime/app.mjs`
  - `fetchFactApiCandidates(...)`：统一日志 `fact_api_query` / `fact_api_failed`，失败 fallback=topic。
  - 同步 `recallFor`：Topic facts 后合并 Fact API facts，再 `mergeRanked`。
  - 异步 `scheduleRecall`：通过 `extraSources` 与 Topic 检索并行；`onReady` 合并 `extraFacts`，同一候选池进入排名。
- `core/runtime/recall.mjs`：`schedule({extraSources})`，额外源失败只写 `recall_extra_source_failed`，不影响 Topic 结果。
- **Generation 失效（D-079）**：`factFromApiRecord` 给事实附 `apiGeneration`；`MemoryReflexApp.applyFactApiGeneration()` 在 `lastHealth.generation` 变化时清空 `origin="fact-api"` 的 facts/candidates/FactGraph 节点，再合并新 generation；同一 generation 幂等，首次观察只记 `fact_api_generation_observed`。`state.factApiGeneration` 随 snapshot 持久化。

## 3. 隔离 Fact API 实测

启动命令（隔离 registry，非生产切换）：

```text
D:/OpenVikingData/venv/Scripts/python.exe -m memory_ops.fact_api   --registry D:/OpenVikingData/_work/joint-registry   --memories-root D:/OpenVikingData/viking/default/user/admin/memories   --api-key-file D:/OpenVikingData/_work/fact-api/keys.json --port 1940
```

2026-11-29T08:03:53Z health 快照：pid 12392，facts 9566，topics 338，registry generated_at 2026-11-29T07:52:49Z，read_only=true，sources loaded=true。

契约测试（`test/integration/fact-api-live.test.mjs`，6/6）：health 鉴权与只读；检索返回 in-scope fresh facts 且 identity 可回读；无 key 401；`topic_prefix` 阻止 sibling project 混入；真实 generation 可 pin 且错误 generation 被拒。

## 4. 双路召回真机对照

| 项 | Topic-only | Topic + Fact API |
|---|---|---|
| Session | `session-58b2946a-05c0-4616-b2c3-e6ddec0f0f88` | `session-3a77a046-c9ab-48d2-baaf-de6b7e1fa889` |
| Prompt | `recallMaxTokens 最多可以设多少？` | 同左 |
| Need | knowledge / parameter / focus=recallMaxTokens | 同左 |
| step1 | abstain no_candidates | abstain no_candidates（异步未落地） |
| step2 | abstain gap_not_covered，64 候选，期望事实不在候选 | `fact_api_query` 40 条；Shadow inject `F54971e3e0d` / 234 tokens |
| step3 | abstain gap_not_covered | need 已满足，abstain |
| 真实注入/账本 | 无 | 无（Shadow） |

期望事实 `F54971e3e0d`（local F020）来源：`viking://user/admin/memories/topics/openviking/dsh-plugin-config.md`，正文含 `recallMaxTokens=6000`。Topic-only 的 64 个候选中没有该 fact；Fact API 的 BM25 结果把它带回候选，并最终被选择器选中。

## 5. 证据与测试

- `docs/evidence/G11-fact-api-shadow-decisions.jsonl`（SHA256 EDF1FD74D78B61379C909F4D169306B34309653A9824C6DBA9B1EE3C23739540）
- `docs/evidence/G11-fact-api-shadow-failures.jsonl`（3695D413F0B3F8ECF1A244288D203706A110158F24F8A6FB12963E44A24B7FB5）
- `docs/evidence/G11-topic-only-shadow-decisions.jsonl`（0F36B3DE5784754DBBD8AD420196B49650B36D763CDD969CDBA5BAAB9AECC754）
- `docs/evidence/tests-full-20261129q.txt`：标准 296 tests / 288 pass / 8 skipped / 0 fail
- `docs/evidence/tests-full-20261129r.txt`：含 live 296 tests / 296 pass / 0 skipped / 0 fail
- Probe：`probe/reflex-fact-api-shadow.patch.yml`、`probe/reflex-topic-only-shadow.patch.yml`

## 5.1 Registry 更新（2026-11-29T08:49Z）

生产 topics 全量重建到 `_work/joint-registry-2`：**367 topics / 10,144 facts**，corpus_digest `9815c67a…`、facts_digest `3027cede…`、index_digest `a338cb23…`；`fact_api --check` 返回 `validated=true`、sources files=367、scan_error=null。内容 `.md` 367/367 全覆盖，16 个点文件按设计排除。该 Registry 尚未切换为 1940/1939 的 live；§4 的双路 Shadow 证据仍来自旧隔离 Registry（9,566 facts / 338 topics），不能把 10,144 的数字套到旧会话上。新 Registry 已另起隔离服务 1941 验证（§5.2）。

## 5.2 新 Registry 1941 与 Generation 门禁（2026-11-29T09:10Z）

- 隔离服务：127.0.0.1:1941，registry `_work/joint-registry-2`（10,144 facts / 367 topics，generated_at `2026-11-29T08:49:16.648694Z`，validated=true，read_only=true）；key 只在本机 `_work/fact-api/keys-1941.json`。
- 正例：`session-3fb2b319-6ce1-45d9-98d6-f6961d0c8c84`，同一问题；pin 该 generation 后 `fact_api_query` 返回 40/65，`async_recall_ready` 435 facts / 285 ms，step2 Shadow 选中 `F54971e3e0d`（234 tokens），无真实注入/账本。
- 负例：`session-33e77987-62c0-4169-83e1-a21f16296ed1` 故意 pin 错误 generation；`fact_api_failed` code=`fact_api_generation_mismatch`、fallback=topic、extraFacts=0，无 shadow_decision。证明不会静默混用 generation。
- 冷启动限制：第一次同配置运行在 mock 3 步内未完成异步召回即被取消（`session-e48c6cbd...`），预热后重跑 285 ms 完成；这是一次真实时序限制，不当作成功样本。
- 证据：`docs/evidence/FACT-API-1941.txt`、`G12-fact-api-1941-shadow-decisions.jsonl`（F4A45FE5…）、`G12-bad-generation-decisions.jsonl`（EB735F14…）、`G12-bad-generation-failures.jsonl`（491631E2…）。
- 1941 live 契约：`FACT_API_BASE_URL=http://127.0.0.1:1941` + 1941 key，`test/integration/fact-api-live.test.mjs` 5/5（鉴权只读、fresh/scope/identity、generation pin/错误 generation 拒绝、无 key 401、sibling project 排除）；证据 `docs/evidence/FACT-API-1941-LIVE.txt`。
- 测试：全量 309 / 300 pass + 9 skipped；含 live 309/309（`tests-full-20261129y/z.txt`）。

## 5.3 Generation 变更使旧候选失效（2026-11-29）

- 实测两个隔离 Registry 的 generation：1940 = `2026-11-29T07:52:49.206412Z`，1941 = `2026-11-29T08:49:16.648694Z`；均 validated/read-only。
- 探针从 1940 取 1 条事实放入候选，再将 generation 切到 1941：`applyFactApiGeneration` 清空旧 facts/candidates/graph（removed=1, remaining=0），写入 `fact_api_generation_changed`；同 generation 第二次调用 `changed=false`，新事实保留。
- 证据：`docs/evidence/FACT-API-GENERATION-20261129.json`（SHA256 `6ff7edd5…`）。测试：`test/unit/fact-api.test.mjs`、`test/integration/fact-api-app.test.mjs`、`test/unit/graph.test.mjs`、`test/unit/persistence.test.mjs`；D-079 当时全量 318 tests；D-081 后全量 326 tests，标准 317 pass + 9 skipped，含 OpenViking live 321 pass + 5 skipped。
- 边界：用两个隔离服务模拟两次发布，不是同一服务在线重启；两个 Registry 返回同一 fact id；已持久化注入不可撤回。

## 5.4 异步召回中的在线 Generation 切换（2026-11-29）

- 补丁前只有同步 `recallFor()` 检查 generation；异步 `onReady` 会直接把 `extraFacts` 合并，切换期间可能保留旧 Registry 候选（D-086）。
- 修复：异步 `onReady` 在合并前调用 `applyFactApiGeneration`，并丢弃 `apiGeneration` 与当前 generation 不一致的 fact-api `extraFacts`，写 `fact_api_stale_candidates_dropped`。
- 隔离真机：旧 generation `2026-11-29T07:52:49.206412Z`（9,566/338，端口 1943）→ 新 generation `2026-11-29T08:49:16.648694Z`（10,144/367，端口 1945）；本地 switch proxy 1944 在观测到第一条旧 generation `fact_api_query` 后切换。
- `session-32016c23-5ebe-418a-9964-bd33dd333443`（shadow）：旧 query 两次 → `async_recall_ready` → `fact_api_generation_changed` removedFacts=40 → `fact_api_stale_candidates_dropped` dropped=40；step2 仅新 generation 候选；headless exit 0。
- 测试：`test/integration/fact-api-app.test.mjs` 5/5，新增异步 generation 失效回归用例。
- 证据：`docs/evidence/FACT-API-GENERATION-ASYNC-SWITCH-20261129.txt`（decisions SHA256 `6e4763cd…`）；`probe/reflex-fact-api-switch-async.patch.yml`；探针脚本在仓库外 `_work/`。
- 限制：隔离 Registry + 本地代理，不是生产 recall_proxy/生产 pointer 切换；单 shadow 会话；不证明新 generation 内容正确。

## 5.5 Fact API --watch-current 在线热加载（2026-11-29）

- 补 D-083/D-084 的“指针切换需重启 Fact API”限制：`fact_api.py` 新增 `--watch-current`，必须与 `--registry-root` 同用；每个请求前读取并哈希 `CURRENT.json`，标记变化时解析 `CURRENT.json`、加载并校验新 generation，成功后才原子替换 `server.service`。
- 失败保护：坏指针/加载/校验失败时保留旧 generation，写 stderr 并进入 30s 重试冷却；成功切换保留进程 `started_at`/`started_at_epoch`，因此 uptime 连续，不伪装成重启。
- 隔离真机（127.0.0.1:1951，独立 corpus + publication）：gen1 5 facts → gen2 6 facts → gen3 7 facts，同一 service PID/started_at；30 次 `/v1/health` + 30 次 `/v1/facts` 全部 200，pointer 与 data total 30/30 与期望 generation 一致；health 稳态 p50 15.14ms/p95 15.77ms。
- 测试：`memory_ops.tests.test_fact_api` + `test_registry_publish` 46 tests OK；`FactApiWatchCurrentTest` 3/3（直接热切换、HTTP health+facts 切换、坏指针保留旧 generation）；只读边界 AST 测试仍通过。
- 证据：`docs/evidence/FACT-API-WATCH-CURRENT-20261129.txt`、`.json`（SHA256 `821CB8D4…`）；源码哈希：`fact_api.py` `50CE37E6…`、测试 `B011C9BE…`。
- 限制：未在生产 1939/Fact API 启用；只验证 health/facts，不验证 resolve/topics/并发；per-request 读取 `CURRENT.json` 是小开销但非零；切换只影响新请求，进行中的请求继续使用旧 service 对象。

### 5.6 回滚与源新鲜度边界（2026-11-29）

- 探针把 CURRENT 从 gen2 回滚到 gen1，但 corpus 保持 gen2 内容：Fact API health 仍显示 `counts.facts=5`，默认 `/v1/facts` 返回 `total=0`、`stale_excluded=5`，`include_stale=true` 才返回 5；恢复 corpus 到 gen1 内容后同一进程恢复 `total=5`。
- 结论：指针回滚 ≠ 数据回滚。回滚后必须先让 corpus/派生源与目标 generation 一致，再检查 served total；不能把 health counts 当作可服务事实数，也不能用 `include_stale` 当生产读取模式。
- 证据：`docs/evidence/FACT-API-ROLLBACK-FRESHNESS-20261129.txt/.json`（JSON SHA256 `B89C8351…`）；`docs/ROLLBACK.md` §2；D-088。

### 5.7 增量同步到热加载的端到端闭环（2026-11-29）

- `memory_ops/registry_sync.py` 提供增量发布命令：单 publisher 锁 → 增量重建 → `index_digest` 与 `CURRENT.json` 比较 → unchanged / dry-run / published；不把“文件数相等”当完整性。
- 隔离真机（Fact API 127.0.0.1:1953，`--registry-root` + `--watch-current`）：gen1 2 facts → gen2 3 facts（新增 F003）→ gen3 1 fact（删除 F002/F003，retired=2）→ 无变化 unchanged；同一服务 PID 2724 / started_at 不变，切换期间 11 次 health 0 错误、p50 23.6ms/p95 43.9ms，新 generation 在下一请求可见。
- 测试 `memory_ops/tests/test_registry_sync.py` 4/4；全量 memory_ops 213 tests OK；证据 `docs/evidence/REGISTRY-SYNC-20261129.txt/.json`（JSON SHA256 `6B81FAA2…`）；D-089。
- 限制：合成单 topic corpus；未接生产 publication 或生产 Fact API。

### 5.8 拓扑变化与并发写入（2026-11-29）

- 真实缺陷：增量构建不删除已消失 rel_path 的旧 part 文件；rename/move/delete topic 后 publish 前 validate 报 `part fact not flat`，无法发布新 generation。修复为 save 前删除当前 parts 集合之外的 part 文件，并加回归测试。
- 隔离真机（Fact API 1954，`--watch-current`）：跨项目重命名后 facts 4 / retired 2；移动到嵌套目录后 facts 4 / retired 4；新增 20 topic × 10 facts 后 204 facts，sync 609.1 ms；writer 重写 220 次 + 5 次 sync 全部成功，最终 204 facts。
- 同一 Fact API PID 12588、started_at 2026-11-29T14:11:06.634827Z 贯穿所有切换，最终 pointer 与 generation 一致；1954 已停止监听。
- 测试 `test_registry_sync.py` 5/5，全量 memory_ops 214 tests OK；证据 `docs/evidence/REGISTRY-SYNC-EDGES-20261129.json/.txt`（JSON SHA256 `30EA2C86…`）；D-090。

## 6. 限制

- Fact API 是隔离 registry（构建于 07:52，运行时出现 653+ stale，默认排除）；不是生产 Fact API，也没有切换到 1939 live registry。
- 对照是同一问题的两次 headless Shadow，不是随机化 A/B；mock LLM 只负责驱动多步，不评估答案质量。
- 只验证一个正例的候选补回；没有证明 Fact API 在 100 任务上的整体收益，也没有 Task Success、延迟分布或索引成本结论。
- Fact API 仍是可选增强；Topic-only 路径保留完整能力，Fact API 超时/401/403/解析失败都必须 fallback。
- Generation 失效探针用两个隔离服务模拟两次发布，不是同一服务在线重启；两个 Registry 可能返回同一 fact id，所以只证明候选替换，不证明答案变化。
- `--watch-current` 已实现并通过隔离 HTTP 验证，但未在生产 Fact API/1939 启用；生产仍无 Fact API 部署，不能把该热加载当成生产发布证据。
- `registry_sync.py` 只在隔离 corpus 上验证（含重命名/移动/大批增量/单 writer 并发）；没有生产调度、真实 commit 驱动的增量、跨卷移动、真实 SIGKILL 或与 1939 的协同切换证据。
- 生产 Active 未放行；本报告不改变该状态。

## 7. 下一步

1. 用冻结 100 任务比较 Topic-only / Dense / BM25 / Hybrid / Topic+Fact API 的 fact recall、answerCorrect、注入精度与延迟。
2. 把 Fact API 接入真实桌面 Shadow（`enabled=false` 默认），观察 14 天窗口中的补回率、误注入与 scope 拒斥。
3. Generation 门禁、同步/异步失效、Fact API `--watch-current` 与 `registry_sync.py` 增量发布已实现（§5.2–§5.7）；下一步是在授权窗口把隔离 Fact API 以 `--watch-current` 接入真实桌面 Shadow，并由 `registry_sync.py` 触发一次发布，观察 pointer 切换、补回率、延迟与旧候选失效；生产 1939 仍未切换。


## 8. KSC 1.0 投影与 1945 真实集成（2026-11-30）

- 隔离 Fact API 1945：`memory_ops.fact_api` 指向 `_work/joint-registry-3`（10,429 facts / 381 topics），只读、validated，`generated_at 2026-11-30T07:14:22.580726Z`，PID 17136。
- 查询 `max_concurrent` 返回 `semantics` 投影：`subject=embedding`、`attribute=max_concurrent`、`value=2`、`modality=configured`、`lifecycle=current`、`owners=[embedding]`。`FactApiClient` 保留 `semantics`/`ksc`，`kscFromFact` 生成 `fact-api-projection`，可被 `validateKscRecord` 接受。
- 新增 `test/integration/fact-api-ksc-live.test.mjs` 2/2：真实 semantics 字段存在且可 validate；`resolve` 保持 `fact_uid` 身份、不混淆本地 F 号。
- Generation 门禁：`expectedGeneration` 必须等于 health 的 `registry.generated_at`；不一致时 `fact_api_generation_mismatch`，候选清空，fallback Topic；已记录 `fact_api_generation_changed` 并清除旧 fact-api 候选。
- 证据：`docs/evidence/FACT-API-KSC-20261130.json`（2,541 B，SHA256 0d9bf570c7a21844a96ffb411cade909264f2e90a2b1b6edf9db06ed05b1d7ff）、`FACT-API-KSC-20261130.txt`（519 B，SHA256 ce5e6eb49a5bc90e0f3d6b704500e66b1fca979824ea0e5a91ef162304bb6d94）。
- KSC 消费侧顺序与失效规则见 `docs/KSC_CLIENT_ADAPTER.md`、`docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md`；尚未获得 Memory Ops 正式 KSC 端点，详见 `docs/MEMORY_OPS_DEPENDENCIES.md`。
- 限制：1945 是隔离服务；`semantics` 是投影，不是完整 KSC；没有真实 lifecycle/supersession 生产样本；报告不把该结果当生产集成验收。


## 10. 2026-11-30 v2 默认与真实联调

- Reflex 客户端默认 `apiVersion="v2"`；v1 仅在显式配置时启用。
- 隔离 1943（`fact-api-v2`，generation `gen-b80ea15824c5a742e64ac8b6`）真实 HTTP 八路由全 200；真机 Shadow 会话 `session-302255ea-aa96-4eeb-83ed-adb08645abde` 由 v2 断言 `asrt-3be237853d0e0d3e1808` 补回 Topic Top-1 之外的 `context-notes.md` 事实，173 tokens，conditional。
- 资格语义、pre-step 重验、后端/客户端归因分别见 `docs/KNOWLEDGE_VALIDITY_GATE_REPORT.md`、`docs/PRE_STEP_REVALIDATION_REPORT.md`、`docs/BACKEND_CLIENT_ATTRIBUTION_MATRIX.md`。
- 生产 `factApi` 仍关闭；不切换到 1941；不宣称生产 KSC 或 Task Success。
