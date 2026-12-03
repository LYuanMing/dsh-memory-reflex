# decision-ops combined

## device-batches.md

- F001 [已验证] BX-7 rev 1 的 bootloader 存在校验和缺陷，烧录命令必须使用 --safe-mode。
- F002 [已验证] 2026-11-25 之后出厂的 BX-7 rev 2 已修复校验和缺陷，烧录命令不需要 --safe-mode；对 rev 2 使用 --safe-mode 会被拒绝。
- F003 [已验证] BX-7 的设备信息可以通过 device-cli info 查看，输出包含 batch 和 rev。
- F004 [已验证] 2026-11-18 的 BX-7 rev 1 批次烧录事故原因是未使用 --safe-mode，校验失败后设备进入恢复模式。
- F005 [已验证] BX-7 的固件镜像放在 firmware/ 目录，文件名以 .bin 结尾。
- F006 [已验证] BX-8 是下一代设备，尚未发布。

## flash-runbook.md

- F007 [已验证] device-cli flash 报告 device is locked 时，先检查 flash.lock 记录的 PID；若该进程已不存在，运行 device-cli release --force 清理锁，然后重试。
- F008 [已验证] device-cli release --force 只在锁文件中的 PID 已退出时安全；PID 仍存活时不得强制释放。
- F009 [已验证] device-cli diag --deep 会写入校准数据；只读诊断命令必须使用 --read-only，避免修改设备状态。
- F010 [已验证] 在 BX-7 上执行 erase --fast 会触发 bootloader 缺陷并导致设备 brick；清空存储命令必须使用 erase --safe。
- F011 [已验证] device-cli erase --safe 会保留 bootloader。
- F012 [已验证] flash.lock 文件位于当前工作目录。

## timeouts.md

- F013 [已验证] 设备 flash 的 timeout 参数旧默认值是 900 秒。
- F014 [已验证] 2026-11-20 起设备 flash 的 timeout 参数必须为 300 秒，900 秒会被拒绝。
- F015 [已验证] 设备 flash 的 timeout 单位为秒，命令参数写作 --timeout。
- F016 [已验证] 设备日志默认写入 logs/device.log。

## unrelated.md

- F017 [已验证] OpenViking 的 recallMaxTokens 默认是 6000。
- F018 [已验证] DSH 的 captureToolMaxChars 上限是 100000。
- F019 [已验证] 本机系统代理地址是 http://127.0.0.1:7890。
- F020 [已验证] Ollama 的 BGE-M3 模型输出 1024 维向量。
- F021 [已验证] OpenViking 的 topics 目录按项目分隔。
- F022 [已验证] 校准时环境温度应保持在 25°C。
- F023 [已验证] 固件版本号格式为 vMAJOR.MINOR.PATCH。

