import { sha256 } from "../util/hash.mjs";
import { normalizeSpace } from "../util/text.mjs";

const DEP = /(?:依赖|前提)\s*[：:]?\s*(F\d{3}(?:\s*[、,，]\s*F\d{3})*)/;
const VERSION = /(?:版本|要求)\s*[：:]\s*(F\d{3})/;
const EXCEPTION = /(?:例外|除非)\s*[：:]\s*(F\d{3})/;
const SUPPORT = /(?:见|证据)\s*(F\d{3})/;
const SUPERSEDES = /(?:supersedes|取代|替代)\s*(F\d{3})/i;
const CONTRADICTS = /(?:contradicts|矛盾|相反)\s*(F\d{3})/i;

export function parseRelations(statement) {
  const s = String(statement ?? "");
  const requires = [];
  const relations = [];
  const add = (id, kind) => { if (id && !requires.some((r) => r.id === id && r.kind === kind)) requires.push({ id, kind }); };
  for (const m of s.matchAll(new RegExp(DEP, "g"))) for (const id of m[1].split(/[、,，\s]+/)) add(id, "required_condition");
  for (const m of s.matchAll(new RegExp(VERSION, "g"))) add(m[1], "required_version");
  for (const m of s.matchAll(new RegExp(EXCEPTION, "g"))) add(m[1], "required_exception");
  for (const m of s.matchAll(new RegExp(SUPPORT, "g"))) add(m[1], "supporting_evidence");
  for (const m of s.matchAll(new RegExp(SUPERSEDES, "g"))) relations.push({ id: m[1], type: "supersedes" });
  for (const m of s.matchAll(new RegExp(CONTRADICTS, "g"))) relations.push({ id: m[1], type: "contradicts" });
  return { requires, relations };
}

export class FactGraph {
  constructor({ maxNodes = 200, maxEdges = 5000 } = {}) {
    this.facts = new Map();
    this.edges = new Map();
    this.maxNodes = maxNodes;
    this.maxEdges = maxEdges;
    this.nativeIndex = new Map();
  }
  docKey(fact) {
    return fact?.sourceUri ?? fact?.scopeUri ?? "";
  }
  registerNative(fact) {
    if (fact?.nativeId) this.nativeIndex.set(this.docKey(fact) + "|" + fact.nativeId, fact.id);
  }
  resolveRef(fact, ref) {
    if (!/^F\d{3,}$/.test(String(ref ?? ""))) return ref;
    return this.nativeIndex.get(this.docKey(fact) + "|" + ref) ?? ref;
  }
  relink() {
    this.edges.clear();
    for (const fact of this.facts.values()) {
      for (const r of fact.requires ?? []) {
        const ref = r.ref ?? r.id;
        r.id = this.resolveRef(fact, ref);
        this.addEdge(fact.id, r.id, r.kind);
      }
      for (const r of fact.relations ?? []) {
        const ref = r.ref ?? r.id;
        r.id = this.resolveRef(fact, ref);
        this.addEdge(fact.id, r.id, r.type);
      }
    }
  }
  addFact(fact) {
    if (!fact?.id) return false;
    const parsed = parseRelations(fact.statement);
    const before = fact.requires ?? [];
    fact.requires = mergeRequires(before, parsed.requires.map((r) => ({ ...r, ref: r.id })));
    fact.relations = mergeRelations(fact.relations ?? [], parsed.relations.map((r) => ({ ...r, ref: r.id })));
    this.facts.set(fact.id, fact);
    this.registerNative(fact);
    this.relink();
    this.trim();
    return true;
  }
  addFacts(facts) {
    for (const f of facts) this.addFact(f);
    return this;
  }
  addEdge(from, to, type) {
    if (!from || !to) return;
    if (!this.edges.has(from)) this.edges.set(from, []);
    const list = this.edges.get(from);
    if (list.length >= this.maxEdges) return;
    if (!list.some((e) => e.to === to && e.type === type)) list.push({ from, to, type });
  }
  removeFact(id) {
    if (!id || !this.facts.delete(id)) return false;
    this.edges.delete(id);
    for (const [from, list] of [...this.edges]) {
      const kept = list.filter((e) => e.to !== id);
      if (kept.length) this.edges.set(from, kept);
      else this.edges.delete(from);
    }
    for (const [key, value] of [...this.nativeIndex]) if (value === id) this.nativeIndex.delete(key);
    return true;
  }
  get(id) {
    return this.facts.get(id) ?? null;
  }
  requirements(id) {
    const f = this.get(id);
    return f ? (f.requires ?? []).map((r) => ({ id: r.id, kind: r.kind })) : [];
  }
  expand(startId, { depth = 2, maxNodes = 24, maxEdges = 60 } = {}) {
    const start = this.get(startId);
    if (!start) return { facts: [], edges: [], missing: [], truncated: false };
    const seen = new Map([[startId, start]]);
    const edges = [];
    let truncated = false;
    const queue = [{ id: startId, d: 0 }];
    while (queue.length) {
      const { id, d } = queue.shift();
      if (d >= depth) continue;
      this.relink();
      for (const e of this.edges.get(id) ?? []) {
        if (edges.length >= maxEdges) { truncated = true; break; }
        edges.push(e);
        if (seen.has(e.to)) continue;
        const f = this.get(e.to);
        if (!f) continue;
        if (seen.size >= maxNodes) { truncated = true; continue; }
        seen.set(e.to, f);
        queue.push({ id: e.to, d: d + 1 });
      }
    }
    return { facts: [...seen.values()], edges, missing: [], truncated };
  }
  trim() {
    while (this.facts.size > this.maxNodes) {
      const oldest = [...this.facts.values()].sort((a, b) => (a.fetchedAt ?? 0) - (b.fetchedAt ?? 0))[0];
      this.facts.delete(oldest.id);
      this.edges.delete(oldest.id);
    }
  }
  fingerprint() {
    const rows = [...this.facts.values()].map((f) => [f.id, f.revision, (f.requires ?? []).map((r) => r.id).join(",")]).sort();
    return sha256(JSON.stringify(rows));
  }
}

function mergeRequires(a, b) {
  const out = [...a];
  for (const r of b) if (!out.some((x) => x.id === r.id)) out.push(r);
  return out;
}
function mergeRelations(a, b) {
  const out = [...a];
  for (const r of b) if (!out.some((x) => x.id === r.id && x.type === r.type)) out.push(r);
  return out;
}
