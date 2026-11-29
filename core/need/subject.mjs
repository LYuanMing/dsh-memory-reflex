import { extractEntities } from "../facts/parser.mjs";

// Error class names ("Write-Error", "System.Exception") name the emitting API,
// not the subject the user needs knowledge about. When a tool failure contains
// both, focus on the concrete subject (COM15, a path, a device) so grounding can
// match knowledge about that subject. Fall back to the raw list when the error
// text names nothing else.
const ERROR_MARKER_ENTITY = /^(?:[a-z0-9]+[-_.])?(?:error|exception|warning|fatal|failed|failure)$/i;

export function isErrorMarkerEntity(entity) {
  return ERROR_MARKER_ENTITY.test(String(entity ?? "").trim());
}

export function pickErrorFocusEntities(text, { limit = 8 } = {}) {
  const extracted = extractEntities(text ?? []);
  const subjects = extracted.filter((e) => !isErrorMarkerEntity(e));
  return (subjects.length ? subjects : extracted).slice(0, limit);
}
