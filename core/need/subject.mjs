import { extractEntities } from "../facts/parser.mjs";
import { isIdentifierLike } from "./signals.mjs";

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

// Absolute and relative paths are volatile workspace details. They can locate a
// file but are not a durable knowledge subject; keeping a path segment as the
// focus makes grounding fail on every later task that reuses the workspace.
// Strip whole path tokens before entity extraction, not every slash-bearing
// identifier (URLs and scoped names are not task subjects either).
export function stripVolatilePaths(text) {
  return String(text ?? "")
    .replace(/(?:[A-Za-z]:)?(?:[\\/][^\s"'<>|]+)+/g, " ")
    .replace(/\b[A-Za-z]:\\[^\s]+/g, " ");
}

export function pickErrorFocusEntities(text, { limit = 8 } = {}) {
  const extracted = extractEntities(stripVolatilePaths(text)).filter(isIdentifierLike);
  const subjects = extracted.filter((e) => !isErrorMarkerEntity(e) && !isGenericSubject(e));
  return (subjects.length ? subjects : extracted).slice(0, limit);
}

// A file/path/command-location failure is normally solved with the next tool
// call. A device/protocol failure is a candidate for durable recovery
// knowledge. Keep this classification conservative: unknown stays unknown.
const ROUTINE_LOCATION = /(?:\bENOENT\b|\bEISDIR\b|\bENOTDIR\b|\bENOTEMPTY\b|not found|no such file|does not exist|cannot find|can't find|is not a file|is not a directory|not a regular file|command not found|is not recognized as an internal or external command|unknown option|invalid option|j2-shim|only the public test command is permitted|command not permitted|exit code:?\s*126)/i;
const DEVICE_CONTEXT = /(?:\bCOM\d+\b|\bLPT\d+\b|\/dev\/[A-Za-z0-9._-]+|\bUSB\b|\bserial(?:\s*port)?\b|\bdevice\b|\bport\b)/i;
const ACCESS_FAILURE = /(?:access denied|permission denied|access is denied|access to the path[^.]{0,200}is denied|拒绝访问|无权限|权限不足|occupied|busy|in use|被占用)/i;

export function classifyToolFailureDetail(text) {
  const s = String(text ?? "");
  if (DEVICE_CONTEXT.test(s) && ACCESS_FAILURE.test(s)) {
    return { failureClass: "domain", basis: "device_access", memoryRelevant: true };
  }
  if (ROUTINE_LOCATION.test(s)) return { failureClass: "routine", basis: "location", memoryRelevant: false };
  if (ACCESS_FAILURE.test(s)) return { failureClass: "routine", basis: "access", memoryRelevant: false };
  // Unknown is the default for an ordinary code bug. It is an execution
  // observation, not evidence that long-term memory holds the answer.
  return { failureClass: "unknown", basis: "unclassified", memoryRelevant: false };
}

export function classifyToolFailure(text) {
  return classifyToolFailureDetail(text).failureClass;
}