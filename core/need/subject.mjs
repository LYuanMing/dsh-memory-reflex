import { extractEntities } from "../facts/parser.mjs";

// Error class names ("Write-Error", "TypeError", "System.Exception") name the
// emitting API, not the subject the user needs knowledge about. When a tool
// failure contains both, focus on the concrete subject (COM15, a path, a
// device) so grounding can match knowledge about that subject. Fall back to the
// raw list when the error text names nothing else.
const ERROR_MARKER_ENTITY = /(?:^|[-_.])(?:error|exception|warning|fatal|failed|failure)$|^(?:[A-Z][A-Za-z0-9]*(?:Error|Exception|Warning)|[A-Za-z0-9]+(?:Error|Exception))$/i;

// Words that describe the failure envelope or the tool, not the subject. They
// must not become the focus of a recovery need (desktop shadow audit found
// "code" from "run_code" and "TypeError" as generic focuses).
const GENERIC_SUBJECT = /^(?:code|run|runs|tool|tools|command|commands|script|scripts|eval|evaluate|function|functions|undefined|null|true|false|sandbox|access|denied|permission|timeout|timedout|failed|failure|error|exception|warning|fatal)$/i;

export function isErrorMarkerEntity(entity) {
  return ERROR_MARKER_ENTITY.test(String(entity ?? "").trim());
}

export function isGenericSubject(entity) {
  return GENERIC_SUBJECT.test(String(entity ?? "").trim());
}

export function pickErrorFocusEntities(text, { limit = 8 } = {}) {
  const extracted = extractEntities(text ?? []);
  const subjects = extracted.filter((e) => !isErrorMarkerEntity(e) && !isGenericSubject(e));
  return (subjects.length ? subjects : extracted).slice(0, limit);
}
