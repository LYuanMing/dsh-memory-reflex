import test from "node:test";
import assert from "node:assert/strict";
import { corpusFingerprint } from "../../eval/lib/corpus-digest.mjs";

const fact = (uri, revision) => ({ sourceUri: uri, revision });

test("corpus digest ignores candidate order and duplicate topics", () => {
  const a = corpusFingerprint([{ review: { candidatePool: [fact("viking://t/a.md", "r1"), fact("viking://t/b.md", "r2")] } }]);
  const b = corpusFingerprint([{ _pool: [fact("viking://t/b.md", "r2"), fact("viking://t/a.md", "r1"), fact("viking://t/a.md", "r1")] }]);
  assert.equal(a.digest, b.digest);
  assert.equal(a.topicCount, 2);
  assert.deepEqual(a.topics.map((t) => t.uri), ["viking://t/a.md", "viking://t/b.md"]);
});

test("a revision change changes the digest", () => {
  const a = corpusFingerprint([{ _pool: [fact("viking://t/a.md", "r1")] }]);
  const b = corpusFingerprint([{ _pool: [fact("viking://t/a.md", "r2")] }]);
  assert.notEqual(a.digest, b.digest);
});

test("facts without a source URI are not topics", () => {
  const a = corpusFingerprint([{ _pool: [fact(null, "r1"), fact("viking://t/a.md", "r1")] }]);
  assert.equal(a.topicCount, 1);
});
