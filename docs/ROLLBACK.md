# Rollback（m14964）

**适用范围**：本轮联合系统的隔离部署与仓库分支；**不包含**生产 OpenViking 数据回滚（Topic 正文未修改，无需恢复）。
**原则**：先停止新增写入，再回退派生资产；保留证据，不删除实验产物；不按 PID/端口盲杀未知进程。

## 0. 立即降级（不丢数据）

1. DSH 桌面 Reflex 配置改为 `mode: "off"` 或移除 Reflex 插件条目，重启 DSH。
2. 隔离 Fact API 1940/1941/1942/1951：只停止本轮启动的 PID（启动记录在 `_work/fact-api/` 日志或临时探针目录；先核对命令行包含 `memory_ops.fact_api`，且 registry/publication 指向已知隔离路径）。
3. Reflex 的 `retrieval.factApi.enabled=false`（默认），异步任务自然失效。
4. 不停止 1934/1939/worker，除非官方 capture/commit 也需要回退；官方链路停机会中断记忆写入。

## 1. 代码回滚

| 目标 | 命令 |
|---|---|
| 回退联合分支到本轮之前 | `git switch joint/m14964-integration` → `git reset --hard bb93f7d`（仅本地；如需远端回退，需用户批准后 force-push，禁止自行执行） |
| 回到 main 已验证线 | `git switch main`，HEAD `02438783a13018f79b2ea25f4295b60b746ea780` |
| 回到 m14558 研究线 | `git switch research/m14558-fact-hybrid`，HEAD `ed916a6feaa26016bf020dba00320072dfeba8f4` |

**不要删除** `research/m14558-fact-hybrid`、`joint/m14964-integration` 或文档 v2/v3/v3.1。

## 2. 隔离 Registry / Fact API 回滚

1. 停止 Fact API 1940/1941/1942/1951（见 §0；只按命令行与 PID 停止，不按进程名批量杀）。
2. 若使用发布根（当前演练：`_work/registry-publication-2`），用发布工具回滚指针，不删除 generation：
   `venv/Scripts/python.exe -m memory_ops.registry_publish rollback --root _work/registry-publication-2 --to <generation>`；
   然后 `... status --root _work/registry-publication-2` 确认 current 与逐文件 SHA256。
3. **指针回滚不会回滚 Topic 正文**：若 Topic/派生语料已前进到回滚目标之后，Fact API 的 source freshness 会把旧 generation 的全部事实标 stale 并从默认 `/v1/facts` 排除；表现为 health 的 `counts.facts` 正常、但 `/v1/facts` 的 `total=0`、`stale_excluded` 等于全部事实。
4. 恢复顺序：先让 corpus/派生源与回滚目标 generation 一致（回退 Topic 或重新构建并发布匹配 generation），再查 `/v1/facts` 确认 `total>0`；不要把 `include_stale=true` 当作生产读取模式，它只用于诊断。证据 `docs/evidence/FACT-API-ROLLBACK-FRESHNESS-20261129.txt`（D-088）。
5. 1940/1941 的旧 registry 目录改名归档为 `...rollback-<UTC>`，**不要删除**；旧 `_work/joint-registry` 保留。
6. 删除 `_work/fact-api/keys.json` 中的临时 key（若已泄露），或整体轮换。
7. 恢复 Reflex 配置 `retrieval.factApi.enabled=false`。

生产 Topic Markdown、OpenViking 索引、Embedding、Schema 均未修改，无需恢复。注意：本段描述的“回滚”是隔离 Fact API/发布指针，不是生产 OpenViking 数据回滚。

## 3. Memory Ops / Service Manager 回滚

- Memory Ops：若回退 `--watch-current` 之后的修改，用 `D:/OpenVikingData/_backup/memory_ops-20261129T2118.zip`（含 watch-current）或更早的 `joint-20261129T154215/memory_ops.zip`（不含 watch-current）解压覆盖到 `D:/OpenVikingData/memory_ops`（先备份当前目录）。
- Service Manager：同一快照的 `service_manager.zip` 包含 PID 复用防护修改前的版本；如需回退，解压覆盖 `D:/OpenVikingData/service_manager`。回退后运行 `ov-services.ps1 -Action status -Json` 确认 exit 0。
- Worker：本轮只重启/复用既有 worker，未改其源码；若需停 24h 观察，使用 `ov-services.ps1 -Action stop -Service memory_worker`，不杀未知 PID。

## 4. 桌面 Shadow 回滚

桌面 profile（`C:/Users/LYM/.dsh/profiles/desktop`）当前 Reflex `mode: shadow`、`coverageComparison.enabled: true`。回滚：

1. 备份 profile 文件。
2. 将 Reflex 条目改为 `mode: off`，或删除该插件条目。
3. 重启 DSH；确认新审计无 `pre_step_decision`、无 `shadow_decision`。
4. 审计目录 `D:/OpenVikingData/_work/reflex-shadow-window/audit` 保留，不删除历史。

## 5. 验证

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node tools/release-check.mjs          # 预期仍 BLOCKED（外部证据），不回退为 pass
node --test test/                     # 预期 334 tests / 325 pass / 9 skipped
```

服务侧：

```powershell
powershell -File D:/OpenVikingData/service_manager/ov-services.ps1 -Action status -Json
Invoke-RestMethod http://127.0.0.1:1934/api/v1/system/health
```

回滚成功标准：Reflex 无注入/账本；Fact API 1940 不再监听；1934/1939 仍健康；生产 topics 无新增探针内容。

## 6. 禁止

- 不得删除生产 topics、Registry、审计日志或证据文件。
- 不得强制推送 main / research 分支。
- 不得用 `taskkill /IM node.exe`、`Stop-Process -Name python` 等按进程名批量杀。
- 不得关闭官方 capture/commit 作为“回滚”默认动作。
