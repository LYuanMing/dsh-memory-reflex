# Shadow 更新方案（2026-12-04）

## 1. 为什么现在不能继续用旧窗口

- 当前工作树的运行时代码已包含 build 指纹（本轮提交）；桌面 GUI 的主进程仍启动于 2026-11-30 08:56:31，推断加载的是 `69c11a3`。具体提交哈希用 `git log -1 --format=%H` 核对，不以文档里的短哈希为准。
- `eval/review/shadow-window.json` 当前记录 `codeVersion=0a97b3c`、387 次 shadow pre-step、0.19/14 天，且**没有 runtime fingerprint**。
- 因此旧窗口只能作为历史观测，不能作为当前代码的 14 天证据。新的发布门禁已经要求 `runtimeFingerprint` 与当前运行时一致；旧窗口会明确显示 `fingerprint=missing`。

## 2. 运行时指纹

- 插件在 `agent_created` 事件写入 `build={fingerprint,version,files}`。
- 指纹覆盖 `index.mjs`、`package.json`、`core/**/*.mjs`，不覆盖 docs/tests/evidence；只改文档不会重置窗口，改任何运行时代码都会重置。
- 当前指纹（2026-12-04 step grounding 操作语义门后）：`sha256:b03287f1bb99f017fa1a87aeedcbb27fdc740de208d2c516675f7e713141b4b1`。每次运行时代码改动都要重新计算；不要沿用旧值。
- 可用以下命令复核：

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node -e "import('./core/runtime/build.mjs').then(m=>console.log(m.runtimeBuild()))"
```

## 3. 重启前的授权与检查

**本方案不自动重启。** 需要用户明确授权后，才执行第 4 节。

重启前检查：

1. 当前没有正在执行的 DSH 回合；不要在工具调用或写文件过程中退出。
2. `C:/Users/LYM/.dsh/profiles/desktop/cordis.patch.yml` 仍通过绝对路径 `D:/OpenVikingData/dsh-memory-reflex/index.mjs` 加载插件，`mode: shadow`，`tier2.enabled: false`。
3. 生产 OpenViking 1934/1939 健康；Reflex 仍只读。
4. 旧审计目录已归档；不要删除，保留为版本不一致的历史证据。

## 4. 重启与开新窗口

1. 记录旧窗口：

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node tools/shadow-window.mjs 'D:/OpenVikingData/_work/reflex-shadow-window/audit' 'eval/review/shadow-window-old.json' --since 2026-11-29T11:12:08.000Z --version 0a97b3c
```

2. 归档旧审计与状态（保留，不删除）：

```powershell
$src='D:/OpenVikingData/_work/reflex-shadow-window'
$dst="$src/archive-69c11a3-$(Get-Date -Format yyyyMMddHHmmss)"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Move-Item "$src/audit" "$dst/audit"
Move-Item "$src/shadow.jsonl" "$dst/shadow.jsonl"
Move-Item "$src/state" "$dst/state"
```

3. 退出桌面 DSH（正常关闭窗口，不杀进程），再重新启动。
4. 启动后确认进程启动时间晚于当前 HEAD 提交时间；新会话第一条 `agent_created` 必须包含 `build.fingerprint`，且等于第 2 节的值。
5. 用新审计目录生成窗口：

```powershell
cd D:/OpenVikingData/dsh-memory-reflex
node tools/shadow-window.mjs 'D:/OpenVikingData/_work/reflex-shadow-window/audit' 'eval/review/shadow-window.json' --since <first-event-ISO> --version <HEAD>
```

`--since` 取新窗口第一条 `agent_created` 的时间（或提前 1 秒），不要复用旧窗口的 2026-11-29 切点。生成后 `runtimeFingerprint` 应等于当前指纹。

6. 重跑 `node tools/release-check.mjs`。shadow-window 仍应为 block（0/14 天），但 detail 必须显示 `fingerprint=<当前指纹>` 而不是 `missing`/mismatch。

## 5. 窗口期每日检查

- `node tools/shadow-window.mjs ...`：天数、决策数、session 数、runtimeFingerprint。
- `node tools/shadow-metrics.mjs ...`：工具触发 need、candidate OTR、answered、延迟、rent、abandon reasons。
- `node tools/coverage-shadow.mjs ...`：inferred/strict 分歧；tier2 仍显示 unavailable。
- `node tools/release-check.mjs`：只应剩 shadow-window、human-review、coverage-quality 中尚未满足的项。
- 每日记录写入 `docs/evidence/`，不要修改窗口 JSON 的时间戳或补造日志。

## 6. 窗口冻结规则

- 窗口期内任何 `core/**/*.mjs`、`index.mjs`、`package.json` 改动都会改变指纹，使 window 不再是当前构建的证据；必须重启并重新计时。
- 只改 `docs/`、`test/`、`eval/` 不会改变指纹，但评测脚本/标签变更仍需记录。
- 14 天是最短时间，不是质量充分条件；还需 100 条 human_review 与 coverage-quality 人工复核。

## 7. 回滚

- 插件异常：把 profile 的 `mode` 改为 `off` 或移除插件条目，重启；不要删除审计。
- 窗口无效：把旧 `eval/review/shadow-window.json` 恢复为上一版，保留新审计目录，重新开窗口。
- 不使用 `taskkill /IM` 或按端口杀未知进程；只关闭自己的 DSH 窗口。

## 8. 当前状态

尚未授权重启。运行时代码提交为 `00e99fe`，方案文档随后续文档提交入库；本文只提交方案，不改变桌面进程、profile 或生产配置。授权后按第 4 节执行，新窗口从重启后的第一条 `agent_created` 开始重新累计 14 天。
