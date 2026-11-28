import test from "node:test";
import assert from "node:assert/strict";
import { scoreGroup } from "../../core/select/value.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

const config = makeConfig();
const need = makeNeed({ blocking: true });
const facts = [makeFact({ statement: "COM15 的波特率上限是 115200。", answersGap: ["parameter"] })];

test("decision utility changes the injected group value without changing rent", () => {
  const high = scoreGroup({ need, facts, gapCoverage: 0.9, config, decisionUtility: 1 });
  const low = scoreGroup({ need, facts, gapCoverage: 0.9, config, decisionUtility: 0.2 });
  assert.ok(high.v > low.v);
  assert.equal(high.rent, low.rent);
  assert.ok(high.components.decisionFactor > low.components.decisionFactor);
});

test("no decision frame keeps the legacy value", () => {
  const withFrame = scoreGroup({ need, facts, gapCoverage: 0.9, config, decisionUtility: 1 });
  const legacy = scoreGroup({ need, facts, gapCoverage: 0.9, config });
  assert.equal(withFrame.components.decisionFactor, 1);
  assert.equal(withFrame.v, legacy.v);
});
