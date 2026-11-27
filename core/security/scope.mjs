import { ScopeViolation } from "../errors.mjs";

export function normalizeUri(uri) {
  const s = String(uri ?? "").trim();
  if (!s) return "";
  if (s.includes("\\") || s.includes("\u0000")) return "";
  if (/(^|\/)\.\.(\/|$)/.test(s)) return "";
  return s.replace(/\/{2,}/g, "/").replace(/^viking:\//, "viking://");
}

export function isWithinScope(uri, scopeUri) {
  if (!uri || !scopeUri) return false;
  const u = normalizeUri(uri);
  const s = normalizeUri(scopeUri);
  if (!u || !s) return false;
  if (!s.endsWith("/")) return false;
  return u === s.slice(0, -1) || u.startsWith(s);
}

export function assertWithinScope(uri, scopeUri) {
  if (!isWithinScope(uri, scopeUri)) throw new ScopeViolation(uri, scopeUri);
  return true;
}

export function scopeFromParts({ space = "admin", project }) {
  if (!project || /[\/\\]|^\.\.?$/.test(project)) throw new ScopeViolation(project, null);
  return `viking://user/${space}/memories/topics/${project}/`;
}

export function diskPathForScope(dataDir, scopeUri) {
  const m = String(scopeUri).match(/^viking:\/\/user\/([^/]+)\/memories\/topics\/([^/]+)\/$/);
  if (!m) throw new ScopeViolation(scopeUri, null);
  return `${dataDir.replace(/[\\/]+$/, "")}/viking/default/user/${m[1]}/memories/topics/${m[2]}/`;
}
