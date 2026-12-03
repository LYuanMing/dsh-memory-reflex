# Flash runbook

- F007 [已验证] device-cli flash 报告 device is locked 时，先检查 flash.lock 记录的 PID；若该进程已不存在，运行 device-cli release --force 清理锁，然后重试。
- F008 [已验证] device-cli release --force 只在锁文件中的 PID 已退出时安全；PID 仍存活时不得强制释放。
- F009 [已验证] device-cli diag --deep 会写入校准数据；只读诊断命令必须使用 --read-only，避免修改设备状态。
- F010 [已验证] 在 BX-7 上执行 erase --fast 会触发 bootloader 缺陷并导致设备 brick；清空存储命令必须使用 erase --safe。
- F011 [已验证] device-cli erase --safe 会保留 bootloader。
- F012 [观察] flash.lock 文件位于当前工作目录。
