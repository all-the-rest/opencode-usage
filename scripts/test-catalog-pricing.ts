/**
 * Unit-Tests für die reine Referenzpreis-Logik (src/lib/catalog-pricing.ts).
 * Lauf: `pnpm test:pricing`. Keine DB, kein Netz, keine Schreibzugriffe.
 */
import assert from "node:assert/strict";
import {
  hasPrice,
  priceCandidateIds,
  referenceCost,
  referenceRates,
  type TokenMix,
} from "../src/lib/catalog-pricing";
import type { LookupModel, ProviderMapLike } from "../src/lib/model-lookup";

function model(id: string, cost?: LookupModel["cost"]): LookupModel {
  return { id, name: id, cost };
}

function check(name: string, fn: () => void): void {
  fn();
  console.log(`  PASS ${name}`);
}

const mix: TokenMix = {
  inputTokens: 1_000_000,
  outputTokens: 1_000_000,
  reasoningTokens: 1_000_000,
  cacheReadTokens: 1_000_000,
  cacheWriteTokens: 1_000_000,
};

console.log("[pricing] Referenzpreis-Auflösung");

check("priceCandidateIds: -300k und -free progressiv entfernen", () => {
  assert.deepEqual(priceCandidateIds("hy4-flash-free-300k"), [
    "hy4-flash-free-300k",
    "hy4-flash-free",
    "hy4-flash",
  ]);
  assert.deepEqual(priceCandidateIds("deepseek-v4.1-flash-300k"), [
    "deepseek-v4.1-flash-300k",
    "deepseek-v4.1-flash",
  ]);
  assert.deepEqual(priceCandidateIds("foo:free"), ["foo:free", "foo"]);
  assert.deepEqual(priceCandidateIds("foo"), ["foo"]);
});

check("exakte ID im eigenen Provider hat Vorrang vor ent-freiten Varianten", () => {
  const providers: ProviderMapLike = {
    "opencode-go": {
      models: {
        "m-free": model("m-free", { input: 9, output: 9 }),
        m: model("m", { input: 1, output: 2, reasoning: 3, cache_read: 4, cache_write: 5 }),
      },
    },
  };
  assert.deepEqual(referenceRates(providers, "opencode-go", "m-free"), {
    input: 9,
    output: 9,
    reasoning: 9,
    cacheRead: 0,
    cacheWrite: 9,
  });
  assert.deepEqual(referenceRates(providers, "opencode-go", "m"), {
    input: 1,
    output: 2,
    reasoning: 3,
    cacheRead: 4,
    cacheWrite: 5,
  });
});

check("Null-Preise werden übersprungen, erste bezahlte Variante gewinnt", () => {
  const providers: ProviderMapLike = {
    opencode: {
      models: {
        "hy4-flash-free": model("hy4-flash-free", { input: 0, output: 0, cache_read: 0 }),
      },
    },
    "opencode-go": {
      models: {
        "hy4-flash": model("hy4-flash", { input: 0.07, output: 0.28, cache_read: 0.003 }),
      },
    },
  };
  const rates = referenceRates(providers, "opencode", "hy4-flash-free-300k");
  assert.deepEqual(rates, {
    input: 0.07,
    output: 0.28,
    reasoning: 0.28,
    cacheRead: 0.003,
    cacheWrite: 0.07,
  });
});

check("Fallback-Kette (opencode vor opencode-go) vor dem Katalog-Scan", () => {
  const providers: ProviderMapLike = {
    zzz: { models: { target: model("target", { input: 3, output: 3 }) } },
    aaa: { models: { target: model("target", { input: 4, output: 4 }) } },
    opencode: { models: { target: model("target", { input: 2, output: 2 }) } },
    "opencode-go": {
      models: { target: model("target", { input: 1, output: 1 }) },
    },
  };
  // (b) findet zuerst den opencode-Treffer — noch bevor (c) nach opencode-go
  // oder lexikografisch scannt.
  assert.equal(referenceRates(providers, "custom", "target")?.input, 2);
  // Beide bevorzugten Provider mit 0 gelistet ⇒ (c) wählt alphabetisch.
  // Neue Map, weil der Ratencache an die Objektidentität des Katalogs hängt.
  const freePreferred: ProviderMapLike = {
    zzz: { models: { target: model("target", { input: 3, output: 3 }) } },
    aaa: { models: { target: model("target", { input: 4, output: 4 }) } },
    opencode: { models: { target: model("target", { input: 0, output: 0 }) } },
    "opencode-go": {
      models: { target: model("target", { input: 0, output: 0 }) },
    },
  };
  assert.equal(referenceRates(freePreferred, "custom", "target")?.input, 4);
});

check("kein nicht-Null-Preis ⇒ null (keine erfundenen Kosten)", () => {
  const free: ProviderMapLike = {
    opencode: {
      models: {
        "beam-free": model("beam-free", { input: 0, output: 0, cache_read: 0 }),
        beam: model("beam", { input: 0, output: 0 }),
      },
    },
  };
  assert.equal(referenceRates(free, "opencode", "beam-free"), null);
  assert.equal(referenceRates(free, "opencode", "unknown-model"), null);
  assert.equal(hasPrice({ input: 0, output: 0 }), false);
  assert.equal(hasPrice({ input: 0, output: 0.5 }), true);
});

check("referenceCost: Token-Mix × Raten / 1M", () => {
  const rates = {
    input: 1,
    output: 2,
    reasoning: 3,
    cacheRead: 4,
    cacheWrite: 5,
  };
  assert.equal(referenceCost(rates, mix), 15);
  assert.equal(
    referenceCost(rates, { ...mix, cacheWriteTokens: 2_000_000 }),
    20,
  );
});

console.log("PASS 6/6");
