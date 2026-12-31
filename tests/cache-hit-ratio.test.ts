import assert from "node:assert/strict";
import test from "node:test";
import { cacheHitRatio } from "../server/db";

test("cache hit ratio uses input + cache read + cache write only", () => {
  assert.equal(cacheHitRatio(100, 300, 100), 0.6);
});

test("cache hit ratio is zero for an empty token denominator", () => {
  assert.equal(cacheHitRatio(0, 0, 0), 0);
});
