/*
 * What people ask the assistant, by intent, and a rule-based classifier for when the AI service's trained model is
 * unavailable. The rules give a real confidence, not a fixed number: strong phrases score high, single loose words
 * low, and two competing topics pull the confidence down, so unclear questions fall below the 0.65 threshold and go to
 * the language model instead of a wrong scripted answer.
 */

export const CONFIDENCE_THRESHOLD = 0.65;

export type IntentGroup = 'general' | 'platform' | 'booking' | 'payment' | 'account' | 'sports' | 'ai' | 'owner' | 'support';

export interface IntentInfo {
  label: string;
  group: IntentGroup;
  /** Only answerable for a signed-in user (it's about their own account). */
  auth: boolean;
  /** The answer reads live application data. */
  live: boolean;
}

export const INTENTS: Record<string, IntentInfo> = {
  greeting: { label: 'Say hello', group: 'general', auth: false, live: false },
  thanks_bye: { label: 'Thanks', group: 'general', auth: false, live: false },
  platform_info: { label: 'What is Matchify?', group: 'platform', auth: false, live: false },
  book_venue: { label: 'Booking a court', group: 'booking', auth: false, live: true },
  my_bookings: { label: 'My bookings', group: 'booking', auth: true, live: true },
  cancel_booking: { label: 'Cancelling a booking', group: 'booking', auth: false, live: true },
  booking_cancelled: { label: 'Why my booking was cancelled', group: 'booking', auth: true, live: true },
  refund_payment: { label: 'Refunds and payments', group: 'payment', auth: false, live: true },
  payment_history: { label: 'My payments', group: 'payment', auth: true, live: true },
  pricing: { label: 'Prices', group: 'payment', auth: false, live: true },
  wallet: { label: 'My wallet', group: 'payment', auth: true, live: true },
  find_match: { label: 'Finding players or a match', group: 'booking', auth: false, live: true },
  match_invites: { label: 'My match invitations', group: 'booking', auth: true, live: true },
  teams: { label: 'Teams', group: 'platform', auth: false, live: false },
  tournaments: { label: 'Tournaments', group: 'platform', auth: false, live: true },
  rivals: { label: 'Rivals and rematches', group: 'ai', auth: false, live: false },
  reliability: { label: 'My reliability score', group: 'ai', auth: false, live: true },
  injury_risk: { label: 'Rest and injury tips', group: 'ai', auth: false, live: true },
  ai_features: { label: 'Matchify’s AI features', group: 'ai', auth: false, live: false },
  recommend_venue: { label: 'Suggest a place to play', group: 'ai', auth: false, live: true },
  sports_info: { label: 'Sports rules and tips', group: 'sports', auth: false, live: false },
  account_help: { label: 'My account', group: 'account', auth: false, live: false },
  owner_add_facility: { label: 'Listing my facility', group: 'owner', auth: false, live: true },
  owner_slots: { label: 'Slots and pricing', group: 'owner', auth: false, live: false },
  owner_payouts: { label: 'My earnings', group: 'owner', auth: false, live: true },
  owner_staff: { label: 'Front-desk staff', group: 'owner', auth: false, live: false },
  owner_analytics: { label: 'Booking analytics', group: 'owner', auth: false, live: true },
  complaint: { label: 'Report a problem', group: 'support', auth: false, live: false },
  report_user: { label: 'Report a player or facility', group: 'support', auth: false, live: false },
  technical_issue: { label: 'Something isn’t working', group: 'support', auth: false, live: false },
  human_agent: { label: 'Talk to support', group: 'support', auth: false, live: false },
};

/**
 * True only for the table's own topics. A plain `INTENTS[x]` lookup with a string from a request also finds inherited
 * keys such as "constructor" or "__proto__", so anything that came from outside is checked with this first.
 */
export function isIntent(value: unknown): value is string {
  return typeof value === 'string' && Object.hasOwn(INTENTS, value);
}

/** Old name kept for the admin labelling screen. */
export const INTENT_LABELS: Record<string, string> = Object.fromEntries(Object.entries(INTENTS).map(([k, v]) => [k, v.label]));

// ------------------------------------------------------------------ entities
export const SPORTS = ['futsal', 'football', 'cricket', 'basketball', 'padel', 'badminton', 'tennis', 'table tennis', 'squash', 'volleyball', 'hockey'] as const;
export type Sport = (typeof SPORTS)[number];

const SPORT_PATTERNS: [Sport, RegExp][] = [
  ['table tennis', /\b(table tennis|ping ?pong)\b|ٹیبل ٹینس/i],
  // Urdu is written both ways: فٹسال and the shorter فٹسل.
  ['futsal', /\bfutsal\b|فٹ ?سال|فٹ ?سل/i],
  ['football', /\b(football|soccer)\b|فٹ ?بال/i],
  ['cricket', /\bcricket\b|کرکٹ/i],
  ['basketball', /\bbasket ?ball\b|باسکٹ ?بال/i],
  ['padel', /\bpadd?el\b|پیڈل/i],
  ['badminton', /\bbadminton\b|بیڈ ?منٹن/i],
  ['tennis', /\b(?<!table )tennis\b|ٹینس/i],
  ['squash', /\bsquash\b|اسکواش/i],
  ['volleyball', /\bvolley ?ball\b|والی ?بال/i],
  ['hockey', /\bhockey\b|ہاکی/i],
];

export interface Entities {
  sport?: Sport;
  /** A second sport, for "difference between futsal and football". */
  otherSport?: Sport;
  day?: string;
  time?: string;
  bookingId?: string;
  amount?: number;
}

export function extractEntities(text: string): Entities {
  const e: Entities = {};
  const sports = SPORT_PATTERNS.filter(([, re]) => re.test(text)).map(([s]) => s);
  if (sports[0]) e.sport = sports[0];
  if (sports[1]) e.otherSport = sports[1];
  const day = /\b(today|tonight|tomorrow|aaj|kal|this weekend|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.exec(text);
  if (day) e.day = day[1]!.toLowerCase();
  const time = /\b(\d{1,2}(?::\d{2})?\s?(?:am|pm)|\d{1,2}\s?baje)\b/i.exec(text);
  if (time) e.time = time[1]!.toLowerCase();
  const booking = /\bbooking\s*(?:#|no\.?|number|id)?\s*(\d{1,10})\b|#(\d{1,10})\b/i.exec(text);
  if (booking) e.bookingId = booking[1] ?? booking[2];
  const amount = /\b(?:pkr|rs\.?|rupees?)\s*([\d,]{2,9})\b|\b([\d,]{2,9})\s*(?:pkr|rs|rupees?)\b/i.exec(text);
  if (amount) e.amount = Number((amount[1] ?? amount[2])!.replace(/,/g, ''));
  return e;
}

// ------------------------------------------------------------------ rule-based classifier
type Rule = [RegExp, number];

const SPORT_WORD = '(futsal|football|soccer|cricket|basket ?ball|padd?el|badminton|tennis|squash|volley ?ball|hockey|ping ?pong)';

const RULES: Record<string, Rule[]> = {
  greeting: [[/^\s*(hi+|hello+|hey+|hiya|yo|salam|salaam|assalam[a-z ]*|aoa|good (morning|evening|afternoon))\b[\s!.?]*(there|matchify|bot|assistant|bhai)?[\s!.?]*$/i, 0.95], [/^(hi|hello|hey|salam|assalam)/i, 0.55], [/السلام|ہیلو/, 0.9]],
  thanks_bye: [[/\b(thanks?|thank you|thx|ty|shukriya|jazakallah|bye|goodbye|allah hafiz|khuda hafiz|see you)\b/i, 0.8], [/شکریہ|خدا حافظ/, 0.85]],
  platform_info: [
    [/\bwhat\s+(is|does)\s+matchify\b|\babout matchify\b|\bmatchify (kya|kia) (hai|karta)|\bhow does matchify work|\bwho (can|should) use matchify|\bwhat (services|features) does matchify|\bwhat can (i|you) do (on|with|in) (matchify|this app)|\bhow does (the|this) (platform|app|website|site) work/i, 0.92],
    [/\bmatchify\b.*\b(offer|services|platform|app|purpose)\b/i, 0.6],
    [/میچیفائی کیا/, 0.9],
  ],
  book_venue: [
    [/(?<!(?:can'?t|cannot|not|unable to|couldn'?t)\s)\b(how (do|can|to) i?\s*(book|reserve)|book (a|an|the)?\s*(court|ground|slot|pitch)|reserve (a|an|the)?\s*(court|ground|slot)|make a (booking|reservation)|booking (kaise|karni|karna)|book karn[ai]|ground book|court book)\b/i, 0.88],
    [/(?<!manage\s(?:my\s|the\s)?)\b(available|free|open|khali) (slots?|courts?|grounds?|time)\b|\bslots? (available|free|open|khali)\b|\bfind (a )?(free |available )?slot/i, 0.78],
    [/\b(book|reserve|booking)\b/i, 0.45],
    [/بک کرنا|بکنگ کر/, 0.85],
  ],
  my_bookings: [
    [/\b(my|meri|mera|mere) (bookings?|reservations?|slots?|next (game|match|booking))\b(?!\s+(was |got |has been |is |did |didn'?t )?(cancel|reject|declin|expir|fail))|\b(upcoming|next) (bookings?|games?)\b|\bbooking (status|history|receipt)\b|\bis my booking (confirmed|pending)|\bcheck my booking\b|\bbooking confirm hui/i, 0.9],
    [/\b(bookings dikhao|did the owner confirm)\b/i, 0.85],
    [/میری بکنگ/, 0.85],
  ],
  cancel_booking: [
    [/\b(how (do|can) i cancel|cancel (my|the|a|tonight|this)|cancell?ation (policy|fee|window)|cancel (kaise|karni|karna|kar do|karo)|reschedule|can i cancel)\b/i, 0.88],
    [/\bcancel\b/i, 0.62],
    [/منسوخ|کینسل/, 0.8],
  ],
  booking_cancelled: [
    [/\bwhy (was|did|is|has) (my )?(booking|reservation|slot)\b.*\b(cancel+ed|rejected|declined|cancel|reject|expired|fail(ed)?)|\b(booking|reservation) (was|got|has been) (cancel+ed|rejected|declined)|\bbooking cancel kyun|\bmeri booking (cancel|reject) kyun|\bowner (cancel+ed|rejected|declined) my booking/i, 0.92],
    [/\b(rejected|declined|expired) booking\b|\bwhy.*\b(rejected|declined)\b/i, 0.7],
  ],
  refund_payment: [
    [/\b(refunds?|money back|paise wapas|how (do|can) i pay|payment methods?|pay (by|with|at) (cash|wallet|bank|card|the venue)|bank transfer|payment process|how does payment work|why (did|does|was) my payment (fail|declined|rejected)|payment (failed|fail|declined|didn'?t go through|fail ho gayi))\b/i, 0.85],
    [/\b(payment|pay|paid|charged)\b/i, 0.5],
    [/ادائیگی|ریفنڈ|پیسے واپس/, 0.8],
  ],
  payment_history: [
    [/\b(my|meri) (payments?|payment history|transactions?)\b(?!\s+(was |got |has been |is |did |didn'?t )?(fail|declin|deduct|reject|stuck|not))|\bpayment history\b|\b(pending|unpaid|outstanding) payments?\b|\bdo i (owe|have any pending)|\bhow much (do i owe|have i (paid|spent))\b/i, 0.9],
  ],
  pricing: [
    [/\b(how much (is|does|for|to)|what('s| is) the (price|rate|cost)|price (of|for|per)|per hour|hourly rate|kitne paise|rate kya|kitne ka|peak pricing|discount|offers?|cheapest|sasta)\b/i, 0.85],
    [/\b(price|cost|rate|fee|kitn[ae])\b/i, 0.5],
    [/قیمت|کتنے کا|ریٹ/, 0.8],
  ],
  wallet: [
    [/\b(wallet|top ?up|recharge|balance)\b/i, 0.9],
    [/والٹ|بیلنس/, 0.85],
  ],
  find_match: [
    [/\b(find|join|looking for|need|chahiye) (a |an |some |\d+ (more )?)?(match|game|players?|teammates?|partner|goalkeeper|team to play)|\bplayers chahiye|\bmatch join|\bopen matches?|\bpublic match|\bcreate a match|\bkhelne ke liye/i, 0.88],
    [/\b(players?|teammates?)\b/i, 0.35],
  ],
  match_invites: [
    [/\b(match )?invit(e|es|ation|ations)\b.*\b(my|have i|did i|any|received|got)\b|\b(my|any|have i (got|received)( any)?) (match )?invit/i, 0.9],
    [/\binvit(e|ation)/i, 0.55],
  ],
  teams: [[/\b(create|make|join|leave|my|a) (team|squad)\b|\bteam (kaise|banana|banayein|invite|captain|members?)|\bteam invitation|\bcaptain\b/i, 0.85], [/\bteams?\b/i, 0.45]],
  tournaments: [[/\b(tournaments?|leagues?|fixtures?|knockout|points table|league table|bracket)\b/i, 0.85]],
  rivals: [[/\b(rivals?|rivalry|rematch|head to head|challenge (a|my|another|their) team)\b/i, 0.88]],
  reliability: [
    [/\breliab(ility|le)\b|\bno[- ]?show (penalty|rule)|\bmarked (absent|no[- ]?show)|\bwhy can'?t i pay (cash|at the venue)/i, 0.9],
    [/\b(no[- ]?show|my score)\b/i, 0.6],
  ],
  injury_risk: [
    [/\binjur(y|ies) risk|\brest (day|warning)|\bplaying too much|\boveruse|\bovertrain|\bfatigue warning|\bwellness tip|\bload level\b/i, 0.9],
    [/\b(injur|tired|too many games)/i, 0.45],
  ],
  ai_features: [
    [/\b(ai|smart) (features?|matching|recommendations?|notifications?)\b|\b(player|smart) matching\b|\bmatch(ing)? (quality )?scor(e|ing)\b|\bno[- ]?show (prediction|risk)\b|\bdemand (forecasts?|predictions?)\b|\bhow (does|do) (the )?(recommendations?|suggestions?|forecasts?) work|\bslot suggestions?\b|\bdynamic booking\b|\bbehaviou?r analysis\b|\bhow (does|is) matchify (use )?ai\b|\bmachine learning\b/i, 0.9],
    [/\b(recommendation|suggestion|matching|forecast|prediction)s? (system|engine|works?)\b|\bhow (does|do|is) .*\b(recommendations?|matching|forecasts?|predictions?)\b.*\b(work|calculated|decided|made)\b/i, 0.85],
    [/\b(ai|artificial intelligence|algorithm|model|predict(ion)?s?|forecast)\b/i, 0.55],
  ],
  recommend_venue: [
    [/\b(suggest|recommend) (a|me|some|an?)?\s*(good |nice |cheap )?(ground|court|venue|place|facility)|\bbest (rated )?(ground|court|venue|futsal|padel|cricket)|\b(near|close to) me\b|\bnearest\b|\bacha (ground|court)|\bqareeb\b|\bground recommend (karo|kar do|karein)/i, 0.86],
    [/\b(suggest|recommend|nearby)\b/i, 0.5],
  ],
  sports_info: [
    [new RegExp(`\\b(rules?|laws?|how (do you|to) play|how many players|team size|equipment|gear|scoring|how .*scor|points? system|duration|how long (is|does)|what is (a |an )?${SPORT_WORD}|explain ${SPORT_WORD}|difference between|offside|penalty|foul|overs?|wickets?|serve|singles|doubles|beginners?|improve|tips|skills|technique|qawaid|kaise khelte)\\b.*\\b${SPORT_WORD}\\b|\\b${SPORT_WORD}\\b.*\\b(rules?|laws?|players?|equipment|gear|scoring|score|points?|duration|how long|positions?|court size|ball|tips|skills|beginners?|improve|kya (hai|hota)|kaise khelte|qawaid|explained?)\\b`, 'i'), 0.88],
    [/\b(offside|free kick|penalty kick|lbw|run ?out|leg before|three[- ]pointer|free throw|shot clock|deuce|tie ?break|golden goal|kick[- ]in)\b/i, 0.85],
    [new RegExp(`^\\s*(what is|what's|tell me about|explain)\\s+${SPORT_WORD}\\s*\\??\\s*$`, 'i'), 0.92],
    [new RegExp(`\\b${SPORT_WORD}\\b`, 'i'), 0.3],
  ],
  account_help: [
    [/\b(forgot|reset|change) (my )?password|\b(create|make|open|register|sign up for) (an |a )?account|\bsign ?up\b|\bregister\b(?! (my |a |our )?(ground|facility|venue|court|sports complex|team))|\bmanage (my )?account|\baccount settings\b|\bupdate (my )?profile|\bchange my (email|name|phone)|\bdelete (my )?account|\blog ?out\b|\bverify (my )?email|\bpassword bhool|\baccount (banana|band)/i, 0.88],
    [/\b(password|profile|account|login|log in|sign in)\b/i, 0.5],
  ],
  owner_add_facility: [[/\b(list|register|add|manage) (my )?(ground|facility|venue|sports complex|court)\b|\bfacility (approval|pending|rejected)|\bbecome a (facility|ground) owner|\bmy (listing|facility) (is not|isn't) (showing|visible)|\bground (kaise )?list/i, 0.88]],
  owner_slots: [[/\b(create|add|generate|make|block) (time )?slots?\b|\bmanage (my |the |available )?(slots?|pric(es|ing))\b|\bpricing rules?\b|\bpeak (hour )?pric|\bset (my )?prices?\b|\bbooking rules\b|\bauto[- ]?confirm|\bfree cancellation window|\bslots? kaise banay/i, 0.88], [/\b(manage|my) slots?\b/i, 0.7]],
  owner_payouts: [[/\b(payouts?|earnings?|withdraw|cash out|revenue|how do owners get (paid|money))\b/i, 0.88]],
  owner_staff: [[/\b(staff|receptionist|front[- ]desk|employee|manager access)\b/i, 0.85]],
  owner_analytics: [[/\b(analytics|reports|(revenue|booking|monthly|weekly) report|occupancy|booking (stats|statistics|analytics|trends?)|busiest (day|hour|time)|utili[sz]ation|demand at my)\b/i, 0.86]],
  complaint: [
    [/\b(complain|complaint|shikayat|bad experience|rude|dirty|unsafe|was closed|double booked|overcharged|charged (me )?(twice|wrongly|extra)|asked for extra money|money (was )?deducted|paise kat gaye|deducted but|bura tajurba)\b/i, 0.88],
    [/\b(threat(en(ed)?)?|harass(ed|ment)?|abus(e|ed|ive)|attack(ed)?|assault(ed)?|fight|hit me|injured|scam(med)?|fraud|cheat(ed)?|refused entry|dhamki|maar)\b/i, 0.88],
    [/\b(problem|issue|trouble) with (my )?(account|booking|payment|login|wallet|refund|the (ground|court|facility|owner|app))\b/i, 0.85],
    [/\b(problem|issue|wrong|not happy|disappointed|terrible|worst)\b/i, 0.5],
    [/شکایت/, 0.88],
  ],
  report_user: [[/\breport (a|an|this|the|another)?\s*(player|user|owner|ground owner|facility|venue|person|team)\b|\b(player|owner|user) (was|is) (abusive|rude|threatening|cheating)|\bblock (a|this) (player|user)\b/i, 0.92]],
  technical_issue: [
    [/\b(app|website|site|page|button|map|screen|chat) (is |was )?(not working|broken|crash(ed|es|ing)?|not loading|stuck|blank|frozen|slow)|\b(error|bug|glitch)\b|\b(can'?t|cannot|can not|couldn'?t|unable to) (book|log ?in|sign ?in|pay|load|open)|\bunable to (book|log ?in|sign ?in|pay)|\b(nahi chal raha|kaam nahi kar raha|nahi khul raha)|\bnot working\b/i, 0.86],
  ],
  human_agent: [
    [/\b(talk|speak|chat) (to|with) (a |an |some )?(human|person|agent|someone|support|real person|representative)|\b(human|live) (agent|support|chat)\b|\bcustomer (service|support)\b|\bconnect me\b|\bescalate\b|\binsaan se baat|\bsupport se baat|\breal person\b|\bcontact support\b|\bhelp ?desk\b/i, 0.94],
    [/\b(human|agent|support team)\b/i, 0.6],
  ],
};

/** Complaint-type intents: they share one flow (triage, then a ticket), so they don't count as competing topics. */
export const SUPPORT_FAMILY = new Set(['complaint', 'report_user', 'technical_issue']);

export interface RuleResult {
  intent: string | null;
  confidence: number;
  alternatives: string[];
}

/** Scores every intent (noisy-or of the rules that match), then lowers the confidence when a second topic competes. */
export function ruleClassify(text: string): RuleResult {
  const scores: [string, number][] = [];
  for (const [intent, rules] of Object.entries(RULES)) {
    let miss = 1;
    for (const [re, w] of rules) if (re.test(text)) miss *= 1 - w;
    if (miss < 1) scores.push([intent, 1 - miss]);
  }
  scores.sort((a, b) => b[1] - a[1]);
  const [top] = scores;
  if (!top) return { intent: null, confidence: 0, alternatives: [] };
  // Only a different kind of request competes: "report a rude player" is a report and a complaint, which agree.
  const family = (i: string) => (SUPPORT_FAMILY.has(i) ? 'support' : i);
  const rival = scores.find(([i]) => family(i) !== family(top[0]));
  const confidence = Math.max(0, Math.min(0.99, top[1] - 0.35 * (rival?.[1] ?? 0)));
  return { intent: top[0], confidence: Math.round(confidence * 1000) / 1000, alternatives: scores.slice(1, 3).filter(([, s]) => s >= 0.3).map(([i]) => i) };
}

/** The best rule-based guess, or null (kept for callers that only need the topic). */
export function keywordIntent(text: string): string | null {
  return ruleClassify(text).intent;
}

// ------------------------------------------------------------------ follow-ups and dissatisfaction
const FOLLOW_UP = /^\s*(and|also|what about|how about|aur|or)\b|\b(it|its|it's|they|them|their|there|that|this|those|these|one|uske|iske|us ki|is ki|unke|wahan)\b|^\s*(how many|how long|how much|why|when|where|which|kitne|kitni|kab|kyun|kaise)\b/i;

/** A short message that leans on what was said before ("how many players are there?"). */
export function isFollowUp(text: string): boolean {
  const n = text.trim().split(/\s+/).length;
  return n <= 10 && FOLLOW_UP.test(text);
}

const UNHAPPY = /\b(not helpful|unhelpful|useless|you don'?t understand|you'?re not (helping|understanding)|that'?s (wrong|not what i (asked|meant))|wrong answer|stupid bot|still (not|doesn'?t) work|not solved|didn'?t help|doesn'?t help|bekaar|faltu|samajh nahi (aa|raha)|madad nahi|kuch nahi hua)\b/i;

/** The user is unhappy with the answers (a reason to offer a person). */
export function soundsDissatisfied(text: string): boolean {
  return UNHAPPY.test(text);
}
