/*
 * The language-model layer used by the chat assistant. Business logic only sees `LlmProvider`; each provider (Groq,
 * Gemini) turns a request into its own API's format. Keys and raw provider errors never leave this layer.
 */

export type ProviderName = 'groq' | 'gemini';

export interface LlmTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface LlmRequest {
  /** Instructions and context. Always sent as the provider's system/instruction channel, never as a user turn. */
  system: string;
  /** The conversation so far, oldest first, ending with the user's new message. */
  turns: LlmTurn[];
  maxTokens?: number;
  temperature?: number;
}

/** Why a call failed, without the provider's raw message (which can echo keys or internals). */
export type LlmFailure = 'not_configured' | 'auth' | 'rate_limit' | 'timeout' | 'unavailable' | 'bad_request' | 'empty';

export class LlmError extends Error {
  constructor(
    readonly provider: ProviderName,
    readonly kind: LlmFailure,
    readonly status?: number,
  ) {
    super(`${provider}: ${kind}${status ? ` (HTTP ${status})` : ''}`);
    this.name = 'LlmError';
  }
}

export interface LlmProvider {
  readonly name: ProviderName;
  readonly model: string;
  configured(): boolean;
  /** Resolves to the reply text, or throws an LlmError. */
  complete(req: LlmRequest, signal: AbortSignal): Promise<string>;
}

/** Maps an HTTP status from any provider to a failure kind. */
export function failureFor(status: number): LlmFailure {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500) return 'unavailable';
  return 'bad_request';
}
