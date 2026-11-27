const GAP_TERMS = {
  parameter: "参数 配置 值",
  condition: "条件 前提 仅当",
  version: "版本 固件 兼容",
  step: "步骤 命令 操作",
  counterexample: "反例 未验证 失败",
  failure_cause: "失败 原因 报错",
  definition: "定义 含义 是什么"
};

export function buildQuery(need) {
  const parts = [need.question, ...(need.entities ?? []), GAP_TERMS[need.gap.type] ?? ""].filter(Boolean);
  return parts.join(" ").replace(/\s+/g, " ").trim().slice(0, 400);
}
