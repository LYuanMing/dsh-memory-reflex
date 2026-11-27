import { createHash } from "node:crypto";

export function sha1(input) {
  return createHash("sha1").update(String(input), "utf8").digest("hex");
}
export function sha256(input) {
  return createHash("sha256").update(String(input), "utf8").digest("hex");
}
export function shortHash(input, len = 12) {
  return sha1(input).slice(0, len);
}
export function normalizeStatement(input) {
  return String(input ?? "")
    .normalize("NFKC")
    .replace(/[\s\u3000]+/g, " ")
    .replace(/[，。；：！？、,.;:!?]+/g, "")
    .trim()
    .toLowerCase();
}
