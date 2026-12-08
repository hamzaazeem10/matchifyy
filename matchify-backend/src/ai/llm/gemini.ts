import { config } from '../../config.js';
import { failureFor, LlmError, type LlmProvider, type LlmRequest } from './types.js';

/** Google's Gemini API (generateContent). The key goes in a header, never in the URL, so it can't end up in logs. */
export const geminiProvider: LlmProvider = {
  name: 'gemini',
  get model() {
    return config.GEMINI_MODEL;
  },
  configured: () => Boolean(config.GEMINI_API_KEY),

  async complete(req: LlmRequest, signal: AbortSignal): Promise<string> {
    if (!config.GEMINI_API_KEY) throw new LlmError('gemini', 'not_configured');
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      // Gemini calls the assistant "model".
      contents: req.turns.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] })),
      generationConfig: { maxOutputTokens: req.maxTokens ?? 700, temperature: req.temperature ?? 0.3 },
    };

    let res: Response;
    try {
      res = await fetch(`${config.GEMINI_BASE_URL.replace(/\/+$/, '')}/models/${encodeURIComponent(config.GEMINI_MODEL)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.GEMINI_API_KEY },
        body: JSON.stringify(body),
        signal,
      });
    } catch {
      throw new LlmError('gemini', signal.aborted ? 'timeout' : 'unavailable');
    }
    if (!res.ok) {
      // Gemini reports a bad key as 400 API_KEY_INVALID rather than 401.
      const detail = (await res.text().catch(() => '')).toUpperCase();
      throw new LlmError('gemini', res.status === 400 && /API_KEY_INVALID|API KEY NOT VALID/.test(detail) ? 'auth' : failureFor(res.status), res.status);
    }
    const json = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] } | null;
    // Skip "thought" parts some models return; keep only the answer.
    const text = json?.candidates?.[0]?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
    if (!text) throw new LlmError('gemini', 'empty');
    return text;
  },
};
