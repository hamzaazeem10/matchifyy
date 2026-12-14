import { aiCall } from '../ai/client.js';
import { llmComplete, type LlmTurn } from '../ai/llm/index.js';
import type { Queryable } from '../db.js';
import { isCritical, needsDetails, triage, type Category, type Priority } from './complaints.js';
import { userFacts, type Role } from './context.js';
import { HANDLERS, signInReply, support, t, type Action, type Ctx, type Reply } from './handlers.js';
import {
  CONFIDENCE_THRESHOLD, extractEntities, INTENTS, isFollowUp, isIntent, ruleClassify, soundsDissatisfied, SPORTS, type Entities, type Sport,
} from './intents.js';
import { retrieveKnowledge } from './knowledge.js';
import { conversationLanguage, type Lang } from './language.js';
import { answerLive, liveContext, type Ask, type LiveAnswer } from './live.js';
import { guardReply, modelTurns, staleSafe, systemPrompt, unsupportedClaim } from './prompt.js';
import { SPORT_FACTS, sportContext } from './sports.js';
import { log } from '../logger.js';

/*
 * The conversation flow (proposal 6.14, "Chatbot Support Module"):
 *   1. Language: English, Urdu or Roman Urdu, kept for the conversation until the user clearly switches.
 *   2. Intent: the AI service's trained classifier; without it, the rule-based classifier (both give a confidence).
 *   3. Confidence >= 0.65: a scripted answer, filled with the user's live data where needed (no language model).
 *      Complaints are triaged (category, priority) and offered as a support ticket; nothing is filed until the user
 *      confirms and the database has stored it.
 *   4. Confidence < 0.65 (or nothing scripted fits): the language model, given only the relevant Matchify knowledge,
 *      sports facts and this user's own facts, plus the last few turns for follow-up questions. Its reply is checked
 *      before it's shown (no invented actions, no leaked instructions).
 *   5. No model available: "did you mean" choices, then a plain fallback. After repeated misses or a frustrated
 *      message, the assistant offers a person.
 */

export type Route = 'script' | 'llm' | 'clarify' | 'fallback';

export interface Topic {
  intent?: string;
  sport?: Sport;
  /** The assistant asked for complaint details; the next message is the description. */
  awaitingDetails?: boolean;
  category?: Category;
  /** The venue last talked about ("is it free tomorrow?"); checked again before it's used. */
  groundId?: string;
  place?: string;
  /** What the last live answer showed, the venues it listed (for "the second one") and the days it looked at. */
  ask?: Ask;
  groundIds?: string[];
  from?: string;
  to?: string;
  /** The days a "which day?" question offered, for "what about the other day?". */
  days?: string[];
}

export interface ConversationState {
  lang: Lang | null;
  topic: Topic | null;
  /** Recent misses (unclear answers, thumbs down) in this conversation. */
  strikes: number;
  /** A reply language the user picked in the app; overrides detection. */
  preferred?: Lang;
}

export interface Classified {
  intent: string | null;
  confidence: number;
  alternatives: string[];
  source: 'model' | 'rules' | 'context';
  entities: Entities;
  requiresAuth: boolean;
  requiresLiveData: boolean;
}

export interface Outcome {
  reply: Reply;
  route: Route;
  lang: Lang;
  topic: Topic | null;
  classification: Classified;
  /** Live lookups behind the answer and when they ran (Pakistan time); absent when nothing was looked up. */
  retrieval?: LiveAnswer['retrieval'];
}

const COMPLAINT_INTENTS = new Set(['complaint', 'report_user', 'technical_issue']);

function finish(cls: Omit<Classified, 'requiresAuth' | 'requiresLiveData'>): Classified {
  const info = isIntent(cls.intent) ? INTENTS[cls.intent] : undefined;
  return { ...cls, requiresAuth: info?.auth ?? false, requiresLiveData: info?.live ?? false };
}

/** The trained model when the AI service answers, the rules otherwise; a strong rule match rescues an unsure model. */
export async function classify(text: string): Promise<Classified> {
  const entities = extractEntities(text);
  const rules = ruleClassify(text);
  const model = await aiCall<{ intent: string; confidence: number; alternatives: { intent: string; confidence: number }[] }>('/chatbot/classify', { message: text });
  if (model && isIntent(model.intent) && !(model.confidence < CONFIDENCE_THRESHOLD && rules.confidence >= 0.8)) {
    return finish({
      intent: model.intent,
      confidence: model.confidence,
      alternatives: model.alternatives.filter((a) => a.confidence >= 0.08 && isIntent(a.intent)).map((a) => a.intent),
      source: 'model',
      entities,
    });
  }
  return finish({ ...rules, source: 'rules', entities });
}

const CATEGORY_LABEL: Record<Category, [string, string, string]> = {
  booking: ['a booking issue', 'booking ka masla', 'بُکنگ کا مسئلہ'],
  payment: ['a payment issue', 'payment ka masla', 'ادائیگی کا مسئلہ'],
  account: ['an account issue', 'account ka masla', 'اکاؤنٹ کا مسئلہ'],
  owner: ['a complaint about a facility', 'facility ki shikayat', 'سہولت کی شکایت'],
  player: ['a complaint about a player', 'player ki shikayat', 'کھلاڑی کی شکایت'],
  technical: ['a technical issue', 'technical masla', 'تکنیکی مسئلہ'],
  safety: ['a safety concern', 'safety ka masla', 'حفاظت کا مسئلہ'],
  other: ['a general request', 'aam darkhwast', 'عام درخواست'],
};
const PRIORITY_LABEL: Record<Priority, [string, string, string]> = {
  low: ['low', 'low', 'کم'],
  medium: ['medium', 'medium', 'درمیانی'],
  high: ['high', 'high', 'زیادہ'],
  critical: ['critical', 'critical', 'انتہائی اہم'],
};
const pick = (c: Ctx, [en, roman, ur]: [string, string, string]) => t(c, en, roman, ur);

/** Complaints: ask for details if there are none, then show the triage and offer to send it to support. */
function complaintReply(c: Ctx, text: string, intent: string, previous: Topic | null): { reply: Reply; topic: Topic } {
  const hint: Category | null = intent === 'technical_issue' ? 'technical' : (previous?.category ?? null);
  const tri = triage(text, hint);
  const urgent: string[] = [];
  if (tri.priority === 'critical' && tri.category === 'safety') urgent.push(t(c, 'If anyone is in danger right now, call 1122 (Rescue) or 15 (Police) first.', 'Agar abhi kisi ki jaan ko khatra hai to pehle 1122 (Rescue) ya 15 (Police) ko call karein.', 'اگر ابھی کسی کو خطرہ ہے تو پہلے 1122 (ریسکیو) یا 15 (پولیس) پر کال کریں۔'));
  if (tri.priority === 'critical' && tri.category === 'account') urgent.push(t(c, 'Change your password now (Settings → Password) and sign out of other devices.', 'Foran password badlein (Settings → Password) aur doosre devices se sign out karein.', 'فوراً پاس ورڈ تبدیل کریں (Settings → Password) اور دوسری ڈیوائسز سے سائن آؤٹ کریں۔'));

  if (!c.userId) {
    return {
      reply: {
        text: [...urgent, t(c, 'I’m sorry about that. To raise a support ticket we need your account so the team can reply to you: please sign in and tell me again.', 'Maazrat. Ticket ke liye account zaroori hai taake team aap ko jawab de sake: sign in karke dobara batayein.', 'معذرت۔ ٹکٹ کے لیے اکاؤنٹ ضروری ہے تاکہ ٹیم آپ کو جواب دے سکے: سائن اِن کر کے دوبارہ بتائیں۔')].join(' '),
        actions: [{ label: t(c, 'Sign in', 'Sign in', 'سائن اِن'), path: '/login' }],
      },
      topic: { intent },
    };
  }
  if (needsDetails(text) && !previous?.awaitingDetails) {
    return {
      reply: {
        text: [...urgent, t(c, 'I’m sorry to hear that. What happened? Tell me in a sentence or two: what went wrong, where (which facility or booking) and when.', 'Afsos hua. Kya hua? Mukhtasar batayein: kya ghalat hua, kahan (kaunsi facility ya booking) aur kab.', 'افسوس ہوا۔ کیا ہوا؟ مختصر بتائیں: کیا غلط ہوا، کہاں (کون سی سہولت یا بُکنگ) اور کب۔')].join(' '),
        actions: [{ label: t(c, 'Send to support anyway', 'Phir bhi support ko bhejein', 'پھر بھی سپورٹ کو بھیجیں'), handoff: { category: tri.category, priority: tri.priority } }],
      },
      topic: { intent: 'complaint', awaitingDetails: true, category: hint ?? undefined },
    };
  }
  const summary = t(
    c,
    `I’m sorry about that. This looks like ${pick(c, CATEGORY_LABEL[tri.category])} (${pick(c, PRIORITY_LABEL[tri.priority])} priority). Shall I send it to our support team with this conversation? A person will reply in your notifications.`,
    `Maazrat. Yeh ${pick(c, CATEGORY_LABEL[tri.category])} lagta hai (${pick(c, PRIORITY_LABEL[tri.priority])} priority). Kya main isay is baat-cheet ke sath support team ko bhej doon? Jawab notifications mein aayega.`,
    `معذرت۔ یہ ${pick(c, CATEGORY_LABEL[tri.category])} لگتا ہے (${pick(c, PRIORITY_LABEL[tri.priority])} ترجیح)۔ کیا میں اسے اس گفتگو کے ساتھ سپورٹ ٹیم کو بھیج دوں؟ جواب اطلاعات میں آئے گا۔`,
  );
  return {
    reply: {
      text: [...urgent, summary].join(' '),
      actions: [
        { label: t(c, 'Send to support', 'Support ko bhejein', 'سپورٹ کو بھیجیں'), handoff: { category: tri.category, priority: tri.priority, details: text.slice(0, 1000), escalate: tri.priority === 'critical' } },
        { label: t(c, 'Not now', 'Abhi nahi', 'ابھی نہیں'), say: t(c, 'Not now, thanks', 'Abhi nahi, shukriya', 'ابھی نہیں، شکریہ') },
      ],
    },
    topic: { intent: 'complaint', category: tri.category },
  };
}

function escalationOffer(c: Ctx, category: Category = 'other'): Reply {
  if (!c.userId) return signInReply(c);
  return {
    text: t(c, 'I’m sorry this isn’t helping. Would you like a person from our support team to look at it? They’ll see this conversation and reply in your notifications.', 'Maazrat ke madad nahi ho saki. Kya aap chahte hain ke support team ka koi insaan dekhe? Woh yeh baat-cheet dekh kar notifications mein jawab denge.', 'معذرت کہ مدد نہیں ہو سکی۔ کیا آپ چاہتے ہیں کہ سپورٹ ٹیم کا کوئی نمائندہ دیکھے؟ وہ یہ گفتگو دیکھ کر اطلاعات میں جواب دے گا۔'),
    actions: [{ label: t(c, 'Talk to a person', 'Insaan se baat', 'نمائندے سے بات'), handoff: { category, priority: 'medium', escalate: true } }],
  };
}

/** Asks the language model. Null when no model is configured, every provider failed, or the reply was rejected. */
async function askModel(c: Ctx, text: string, history: LlmTurn[], cls: Classified, verified?: string): Promise<{ text: string } | { rejected: true } | { ungrounded: true } | null> {
  const knowledge = retrieveKnowledge(`${text} ${cls.intent ?? ''}`.replace(/_/g, ' ')).map((s) => s.text);
  if (verified) knowledge.unshift(`Verified answer to this question (rephrase it in the user’s language, keep every fact): ${verified}`);
  const facts = c.userId && c.role !== 'guest' ? await userFacts(c.db, c.userId, c.role).catch(() => []) : [];
  // Without the live summary nothing about venues can be checked, so the reply checks below then refuse every such claim.
  const ctx = await liveContext(c.db).catch(() => null);
  const live = ctx?.lines ?? [];
  const sports = sportContext(cls.entities.sport, cls.entities.otherSport);
  const system = systemPrompt({ lang: c.lang, name: c.userId ? c.name : null, role: c.role, signedIn: Boolean(c.userId), knowledge, facts, sports, live });
  // Earlier answers may be out of date: the model sees them with prices and slot times masked.
  const turns = history.map((h) => (h.role === 'assistant' ? { ...h, content: staleSafe(h.content) } : h));
  const result = await llmComplete({ system, turns: modelTurns(turns, text) });
  if (!result) return null;
  const guarded = guardReply(result.text);
  if (!guarded.ok) {
    log.warn(`[assistant] model reply rejected (${guarded.reason}, ${result.provider})`);
    return { rejected: true };
  }
  // A price, rating, venue, slot, city, sport or date the model wasn't given (or took from an earlier, possibly stale,
  // reply) is never shown.
  const claim = unsupportedClaim(guarded.text, {
    sources: [...live, ...knowledge, ...facts, ...sports, system.split('\n')[0]!],
    venueNames: ctx?.grounding.venueNames ?? [],
    places: ctx?.grounding.places ?? [],
    offeredSports: ctx?.grounding.offeredSports ?? [],
    weekday: ctx?.grounding.weekday ?? '',
  });
  if (claim) {
    log.warn(`[assistant] model reply rejected (unsupported ${claim.kind}, ${result.provider})`);
    return { ungrounded: true };
  }
  return { text: guarded.text };
}

/** A lookup failed (database down, timeout): say so, never fill the gap. */
const lookupFailed = (c: Ctx): Reply => ({
  text: t(c, 'I couldn’t check Matchify’s live data just now, so I won’t guess. Please try again in a moment, or look in Discover.', 'Is waqt Matchify ka live data check nahi ho saka, is liye main andaza nahi lagaunga. Thori dair baad dobara try karein, ya Discover dekhein.', 'اس وقت Matchify کا تازہ ڈیٹا نہیں دیکھا جا سکا، اس لیے میں اندازہ نہیں لگاؤں گا۔ تھوڑی دیر بعد دوبارہ کوشش کریں، یا Discover دیکھیں۔'),
  actions: [{ label: t(c, 'Open Discover', 'Discover kholein', 'Discover کھولیں'), path: '/discover' }],
});

const cantConfirm = (c: Ctx): Reply => ({
  text: t(c, 'I can’t confirm that from Matchify’s live data. Ask me about a specific venue, sport, area or day and I’ll check it now, or look in Discover.', 'Main Matchify ke live data se iski tasdeeq nahi kar sakta. Kisi venue, sport, area ya din ka poochein to main abhi check karta hoon, ya Discover dekhein.', 'میں Matchify کے تازہ ڈیٹا سے اس کی تصدیق نہیں کر سکتا۔ کسی سہولت، کھیل، علاقے یا دن کا پوچھیں تو میں ابھی دیکھ لیتا ہوں، یا Discover دیکھیں۔'),
  actions: [{ label: t(c, 'Open Discover', 'Discover kholein', 'Discover کھولیں'), path: '/discover' }],
});

export interface Participant {
  userId: string | null;
  name: string;
  role: Role | 'guest';
  db: Queryable;
}

export async function respond(who: Participant, text: string, history: LlmTurn[], state: ConversationState): Promise<Outcome> {
  const lang = state.preferred ?? conversationLanguage(state.lang, text);
  let cls = await classify(text);
  const ownSport = cls.entities.sport; // named in this message (follow-ups below may borrow the last one)
  const c: Ctx = { ...who, lang, text, entities: cls.entities };
  const previous = state.topic;

  // Follow-ups: "how many players are there?" after a question about futsal is about futsal.
  const followUp = isFollowUp(text);
  if (!cls.entities.sport && previous?.sport && followUp) cls.entities.sport = previous.sport;
  if (previous?.intent === 'sports_info' && followUp && (cls.confidence < 0.8 || cls.intent === 'find_match' || cls.intent === 'teams')) {
    cls = finish({ ...cls, intent: 'sports_info', confidence: 0.75, source: 'context' });
  }
  // The assistant asked what happened: this message is the complaint's description, unless it's a short, clear
  // question about something else ("show my bookings").
  const words = text.trim().split(/\s+/).length;
  const otherTopic = cls.intent && cls.confidence >= CONFIDENCE_THRESHOLD && !COMPLAINT_INTENTS.has(cls.intent) && words < 6;
  if (previous?.awaitingDetails && !otherTopic) cls = finish({ ...cls, intent: 'complaint', confidence: 0.9, source: 'context' });
  // Security and serious safety incidents always go the complaint way, whatever else the message mentions.
  if (isCritical(text) && !COMPLAINT_INTENTS.has(cls.intent ?? '')) cls = finish({ ...cls, intent: 'complaint', confidence: Math.max(cls.confidence, 0.9), source: 'rules' });

  const topicFor = (intent: string | null, extra: Partial<Topic> = {}): Topic | null => {
    const sport = cls.entities.sport ?? previous?.sport;
    const tp: Topic = { ...(intent ? { intent } : previous?.intent ? { intent: previous.intent } : {}), ...(sport ? { sport } : {}), ...extra };
    return Object.keys(tp).length ? tp : null;
  };
  const out = (reply: Reply, route: Route, topic: Topic | null = topicFor(cls.confidence >= CONFIDENCE_THRESHOLD ? cls.intent : null)): Outcome => ({ reply, route, lang, topic, classification: cls });

  // A frustrated user gets the offer of a person straight away.
  if (soundsDissatisfied(text)) return out(escalationOffer(c, previous?.category), 'script', topicFor('human_agent'));

  // Live data (venues, prices, open slots, ratings, the user's own bookings and payments): looked up fresh for every
  // message that needs it, whatever an earlier reply said. Questions back ("which venue?", "which day?") are scripted
  // too, so they don't count as misses.
  if (!(cls.intent && cls.confidence >= CONFIDENCE_THRESHOLD && COMPLAINT_INTENTS.has(cls.intent))) {
    let live: LiveAnswer | null;
    try {
      live = await answerLive({ db: c.db, userId: c.userId, role: c.role, lang, text, intent: cls.intent, confidence: cls.confidence, sport: ownSport, previous });
    } catch (err) {
      log.error('[assistant] live lookup failed', { error: err });
      return out(lookupFailed(c), 'fallback', previous);
    }
    if (live) {
      const lt = live.topic;
      const sport = lt.sport && (SPORTS as readonly string[]).includes(lt.sport) ? lt.sport : undefined;
      const topic: Topic = {
        ...(lt.intent ? { intent: lt.intent } : {}),
        ...(sport ? { sport } : {}),
        ...(lt.groundId ? { groundId: lt.groundId } : {}),
        ...(lt.place ? { place: lt.place } : {}),
        ...(lt.ask ? { ask: lt.ask } : {}),
        ...(lt.groundIds?.length ? { groundIds: lt.groundIds.slice(0, 6) } : {}),
        ...(lt.from ? { from: lt.from } : {}),
        ...(lt.to ? { to: lt.to } : {}),
        ...(lt.days?.length ? { days: lt.days.slice(0, 4) } : {}),
      };
      return { ...out(live.reply, 'script', Object.keys(topic).length ? topic : null), retrieval: live.retrieval };
    }
  }

  if (cls.intent && cls.confidence >= CONFIDENCE_THRESHOLD) {
    if (COMPLAINT_INTENTS.has(cls.intent)) {
      const r = complaintReply(c, text, cls.intent, previous);
      return out(r.reply, 'script', topicFor(r.topic.intent ?? 'complaint', r.topic));
    }
    if (!c.userId && isIntent(cls.intent) && INTENTS[cls.intent]!.auth) return out(signInReply(c), 'script');
    let scripted: Reply | null | undefined;
    try {
      scripted = Object.hasOwn(HANDLERS, cls.intent) ? await HANDLERS[cls.intent]?.(c) : undefined;
    } catch (err) {
      log.error('[assistant] scripted answer failed', { error: err });
      return out(lookupFailed(c), 'fallback', previous);
    }
    if (scripted && !scripted.preferLlm) return out(scripted, 'script');
    if (scripted?.preferLlm) {
      const llm = await askModel(c, text, history, cls, scripted.text);
      if (llm && 'text' in llm) return out({ text: llm.text, actions: scripted.actions }, 'llm');
      return out({ text: scripted.text, actions: scripted.actions }, 'script');
    }
    // Nothing scripted fits (e.g. sports tips): the model answers below.
  }

  const llm = await askModel(c, text, history, cls);
  if (llm && 'text' in llm) return out({ text: llm.text, actions: [support(c)] }, 'llm');
  if (llm && 'ungrounded' in llm) return out(cantConfirm(c), 'fallback');
  if (llm && 'rejected' in llm) {
    return out(
      {
        text: t(c, 'I can’t do that from the chat, and I don’t want to tell you something I can’t check. You can do it yourself in the app, or our support team can help.', 'Main chat se yeh nahi kar sakta, aur bina tasdeeq ke kuch nahi kehna chahta. App mein khud kar sakte hain, ya support team madad karegi.', 'میں چیٹ سے یہ نہیں کر سکتا، اور بغیر تصدیق کے کچھ نہیں کہنا چاہتا۔ آپ ایپ میں خود کر سکتے ہیں، یا سپورٹ ٹیم مدد کرے گی۔'),
        actions: [support(c)],
      },
      'fallback',
    );
  }

  // No language model: what we can say safely.
  const sport = cls.entities.sport;
  if (sport && (cls.intent === 'sports_info' || !cls.intent)) {
    const overview = SPORT_FACTS[sport]?.overview;
    if (overview) return out({ text: `${overview} ${t(c, 'I can’t answer more detailed sports questions right now.', 'Is waqt main tafseeli sawal ka jawab nahi de sakta.', 'اس وقت میں تفصیلی سوال کا جواب نہیں دے سکتا۔')}` }, 'fallback');
  }
  const extra: Action[] = state.strikes >= 2 && c.userId ? escalationOffer(c).actions! : [support(c)];
  const options = [cls.intent, ...cls.alternatives].filter((i): i is string => isIntent(i) && i !== 'sports_info').slice(0, 3);
  if (options.length) {
    return out({ text: t(c, 'I’m not sure I understood. Did you mean one of these?', 'Mujhe yaqeen nahi ke main samjha. Kya aap ka matlab in mein se koi hai?', 'مجھے یقین نہیں کہ میں سمجھا۔ کیا آپ کا مطلب ان میں سے کوئی ہے؟'), actions: [...options.map((i) => ({ label: INTENTS[i]!.label, say: INTENTS[i]!.label })), ...extra] }, 'clarify', previous);
  }
  return out(
    {
      text: t(c, 'I can help with Matchify (bookings, payments, players, teams, tournaments, facilities) and with sports questions. Could you rephrase that?', 'Main Matchify (bookings, payments, players, teams, facilities) aur sports ke sawalon mein madad kar sakta hoon. Dobara likhein?', 'میں Matchify (بُکنگ، ادائیگی، کھلاڑی، ٹیمیں، سہولیات) اور کھیلوں کے سوالات میں مدد کر سکتا ہوں۔ دوبارہ لکھیں؟'),
      actions: extra,
    },
    'fallback',
    previous,
  );
}

export { SPORTS };
