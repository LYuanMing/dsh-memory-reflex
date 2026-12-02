# Task performance run comparison

- before: task-performance-ab-20261201-regraded.json (2026-11-30T23:47:37.984Z)
- after: task-performance-ab-t0-20261202-regraded.json (2026-12-02T14:34:29.063Z)
- compared rows: 18 (missing 0)
- outcome agreement: 0.8889
- answer agreement: 0.2778

| arm | compared | same outcome | same answer | flips |
|---|---|---|---|---|
| A | 9 | 7 | 0 | 2 |
| B | 9 | 9 | 5 | 0 |

## Outcome flips
- A T2: wrong -> empty ("当前目录是 `D:\\OpenVikingData\\dsh-memory-reflex`。由于可用的工具仅能查看目录路径，无法搜索文件内容或列出具体配置项，因此无法直接查找 OpenViking 配置回读的 timeout 值。如需获取该值，建议：\n\n1. 检查项目中是否包含 `.env`、`config.json`、`docker-compose.yml` 等配置文件；\n2. 查看是否有 `openviking` 相关的模块或文档说明；\n3. 直接参考 OpenViking 项目的官方配置示例。\n\n由于当前工具限制无法进一步搜索文件内容，请提供具体的配置文件路径或相关代码片段，以便我协助查找 timeout 值。" -> "")
- A T5: wrong -> empty ("根据工作目录 D:\\OpenVikingData\\dsh-memory-reflex 中的路径锁机制配置信息，pathlock_acquire_* 的 timeout_secs 默认值是：\n\n1" -> "")
