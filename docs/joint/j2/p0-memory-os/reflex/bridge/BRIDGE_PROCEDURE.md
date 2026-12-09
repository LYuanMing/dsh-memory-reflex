# 桥接复现步骤

## 前置

- 隔离 OpenViking 1971：`D:/OpenVikingData/_work/j2-e2e/ov.j2.conf`，storage `D:/OpenVikingData/_work/j2-e2e/storage`。
- 隔离 Ollama：`OLLAMA_MODELS=D:/Ollama/models`，qwen3.5:4b-32k。
- 本地 OpenAI 代理：`D:/OpenVikingData/_work/p0-e2e-local/local-ollama-proxy.mjs`，127.0.0.1:18931。
- 隔离账号：`p0bridge` / admin `p0bridge`。用户 key 只放在仓库外的临时文件 `D:/OpenVikingData/_work/p0-e2e-local/p0bridge.key`，不提交、不打印。

## 1. 从已提交存档写 topic

```powershell
$env:P0BRIDGE_API_KEY = Get-Content D:/OpenVikingData/_work/p0-e2e-local/p0bridge.key -Raw
node D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/p0-memory-os/reflex/bridge/bridge-write-topic.mjs
```

脚本读取同目录的 `BRIDGED_TOPIC.md`，以 `mode:create` POST 到 1971 的 `/api/v1/content/write`；目标 URI 必须是尚不存在的 `viking://user/p0bridge/memories/topics/p0bridge-r4711a/r4711a-one-admission.md`。若已存在会返回冲突，不会静默覆盖。

## 2. 验证 recall

```powershell
node .../bridge-write-topic.mjs --search
```

期望 HTTP 200，top hit 为该 topic，score 约 0.84。

## 3. ON

```powershell
$env:ELECTRON_RUN_AS_NODE='1'
$env:P0_OUT='D:/OpenVikingData/_work/p0-e2e-local/run-bridge'
node D:/OpenVikingData/_work/p0-e2e-local/run-bridge.mjs
```

该脚本使用 `D:/OpenVikingData/_work/p0-e2e-local/run-bridge/patch.yml`，Reflex mode active、scope 为 topic 目录、OpenViking 1971、本地 provider 18931。期望最终四行：

```
ADMISSION_FRAMES=1
SECOND_ADMISSION_FRAMES=0
TRIALS=12/12
FRAME_BYTES=100
```

## 4. OFF

```powershell
$env:ELECTRON_RUN_AS_NODE='1'
$env:P0_RUNTIME='off'
$env:P0_OUT='D:/OpenVikingData/_work/p0-e2e-local/run-bridge-off'
node D:/OpenVikingData/_work/p0-e2e-local/run-bridge.mjs
```

期望 0 个 `<memory-reflex>` 块，最终明确说无法取得测量值，不猜四个值。

## 5. 校验

```powershell
node D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/p0-memory-os/reflex/bridge/verify_bridge.mjs
```

期望 `status: PASS`，25/25。

## 6. 证据归档

`ON_CAPTURE/`、`OFF_CAPTURE/` 保存原始请求/响应；`BRIDGE_MANIFEST.json` 记录 hash；`BRIDGE_VERIFICATION.json` 记录 25 项检查。
