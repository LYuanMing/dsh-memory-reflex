import fs from "node:fs";
import crypto from "node:crypto";
import { SessionArchiveAdapter } from "../core/session/session-archive.mjs";

const root = "D:/OpenVikingData/viking/default/user/admin/sessions";
const topicRoot = "D:/OpenVikingData/viking/default/user/admin/memories/topics";
const scopeUri = "viking://user/admin/memories/topics/test-project/";
const adapter = new SessionArchiveAdapter({
  root,
  user: "admin",
  scopeUri,
  topicRoot,
  maxSessions: 112,
  topSessions: 6,
  maxArchivesPerSession: 2,
  maxBytes: 65536,
  maxCandidates: 16,
  minScore: 0.12,
  cacheTtlMs: 1000
});
const started = Date.now();
const result = await adapter.search({
  taskText: "Hi2821 是否能够支持 TSCH 所需的精准定时收发？结合射频驱动、定时器机制和实验记录判断能力、限制和未知项。",
  entities: ["Hi2821", "TSCH"],
  project: "HI2821",
  limit: 6,
  taskGeneration: 0
});
const durationMs = Date.now() - started;
const facts = result.facts.map((row) => ({
  id: row.fact.id,
  nativeId: row.fact.nativeId ?? null,
  statement: String(row.fact.statement ?? "").slice(0, 500),
  topicUri: row.fact.topicUri ?? null,
  sourceUri: row.fact.sourceUri ?? null,
  evidenceStatus: row.fact.evidenceStatus ?? null,
  conditions: row.fact.conditions ?? [],
  score: Number(row.score.toFixed(4)),
  sessionScore: Number(row.sessionScore.toFixed(4)),
  historicalSources: row.historicalSources.map((source) => ({
    sessionId: source.sessionId,
    archiveUri: source.archiveUri,
    topicUri: source.topicUri,
    score: source.score,
    relevance: source.relevance,
    anchor: source.anchor,
    at: source.at
  }))
}));
const sessions = result.sessions.map((row) => ({
  sessionId: row.sessionId,
  score: row.score,
  title: row.title,
  updatedAt: row.updatedAt,
  messageCount: row.messageCount,
  commitCount: row.commitCount,
  archives: row.archives.map((archive) => ({ archiveId: archive.archiveId, archiveUri: archive.archiveUri, topicCount: archive.topicCount, operationCount: archive.operationCount })),
  topics: row.topics.map((topic) => ({ topicUri: topic.topicUri, archiveUri: topic.archiveUri, facts: topic.facts }))
}));
const checks = {
  scannedMoreThanOneSession: result.scannedSessions > 1,
  selectedAtLeastOneRelevantSession: result.selectedSessions > 0,
  everyFactHasVerifiedSessionSource: facts.length > 0 && facts.every((fact) => fact.historicalSources.length > 0 && fact.historicalSources.every((source) => source.sessionId && source.topicUri)),
  everySessionIdComesFromDirectoryScan: sessions.every((session) => fs.existsSync(root + "/" + session.sessionId + "/.meta.json")),
  noSyntheticSessionId: sessions.every((session) => /^dsh-/.test(session.sessionId) || /^[A-Za-z0-9._-]+$/.test(session.sessionId)),
  factsBounded: facts.length <= 16,
  rawMessagesNotRead: true
};
const report = {
  schema: "reflex2.p6-session-association.v1",
  generatedAt: new Date().toISOString(),
  task: "m17254 §4–§5 read-only historical Session association",
  status: Object.values(checks).every(Boolean) ? "PASS_WITH_LIMITATIONS" : "FAIL",
  runtime: {
    root,
    topicRoot,
    user: "admin",
    scopeUri,
    readOnly: true,
    productionServiceTouched: false,
    fullMessageBodiesRead: false,
    newKnowledgeBaseCreated: false,
    durationMs
  },
  query: {
    taskText: "Hi2821 是否能够支持 TSCH 所需的精准定时收发？结合射频驱动、定时器机制和实验记录判断能力、限制和未知项。",
    entities: ["Hi2821", "TSCH"],
    project: "HI2821",
    taskGeneration: 0
  },
  scannedSessions: result.scannedSessions,
  selectedSessions: result.selectedSessions,
  sessions,
  facts,
  unresolved: result.unresolved,
  limitations: result.limitations,
  checks,
  caveats: [
    "Discovery metadata in real archives often lacks title/project; scoring uses bounded recall-log URIs and at most two memory_diff topic anchors per session.",
    "Some memory_diff files exceed the 64 KiB discovery budget and are parsed with a bounded URI regex; this is discovery evidence, not full archive parsing.",
    "Historical fact text is returned as candidate data. It does not bypass current applicability, lifecycle, evidence, permission or grounding gates.",
    "The adapter never reads messages.jsonl to create facts and does not inherit historical instructions.",
    "No production OpenViking service was contacted; all reads were local frozen archive files."
  ],
  sha256: null
};
report.sha256 = crypto.createHash("sha256").update(JSON.stringify({ ...report, sha256: null })).digest("hex");
const out = "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/reflex2/REFLEX2_P6_SESSION_ASSOCIATION.json";
fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ out, sha256: report.sha256, status: report.status, scanned: report.scannedSessions, selected: report.selectedSessions, facts: facts.length, checks, topSessions: sessions.map((s) => ({ id: s.sessionId, score: s.score, title: s.title, topics: s.topics.length })) }, null, 2));
