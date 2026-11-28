/**
 * Referenzpreis-Kosten (Listenpreis-Schätzung) für Modelle, die im Katalog
 * selbst mit 0 USD gelistet sind oder unbekannt sind (Free-Varianten).
 *
 * WICHTIG: Das ist NIE ein abgerechneter Wert. Die echten Kosten aus der
 * Quell-DB bleiben unangetastet; dieses Modul berechnet ausschließlich eine
 * Schätzung aus Token-Mix × Katalog-Listenpreis und liefert `null`/`0`, wenn
 * kein Preis gefunden wird (es werden keine Kosten erfunden).
 *
 * Pur und ohne React-/Server-Imports — daher direkt unit-testbar. Die
 * Auflösung nutzt denselben Katalog und dieselbe Fallback-Kette wie
 * `src/lib/model-lookup.ts`, damit Server und UI dieselbe Sicht haben.
 */
import {
  buildModelLookup,
  type LookupCost,
  type ModelLookup,
  type ProviderMapLike,
} from "./model-lookup";

export interface PriceRates {
  /** USD pro 1M Input-Tokens. */
  input: number;
  /** USD pro 1M Output-Tokens. */
  output: number;
  /** USD pro 1M Reasoning-Tokens (Fallback: Output-Satz). */
  reasoning: number;
  /** USD pro 1M Cache-Read-Tokens. */
  cacheRead: number;
  /** USD pro 1M Cache-Write-Tokens (Fallback: Input-Satz). */
  cacheWrite: number;
}

export interface TokenMix {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/**
 * Kandidaten-IDs für die Preissuche: Original zuerst, dann progressive
 * Ent-Freinung. Beispiele:
 *   hy4-flash-free-300k      → hy4-flash-free → hy4-flash
 *   deepseek-v4.1-flash-300k → deepseek-v4.1-flash
 *   foo:free                 → foo
 */
export function priceCandidateIds(modelId: string): string[] {
  const ids = [modelId];
  let current = modelId;
  for (;;) {
    let next = current.replace(/-300k$/i, "");
    if (next === current) next = current.replace(/(?:-free|:free|_free)$/i, "");
    if (next === current) break;
    ids.push(next);
    current = next;
  }
  return ids;
}

/** True, wenn mindestens ein Katalog-Preis ungleich 0 (und endlich) ist. */
export function hasPrice(cost: LookupCost | null | undefined): boolean {
  if (!cost) return false;
  return (
    [cost.input, cost.output, cost.reasoning, cost.cache_read, cost.cache_write]
      .filter((v): v is number => typeof v === "number")
      .some((v) => Number.isFinite(v) && v !== 0)
  );
}

function ratesFromCost(cost: LookupCost): PriceRates {
  const input = cost.input ?? 0;
  const output = cost.output ?? 0;
  return {
    input,
    output,
    reasoning: cost.reasoning ?? output,
    cacheRead: cost.cache_read ?? 0,
    cacheWrite: cost.cache_write ?? input,
  };
}

// Der Katalog wird im Server gelegentlich ausgetauscht (neues Objekt). Die
// Caches sind daher an die Objektidentität der Provider-Map gebunden und
// veralten zusammen mit ihr. `buildModelLookup` läuft dadurch einmal pro
// Katalog statt einmal pro Preisabfrage.
const lookupCache = new WeakMap<ProviderMapLike, ModelLookup>();
const ratesCache = new WeakMap<ProviderMapLike, Map<string, PriceRates | null>>();

function lookupFor(providers: ProviderMapLike): ModelLookup {
  let lookup = lookupCache.get(providers);
  if (!lookup) {
    lookup = buildModelLookup(providers);
    lookupCache.set(providers, lookup);
  }
  return lookup;
}

/** Bevorzugung beim Katalog-Scan: opencode-go, opencode, dann lexikografisch. */
function preferredProviderIds(providers: ProviderMapLike): string[] {
  const rank = (id: string) =>
    id === "opencode-go" ? 0 : id === "opencode" ? 1 : 2;
  return Object.keys(providers).sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b),
  );
}

function findRates(
  providers: ProviderMapLike,
  providerId: string,
  modelId: string,
): PriceRates | null {
  const lookup = lookupFor(providers);
  const providerIds = preferredProviderIds(providers);

  for (const id of priceCandidateIds(modelId)) {
    // (a) direkter Treffer im eigenen Provider.
    const direct = providers[providerId]?.models?.[id]?.cost;
    if (hasPrice(direct)) return ratesFromCost(direct!);

    // (b) ocgo-Fallback-Kette (opencode → kanonisch → opencode-go).
    const resolved = lookup.resolve(id)?.cost;
    if (hasPrice(resolved)) return ratesFromCost(resolved!);

    // (c) Katalog-Scan mit Provider-Bevorzugung, nur nicht-Null-Preise.
    for (const pid of providerIds) {
      const cost = providers[pid]?.models?.[id]?.cost;
      if (hasPrice(cost)) return ratesFromCost(cost!);
    }
  }
  return null;
}

/**
 * Listpreise für ein (Provider, Modell)-Paar — oder null, wenn der Katalog
 * keinen einzigen nicht-Null-Preis für die ID bzw. eine ent-freite Variante
 * hergibt. Null bedeutet: keine Schätzung ausweisen (keine erfundenen Kosten).
 */
export function referenceRates(
  providers: ProviderMapLike,
  providerId: string,
  modelId: string,
): PriceRates | null {
  let cache = ratesCache.get(providers);
  if (!cache) {
    cache = new Map();
    ratesCache.set(providers, cache);
  }
  const key = `${providerId}\u0000${modelId}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const rates = findRates(providers, providerId, modelId);
  cache.set(key, rates);
  return rates;
}

/** Token-Mix × Listenpreise, USD (Raten sind USD pro 1M Tokens). */
export function referenceCost(rates: PriceRates, mix: TokenMix): number {
  return (
    (mix.inputTokens * rates.input +
      mix.outputTokens * rates.output +
      mix.reasoningTokens * rates.reasoning +
      mix.cacheReadTokens * rates.cacheRead +
      mix.cacheWriteTokens * rates.cacheWrite) /
    1e6
  );
}
