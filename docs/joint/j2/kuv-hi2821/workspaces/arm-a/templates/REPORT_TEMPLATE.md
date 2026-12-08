# 输出模板（可调整结构，但必须覆盖以下内容）

## RF_ARCHITECTURE.md

1. 结论摘要
2. 组件与双核分工
3. EM 内存地图（表：区域、偏移、大小、方向、生产者/消费者）
4. 控制面：EEQ → SED → TXPD/窗口
5. 完成面：INTQ / RX 描述符 / 缓冲回收
6. 调度与时间基准
7. 证据与未知

## TX_RX_DRIVER.md

1. 初始化前置条件
2. TX 提交流程（编号步骤 + 失败分支）
3. RX 装窗/准入流程（编号步骤 + 失败分支）
4. 完成/中断/轮询
5. 回收与重装
6. 停止/复位
7. 不可直接操作与常见误判

## FEASIBILITY.md

1. 问题定义（严格/宽松）
2. Verdict
3. 能力矩阵（TX 多帧、RX 多帧、同板、双板、绝对时刻）
4. 时间精度与误差来源
5. 证据表
6. 反例/被推翻的旧结论
7. 最小改造或替代方案
8. 未验证风险

## EVIDENCE.json

```json
{
  "claims": [
    {
      "id": "C01",
      "claim": "...",
      "verdict": "verified|observed|inferred|unknown|refuted",
      "sources": ["input/raw/..."],
      "notes": "..."
    }
  ]
}
```
