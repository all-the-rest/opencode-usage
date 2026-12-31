import assert from "node:assert/strict";
import test from "node:test";
import {
  familyKey,
  heuristicFamily,
  resolveFamilyValue,
  resolveModelMeta,
} from "../server/metadata";

test("Step Free resolves to the model family, not the free-access label", () => {
  assert.equal(familyKey("opencode", "step-5-preview-free"), "step");
  assert.equal(
    resolveModelMeta("opencode", "step-5-preview-free").family,
    "step",
  );
});

test("catalog-provided free family falls back to the model ID family", () => {
  assert.equal(resolveFamilyValue("free", "step-3.7-flash-free"), "step-flash");
  assert.equal(resolveFamilyValue("FREE", "step-3.7-flash-free"), "step-flash");
  assert.equal(resolveFamilyValue("free", "free"), null);
});

test("catalog family free qualifiers normalize to the base family", () => {
  assert.equal(resolveFamilyValue("step-free", "step-5-preview-free"), "step");
  assert.equal(resolveFamilyValue(" Step Free ", "step-5-preview-free"), "Step");
  assert.equal(resolveFamilyValue("STEP_FREE", "step-5-preview-free"), "STEP");
});

test("valid catalog families and heuristic families remain unchanged", () => {
  assert.equal(resolveFamilyValue("step", "step-3.7-flash-free"), "step");
  assert.equal(
    resolveFamilyValue("deepseek-flash", "deepseek-flash"),
    "deepseek-flash",
  );
  assert.equal(familyKey("unknown-provider", "muse-free"), "muse");
  assert.equal(resolveFamilyValue(null, "claude-sonnet-4-6"), "claude-sonnet");
  assert.equal(heuristicFamily("glm-4.7-free"), "glm");
});
