import { normalizeConfig } from "../core/config/schema.mjs";

let seq = 0;
export function makeConfig(overrides = {}) {
  const dir = `D:/OpenVikingData/_work/test-audit/${process.pid}-${++seq}`;
  const cfg = normalizeConfig({
    mode: "active",
    // Existing integration tests exercise the ON path; production default is OFF.
    runtimeInjection: { enabled: true, defaultEnabled: true },
    scope: { project: "test-project" },
    retrieval: { route: "find" },
    // Legacy tests target scheduling/injection mechanics with terse fixtures.
    // The production default is grounding:true; grounding-specific tests opt in.
    select: { grounding: false },
    audit: { dir },
    shadow: { logPath: dir + "/shadow.jsonl" },
    ...overrides
  });
  if (overrides.select?.grounding === undefined) cfg.select.grounding = false;
  return cfg;
}

export function makeFact(overrides = {}) {
  const statement = overrides.statement ?? "固件 v1.4 需要串口 COM15。";
  return {
    id: overrides.id ?? "F001",
    revision: "r1",
    native: true,
    statement,
    tags: ["已验证"],
    evidenceLevel: "verified",
    evidenceLevels: ["verified"],
    evidenceStatus: "verified",
    conditions: [],
    exceptions: [],
    answersGap: ["version", "parameter"],
    entities: ["v1.4", "COM15"],
    relations: [],
    requires: [],
    sourceUri: "viking://user/admin/memories/topics/test-project/device.md",
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    docRevision: "d1",
    negation: false,
    hedge: false,
    fetchedAt: Date.now(),
    ...overrides
  };
}

export function makeNeed(overrides = {}) {
  return {
    id: overrides.id ?? "need-1",
    kind: "constraint",
    question: "烧录需要什么串口",
    entities: ["COM15"],
    gap: { type: "condition", description: "串口条件", resolved: false },
    blocking: true,
    confidence: 0.8,
    ruleId: "R2",
    status: "open",
    epoch: 0,
    createdAtStep: 1,
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    answerCount: 0,
    ...overrides
  };
}
