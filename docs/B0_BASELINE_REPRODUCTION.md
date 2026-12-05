# B0 基线复现（B0_BASELINE_REPRODUCTION）

- 日期：2026-12-05
- 仓库：`D:/OpenVikingData/dsh-memory-reflex`
- 分支：`joint/m14964-integration`
- 基线提交：`2ad8d3e`（gate20: pass human-review with 20/20 LYM review; keep shadow block）
- 当前工作提交：未提交（P0 实现）
- 生产模式：`shadow`；`tier2.enabled=false`；未启用 P0 `sessionDedup`

## 1. 目的与边界

本文回答两个问题：

1. P0 改动前的代码能否在隔离环境重复运行现有测试；
2. P0 改动关闭时，B0 行为是否仍是默认路径。

本文不是新架构验收，不把 605/619 当作认知收益证据。P0 只做确定性 Session Knowledge State，默认关闭。

## 2. 隔离复现方法

不修改当前工作树，使用 detached worktree 检出基线：

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
git worktree add --detach D:/OpenVikingData/_work/b0-2ad8d3e 2ad8d3e
cd D:/OpenVikingData/_work/b0-2ad8d3e
node --test test
```

运行后删除该 worktree，未把基线文件混入当前工作树。

## 3. 结果

| 项 | 值 |
| --- | --- |
| 基线 HEAD | `2ad8d3e` |
| 测试总数 | 605 |
| pass | 586 |
| fail | 0 |
| skipped | 19 |
| duration | 1884 ms |
| 证据 | `docs/evidence/tests-b0-2ad8d3e-20261205.txt` |
| 证据大小 / SHA256 | 45,435 B / `D44F47D729862632716BE98490F9A1A71FE10C5503930067B74658BF048B33C7` |

同环境更早一次记录为 587 pass / 18 skipped；两次的总数都是 605、fail 都是 0。逐条比对 `# SKIP` 行，两次列出的 18 个 skip 名称完全一致，差异是 Node 汇总计数中的一项，不是新增/丢失测试。本文件保留两次记录，不把 587/18 当成唯一基线。

## 4. 当前 P0 结果

| 项 | 值 |
| --- | --- |
| 测试总数 | 620 |
| pass | 602 |
| fail | 0 |
| skipped | 18 |
| 证据 | `docs/evidence/tests-p0-20261205.txt` |
| 证据大小 / SHA256 | 46,425 B / `13093D164B2B758501D16FA250C429714EB446F01A49A36C073F2E8FFB4B56A3` |
| P0 focused | 70 tests / 70 pass / 0 fail / 0 skip |
| focused 证据 | `docs/evidence/tests-p0-focused-20261205.txt`，5,748 B / `67C5A4CC93ADE6ACEC2EDBB22237EB77A8E763E5E7D4D3957FC64C11153FDD81` |

新增 15 条测试：14 条 `test/unit/session-knowledge.test.mjs`，1 条 `test/integration/app.test.mjs` 跨 turn 去重。605 + 15 = 620，符合预期。

focused 命令：

```powershell
node --test test/unit/session-knowledge.test.mjs test/integration/app.test.mjs
```

## 5. B0 默认行为

- `sessionDedup.enabled` 默认 `false`；`core/select/pipeline.mjs` 只在 `runtimeFacts.isKnownFact` 存在时走规范身份索引。
- `context.awareness.enabled` 默认 `false`；P0 不改变该默认值。
- 生产 `C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml:325` 仍是 `mode: shadow`。
- 因此 B0 的 known 集合仍来自原 `state.injections` / `shadowInjections`，P0 新增索引不参与生产决策。

## 6. 未覆盖

- 未在冷启动（服务全停）下复现；当前复现时 1934/1939 均返回 200。
- 未启动新的真实模型任务；live 测试仍按原有环境条件 skip。
- 14 天 Shadow 窗口、独立 100 条人工盲审不由本文完成。
