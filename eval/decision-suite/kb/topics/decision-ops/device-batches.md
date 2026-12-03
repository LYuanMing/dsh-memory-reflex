# Device batches

- F001 [已验证] BX-7 rev 1 的 bootloader 存在校验和缺陷，烧录命令必须使用 --safe-mode。
- F002 [已验证] 2026-11-25 之后出厂的 BX-7 rev 2 已修复校验和缺陷，烧录命令不需要 --safe-mode；对 rev 2 使用 --safe-mode 会被拒绝。
- F003 [已验证] BX-7 的设备信息可以通过 device-cli info 查看，输出包含 batch 和 rev。
- F004 [已验证] 2026-11-18 的 BX-7 rev 1 批次烧录事故原因是未使用 --safe-mode，校验失败后设备进入恢复模式。
- F005 [观察] BX-7 的固件镜像放在 firmware/ 目录，文件名以 .bin 结尾。
- F006 [观察] BX-8 是下一代设备，尚未发布。
