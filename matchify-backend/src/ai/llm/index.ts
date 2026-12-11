import { config } from '../../config.js';
import { geminiProvider } from './gemini.js';
import { groqProvider } from './groq.js';
import { LlmError, type LlmProvider, type LlmRequest, type ProviderName } from './types.js';
import { log } from '../../logger.js';

export { LlmError, type LlmRequest, type LlmTurn, type ProviderName } from './types.js';

/*
 * Picks the provider named by AI_PROVIDER, and LLM_FALLBACK_PROVIDER when that one fails. Switching providers is a
 * setting, never a code change. Every call has a time limit. After a bad key or a rate limit, a provider rests for a
 * while (a circuit breaker), so a broken provider doesn't slow every message.
 */

const PROVIDERS: Record<ProviderName, LlmProvider> = { groq: groqProvider, gemini: geminiProvider };
const REST_MS: Partial<Record<LlmError['kind'], number>> = { auth: 5 * 60_000, rate_limit: 60_000, unavailable: 30_000 };
const restingUntil = new Map<ProviderName, number>();

/** The providers to try, in order: configured ones only, without repeats. */
export function providerChain(): LlmProvider[] {
  const names = [config.AI_PROVIDER, config.LLM_FALLBACK_PROVIDER].filter((n): n is ProviderName => n !== 'none');
  return [...new Set(names)].map((n) => PROVIDERS[n]).filter((p) => p.configured());
}

export function llmAvailable(): boolean {
  return providerChain().length > 0;
}

/** For the admin AI page: which providers are set up, without revealing keys. */
export function llmStatus() {
  const now = Date.now();
  return {
    provider: config.AI_PROVIDER,
    fallback: config.LLM_FALLBACK_PROVIDER,
    providers: (Object.keys(PROVIDERS) as ProviderName[]).map((n) => ({
      name: n,
      model: PROVIDERS[n].model,
      configured: PROVIDERS[n].configured(),
      resting: (restingUntil.get(n) ?? 0) > now,
    })),
  };
}

/** For tests. */
export function resetLlm(): void {
  restingUntil.clear();
}

export interface LlmResult {
  text: string;
  provider: ProviderName;
}

/**
 * Asks the configured provider, then the fallback. Resolves to null when none is configured or all failed: callers
 * then use their non-LLM answer. Failures are logged by kind only (never the key, prompt or provider's raw message).
 */
export async function llmComplete(req: LlmRequest): Promise<LlmResult | null> {
  for (const provider of providerChain()) {
    if ((restingUntil.get(provider.name) ?? 0) > Date.now()) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.LLM_TIMEOUT_MS);
    try {
      const text = await provider.complete(req, controller.signal);
      return { text, provider: provider.name };
    } catch (error) {
      const e = error instanceof LlmError ? error : new LlmError(provider.name, controller.signal.aborted ? 'timeout' : 'unavailable');
      const rest = REST_MS[e.kind];
      if (rest) restingUntil.set(provider.name, Date.now() + rest);
      log.warn(`[llm] ${e.message}${rest ? `; resting ${rest / 1000}s` : ''}`);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
