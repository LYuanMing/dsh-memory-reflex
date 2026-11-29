import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createNeed } from "../core/need/model.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { primaryEntity } from "../core/select/grounding.mjs";

const root = resolve(import.meta.dirname, "..");
const dataset = resolve(root, process.env.EVAL_DATASET_DIR ?? join("eval", "snapshot-v2"));
const lines = (p) => readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const tasks = lines(join(dataset, "tasks.jsonl"));
const facts = lines(join(dataset, "facts.jsonl"));
const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
const scope = manifest.scopeUri;
const positive = tasks.filter((t) => t.expectedDecision === "inject");
const factById = new Map(facts.map((f) => [f.id, f]));
const ovConf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const ovBase = process.env.OPENVIKING_BASE ?? "http://127.0.0.1:1934";
const ovHeaders = { Authorization: "Bearer " + (process.env.OPENVIKING_API_KEY || ovConf.api_key), "Content-Type": "application/json" };
const embedBase = process.env.OLLAMA_BASE ?? "http://127.0.0.1:11434";
const embedModel = process.env.EMBED_MODEL ?? "bge-m3-8k";
const EMBED_BATCH = 32;
const TOPIC_K = 5;
const FACT_K = 64;

function needFor(task) {
  return createNeed({
    id: "n-" + task.id, kind: task.needKind, question: task.question, entities: task.entities ?? [],
    gap: { type: task.gapType, description: task.gapType }, blocking: true, step: 1, scopeUri: scope
  });
}

function variantsFor(task) {
  const need = needFor(task);
  const focus = primaryEntity(need) ?? (task.entities ?? [])[0] ?? "";
  return {
    raw: task.question,
    build: buildQuery(need),
    structured: [focus, task.gapType].filter(Boolean).join(" "),
    entity: focus
  };
}

async function embed(texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(embedBase + "/api/embed", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: embedModel, input: batch })
        });
        if (!response.ok) throw new Error("embedding " + response.status + " " + (await response.text()).slice(0, 200));
        const json = await response.json();
        if (!Array.isArray(json.embeddings) || json.embeddings.length !== batch.length) {
          throw new Error("embedding count mismatch " + (json.embeddings?.length ?? "null"));
        }
        out.push(...json.embeddings);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    if (lastError) throw lastError;
    if ((i + batch.length) % 256 === 0) console.error("embedded", i + batch.length, "/", texts.length);
  }
  return out;
}

function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
function norm(a) { return Math.sqrt(dot(a, a)); }
function cosine(a, b) { return dot(a, b) / Math.max(1e-12, norm(a) * norm(b)); }

function tokenize(text) {
  const s = String(text ?? "").toLowerCase();
  const ascii = s.match(/[a-z0-9_.@/-]{2,}/g) ?? [];
  const cjk = s.replace(/[^\u4e00-\u9fff]/g, "");
  const bigrams = [];
  for (let i = 0; i + 1 < cjk.length; i++) bigrams.push(cjk.slice(i, i + 2));
  return [...ascii, ...bigrams];
}

function bm25Scores(query, docs) {
  const tokenized = docs.map((d) => tokenize(d));
  const avg = tokenized.reduce((n, t) => n + t.length, 0) / Math.max(1, tokenized.length);
  const df = new Map();
  for (const doc of tokenized) for (const term of new Set(doc)) df.set(term, (df.get(term) ?? 0) + 1);
  const q = [...new Set(tokenize(query))];
  const k1 = 1.2, b = 0.75;
  return tokenized.map((doc) => {
    const tf = new Map();
    for (const t of doc) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const term of q) {
      const f = tf.get(term) ?? 0;
      if (!f) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * doc.length / Math.max(1, avg)));
    }
    return score;
  });
}

function rankOf(scores, predicate) {
  const order = scores.map((score, index) => ({ score, index })).sort((a, b) => b.score - a.score);
  const position = order.findIndex((x) => predicate(x.index));
  return position < 0 ? null : position + 1;
}

function summarize(ranks, ks) {
  const present = ranks.filter((r) => r != null);
  const out = {
    n: ranks.length, found: present.length,
    mrr: +(present.reduce((n, r) => n + 1 / r, 0) / Math.max(1, ranks.length)).toFixed(4),
    meanRank: +(ranks.reduce((n, r) => n + (r ?? 999), 0) / Math.max(1, ranks.length)).toFixed(2)
  };
  for (const k of ks) out["recallAt" + k] = +(ranks.filter((r) => r != null && r <= k).length / Math.max(1, ranks.length)).toFixed(4);
  return out;
}

const topicsResponse = await fetch(ovBase + "/api/v1/debug/vector/scroll?limit=100&uri=" + encodeURIComponent(scope), { headers: ovHeaders });
if (!topicsResponse.ok) throw new Error("vector scroll " + topicsResponse.status + " " + (await topicsResponse.text()).slice(0, 200));
const topicRecords = (await topicsResponse.json()).result.records.filter((r) => r.level === 2 && r.vector?.length);
if (!topicRecords.length) throw new Error("no level-2 topic vectors under " + scope);

const observer = await (await fetch(ovBase + "/api/v1/observer/vikingdb?format=json", { headers: ovHeaders })).json();
const models = await (await fetch(ovBase + "/api/v1/observer/models?format=json", { headers: ovHeaders })).json();

const queryRows = positive.map((task) => ({ task, need: needFor(task), variants: variantsFor(task) }));
const queryTexts = [...new Set(queryRows.flatMap((row) => Object.values(row.variants)))];
const queryVectors = await embed(queryTexts);
const queryVector = new Map(queryTexts.map((text, i) => [text, queryVectors[i]]));

const factTexts = facts.map((f) => f.statement ?? "");
const factVectors = await embed(factTexts);
const factIndexById = new Map(facts.map((f, i) => [f.id, i]));

const topics = [];
for (const row of queryRows) {
  const targetUris = [...new Set(row.task.expectedFacts.map((id) => factById.get(id)?.sourceUri).filter(Boolean))];
  const variantRanks = {};
  for (const [name, text] of Object.entries(row.variants)) {
    const vector = queryVector.get(text);
    const scored = topicRecords.map((record) => ({ uri: record.uri, cos: cosine(vector, record.vector) })).sort((a, b) => b.cos - a.cos);
    const positions = targetUris.map((uri) => {
      const index = scored.findIndex((x) => x.uri === uri);
      return index < 0 ? null : { rank: index + 1, cos: scored[index].cos };
    }).filter(Boolean).sort((a, b) => a.rank - b.rank);
    variantRanks[name] = positions[0] ?? null;
  }
  topics.push({
    id: row.task.id, question: row.task.question, gapType: row.task.gapType, entities: row.task.entities ?? [],
    expectedFacts: row.task.expectedFacts, targetUris, variants: row.variants, ranks: variantRanks
  });
}

// Validate that OpenViking's find score/rank is the same dense cosine ranking.
for (const row of queryRows) {
  const query = row.variants.build;
  const response = await fetch(ovBase + "/api/v1/search/find", {
    method: "POST", headers: ovHeaders,
    body: JSON.stringify({ query, target_uri: scope, limit: 50, include_provenance: true })
  });
  if (!response.ok) { row.find = { error: response.status + " " + (await response.text()).slice(0, 200) }; continue; }
  const json = await response.json();
  const memories = json.result?.memories ?? [];
  const targetUris = [...new Set(row.task.expectedFacts.map((id) => factById.get(id)?.sourceUri).filter(Boolean))];
  const l2 = memories.filter((m) => m.level === 2);
  const hit = l2.map((m, index) => ({ m, index })).filter((x) => targetUris.includes(x.m.uri)).sort((a, b) => a.index - b.index)[0];
  const anyHit = memories.map((m, index) => ({ m, index })).filter((x) => targetUris.includes(x.m.uri)).sort((a, b) => a.index - b.index)[0];
  row.find = {
    total: json.result?.total,
    targetRank: anyHit ? anyHit.index + 1 : null,
    targetRankL2: hit ? hit.index + 1 : null,
    targetScore: hit ? hit.m.score : null,
    targetOriginScore: hit ? hit.m.origin_score ?? null : null,
    rerankFieldsPresent: memories.some((m) => m.origin_score !== undefined),
    top: memories.slice(0, 5).map((m) => ({ uri: m.uri, score: m.score, origin_score: m.origin_score ?? null }))
  };
}

const factRows = [];
for (const row of queryRows) {
  const expected = row.task.expectedFacts[0];
  const expectedIndex = factIndexById.get(expected);
  if (expectedIndex === undefined) { factRows.push({ id: row.task.id, error: "expected fact not in snapshot" }); continue; }
  const ranks = {};
  const bm25 = bm25Scores(row.variants.raw, factTexts);
  const bm25Build = bm25Scores(row.variants.build, factTexts);
  const bm25Structured = bm25Scores(row.variants.structured, factTexts);
  for (const [name, text] of Object.entries(row.variants)) {
    const vector = queryVector.get(text);
    ranks[name] = rankOf(facts.map((f, i) => cosine(vector, factVectors[i])), (i) => i === expectedIndex);
  }
  const embOrder = facts.map((f, j) => ({ j, s: cosine(queryVector.get(row.variants.build), factVectors[j]) })).sort((a, b) => b.s - a.s);
  const bm25Order = bm25Build.map((s, j) => ({ j, s })).sort((a, b) => b.s - a.s);
  const embRankOf = new Map(embOrder.map((x, i) => [x.j, i + 1]));
  const bm25RankOf = new Map(bm25Order.map((x, i) => [x.j, i + 1]));
  const hybridRows = facts.map((f, i) => ({ i, s: 1 / (60 + embRankOf.get(i)) + 1 / (60 + bm25RankOf.get(i)) })).sort((a, b) => b.s - a.s);
  const hybridRank = hybridRows.findIndex((x) => x.i === expectedIndex) + 1;
  factRows.push({
    id: row.task.id, expected, expectedIndex, question: row.task.question, gapType: row.task.gapType,
    variants: row.variants, ranks,
    bm25: { raw: rankOf(bm25, (i) => i === expectedIndex), build: rankOf(bm25Build, (i) => i === expectedIndex), structured: rankOf(bm25Structured, (i) => i === expectedIndex) },
    hybrid: { build: hybridRank || null }
  });
}

const topicSummary = {};
const factSummary = {};
for (const name of ["raw", "build", "structured", "entity"]) {
  topicSummary[name] = summarize(topics.map((t) => t.ranks[name]?.rank ?? null), [1, TOPIC_K]);
  factSummary[name] = summarize(factRows.map((t) => t.ranks?.[name] ?? null), [5, FACT_K]);
}
const bm25Summary = summarize(factRows.map((t) => t.bm25?.build ?? null), [5, FACT_K]);
const hybridSummary = summarize(factRows.map((t) => t.hybrid?.build ?? null), [5, FACT_K]);

const l2Uris = new Set(topicRecords.map((r) => r.uri));
const selectionMissIds = positive.filter((t) => {
  const layer = JSON.parse(readFileSync(join(root, "eval", "results", "recall-layers.json"), "utf8"));
  const row = layer.rows.find((r) => r.id === t.id);
  return row && row.expectedRanked && !row.expectedSelectedRank;
}).map((t) => t.id);

const output = {
  schemaVersion: 1,
  kind: "retrieval-attribution-diagnosis",
  generatedAt: new Date().toISOString(),
  dataset: "eval/snapshot-v2",
  scope,
  corpus: {
    topicDocuments: topicRecords.length,
    facts: facts.length,
    topicUris: topicRecords.map((r) => r.uri),
    vectorCount: observer?.result?.status?.vector_count ?? null
  },
  embedding: { model: embedModel, dimension: queryVectors[0]?.length ?? null, endpoint: embedBase, provider: "ollama-openai-compatible" },
  openviking: {
    base: ovBase,
    collection: observer?.result?.status?.collection ?? null,
    distanceMetric: observer?.result?.status?.distance_metric ?? null,
    scoreScale: observer?.result?.status?.pure_dense_score_scale ?? null,
    rerankModels: models?.result?.status?.rerank ?? null,
    rerankUsed: (await (await fetch(ovBase + "/api/v1/observer/retrieval?format=json", { headers: ovHeaders })).json())?.result?.status?.rerank_used ?? null,
    formulaEvidence: "hierarchical_retriever.py keeps _score; _context_to_dict emits origin_score only when rerank/time-decay supplies it; no composite re-weighting"
  },
  variants: {
    raw: "the evaluation question verbatim",
    build: "production buildQuery(need): question + entity + gap + decision frame slots",
    structured: "focus entity + gap type only",
    entity: "focus entity only"
  },
  topics: { summary: topicSummary, rows: topics },
  facts: {
    summary: factSummary,
    bm25: bm25Summary,
    hybridRRF: hybridSummary,
    rows: factRows
  },
  validation: {
    findVsDenseRanking: queryRows.map((row) => ({
      id: row.task.id,
      buildTopicRank: topics.find((t) => t.id === row.task.id)?.ranks?.build?.rank ?? null,
      findTargetRank: row.find?.targetRankL2 ?? null,
      findTargetScore: row.find?.targetScore ?? null,
      findOriginScore: row.find?.targetOriginScore ?? null,
      rerankFieldsPresent: row.find?.rerankFieldsPresent ?? null
    })),
    allRanksAgree: queryRows.every((row) => {
      const topic = topics.find((t) => t.id === row.task.id);
      return row.find?.targetRank == null || topic?.ranks?.build?.rank === row.find.targetRank;
    })
  },
  selectionMissIds,
  topicMisses: topics.filter((t) => (t.ranks.build?.rank ?? 99) > TOPIC_K).map((t) => ({
    id: t.id, gapType: t.gapType, target: t.targetUris, targetRank: t.ranks.build?.rank ?? null,
    rankByVariant: Object.fromEntries(Object.entries(t.ranks).map(([k, v]) => [k, v?.rank ?? null]))
  }))
};

writeFileSync(join(root, "eval", "results", "retrieval-attribution.json"), JSON.stringify(output, null, 2));
console.log(JSON.stringify({
  topics: topicSummary, facts: factSummary, bm25: bm25Summary, hybrid: hybridSummary,
  topicMisses: output.topicMisses.length, selectionMisses: selectionMissIds.length,
  allRanksAgree: output.validation.allRanksAgree,
  corpus: output.corpus.topicDocuments, factCount: output.corpus.facts
}, null, 2));
