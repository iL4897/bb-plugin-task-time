/** input: new or written to the cache. cache: read back from it */
export type Tokens = { input: number; output: number; cache: number };

export function addTokens(all: (Tokens | null | undefined)[]): Tokens {
  const sum = { input: 0, output: 0, cache: 0 };
  for (const one of all) {
    if (!one) continue;
    sum.input += one.input;
    sum.output += one.output;
    sum.cache += one.cache;
  }
  return sum;
}

/** What was added since an earlier total. An agent that restarted counts from zero again */
export function since(total: Tokens, before: Tokens): Tokens {
  const added = { input: total.input - before.input, output: total.output - before.output, cache: total.cache - before.cache };
  return Math.min(added.input, added.output, added.cache) < 0 ? total : added;
}

type BbUsage = { totalTokens?: number; inputTokens?: number; cachedInputTokens?: number; cacheWriteInputTokens?: number; outputTokens?: number };

/** Reads bb's count. Some agents report cached tokens as part of the input, which shows in the total */
export function fromBb(usage: BbUsage): Tokens {
  const { totalTokens = 0, inputTokens = 0, cachedInputTokens: cache = 0, cacheWriteInputTokens: written = 0, outputTokens: output = 0 } = usage;
  const cacheIsInInput = cache > 0 && inputTokens >= cache && totalTokens === inputTokens + output;
  if (cacheIsInInput) return { input: inputTokens - cache, output, cache };
  // The cached count covers both what was read and what was written
  const read = Math.max(0, cache - written);
  return { input: inputTokens + written, output, cache: read };
}
