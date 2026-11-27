export class ReflexError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = "ReflexError";
    this.code = code;
    this.details = details ?? null;
  }
}
export class ConfigError extends ReflexError {
  constructor(message, details) { super("config_invalid", message, details); this.name = "ConfigError"; }
}
export class BudgetExceeded extends ReflexError {
  constructor(kind, requested, available, details) {
    super("budget_exceeded", `budget exceeded for ${kind}: requested ${requested}, available ${available}`, details);
    this.name = "BudgetExceeded";
    this.kind = kind; this.requested = requested; this.available = available;
  }
}
export class ScopeViolation extends ReflexError {
  constructor(uri, scopeUri) { super("scope_violation", `uri outside scope: ${uri}`, { uri, scopeUri }); this.name = "ScopeViolation"; }
}
export class RetrievalError extends ReflexError {
  constructor(message, details) { super("retrieval_failed", message, details); this.name = "RetrievalError"; }
}
