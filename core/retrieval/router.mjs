import { RetrievalError } from "../errors.mjs";
import { isWithinScope } from "../security/scope.mjs";
import { scopeParts } from "../security/scope-policy.mjs";
import { parseTopicList, parseTopicsDocument } from "../facts/parser.mjs";
import { OpenVikingClient } from "./client.mjs";
import { sha1 } from "../util/hash.mjs";

const textOf = (p) => OpenVikingClient.textOf(p);

export class RetrievalRouter {
  constructor({ config, client, logger = null, budget = null }) {
    this.config = config;
    this.client = client;
    this.logger = logger;
    this.budget = budget;
    this.scopeViolations = 0;
  }
  get scopeUri() {
    return this.config.scope.scopeUri;
  }
  withScope(scopeUri) {
    const parts = scopeParts(scopeUri);
    if (!parts) throw new RetrievalError("invalid scope uri");
    return new RetrievalRouter({
      config: { ...this.config, scope: { ...this.config.scope, scopeUri, project: parts.project } },
      client: this.client,
      logger: this.logger,
      budget: this.budget
    });
  }
  validate(uri) {
    if (!uri || !isWithinScope(uri, this.scopeUri)) {
      this.scopeViolations++;
      this.logger?.("scope_violation", { uri, scopeUri: this.scopeUri });
      return false;
    }
    return true;
  }
  topicItemsFromList(payload, { sessionId, needId } = {}) {
    const items = parseTopicList(payload);
    return items.filter((it) => this.validate(it.uri));
  }
  async discoverByList({ query = "", sessionId, needId, timeoutMs, signal } = {}) {
    // U1: /content/list is 404 on OpenViking 0.5.3 and a target_uri list returns
    // no topics, so directory enumeration is a find with context_type=memory.
    // A non-empty query is still required by the server when no filter is given.
    if (query) {
      const found = await this.client.find(query, { targetUri: this.scopeUri, limit: this.config.retrieval.maxTopics, readContent: true, timeoutMs, signal });
      return this.topicItemsFromList(found).map((it) => ({ ...it, via: "find_query" }));
    }
    const enumerated = await this.client.find("", {
      targetUri: this.scopeUri,
      limit: this.config.retrieval.maxTopics,
      contextType: "memory",
      readContent: true,
      timeoutMs,
      signal
    });
    return this.topicItemsFromList(enumerated).map((it) => ({ ...it, via: "find_context_type" }));
  }
  async discoverByFind({ query, sessionId, needId, timeoutMs, signal } = {}) {
    const payload = await this.client.find(query, { targetUri: this.scopeUri, limit: this.config.retrieval.maxTopics, readContent: true, timeoutMs, signal });
    return this.topicItemsFromList(payload).map((it) => ({ ...it, via: "find" }));
  }
  topicDocument(item, text) {
    if (!this.config.isolation.validateEveryRead) return null;
    if (!this.validate(item.uri)) throw new RetrievalError("refusing to read outside scope");
    const docRevision = item.docRevision ?? sha1(text);
    const parsed = parseTopicsDocument(text, {
      uri: item.uri,
      docRevision: String(docRevision),
      scopeUri: this.scopeUri
    });
    return { item, text, parsed, docRevision: String(docRevision) };
  }
  async readTopic(item, { timeoutMs, signal } = {}) {
    if (!this.config.isolation.validateEveryRead) return null;
    if (!this.validate(item.uri)) throw new RetrievalError("refusing to read outside scope");
    const payload = await this.client.read(item.uri, { timeoutMs, signal });
    const text = textOf(payload);
    const docRevision = payload?.docRevision ?? payload?.data?.docRevision ?? payload?.revision ?? payload?.data?.revision ?? sha1(text);
    return this.topicDocument({ ...item, docRevision }, text);
  }
  async searchGlobal({ query, sessionId, needId, timeoutMs, signal } = {}) {
    if (!this.config.retrieval.allowGlobalOverfetch) throw new RetrievalError("global overfetch is not allowed");
    const payload = await this.client.search({
      query,
      max_tokens: this.config.retrieval.maxTransportTokens,
      detail: "abstract"
    }, { timeoutMs, signal });
    return parseTopicList(payload).filter((it) => this.validate(it.uri));
  }
  /**
   * Returns {route, items, documents, degraded, errors}. Never silently degrades
   * to global: route C requires explicit allowGlobalOverfetch.
   */
  async recall({ query, sessionId, needId, sync = false, timeoutMs, signal } = {}) {
    const route = this.config.retrieval.route;
    if (route === "abstain") return { route: "D", items: [], documents: [], errors: [] };
    const errors = [];
    const docs = [];
    const t = timeoutMs ?? (sync ? this.config.budgets.syncBudgetMs : this.config.openviking.timeoutMs);
    const discover = async (kind) => {
      const items = kind === "list"
        ? await this.discoverByList({ query, sessionId, needId, timeoutMs: t, signal })
        : await this.discoverByFind({ query, sessionId, needId, timeoutMs: t, signal });
      return items;
    };
    let items = [];
    let used = route;
    try {
      if (route === "global") {
        items = await this.searchGlobal({ query, sessionId, needId, timeoutMs: t, signal });
        used = "C";
      } else if (route === "find") {
        items = await discover("find");
        used = "B";
      } else if (route === "list") {
        items = await discover("list");
        used = "A";
      } else {
        try {
          items = await discover("list");
          used = items.length ? "A" : "A→B";
          if (!items.length) items = await discover("find");
        } catch (error) {
          errors.push({ step: "list", error: String(error?.message ?? error) });
          items = await discover("find");
          used = "B";
        }
      }
    } catch (error) {
      errors.push({ step: "discover", error: String(error?.message ?? error) });
      return { route: used, items: [], documents: [], errors };
    }
    const selected = items.slice(0, this.config.retrieval.maxTopics);
    const sorted = selected.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    for (const item of sorted) {
      try {
        // find(read_content) returns the body in the same HTTP call; use it
        // before spending a separate read call against the per-need budget.
        if (item.content) {
          const inline = this.topicDocument(item, String(item.content));
          if (inline) docs.push(inline);
          continue;
        }
        if (this.budget && sessionId && needId) this.budget.reserveHttp(sessionId, needId);
        const doc = await this.readTopic(item, { timeoutMs: t, signal });
        if (doc) docs.push(doc);
      } catch (error) {
        errors.push({ step: "read", uri: item.uri, error: String(error?.message ?? error) });
      }
    }
    return { route: used, items: sorted, documents: docs, errors, degraded: docs.length === 0 };
  }
}
