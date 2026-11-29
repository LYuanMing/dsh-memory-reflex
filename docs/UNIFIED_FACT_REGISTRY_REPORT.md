# 统一事实 Registry 报告（m14964 / M 工作流）

**状态**：Rebuilt in isolation / Validated / Atomic publication implemented and exercised on isolated ports / Not switched to production live / Reflex still read-only consumer
**日期**：2026-11-29
**范围**：Topic Markdown 权威、memory_ops Registry V2、Fact API 只读投影、隔离发布与回滚；不修改生产 OpenViking Schema、Embedding、索引或 Topic 正文。

## 1. 结论

1. 唯一权威仍是 Topic Markdown；Registry V2 是可重建、可校验、可丢弃的派生结构，Fact API 是它的只读投影，不是第二套事实源。
2. 2026-11-29T08:49Z 从生产 topics 全量重建隔离 Registry：**367 topics / 10,144 facts**，`corpus_digest=9815c67a…`、`facts_digest=3027cede…`、`index_digest=a338cb23…`，`registry_version=3`。
3. 覆盖率：生产 topics 下内容 `.md` 367 个，Registry 覆盖 367/367；16 个点文件（`.abstract`/`.overview`）按设计排除；`fact_api --check` 返回 `validated=true`、sources files=367、scan_error=null。
4. live 1939 仍加载旧快照 332 topics / 9,409 facts；新 Registry 没有切换到生产 live，也没有被 Reflex 生产读取。
5. 已实现并演练**隔离发布**：不可变 generation 目录 + `CURRENT.json` 原子指针 + `HISTORY.jsonl` 审计；旧/新两个真实 Registry 发布、回滚、再前滚，Fact API `--registry-root` 每次重启都解析到对应 Generation 并通过校验。
6. 计数口径差异不是数据丢失：349/332/333/362 等来自不同时间点（交接文档、live、worker 增量、含点文件扫描）；必须以 `corpus_digest + generated_at + counts` 作为同一快照的身份，不能跨快照比较裸数字。

## 2. 数据与身份

- `fact_uid`：稳定事实身份，包含 scope/topic/local fact id/statement 归一后的派生键；跨 Topic 移动时应由迁移层维护历史映射。
- `local_fact_id`：Topic 内 F 号，不是全局唯一。已确认不同 Topic 可同时存在 F010（20/23 检索 miss 样本出现同 nativeId 不同内容），因此 Reflex 事实身份使用 `F+sha1(scope|uri|nativeId|statement)`，Registry 用 `topic_uri + local_fact_id` 定位。
- `atomic_fact_revision`：事实陈述与证据版本的摘要；`source_document_revision`：Topic 文件 sha256。
- `lifecycle_status`：current / stale / superseded / retired 等；Fact API 默认只返回 current，`include_stale=false`。
- 多项目：Registry 以 `topic_uri` 保留项目前缀；Reflex 再做 Effective scope 复核，二者不互相替代。

## 3. 构建与校验

命令：

```text
PYTHONPATH=D:/OpenVikingData
venv/Scripts/python.exe -m memory_ops.fact_registry_v2 build \
  --index D:/OpenVikingData/_work/joint-registry-2 \
  --source D:/OpenVikingData/viking/default/user/admin/memories \
  --rebuild full --no-resume
```

结果（`_work/joint-registry-2/manifest.json`）：

```json
{
  "schema_version": "p58-fact-registry-v2",
  "registry_version": 3,
  "generated_at": "2026-11-29T08:49:16.648694Z",
  "corpus_digest": "9815c67a3a572dd8131f6dc2453474e42b407df46d5f9e76f2c43a9e43115ff9",
  "facts_digest": "3027cedeadbe9c889a64d0a1da2e10a85f3df46967249b92db5dc19273927c04",
  "index_digest": "a338cb23f537323094aa969a4a79f4799bf526e19e10ac973763b757ed5f90cd",
  "counts": { "facts": 10144, "topics": 367, "retired": 0, "parts": 367 }
}
```

Fact API 静态校验：`validated=true`，sources files=367，last_scan duration 115ms，scan_error=null。

### 3.1 原子发布

`memory_ops/registry_publish.py` 只复制已经构建并校验过的 Registry，不重建、不修改 Topic：

```text
<root>/generations/<generation>/   facts.json, topics.json, manifest.json,
                                   parts/, PUBLICATION.json（逐文件 SHA256）
<root>/CURRENT.json                临时文件 + os.replace 原子指针
<root>/HISTORY.jsonl               只追加的 publish / rollback 审计
```

- `publish --source <registry> --root <pub-root>`：重新加载并 validate，核对 manifest counts 与实际 facts/topics，复制到 staging，校验后 rename 为不可变 generation，再原子替换 `CURRENT.json`。
- 幂等：同一 generation 已是 current 时返回 `already_current`；已存在但非 current 时只切换指针（`existing_generation_switched`），不重写目录，可当前滚。
- `rollback [--to <generation>]`：默认回退到 `CURRENT.previous`，先校验目标 generation，再原子切换指针。
- `status`：验证每个 generation 的文件 SHA256 与 current 指针；`prune` 永不删除 current/previous。
- 路径安全：`CURRENT.json` 的 `path` 只能是 `generations/` 下相对路径；绝对路径、`..`、root 外路径均拒绝。

Fact API 新增 `--registry-root`：启动时解析 `CURRENT.json`、校验 generation，`/v1/health` 的 `registry.pointer_generation` 与 `registry.index_dir` 对应实际加载的 Generation；`--registry` 原行为不变。

隔离演练（`_work/registry-publication-2`，未接触生产 live）：

| 步骤 | generation | facts/topics | Fact API 1942 health |
|---|---|---:|---|
| 发布旧 Registry | `gen-20261129T0752492-74e26177` | 9,566 / 338 | 未启动 |
| 发布新 Registry | `gen-20261129T0849166-3027cede` | 10,144 / 367 | pointer=新，counts 10,144/367，validated=true |
| 回滚 | 旧 generation | 9,566 / 338 | pointer=旧，counts 9,566/338，validated=true |
| 再前滚（已发布 generation） | 新 generation | 10,144 / 367 | pointer=新，counts 10,144/367，validated=true |

证据见 `docs/evidence/REGISTRY-PUBLICATION-20261129.txt`。

### 3.2 Fact API 在线热加载（2026-11-29）

- `fact_api.py --watch-current` 要求 `--registry-root`；每个请求前哈希 `CURRENT.json`，指针变化时解析并校验证书化 generation，成功后才原子替换 `server.service`；失败保留旧 generation 并进入 30s 冷却。
- 隔离 HTTP 真机：同一 Fact API 进程 PID 14640/started_at 不变，gen1 5 facts → gen2 6 facts → gen3 7 facts；30 次 health + 30 次 facts 全部 200，pointer 与 total 30/30 一致；health 稳态 p95 15.77ms。
- 测试 `memory_ops.tests.test_fact_api` + `test_registry_publish` 46 tests OK；`FactApiWatchCurrentTest` 3/3；坏 CURRENT.json 保留旧 generation。
- 证据 `docs/evidence/FACT-API-WATCH-CURRENT-20261129.txt/.json`；生产 Fact API/1939 未启用。

### 3.3 回滚与源新鲜度边界（2026-11-29）

- 指针回滚不会回滚 Topic 正文：`rollback` 到 gen1、而 corpus 仍是 gen2 内容时，Fact API health `counts.facts=5`，但默认 `/v1/facts` 返回 `total=0`、`stale_excluded=5`；`include_stale=true` 才返回 5。
- 恢复 corpus 到 gen1 内容后，同一进程（pid 164，started_at 不变）`/v1/facts` 恢复 `total=5`、`stale_excluded=0`。
- 恢复顺序：先让 corpus/派生源与目标 generation 一致，再查 served total；`include_stale` 只用于诊断，不能作为生产读取模式。证据 `docs/evidence/FACT-API-ROLLBACK-FRESHNESS-20261129.txt`（D-088）。

### 3.4 增量同步、发布与消费闭环（2026-11-29）

- `memory_ops/registry_sync.py` 把“Topic 唯一权威 → 增量构建 → 有变化才发布 → Fact API 热加载”串成一个可重复命令：单个 publisher 锁（`.registry-sync.lock`，含 pid/created，600s 过期回收）→ `FactRegistryV2.build(rebuild="incremental")` → 比较 `index_digest` 与 `CURRENT.json` → unchanged / dry-run / published 三种动作。
- 隔离真机（127.0.0.1:1953，独立 corpus/index/publication，`--watch-current`）：同步发布 gen1（2 facts）→ 新增 F003 后发布 gen2（3 facts）→ 只保留 F001 后发布 gen3（1 fact / retired 2）→ 无变化运行返回 unchanged 且指针不动。
- 同一 Fact API 进程 PID 2724、`started_at=2026-11-29T13:46:10.835898Z` 贯穿三次切换；切换期间 11 次 health 请求 0 错误，p50 23.6ms/p95 43.9ms，每次新 generation 在下一请求可见。
- 测试 `memory_ops/tests/test_registry_sync.py` 4/4（初次发布+unchanged、增删发布、dry-run、锁互斥）；全量 memory_ops 213 tests OK。
- 证据 `docs/evidence/REGISTRY-SYNC-20261129.txt/.json`（JSON SHA256 `6B81FAA2…`）；D-089。仍是隔离演练，未接生产 publication root 或生产 Fact API。

### 3.5 增量同步的拓扑变化缺陷（2026-11-29）

- 真实缺陷：incremental build 只重建当前 corpus 的 parts，不删除已消失 rel_path 的 part 文件；renamed/moved/deleted topic 后，publish 前从磁盘加载 index 会看到旧 part 中已退休的 fact_uid，报 `part fact not flat`，拒绝发布。
- 修复：`FactRegistryV2.build()` save 前以当前 parts 的 `_part_name` 为保留集合，删除 `parts/` 中不在集合的 JSON；新增 rename/move 回归测试。
- 隔离真机（Fact API 1954，`--watch-current`）：跨项目重命名后 facts 仍 4、retired 2；移动后 facts 4、retired 4；新增 20×10 facts 后 204 facts（sync 609.1 ms）；writer 重写 220 次 + 5 次 sync 全部成功；同一 PID 12588 / started_at 贯穿，1954 最终 generation 一致。
- 测试 `test_registry_sync.py` 5/5；全量 memory_ops **214 tests OK**；证据 `docs/evidence/REGISTRY-SYNC-EDGES-20261129.json`（SHA256 `30EA2C86…`）、`.txt`（`E5EEE6D7…`）；D-090。

## 4. 与 live 的关系

| 对象 | topics | facts | generated_at | 状态 |
|---|---:|---:|---|---|
| live recall_proxy 1939 | 332 | 9,409 | 2026-11-28T20:25:21Z | 生产只读消费者，未切新 |
| 旧隔离 Registry | 338 | 9,566 | 2026-11-29T07:52:49Z | 已发布为旧 generation；Fact API 1940/1941 当前 down |
| 新隔离 Registry | 367 | 10,144 | 2026-11-29T08:49:16Z | 已发布为 current generation；Fact API 1942 演练后停止 |

生产语料在构建期间继续写入，因此新 Registry 很快会出现 stale。这是预期行为：Registry 必须记录 corpus digest，并通过全量重建或增量追赶发布新 Generation；不能把“文件数相等”当完整性。

## 5. 发布与回滚：已实现，生产未执行

- 已实现并通过隔离演练：不可变 generation、原子 `CURRENT.json`、校验后切换、回滚、前滚、路径穿越拒绝、`prune` 不删 current。
- 生产切换仍需：授权窗口、消费者重启顺序（Fact API → Reflex shadow → 1939）、切换后核对 `facts/topics/corpus_digest/generated_at`、DSH capture/commit 200、回滚演练。
- **当前未授权、未执行生产切换**；live 1939 仍加载旧快照。本报告不改变生产 live Registry。

## 6. 限制

1. Registry 已有**增量同步命令**（`registry_sync.py`，按 `index_digest` 决定是否发布），但仍不是事件驱动：没有验证 commit→memory_diff→Registry 的实时闭环，也没有生产 publication root 的自动调度。
2. Generation 协商已到 Fact API 启动层（`pointer_generation`、`--registry-root`），但 Reflex 仍不自动感知发布事件；Reflex 当前用 `expectedGeneration` pin，不匹配时 fail-open 回退 Topic。
3. 没有历史身份映射表；Topic 移动/重命名/合并/拆分尚未演练。
4. duplicate local ID 由 Registry 保留首次出现并标记 `duplicate_local_ids`；没有自动合并，也没有改 Topic 正文。
5. `--watch-current` 已实现隔离 HTTP 热加载，但未在生产 Fact API/1939 启用；进行中的请求仍读旧 Generation，per-request 哈希 `CURRENT.json` 是额外 I/O。
6. 10,144 facts 是当前快照，不是“生产完整知识”的永久证明；语料在持续增长。

## 7. 下一步

1. 在授权窗口中做 3 个消费者同 Generation 冒烟（Fact API / Reflex shadow / 1939），失败即回滚指针。
2. 把 `corpus_digest` 与 Registry Generation 作为事件/检查点暴露给 Reflex，触发候选失效与重建。
3. 用真实 commit 演练增量追赶、重复 local ID、Topic 重命名与回滚；把 `registry_sync.py` 的 publish 事件与 Fact API `--watch-current` 串成受控服务，但仍不默认启用。
