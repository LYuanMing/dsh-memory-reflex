import { normalizeUri, isWithinScope } from "./scope.mjs";

const PROJECT_RE = /^viking:\/\/user\/([^/]+)\/memories\/topics\/([^/]+)\/$/;
const BASIS_WORDS = ["项目", "仓库", "跨项目", "跨仓库", "历史", "上次", "之前", "对比", "比较", "另一个", "其他项目", "相关项目", "repo", "repository", "project"];

export function scopeParts(scopeUri) {
  const m = String(scopeUri ?? "").match(PROJECT_RE);
  return m ? { space: m[1], project: m[2] } : null;
}

export function scopeRoot(scopeUri) {
  const parts = scopeParts(scopeUri);
  return parts ? `viking://user/${parts.space}/memories/topics/` : "";
}

export function configuredScopes(config) {
  const base = { project: config.scope.project, scopeUri: config.scope.scopeUri, source: "session" };
  const out = [base];
  for (const entry of config.scope.projects ?? []) {
    const project = typeof entry === "string" ? entry : entry?.project;
    if (!project || project === base.project) continue;
    const scopeUri = (typeof entry === "object" && entry?.scopeUri) || `viking://user/${config.scope.space}/memories/topics/${project}/`;
    if (!scopeParts(scopeUri) || scopeParts(scopeUri).project !== project) continue;
    out.push({ project, scopeUri, source: "allowlist" });
  }
  return out;
}

function containsProject(text, project) {
  if (!text || !project) return -1;
  const lower = String(text).toLowerCase();
  const p = String(project).toLowerCase();
  const at = lower.indexOf(p);
  if (at < 0) return -1;
  if (/^[a-z0-9_-]+$/.test(p)) {
    const before = at === 0 ? "" : lower[at - 1];
    const after = at + p.length >= lower.length ? "" : lower[at + p.length];
    if (/[a-z0-9_-]/.test(before) || /[a-z0-9_-]/.test(after)) return -1;
  }
  return at;
}

export function hasTaskBasis(text, at = -1) {
  if (!text) return false;
  const lower = String(text).toLowerCase();
  const window = at >= 0 ? lower.slice(Math.max(0, at - 60), Math.min(lower.length, at + 80)) : lower;
  return BASIS_WORDS.some((word) => window.includes(word.toLowerCase()));
}

/**
 * Resolve the scopes one need may read. Default is always the session scope.
 * Cross-project scopes require (a) multi-project mode, (b) allowCrossProject,
 * (c) a configured project name that appears in the task text near a task-basis
 * word, and (d) an explicit cap. Unknown projects never expand to the corpus.
 */
export function resolveEffectiveScopes({ config, need = null, frame = null, currentTaskOnly = false }) {
  const base = { project: config.scope.project, scopeUri: config.scope.scopeUri, source: "session", basis: "default" };
  const denied = [];
  if (config.scope.mode !== "multi-project" || !config.scope.allowCrossProject) {
    return { scopes: [base], denied, multiProject: false };
  }
  // Pre-step revalidation asks whether the *current* task still justifies a
  // cross-project read. An open need's original question is historical task
  // text; if it is included, a permission granted two turns ago can never be
  // revoked just because the user moved on.
  const texts = (currentTaskOnly
    ? [frame?.objective, frame?.pendingDecision]
    : [need?.question, need?.structure?.goal, frame?.objective, frame?.pendingDecision]
  ).filter(Boolean).map(String);
  const explicit = need?.scopeProject ?? need?.structure?.scopeProject ?? null;
  const out = [base];
  const cap = Math.max(1, Number(config.scope.maxCrossProjectScopes ?? 2));
  for (const candidate of configuredScopes(config).slice(1)) {
    if (out.length >= cap + 1) break;
    const at = texts.map((t) => containsProject(t, candidate.project)).find((i) => i >= 0) ?? -1;
    const mentioned = explicit ? explicit === candidate.project : at >= 0;
    if (!mentioned) continue;
    const basis = explicit ? "explicit" : hasTaskBasis(texts.join(" "), at) ? "task-basis" : "";
    if (config.scope.crossProjectBasisRequired !== false && !basis) {
      denied.push({ project: candidate.project, reason: "task_basis_required" });
      continue;
    }
    out.push({ project: candidate.project, scopeUri: candidate.scopeUri, source: "cross-project", basis: basis || "explicit" });
  }
  if (explicit && !out.some((s) => s.project === explicit)) {
    denied.push({ project: explicit, reason: "not_allowlisted" });
  }
  return { scopes: out, denied, multiProject: true };
}

export function scopeAllowed(uri, scopes) {
  const u = normalizeUri(uri);
  return (scopes ?? []).some((s) => isWithinScope(u, s.scopeUri));
}
