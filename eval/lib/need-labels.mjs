export const NEED_LABEL_RUBRIC = "real-need-rubric-v1";

const QUESTION = /[？?]|什么|如何|怎么|为什么|为何|多少|哪些|是否|能不能|可不可以|有没有|是多少|哪一/;
const CONSTRAINT = /必须|不要|不能|禁止|仅|只|需要|要求|务必|不得/;
const CORRECTION = /不对|错了|不是|更正|修正|应该是|实际是|改为|而是/;
const HISTORY = /之前|上次|以前|历史|曾经|早先|前面提到|刚才|上次提到/;
const GAP_REQUEST = /查一下|确认|核实|检查|看看|找一下|回忆|梳理/;
const FORMAT_ONLY = /^(不要|仅|只)(输出|回答|返回|给出|回复|解释|说明|打印|展示)|只回答|仅回答|不要解释/;
const ACK = /^(好的|收到|明白|ok|OK|嗯|继续|谢谢|行)[。.!！]?$/;
/** Label one decision point from text alone; deliberately independent of the detector implementation. */
export function labelNeedPoint({ type, text, isError = false, investigative = false, repeated = false, delegated = false, checkpoint = false }) {
  const s = String(text ?? "").trim();
  if (!s) return { need: false, reason: "empty" };
  if (delegated || checkpoint) return { need: false, reason: "delegated_or_checkpoint" };
  if (type === "tool-result") {
    if (isError) return { need: true, reason: "tool_error" };
    return { need: false, reason: "routine_success" };
  }
  if (FORMAT_ONLY.test(s) || ACK.test(s)) return { need: false, reason: "format_or_ack" };
  if (QUESTION.test(s)) return { need: true, reason: "question" };
  if (CORRECTION.test(s)) return { need: true, reason: "correction" };
  if (HISTORY.test(s)) return { need: true, reason: "history" };
  if (CONSTRAINT.test(s)) return { need: true, reason: "constraint" };
  if (GAP_REQUEST.test(s)) return { need: true, reason: "gap_request" };
  return { need: false, reason: "statement" };
}

export function summarizeNeedDetection(rows) {
  const tp = rows.filter((r) => r.label && r.predicted).length;
  const fp = rows.filter((r) => !r.label && r.predicted).length;
  const fn = rows.filter((r) => r.label && !r.predicted).length;
  const tn = rows.filter((r) => !r.label && !r.predicted).length;
  const precision = tp + fp ? tp / (tp + fp) : null;
  const recall = tp + fn ? tp / (tp + fn) : null;
  const accuracy = rows.length ? (tp + tn) / rows.length : null;
  const types = [...new Set(rows.map((r) => r.type))];
  let byType;
  if (types.length > 1) {
    byType = {};
    for (const type of types) {
      const subset = rows.filter((r) => r.type === type);
      const t = { tp: 0, fp: 0, fn: 0, tn: 0 };
      for (const row of subset) {
        if (row.label && row.predicted) t.tp++;
        else if (!row.label && row.predicted) t.fp++;
        else if (row.label && !row.predicted) t.fn++;
        else t.tn++;
      }
      byType[type] = { total: subset.length, ...t, precision: t.tp + t.fp ? t.tp / (t.tp + t.fp) : null, recall: t.tp + t.fn ? t.tp / (t.tp + t.fn) : null };
    }
  }
  return { total: rows.length, tp, fp, fn, tn, precision, recall, accuracy, byType };
}
