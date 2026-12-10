// Phase 5.3: the chat widget wired to the real assistant service and API client, with only `fetch` replaced by a
// stand-in that answers in the backend's documented shapes (POST /assistant/guest/messages, POST /assistant/messages,
// GET /assistant/conversation). The reply texts are copies of what the real backend said for these questions on the
// local test database (backend tests/assistant.ui-chains.test.ts checks those answers themselves). Nothing here
// reaches a server or a language model.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, signInAs } from '@/test/renderApp';
import type { AssistantAction, AssistantLanguage, AssistantTopic } from '@/types';

// The assistant module talks to the "backend" (the fetch stand-in below); every other module keeps its demo data.
vi.mock('@/services/api', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/services/api')>();
  return { ...mod, isLive: (m: string) => m === 'ai' || mod.isLive(m) };
});

const WAIT = { timeout: 8000 };
const UNAVAILABLE = 'The assistant isn’t available right now. Please try again in a moment.';

interface Call { path: string; method: string; body: Record<string, unknown> | undefined }
let calls: Call[] = [];
let handler: (c: Call) => Response | Promise<Response> = () => json(404, { message: 'Not found' });

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const c: Call = { path: String(input).replace(/^.*?\/api/, ''), method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(c);
      return handler(c);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  handler = () => json(404, { message: 'Not found' });
});

const assistantCalls = () => calls.filter((c) => c.path.startsWith('/assistant/'));

interface Step { text: string; language: AssistantLanguage; topic: AssistantTopic | null; actions?: AssistantAction[]; route?: string }

/** The guest endpoint as the backend implements it: the user's message echoed back, then the answer, language and topic. */
function guestBackend(steps: Step[]) {
  let n = 0;
  return (c: Call) => {
    if (c.path !== '/assistant/guest/messages' || c.method !== 'POST') return json(404, { message: 'Not found' });
    const s = steps[n++]!;
    const now = new Date().toISOString();
    return json(200, {
      messages: [
        { id: `g-${n}-u`, sender: 'user', text: c.body!.message, createdAt: now },
        { id: `g-${n}-a`, sender: 'assistant', text: s.text, ...(s.actions ? { actions: s.actions } : {}), route: s.route ?? 'script', createdAt: now },
      ],
      language: s.language,
      topic: s.topic,
      route: s.route ?? 'script',
      intent: null,
      classification: { intent: null, confidence: 0, source: 'rules', entities: {}, requiresAuth: false, requiresLiveData: true },
      retrieval: { asOf: now, lookups: ['clock', 'venues'] },
    });
  };
}

async function openChat(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Open the Matchify assistant' }, WAIT));
  return screen.findByRole('dialog', { name: 'Matchify assistant' });
}

/** The chat bubbles in order: who, the text, and its layout direction. */
function bubbles(chat: HTMLElement) {
  return Array.from(chat.querySelectorAll('ul > li > p')).map((p) => ({
    who: p.querySelector('.sr-only')?.textContent === 'You: ' ? 'user' : 'assistant',
    // The message without the screen-reader prefix (right-to-left messages keep Latin runs in <bdi>: Phase 5.4).
    text: Array.from(p.childNodes).filter((n) => !(n instanceof HTMLElement && n.classList.contains('sr-only'))).map((n) => n.textContent).join(''),
    dir: p.getAttribute('dir'),
  }));
}

/** Types each line as a visitor and waits for its answer; checks every request against what the widget had shown. */
async function runChain(lines: string[], steps: Step[]) {
  handler = guestBackend(steps);
  const user = userEvent.setup();
  renderApp('/');
  const chat = await openChat(user);
  for (let i = 0; i < lines.length; i++) {
    const before = bubbles(chat);
    await user.type(within(chat).getByLabelText('Message'), `${lines[i]}{Enter}`);
    await waitFor(() => expect(bubbles(chat)).toHaveLength((i + 1) * 2), WAIT);
    const sent = assistantCalls()[i]!;
    expect(sent.body!.message).toBe(lines[i]);
    // The language and topic of the previous answer go back exactly as received (references only; the server
    // re-checks them), and the history is the last six messages on screen.
    expect(sent.body!.language).toBe(i === 0 ? undefined : steps[i - 1]!.language);
    expect(sent.body!.topic).toEqual(i === 0 ? undefined : steps[i - 1]!.topic ?? undefined);
    expect(sent.body!.history).toEqual(before.slice(-6).map((b) => ({ role: b.who, content: b.text })));
  }
  expect(assistantCalls()).toHaveLength(lines.length); // one request per message, none repeated
  const shown = bubbles(chat);
  // Every message once, in order, question then answer.
  expect(shown.map((b) => b.who)).toEqual(lines.flatMap(() => ['user', 'assistant']));
  expect(shown.filter((b) => b.who === 'user').map((b) => b.text)).toEqual(lines);
  expect(shown.filter((b) => b.who === 'assistant').map((b) => b.text)).toEqual(steps.map((s) => s.text));
  // The tab keeps the conversation and the latest topic for a reload.
  const saved = JSON.parse(sessionStorage.getItem('matchify_assistant_guest')!);
  expect(saved.messages).toHaveLength(lines.length * 2);
  expect(saved.topic).toEqual(steps.at(-1)!.topic);
  return { chat, shown, user };
}

describe('the audit conversations through the widget (fetch stand-in, real service and API client)', () => {
  it('English: five turns, references carried by the topic, every answer shown once, left to right', async () => {
    const { shown } = await runChain(
      ['Show me all available grounds.', 'Which one is cheapest?', 'Is the second one available tomorrow?', 'What about badminton instead?', 'How much does the first one cost?'],
      [
        { language: 'en', topic: { intent: 'book_venue', ask: 'slots', from: '2026-12-10', to: '2026-12-16' }, text: 'Open slots on Thursday 10 Dec 2026 – Wednesday 16 Dec 2026:\n• Friday 11 Dec 2026, 4:00 PM–5:00 PM: Net 1 (Cricket), PKR 2,000 · Clifton Nets\n• Friday 11 Dec 2026, 6:00 PM–7:00 PM: Futsal A (Futsal), PKR 2,000 · Kickoff Arena' },
        { language: 'en', topic: { intent: 'recommend_venue', ask: 'venues', groundIds: ['4', '1', '3', '2'] }, text: 'Cheapest first, by the lowest court price right now:\n1. Clifton Nets (Clifton, Karachi): Cricket; from PKR 1,200/hour\n2. Kickoff Arena (Clifton, Karachi): Badminton, Futsal; from PKR 1,500/hour' },
        { language: 'en', topic: { intent: 'book_venue', groundId: '1', ask: 'slots', groundIds: ['4', '1', '3', '2'], from: '2026-12-11', to: '2026-12-11' }, text: 'Open slots for Kickoff Arena on Friday 11 Dec 2026:\n• Friday 11 Dec 2026, 6:00 PM–7:00 PM: Futsal A (Futsal), PKR 2,000' },
        { language: 'en', topic: { intent: 'book_venue', sport: 'badminton', groundId: '1', ask: 'slots', groundIds: ['4', '1', '3', '2'], from: '2026-12-11', to: '2026-12-11' }, text: 'Open slots for Badminton at Kickoff Arena on Friday 11 Dec 2026:\n• Friday 11 Dec 2026, 8:00 PM–9:00 PM: Shuttle A (Badminton), PKR 2,000' },
        { language: 'en', topic: { intent: 'pricing', groundId: '4', ask: 'prices', groundIds: ['4', '1', '3', '2'] }, text: 'Current court price (Clifton Nets): PKR 1,200 an hour.\n• Net 1 (Cricket): PKR 1,200/hour' },
      ],
    );
    expect(shown.every((b) => b.dir === 'ltr')).toBe(true);
  });

  it('Roman Urdu: five turns, left to right', async () => {
    const { shown } = await runChain(
      ['Karachi mein futsal grounds dikhao.', 'Sab se sasti konsi hai?', 'Doosri wali kal available hai?', 'Aur badminton?', 'Iski price kya hai?'],
      [
        { language: 'ur-roman', topic: { intent: 'recommend_venue', sport: 'futsal', place: 'Karachi', ask: 'venues', groundIds: ['1', '2'] }, text: 'Approved venues (Futsal Karachi):\n1. Kickoff Arena (Clifton, Karachi): Badminton, Futsal; shuru PKR 1,500/ghanta\n2. Sea Breeze Futsal (DHA, Karachi): Futsal; shuru PKR 3,500/ghanta' },
        { language: 'ur-roman', topic: { intent: 'recommend_venue', sport: 'futsal', place: 'Karachi', ask: 'venues', groundIds: ['1', '2'] }, text: 'Sab se sasti pehle (Futsal Karachi), is waqt ki kam se kam court qeemat se:\n1. Kickoff Arena (Clifton, Karachi)\n2. Sea Breeze Futsal (DHA, Karachi)' },
        { language: 'ur-roman', topic: { intent: 'book_venue', sport: 'futsal', groundId: '2', place: 'Karachi', ask: 'slots', groundIds: ['1', '2'], from: '2026-12-11', to: '2026-12-11' }, text: 'Juma 11 Dec 2026 Futsal Sea Breeze Futsal ke liye khali slots:\n• Juma 11 Dec 2026, 7:00 PM–8:00 PM: Futsal B (Futsal), PKR 2,000' },
        { language: 'ur-roman', topic: { intent: 'book_venue', sport: 'badminton', place: 'Karachi', ask: 'slots', groundIds: ['1', '2'], from: '2026-12-11', to: '2026-12-11' }, text: 'Sea Breeze Futsal mein is waqt koi active Badminton court nahi (yahan hai: Futsal).\nJuma 11 Dec 2026 Badminton Karachi ke liye khali slots:\n• 8:00 PM–9:00 PM: Shuttle A (Badminton), PKR 2,000 · Kickoff Arena' },
        { language: 'ur-roman', topic: { intent: 'pricing', sport: 'badminton', place: 'Karachi', ask: 'prices', groundIds: ['1', '2'] }, text: 'Court ki maujooda qeemat (Badminton, Karachi): PKR 1,500 fi ghanta.\n• Kickoff Arena, Shuttle A (Badminton): PKR 1,500/ghanta' },
      ],
    );
    expect(shown.every((b) => b.dir === 'ltr')).toBe(true);
  });

  it('Urdu: five turns, every message right to left, even answers that start with an English venue name', async () => {
    const { shown } = await runChain(
      ['کراچی میں فٹسل گراؤنڈ دکھائیں۔', 'سب سے سستا کون سا ہے؟', 'دوسری والی کل دستیاب ہے؟', 'بیڈمنٹن کا کیا؟', 'اس کی قیمت کیا ہے؟'],
      [
        { language: 'ur', topic: { intent: 'recommend_venue', sport: 'futsal', place: 'Karachi', ask: 'venues', groundIds: ['1', '2'] }, text: 'منظور شدہ سہولیات (Futsal Karachi):\n1. Kickoff Arena (Clifton, Karachi): Badminton, Futsal; شروع PKR 1,500/گھنٹہ\n2. Sea Breeze Futsal (DHA, Karachi): Futsal; شروع PKR 3,500/گھنٹہ' },
        { language: 'ur', topic: { intent: 'recommend_venue', sport: 'futsal', place: 'Karachi', ask: 'venues', groundIds: ['1', '2'] }, text: 'سب سے سستی پہلے (Futsal Karachi)، اس وقت کی کم سے کم کورٹ قیمت سے:\n1. Kickoff Arena (Clifton, Karachi)\n2. Sea Breeze Futsal (DHA, Karachi)' },
        { language: 'ur', topic: { intent: 'book_venue', sport: 'futsal', groundId: '2', place: 'Karachi', ask: 'slots', groundIds: ['1', '2'], from: '2026-12-11', to: '2026-12-11' }, text: 'جمعہ 11 Dec 2026 Sea Breeze Futsal کے لیے خالی سلاٹس:\n• جمعہ 11 Dec 2026, 7:00 PM–8:00 PM: Futsal B (Futsal), PKR 2,000' },
        // Starts with a Latin venue name: dir="auto" would have laid this whole answer out left to right.
        { language: 'ur', topic: { intent: 'book_venue', sport: 'badminton', place: 'Karachi', ask: 'slots', groundIds: ['1', '2'], from: '2026-12-11', to: '2026-12-11' }, text: 'Sea Breeze Futsal میں اس وقت کوئی فعال Badminton کورٹ نہیں (یہاں ہے: Futsal)۔\nجمعہ 11 Dec 2026 Badminton Karachi کے لیے خالی سلاٹس:\n• 8:00 PM–9:00 PM: Shuttle A (Badminton), PKR 2,000 · Kickoff Arena' },
        { language: 'ur', topic: { intent: 'pricing', sport: 'badminton', place: 'Karachi', ask: 'prices', groundIds: ['1', '2'] }, text: 'کورٹ کی موجودہ قیمت (Badminton, Karachi): PKR 1,500 فی گھنٹہ۔\n• Kickoff Arena, Shuttle A (Badminton): PKR 1,500/گھنٹہ' },
      ],
    );
    expect(shown.map((b) => b.dir)).toEqual(Array(10).fill('rtl'));
  });

  it('a reload continues the same conversation: the stored topic and language go with the next question', async () => {
    await runChain(['Karachi mein futsal grounds dikhao.'], [
      { language: 'ur-roman', topic: { intent: 'recommend_venue', sport: 'futsal', place: 'Karachi', ask: 'venues', groundIds: ['1', '2'] }, text: 'Approved venues (Futsal Karachi):\n1. Kickoff Arena\n2. Sea Breeze Futsal' },
    ]);
    cleanup(); // a reload: the page goes, this tab's storage stays
    handler = guestBackend([{ language: 'ur-roman', topic: { groundId: '2', groundIds: ['1', '2'], ask: 'slots' }, text: 'Sea Breeze Futsal ke liye khali slots: …' }]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    expect(bubbles(chat)).toHaveLength(2);
    await user.type(within(chat).getByLabelText('Message'), 'Doosri wali kal available hai?{Enter}');
    await waitFor(() => expect(bubbles(chat)).toHaveLength(4), WAIT);
    expect(assistantCalls().at(-1)!.body).toMatchObject({ language: 'ur-roman', topic: { groundIds: ['1', '2'], place: 'Karachi', sport: 'futsal' } });
  });
});

describe('clarification buttons', () => {
  const clarify: Step = {
    language: 'en',
    topic: { intent: 'recommend_venue', sport: 'futsal', place: 'Karachi', ask: 'venues', groundIds: ['1', '2'] },
    text: 'Which one do you mean: Kickoff Arena, or Sea Breeze Futsal?',
    actions: [
      { label: 'Kickoff Arena', say: 'Kickoff Arena: Is this venue open tomorrow?' },
      { label: 'Sea Breeze Futsal', say: 'Sea Breeze Futsal: Is this venue open tomorrow?' },
    ],
  };

  it('a button sends its own text once, with the conversation’s topic; pressing again while waiting sends nothing', async () => {
    let release!: () => void;
    const answered = guestBackend([clarify, { language: 'en', topic: { groundId: '2', groundIds: ['1', '2'] }, text: 'Open slots for Sea Breeze Futsal on Friday 11 Dec 2026:\n• 7:00 PM–8:00 PM: Futsal B (Futsal), PKR 2,000' }]);
    handler = async (c) => {
      if (assistantCalls().length === 2) await new Promise<void>((r) => (release = r)); // the answer to the button is slow
      return answered(c);
    };
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'Is this venue open tomorrow?{Enter}');
    const button = await within(chat).findByRole('button', { name: 'Sea Breeze Futsal' }, WAIT);
    expect(within(chat).getByRole('button', { name: 'Kickoff Arena' })).toBeTruthy();
    await user.click(button);
    await user.click(button); // a second press while the answer is on its way
    await user.keyboard('{Enter}');
    expect(await within(chat).findByText('Typing…')).toBeTruthy();
    expect((button as HTMLButtonElement).disabled).toBe(true);
    release();
    await waitFor(() => expect(bubbles(chat)).toHaveLength(4), WAIT);
    expect(assistantCalls()).toHaveLength(2);
    expect(assistantCalls()[1]!.body).toMatchObject({ message: 'Sea Breeze Futsal: Is this venue open tomorrow?', topic: clarify.topic });
    expect(bubbles(chat)[2]!.text).toBe('Sea Breeze Futsal: Is this venue open tomorrow?');
  });

  it('old buttons still work after another message (they name their venue), and identical labels don’t clash', async () => {
    handler = guestBackend([
      { ...clarify, actions: [...clarify.actions!, { label: 'Kickoff Arena', path: '/discover/7' }] },
      { language: 'en', topic: { intent: 'sports_info', sport: 'futsal' }, text: 'Futsal is played five a side.' },
      { language: 'en', topic: { groundId: '1', groundIds: ['1', '2'] }, text: 'Open slots for Kickoff Arena on Friday 11 Dec 2026: …' },
    ]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'Is this venue open tomorrow?{Enter}');
    await within(chat).findByRole('button', { name: 'Sea Breeze Futsal' }, WAIT);
    // Both rendered, no key clash (venue pages are public, so the link one opens for a visitor too).
    expect(within(chat).getAllByRole('button', { name: 'Kickoff Arena' })).toHaveLength(2);
    await user.type(within(chat).getByLabelText('Message'), 'futsal rules?{Enter}');
    await waitFor(() => expect(bubbles(chat)).toHaveLength(4), WAIT);
    await user.click(within(chat).getAllByRole('button', { name: 'Kickoff Arena' })[0]!);
    await waitFor(() => expect(bubbles(chat)).toHaveLength(6), WAIT);
    expect(assistantCalls()[2]!.body!.message).toBe('Kickoff Arena: Is this venue open tomorrow?');
    expect(assistantCalls()[2]!.body!.topic).toEqual({ intent: 'sports_info', sport: 'futsal' });
  });

  it('Urdu button labels are laid out right to left', async () => {
    handler = guestBackend([{ language: 'ur', topic: null, text: 'آپ کس سہولت کی بات کر رہے ہیں؟', actions: [{ label: 'سب سے سستا', path: '/discover?sort=price_asc' }, { label: 'Kickoff Arena', say: 'Kickoff Arena: یہ کھلا ہے؟' }] }]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'یہ کھلا ہے؟{Enter}');
    expect((await within(chat).findByRole('button', { name: 'سب سے سستا' }, WAIT)).getAttribute('dir')).toBe('rtl');
    expect(within(chat).getByRole('button', { name: 'Kickoff Arena' }).getAttribute('dir')).toBe('ltr');
  });
});

describe('loading, errors and provider failures', () => {
  async function failingSend(respond: () => Response | Promise<Response>) {
    handler = respond;
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'Karachi mein futsal grounds dikhao{Enter}');
    const alert = await within(chat).findByRole('alert', {}, WAIT);
    return { chat, alert, user };
  }

  it('backend unreachable: a plain message, the text kept, and Retry (Enter) works without a duplicate', async () => {
    const { chat, alert, user } = await failingSend(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(alert.textContent).toBe(UNAVAILABLE);
    expect(chat.textContent).not.toMatch(/Failed to fetch|TypeError/);
    expect(bubbles(chat)).toHaveLength(0); // nothing half-sent is shown
    expect((within(chat).getByLabelText('Message') as HTMLInputElement).value).toBe('Karachi mein futsal grounds dikhao');
    handler = guestBackend([{ language: 'ur-roman', topic: null, text: 'Approved venues (Futsal Karachi): …' }]);
    await user.click(within(chat).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(bubbles(chat)).toHaveLength(2), WAIT);
    expect(within(chat).queryByRole('alert')).toBeNull();
    expect(bubbles(chat).filter((b) => b.who === 'user')).toHaveLength(1);
  });

  it('server error (database down) and gateway errors show no status, stack or internal text', async () => {
    for (const respond of [
      () => json(500, { message: 'Something went wrong on our side. Please try again.' }),
      () => json(500, { message: 'error: relation "grounds" does not exist\n    at Parser.parseErrorMessage (node_modules/pg-protocol/dist/parser.js:287:98)' }),
      () => new Response('<html><body>502 Bad Gateway</body></html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
      () => new Response('', { status: 503 }),
    ]) {
      const { chat, alert } = await failingSend(respond);
      expect(alert.textContent).toBe(UNAVAILABLE);
      expect(chat.textContent).not.toMatch(/relation|Parser|node_modules|502|503|500|status/);
      cleanup();
    }
  });

  it('an answer the page can’t read (not JSON, or the wrong shape) is not shown as an answer', async () => {
    for (const respond of [
      () => new Response('{"messages": [', { status: 200, headers: { 'Content-Type': 'application/json' } }),
      () => json(200, { ok: true }),
      () => json(200, { messages: [{ id: 'x', sender: 'assistant' }], language: 'en', topic: null }),
    ]) {
      const { chat, alert } = await failingSend(respond);
      expect(alert.textContent).toBe(UNAVAILABLE);
      expect(chat.textContent).not.toMatch(/SyntaxError|JSON|undefined|iterable/);
      expect(bubbles(chat)).toHaveLength(0);
      expect(sessionStorage.getItem('matchify_assistant_guest')).toBeNull(); // nothing saved from it either
      cleanup();
    }
  });

  it('the backend’s own messages for things the user can act on are shown (too long, too fast)', async () => {
    let r = await failingSend(() => json(400, { message: 'Keep it under 500 characters.' }));
    expect(r.alert.textContent).toBe('Keep it under 500 characters.');
    cleanup();
    r = await failingSend(() => json(429, { message: 'You’re sending messages very quickly. Wait a few minutes and try again.' }));
    expect(r.alert.textContent).toMatch(/sending messages very quickly/);
  });

  it('both language models down: the backend’s safe fallback answer is shown as sent, nothing added', async () => {
    handler = guestBackend([{ language: 'en', topic: null, route: 'fallback', text: 'I can’t answer that right now. I can help with Matchify: bookings, venues, prices and open slots.' }]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'Is it ok to play right after lunch?{Enter}');
    await waitFor(() => expect(bubbles(chat)).toHaveLength(2), WAIT);
    expect(bubbles(chat)[1]!.text).toBe('I can’t answer that right now. I can help with Matchify: bookings, venues, prices and open slots.');
    expect(chat.textContent).not.toMatch(/PKR|Arena/);
  });

  it('slow backend: typing indicator, Send disabled, a second Enter sends nothing; empty and over-long input', async () => {
    let release!: () => void;
    const answer = guestBackend([{ language: 'en', topic: null, text: 'Matchify helps you book grounds.' }]);
    handler = async (c) => {
      await new Promise<void>((r) => (release = r));
      return answer(c);
    };
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    const input = within(chat).getByLabelText('Message') as HTMLInputElement;
    const send = within(chat).getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    await user.type(input, '   ');
    expect(send.disabled).toBe(true);
    await user.keyboard('{Enter}');
    expect(assistantCalls()).toHaveLength(0); // blank messages are never sent
    await user.clear(input);
    await user.type(input, 'What is Matchify?{Enter}');
    expect(await within(chat).findByText('Typing…')).toBeTruthy();
    await user.type(input, 'again{Enter}');
    await user.keyboard('{Enter}');
    expect(assistantCalls()).toHaveLength(1);
    release();
    await waitFor(() => expect(within(chat).queryByText('Typing…')).toBeNull(), WAIT);
    expect(bubbles(chat)).toHaveLength(2);
    // The input stops at the backend's limit (500 characters).
    await user.clear(input);
    await user.click(input);
    await user.paste('ک'.repeat(600));
    expect(input.value).toHaveLength(500);
  });

  it('a very long word wraps inside its bubble', async () => {
    handler = guestBackend([{ language: 'en', topic: null, text: 'x'.repeat(300) }]);
    const user = userEvent.setup();
    renderApp('/');
    const chat = await openChat(user);
    await user.type(within(chat).getByLabelText('Message'), 'hi{Enter}');
    await waitFor(() => expect(bubbles(chat)).toHaveLength(2), WAIT);
    const p = chat.querySelectorAll('ul > li > p')[1]!;
    expect(p.className).toMatch(/break-words/);
    expect(p.className).toMatch(/overflow-wrap:anywhere/);
  });
});

describe('signed in (stored conversation on the server)', () => {
  it('earlier Urdu messages load right to left; a new answer keeps the server’s language; the conversation id is reused', async () => {
    handler = (c) => {
      const now = new Date().toISOString();
      if (c.path === '/assistant/conversation' && c.method === 'GET') {
        return json(200, { conversationId: '41', messages: [{ id: '1', sender: 'user', text: 'کراچی میں فٹسل گراؤنڈ دکھائیں', createdAt: now }, { id: '2', sender: 'assistant', text: 'منظور شدہ سہولیات (Futsal Karachi):\n1. Kickoff Arena', route: 'script', createdAt: now }] });
      }
      if (c.path === '/assistant/messages' && c.method === 'POST') {
        const n = calls.filter((x) => x.path === '/assistant/messages').length;
        return json(201, {
          conversationId: '41',
          messages: [{ id: `${n * 2 + 1}`, sender: 'user', text: c.body!.message, route: 'script', createdAt: now }, { id: `${n * 2 + 2}`, sender: 'assistant', text: 'Kickoff Arena کے لیے خالی سلاٹس: …', route: 'script', createdAt: now }],
          intent: null,
          route: 'script',
          language: 'ur',
          classification: { intent: null, confidence: 0, source: 'rules', entities: {}, requiresAuth: false, requiresLiveData: true },
          retrieval: { asOf: now, lookups: ['availability'] },
        });
      }
      return json(404, { message: 'Not found' });
    };
    const user = userEvent.setup();
    signInAs('player');
    renderApp('/settings');
    const chat = await openChat(user);
    await waitFor(() => expect(bubbles(chat)).toHaveLength(2), WAIT);
    expect(bubbles(chat).map((b) => b.dir)).toEqual(['rtl', 'rtl']);
    await user.type(within(chat).getByLabelText('Message'), 'دوسری والی کل دستیاب ہے؟{Enter}');
    await waitFor(() => expect(bubbles(chat)).toHaveLength(4), WAIT);
    expect(bubbles(chat)[3]!.dir).toBe('rtl'); // starts with "Kickoff Arena", still right to left
    const posts = calls.filter((c) => c.path === '/assistant/messages');
    expect(posts[0]!.body).toEqual({ message: 'دوسری والی کل دستیاب ہے؟', conversationId: '41' });
    // Signed in, the browser sends no history or topic: the server keeps them for this user only.
    expect(posts[0]!.body).not.toHaveProperty('topic');
    expect(posts[0]!.body).not.toHaveProperty('history');
    expect(sessionStorage.getItem('matchify_assistant_guest')).toBeNull();
  });
});
