# P0 证据索引（2026-12-05）

> 本索引记录 P0 初次实现（`598b993`）。P0 有限收尾、P1 Initial Recall/Active Pool 与真实 DSH 请求观测的当前证据见 `P0_CLOSURE_REPORT.md`、`P1_INITIAL_RECALL_IMPLEMENTATION.md`、`P1_ACTIVE_KNOWLEDGE_POOL_IMPLEMENTATION.md` 和 `docs/evidence/README.md` §175；当前标准 657/639/18，full live 657/657。

- 仓库：`D:/OpenVikingData/dsh-memory-reflex`
- 分支：`joint/m14964-integration`
- 基线：`2ad8d3e`
- P0 提交：`598b993`
- 运行环境：Windows / Node 24.21.0（Electron 44.7.0 的 asar 探针仅用于加载验证，不用于测试）

## 文件

| 文件 | 内容 | 字节 | SHA256 |
| --- | --- | ---: | --- |
| `tests-b0-2ad8d3e-20261205.txt` | 2ad8d3e worktree 的 605 测试基线 | 45,435 | `D44F47D729862632716BE98490F9A1A71FE10C5503930067B74658BF048B33C7` |
| `tests-p0-20261205.txt` | P0 初次 620 测试全套 | 46,425 | `13093D164B2B758501D16FA250C429714EB446F01A49A36C073F2E8FFB4B56A3` |
| `tests-p0-focused-20261205.txt` | session-knowledge + app 集成 70 测试 | 5,748 | `67C5A4CC93ADE6ACEC2EDBB22237EB77A8E763E5E7D4D3957FC64C11153FDD81` |

## 命令

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node --test test
node --test test/unit/session-knowledge.test.mjs test/integration/app.test.mjs
```

B0 基线在 detached worktree 中运行，运行后删除：

```powershell
git worktree add --detach D:/OpenVikingData/_work/b0-2ad8d3e 2ad8d3e
cd D:/OpenVikingData/_work/b0-2ad8d3e
node --test test
```

## 结果

- B0：605 tests / 586 pass / 0 fail / 19 skipped；同环境早先记录 587/18，18 个 SKIP 名称一致，汇总 skip 计数差 1。
- P0：620 tests / 602 pass / 0 fail / 18 skipped；focused 70/70。
- 证据只证明测试结果，不证明真实请求送达或认知收益；后者见 `docs/REQUEST_EVIDENCE_FEASIBILITY.md`。
