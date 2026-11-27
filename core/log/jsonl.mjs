import { appendFileSync, mkdirSync, statSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { Redactor } from "./redact.mjs";

const MAX_BYTES = 8 * 1024 * 1024;

export class JsonlLogger {
  constructor(filePath, { redactor = new Redactor(), maxBytes = MAX_BYTES, rotate = true } = {}) {
    this.path = filePath;
    this.redactor = redactor;
    this.maxBytes = maxBytes;
    this.rotate = rotate;
    this.failures = 0;
    mkdirSync(dirname(filePath), { recursive: true });
  }
  write(kind, fields = {}) {
    const record = { ts: new Date().toISOString(), kind, ...this.redactor.object(fields) };
    try {
      if (this.rotate) this.rotateIfNeeded();
      appendFileSync(this.path, JSON.stringify(record) + "\n");
      return true;
    } catch {
      this.failures++;
      return false;
    }
  }
  rotateIfNeeded() {
    try {
      const size = statSync(this.path).size;
      if (size < this.maxBytes) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      renameSync(this.path, join(dirname(this.path), `${this.path.split(/[\\/]/).pop()}.${stamp}`));
    } catch { /* missing file is normal */ }
  }
}
