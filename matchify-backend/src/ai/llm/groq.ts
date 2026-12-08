import { config } from '../../config.js';
import { failureFor, LlmError, type LlmProvider, type LlmRequest } from './types.js';

/** Groq's OpenAI-compatible chat completions API. */
export const groqProvider: LlmProvider = {
  name: 'groq',
  get model() {
    return config.GROQ_MODEL;
  },
  configured: () => Boolean(config.GROQ_API_KEY),

  async complete(req: LlmRequest, signal: AbortSignal): Promise<string> {
    if (!config.GROQ_API_KEY) throw new LlmError('groq', 'not_configured');
    const body: Record<string, unknown> = {
      model: config.GROQ_MODEL,
      messages: [{ role: 'system', content: req.system }, ...req.turns.map((t) => ({ role: t.role, content: t.content }))],
      max_tokens: req.maxTokens ?? 700,
      temperature: req.temperature ?? 0.3,
    };
    // Reasoning models spend part of the budget thinking; keep it short so the answer fits.
    if (config.GROQ_MODEL.startsWith('openai/gpt-oss')) body.reasoning_effort = 'low';

    let res: Response;
    try {
      res = await fetch(`${config.GROQ_BASE_URL.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.GROQ_API_KEY}` },
        body: JSON.stringify(body),
        signal,
      });
    } catch {
      throw new LlmError('groq', signal.aborted ? 'timeout' : 'unavailable');
    }
    if (!res.ok) throw new LlmError('groq', failureFor(res.status), res.status);
    const json = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string | null } }[] } | null;
    const text = json?.choices?.[0]?.message?.content?.trim();
    if (!text) throw new LlmError('groq', 'empty');
    return text;
  },
};
