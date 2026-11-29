# 统一事实 Registry 报告（m14964 / M 工作流）

**状态**：Rebuilt in isolation / Validated / Not switched to production live / Reflex still read-only consumer
**日期**：2026-11-29
**范围**：Topic Markdown 权威、memory_ops Registry V2、Fact API 只读投影；不修改生产 OpenViking Schema、Embedding、索引或 Topic 正文。

## 1. 结论

1. 唯一权威仍是 Topic Markdown；Registry V2 是可重建、可校验、可丢弃的派生结构，Fact API 是它的只读投影，不是第二套事实源。
2. 2026-11-29T08:49Z 从生产 topics 全量重建隔离 Registry：**367 topics / 10,144 facts**，`corpus_digest=9815c67a…`、`facts_digest=3027cede…`、`index_digest=a338cb23…`，`registry_version=3`。
3. 覆盖率：生产 topics 下内容 `.md` 367 个，Registry 覆盖 367/367；16 个点文件（`.abstract`/`.overview`）按设计排除；`fact_api --check` 返回 `validated=true`、sources files=367、scan_error=null。
4. live 1939 仍加载旧快照 332 topics / 9,409 facts；新 Registry 没有原子切换，也没有被 Reflex 生产读取。当前 Fact API 1940 仍是旧 `_work/joint-registry`（9,566 facts / 338 topics）。
5. 计数口径差异不是数据丢失：349/332/333/362 等来自不同时间点（交接文档、live、worker 增量、含点文件扫描）；必须以 `corpus_digest + generated_at + counts` 作为同一快照的身份，不能跨快照比较裸数字。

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

## 4. 与 live 的关系

| 对象 | topics | facts | generated_at | 状态 |
|---|---:|---:|---|---|
| live recall_proxy 1939 | 332 | 9,409 | 2026-11-28T20:25:21Z | 生产只读消费者，未切新 |
| 旧隔离 Fact API 1940 | 338 | 9,566 | 2026-11-29T07:52:49Z | Reflex 双路 Shadow 使用 |
| 新隔离 Registry | 367 | 10,144 | 2026-11-29T08:49:16Z | 已重建校验，未发布 |

生产语料在构建期间继续写入，因此新 Registry 很快会出现 stale。这是预期行为：Registry 必须记录 corpus digest，并通过全量重建或增量追赶发布新 Generation；不能把“文件数相等”当完整性。

## 5. 发布与回滚（未执行）

- 发布需要：同一卷 rename 原子切换、旧目录保留、live 消费者（1939/Worker/Fact API）逐个重启并核对 `facts/topics/corpus_digest`、Fact API health、DSH capture/commit 200。
- 回滚：停消费者 → 将旧目录 rename 回 live → 相同命令启动 → 核对旧 `facts/generated_at`。
- 当前**未授权、未执行**。本报告不改变生产 live Registry。

## 6. 限制

1. 新 Registry 是**离线全量重建**，不是事件驱动增量；没有验证 commit→memory_diff→Registry 的实时闭环。
2. 没有 Generation 协商：Reflex/Fact API 不校验 Registry Generation 与 Topic digest 的一致性；stale 只在 Fact API 读取时按 source_revision 检测。
3. 没有历史身份映射表；Topic 移动/重命名/合并/拆分尚未演练。
4. duplicate local ID 由 Registry 保留首次出现并标记 `duplicate_local_ids`；没有自动合并，也没有改 Topic 正文。
5. 10,144 facts 是当前快照，不是“生产完整知识”的永久证明；语料在持续增长。

## 7. 下一步

1. 对 3 个消费者做同 Generation 冒烟（1939/Worker/Fact API）。
2. 把 `corpus_digest` 与 Registry Generation 暴露给 Reflex，作为候选失效与重建信号。
3. 用真实 commit 演练增量追赶、重复 local ID、Topic 重命名与回滚。
