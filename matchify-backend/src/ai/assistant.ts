import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, HttpError, notFound } from '../errors.js';
import { parseId } from '../venues/access.js';
import { reliabilityOf, LOW_RELIABILITY } from '../people/reliability.js';
import { aiCall } from './client.js';
import { injuryRisk } from './injury.js';
import { personalSuggestions } from './suggestions.js';
import { recommendFor } from './recommendations.js';

/*
 * The chat assistant (proposal 6.14, "Chatbot Support Module"): a hybrid of scripted flows and an LLM.
 *   1. The AI service classifies the question (22 intents, English and Roman Urdu). Without the AI service, a keyword
 *      matcher stands in, so the assistant still works.
 *   2. Confident (>= 0.65): a scripted answer built from the user's own live data (their bookings, wallet, reliability,
 *      injury risk, suggestions), with buttons that open the right page.
 *   3. Not confident: the LLM, given only this user's facts; without an LLM, "did you mean" choices.
 *   4. Complaints and "talk to a person": a support ticket with an automatic priority and the transcript attached.
 * Every question is stored with its intent and confidence, so real questions can retrain the classifier (an admin can
 * label the uncertain ones), and users can mark answers helpful.
 */

export const CONFIDENCE_THRESHOLD = 0.65;
const RATE_LIMIT = { messages: 30, minutes: 5 };

type Lang = 'en' | 'ur' | 'ur-roman';
type Role = 'player' | 'team_captain' | 'ground_owner' | 'facility_staff' | 'admin';

export interface Action {
  label: string;
  path?: string;
  /** Sends this text as the user's next message. */
  say?: string;
  /** Opens the "raise a support ticket" step. */
  handoff?: { category: string; priority: 'low' | 'medium' | 'high' };
}

export interface Reply {
  text: string;
  actions?: Action[];
}

interface Ctx {
  userId: string;
  name: string;
  role: Role;
  lang: Lang;
  db: Queryable;
}

const ur = (c: Ctx) => c.lang !== 'en';
const t = (c: Ctx, en: string, roman: string) => (ur(c) ? roman : en);
const pkr = (n: number) => `PKR ${Math.round(n).toLocaleString('en-US')}`;
const isOwner = (r: Role) => r === 'ground_owner' || r === 'facility_staff';

export const INTENT_LABELS: Record<string, string> = {
  greeting: 'Say hello', thanks_bye: 'Thanks', book_venue: 'Booking a court', my_bookings: 'My bookings', cancel_booking: 'Cancelling a booking',
  refund_payment: 'Refunds and payments', pricing: 'Prices', find_match: 'Finding players or a match', wallet: 'My wallet',
  reliability: 'My reliability score', injury_risk: 'Rest and injury tips', tournaments: 'Tournaments', teams: 'Teams', rivals: 'Rivals and rematches',
  recommend_venue: 'Suggest a place to play', owner_add_facility: 'Listing my facility', owner_slots: 'Slots and pricing', owner_payouts: 'My earnings',
  owner_staff: 'Front-desk staff', complaint: 'Report a problem', human_agent: 'Talk to support', account_help: 'My account',
};

// ------------------------------------------------------------------ fallback classifier (no AI service)
const KEYWORDS: [string, RegExp][] = [
  ['human_agent', /\b(human|agent|support|insaan|real person|customer service)\b/i],
  ['complaint', /\b(complain|complaint|shikayat|rude|dirty|unsafe|report|bad experience|closed when)\b/i],
  ['cancel_booking', /\b(cancel|cancell?ation|reschedule)\b/i],
  ['refund_payment', /\b(refund|paise wapas|money back|charged|payment|pay)\b/i],
  ['wallet', /\b(wallet|balance|top ?up|recharge)\b/i],
  ['reliability', /\b(reliab|score|no[- ]?show|absent)\b/i],
  ['injury_risk', /\b(injur|rest day|too much|fatigue|tired)\b/i],
  ['rivals', /\b(rival|rematch|challenge|head to head)\b/i],
  ['tournaments', /\b(tournament|league|fixture|knockout)\b/i],
  ['teams', /\b(team|squad|captain)\b/i],
  ['find_match', /\b(players?|teammates?|join (a )?match|find (a )?match|khelne)\b/i],
  ['my_bookings', /\b(my bookings?|upcoming|next booking|meri bookings?|booking status)\b/i],
  ['pricing', /\b(price|cost|rate|kitn[ae]|how much|discount|peak)\b/i],
  ['recommend_venue', /\b(suggest|recommend|best|near me|nearby|qareeb)\b/i],
  ['owner_staff', /\b(staff|receptionist|employee)\b/i],
  ['owner_payouts', /\b(payout|earning|withdraw|revenue)\b/i],
  ['owner_slots', /\b(slots?|pricing rule|generate)\b/i],
  ['owner_add_facility', /\b(list my|add (my )?facility|approval|my ground)\b/i],
  ['account_help', /\b(password|login|log in|account|profile|email)\b/i],
  ['book_venue', /\b(book|reserve|booking)\b/i],
  ['thanks_bye', /\b(thanks?|thank you|shukriya|bye|allah hafiz)\b/i],
  ['greeting', /^(hi+|hello|hey|salam|assalam|aoa)\b/i],
];

export function keywordIntent(text: string): string | null {
  for (const [intent, re] of KEYWORDS) if (re.test(text)) return intent;
  return null;
}

export function detectLanguage(text: string): Lang {
  if (/[؀-ۿ]/.test(text)) return 'ur';
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  const roman = new Set(['kya', 'hai', 'hain', 'mujhe', 'mera', 'meri', 'kaise', 'kahan', 'kab', 'kyun', 'nahi', 'karna', 'karni', 'chahiye', 'kitna', 'kitne', 'aap', 'batao', 'paise', 'kal', 'aaj', 'acha', 'koi', 'milega', 'shukriya', 'karo', 'kar']);
  const hits = words.filter((w) => roman.has(w)).length;
  return hits >= 1 && hits / Math.max(words.length, 1) >= 0.15 ? 'ur-roman' : 'en';
}

// ------------------------------------------------------------------ scripted answers, from the user's live data
async function upcomingBookings(c: Ctx, limit = 3) {
  const { rows } = await c.db.query<{ booking_id: string; ground_name: string; court_name: string; d: string; st: string; booking_status: string; payment_status: string | null; ground_id: string; free_hours: number }>(
    `SELECT b.booking_id, g.ground_name, ct.court_name, to_char(s.slot_date, 'Dy DD Mon') AS d, to_char(s.start_time, 'HH12:MI AM') AS st, b.booking_status,
            (SELECT p.payment_status FROM payments p WHERE p.booking_id = b.booking_id ORDER BY p.payment_id DESC LIMIT 1) AS payment_status,
            g.ground_id, coalesce(obs.free_cancellation_hours, 24) AS free_hours
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts ct ON ct.court_id = s.court_id JOIN grounds g ON g.ground_id = ct.ground_id
       LEFT JOIN owner_booking_settings obs ON obs.owner_id = g.owner_id
      WHERE b.user_id = $1 AND b.booking_status IN ('Pending', 'Confirmed') AND (s.slot_date + s.start_time) > app_now()
      ORDER BY s.slot_date, s.start_time LIMIT $2`,
    [c.userId, limit],
  );
  return rows;
}

const HANDLERS: Record<string, (c: Ctx) => Promise<Reply>> = {
  async greeting(c) {
    return {
      text: t(c, `Hi ${c.name}! I can help with bookings, payments, finding players, teams and your reliability score. What do you need?`, `Assalam o alaikum ${c.name}! Main bookings, payments, players dhoondne aur aap ke reliability score mein madad kar sakta hoon. Kya chahiye?`),
      actions: isOwner(c.role)
        ? [{ label: 'Pending requests', say: 'show my bookings' }, { label: 'Slots and pricing', say: 'how do I set peak pricing' }, { label: 'Talk to support', say: 'talk to a human' }]
        : [{ label: 'Book a court', say: 'how do I book a court' }, { label: 'My bookings', say: 'show my bookings' }, { label: 'Find a match', say: 'find a match I can join' }],
    };
  },
  async thanks_bye(c) {
    return { text: t(c, 'You’re welcome! Have a great game.', 'Koi baat nahi! Acha khelein.') };
  },
  async book_venue(c) {
    const { suggestions } = await personalSuggestions(c.userId, null, 1, c.db).catch(() => ({ suggestions: [] }));
    const s = suggestions[0];
    const hint = s ? t(c, ` Your usual time is open: ${s.facilityName}, ${s.date} at ${s.startTime} (${pkr(s.price)}).`, ` Aap ka usual time khula hai: ${s.facilityName}, ${s.date} ${s.startTime} (${pkr(s.price)}).`) : '';
    return {
      text: t(c, 'Open Discover, pick a facility, choose a free time and pay by wallet, bank transfer or at the venue.', 'Discover kholein, facility chunein, khali time select karein aur wallet, bank transfer ya venue par cash se pay karein.') + hint,
      actions: [{ label: t(c, 'Open Discover', 'Discover kholein'), path: '/discover' }, ...(s ? [{ label: s.facilityName, path: `/discover/${s.facilityId}?date=${s.date}` }] : [])],
    };
  },
  async my_bookings(c) {
    if (isOwner(c.role)) {
      const { rows } = await c.db.query<{ pending: number; today: number }>(
        `SELECT count(*) FILTER (WHERE b.booking_status = 'Pending' AND s.slot_date >= app_now()::date)::int AS pending,
                count(*) FILTER (WHERE b.booking_status IN ('Pending', 'Confirmed') AND s.slot_date = app_now()::date)::int AS today
           FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts ct ON ct.court_id = s.court_id
          WHERE manages_ground(ct.ground_id, $1)`,
        [c.userId],
      );
      return {
        text: t(c, `You have ${rows[0]!.today} bookings today and ${rows[0]!.pending} waiting for confirmation.`, `Aaj ${rows[0]!.today} bookings hain aur ${rows[0]!.pending} confirmation ka intezar kar rahi hain.`),
        actions: [{ label: t(c, 'Pending requests', 'Pending requests'), path: '/bookings?status=pending' }, { label: 'Schedule', path: '/schedule' }],
      };
    }
    const list = await upcomingBookings(c);
    if (!list.length) return { text: t(c, 'You have no upcoming bookings.', 'Aap ki koi upcoming booking nahi hai.'), actions: [{ label: t(c, 'Book a court', 'Court book karein'), path: '/discover' }] };
    const lines = list.map((b) => `• ${b.ground_name}, ${b.court_name}: ${b.d} ${b.st} (${b.booking_status === 'Pending' ? t(c, 'waiting for the facility', 'facility ka intezar') : t(c, 'confirmed', 'confirmed')}${b.payment_status === 'Paid' ? t(c, ', paid', ', paid') : ''})`);
    return { text: `${t(c, 'Your next bookings:', 'Aap ki agli bookings:')}\n${lines.join('\n')}`, actions: [{ label: t(c, 'My bookings', 'Meri bookings'), path: '/my-bookings' }] };
  },
  async cancel_booking(c) {
    const next = (await upcomingBookings(c, 1))[0];
    const policy = next
      ? t(c, ` ${next.ground_name} lets you cancel free up to ${next.free_hours} hours before.`, ` ${next.ground_name} mein ${next.free_hours} ghante pehle tak cancel free hai.`)
      : '';
    return {
      text: t(c, 'Open My bookings, choose the booking and press Cancel. Wallet payments come back to your wallet straight away; cash and bank transfers are refunded by the facility.', 'My bookings kholein, booking chunein aur Cancel dabayein. Wallet payment foran wallet mein wapas aati hai; cash aur bank transfer facility wapas karti hai.') + policy,
      actions: [{ label: t(c, 'My bookings', 'Meri bookings'), path: '/my-bookings' }],
    };
  },
  async refund_payment(c) {
    const { rows } = await c.db.query<{ refunded: number; pending: number }>(
      `SELECT count(*) FILTER (WHERE p.payment_status = 'Refunded' AND p.refunded_at > now() - interval '30 days')::int AS refunded,
              count(*) FILTER (WHERE p.payment_status = 'Pending')::int AS pending
         FROM payments p WHERE p.user_id = $1`,
      [c.userId],
    );
    const r = rows[0]!;
    const status = r.refunded || r.pending ? t(c, ` You have ${r.refunded} refund${r.refunded === 1 ? '' : 's'} in the last 30 days and ${r.pending} payment${r.pending === 1 ? '' : 's'} still pending.`, ` Pichle 30 din mein ${r.refunded} refund aur ${r.pending} pending payment.`) : '';
    return {
      text: t(c, 'You can pay from your Matchify wallet (instant), by bank transfer (the facility confirms it) or in cash at the venue. Refunds to the wallet are instant; cash and transfer refunds come from the facility.', 'Aap wallet (foran), bank transfer (facility confirm karti hai) ya venue par cash se pay kar sakte hain. Wallet refund foran hota hai; cash aur transfer refund facility deti hai.') + status,
      actions: [{ label: 'Wallet', path: '/wallet' }, { label: t(c, 'Still a problem?', 'Masla hal nahi hua?'), handoff: { category: 'payment', priority: 'high' } }],
    };
  },
  async pricing(c) {
    const { rows } = await c.db.query<{ min: number | null; max: number | null }>(
      `SELECT min(ct.price_per_hour)::float AS min, max(ct.price_per_hour)::float AS max FROM courts ct JOIN grounds g ON g.ground_id = ct.ground_id
        WHERE ct.court_status = 'active' AND g.approval_status = 'approved' AND g.operating_status = 'active'`,
    );
    const r = rows[0]!;
    const range = r.min ? t(c, `Courts on Matchify cost ${pkr(r.min)} to ${pkr(r.max!)} an hour.`, `Matchify par courts ${pkr(r.min)} se ${pkr(r.max!)} fi ghanta hain.`) : '';
    return {
      text: `${range} ${t(c, 'Each facility sets its own prices, and some charge more at busy times (peak pricing) or less at quiet ones. The price you see on a slot is what you pay.', 'Har facility apni qeemat rakhti hai; kuch rush ke waqt zyada (peak pricing) aur khali waqt kam leti hain. Slot par jo price hai wohi dena hai.')}`.trim(),
      actions: [{ label: t(c, 'Cheapest first', 'Sab se sasta'), path: '/discover?sort=price_asc' }],
    };
  },
  async find_match(c) {
    const { rows } = await c.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM matches m JOIN bookings b ON b.booking_id = m.booking_id JOIN slots s ON s.slot_id = b.slot_id
        WHERE m.match_status = 'Open' AND (s.slot_date + s.start_time) > app_now() AND s.slot_date <= app_now()::date + 7
          AND (SELECT count(*) FROM match_players mp WHERE mp.match_id = m.match_id AND mp.player_status = 'Active') < m.max_players`,
    );
    return {
      text: t(c, `There ${rows[0]!.n === 1 ? 'is 1 open match' : `are ${rows[0]!.n} open matches`} this week. Ask to join one, or turn your own booking into a match and the organizer page will suggest players who fit.`, `Is hafte ${rows[0]!.n} open matches hain. Kisi mein join karne ki request bhejein, ya apni booking ko match banayein — hum munasib players suggest karenge.`),
      actions: [{ label: t(c, 'Find a match', 'Match dhoondein'), path: '/matches' }],
    };
  },
  async wallet(c) {
    const { rows } = await c.db.query<{ balance: number }>('SELECT coalesce(wallet_balance, 0)::float AS balance FROM users WHERE user_id = $1', [c.userId]);
    return {
      text: t(c, `Your wallet balance is ${pkr(rows[0]!.balance)}. Top up from the Wallet page and pay for bookings in one tap; refunds come back here instantly.`, `Aap ke wallet mein ${pkr(rows[0]!.balance)} hain. Wallet page se top up karein; refunds foran yahan aate hain.`),
      actions: [{ label: 'Wallet', path: '/wallet' }],
    };
  },
  async reliability(c) {
    const r = (await reliabilityOf([c.userId], c.db))[c.userId];
    if (!r) return { text: t(c, 'I couldn’t find your score.', 'Aap ka score nahi mila.') };
    const low = r.score < LOW_RELIABILITY;
    return {
      text: t(
        c,
        `Your reliability score is ${r.score}/100: you turned up ${r.attended} time${r.attended === 1 ? '' : 's'} and missed ${r.noShows}. Everyone starts at 80; a no-show counts double, and good reviews from other players add a little.${low ? ' Below 40 you can’t pay at the venue until it recovers: turning up to a few prepaid bookings brings it back.' : ''}`,
        `Aap ka reliability score ${r.score}/100 hai: ${r.attended} dafa aaye aur ${r.noShows} dafa nahi aaye. Har koi 80 se shuru karta hai; no-show double count hota hai.${low ? ' 40 se kam par venue par cash payment band hai jab tak score theek na ho.' : ''}`,
      ),
      actions: [{ label: t(c, 'My profile', 'Mera profile'), path: '/settings/profile' }],
    };
  },
  async injury_risk(c) {
    const risk = await injuryRisk(c.userId, undefined, c.db);
    const signals = risk.signals.map((s) => s.text).join(', ');
    return {
      text: t(
        c,
        `This week: ${risk.week.sessions} session${risk.week.sessions === 1 ? '' : 's'} (${risk.week.hours} hours). Load level: ${risk.level}.${signals ? ` Why: ${signals}.` : ''} ${risk.advice ?? 'Nothing to worry about.'} This is a guide from how often you play, not medical advice, and it never stops a booking.`,
        `Is hafte: ${risk.week.sessions} sessions (${risk.week.hours} ghante). Level: ${risk.level}. ${risk.level === 'Low' ? 'Fikar ki koi baat nahi.' : 'Aaram ka ek din zaroor rakhein.'} Yeh medical mashwara nahi, aur booking kabhi nahi rokta.`,
      ),
    };
  },
  async tournaments(c) {
    const { rows } = await c.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM tournaments WHERE tournament_status = 'Open' AND tournament_start > app_now()::date`);
    return {
      text: t(c, `${rows[0]!.n} tournament${rows[0]!.n === 1 ? ' is' : 's are'} open for registration. Captains register their team; knockouts need a winner each game, leagues give 3 points a win and 1 a draw.`, `${rows[0]!.n} tournaments mein registration khuli hai. Captain team register karta hai.`),
      actions: [{ label: t(c, 'Tournaments', 'Tournaments'), path: '/tournaments' }],
    };
  },
  async teams(c) {
    return {
      text: t(c, 'Team captains create teams and invite players; players can also ask to join. A team can have up to 20 members.', 'Captain team banata hai aur players ko invite karta hai; players join request bhi bhej sakte hain. Zyada se zyada 20 members.'),
      actions: [{ label: t(c, 'Teams', 'Teams'), path: '/teams' }],
    };
  },
  async rivals(c) {
    return {
      text: t(c, 'Teams that played each other twice, or once in a close game, become rivals. The Rivals page shows your head-to-head record and suggests a rematch time and place that suit both captains.', 'Jo teams do dafa, ya ek dafa qareebi muqable mein khel chuki hon, rivals ban jati hain. Rivals page par head-to-head aur rematch ka mashwara milta hai.'),
      actions: [{ label: t(c, 'Rivals', 'Rivals'), path: '/rivals' }],
    };
  },
  async recommend_venue(c) {
    const recs = await recommendFor(c.userId, null, 3).catch(() => []);
    if (!recs.length) return { text: t(c, 'Have a look at Discover: you can sort by rating or distance.', 'Discover dekhein: rating ya distance se sort kar sakte hain.'), actions: [{ label: 'Discover', path: '/discover' }] };
    return {
      text: `${t(c, 'You might like:', 'Shayad aap ko pasand aayein:')}\n${recs.map((r) => `• ${r.facility.name} (${r.facility.area})`).join('\n')}`,
      actions: recs.map((r) => ({ label: r.facility.name, path: `/discover/${r.facility.id}` })),
    };
  },
  async owner_add_facility(c) {
    if (c.role !== 'ground_owner') {
      return { text: t(c, 'To list a facility you need an owner account: sign up as a Ground Owner, add your facility and courts, and an admin approves it, usually within a day.', 'Facility list karne ke liye Ground Owner account banayein, facility aur courts add karein; admin aam tor par ek din mein approve karta hai.') };
    }
    const { rows } = await c.db.query<{ pending: number; rejected: number }>(
      `SELECT count(*) FILTER (WHERE approval_status = 'pending')::int AS pending, count(*) FILTER (WHERE approval_status = 'rejected')::int AS rejected FROM grounds WHERE owner_id = $1`,
      [c.userId],
    );
    const r = rows[0]!;
    return {
      text: t(c, `Add your facility, then at least one court; an admin reviews it.${r.pending ? ` ${r.pending} of yours ${r.pending === 1 ? 'is' : 'are'} waiting for review.` : ''}${r.rejected ? ` ${r.rejected} ${r.rejected === 1 ? 'was' : 'were'} rejected: edit it with the admin’s note in mind and it goes back for review.` : ''} Place it on the map so players can find you by distance.`, `Facility aur kam az kam ek court add karein; admin review karta hai.${r.pending ? ` ${r.pending} review mein hain.` : ''}`),
      actions: [{ label: 'Facilities', path: '/facilities' }],
    };
  },
  async owner_slots(c) {
    return {
      text: t(c, 'Create slots on Schedule (one at a time, or “Generate slots” for a range of days). Pricing rules charge more at busy times or less at quiet ones, and Booking rules set auto-confirm, advance payment and the free-cancellation window.', 'Schedule par slots banayein (ya “Generate slots”). Pricing rules se rush waqt ka rate, aur Booking rules se auto-confirm aur cancellation set karein.'),
      actions: [{ label: 'Schedule', path: '/schedule' }, { label: 'Pricing', path: '/pricing' }, { label: t(c, 'Booking rules', 'Booking rules'), path: '/settings/booking' }],
    };
  },
  async owner_payouts(c) {
    const { rows } = await c.db.query<{ balance: number }>('SELECT coalesce(wallet_balance, 0)::float AS balance FROM users WHERE user_id = $1', [c.userId]);
    return {
      text: t(c, `Wallet payments reach your Matchify wallet when a session is completed; your balance is ${pkr(rows[0]!.balance)}. Withdraw from the Wallet page, and download revenue reports under Reports.`, `Wallet payments session complete hone par aap ke wallet mein aati hain; balance ${pkr(rows[0]!.balance)}. Wallet page se withdraw karein.`),
      actions: [{ label: 'Wallet', path: '/wallet' }, { label: 'Reports', path: '/reports' }],
    };
  },
  async owner_staff(c) {
    return {
      text: t(c, 'On the Staff page, add your front desk with their name, a work email and mobile number. They get a link to set a password and can then confirm bookings, take cash and record attendance, but never see your revenue or settings.', 'Staff page par front desk ko add karein; unhein password set karne ka link milta hai. Woh bookings sambhal sakte hain magar revenue nahi dekh sakte.'),
      actions: [{ label: 'Staff', path: '/staff' }],
    };
  },
  async complaint(c) {
    return {
      text: t(c, 'Sorry about that. Tell me what happened in a sentence or two, then raise a ticket: our team reads every one, and urgent ones (safety, money) go first.', 'Maazrat. Kya hua, mukhtasar batayein aur ticket banayein: hamari team har ticket parhti hai.'),
      actions: [{ label: t(c, 'Raise a ticket', 'Ticket banayein'), handoff: { category: 'complaint', priority: 'high' } }],
    };
  },
  async human_agent(c) {
    return {
      text: t(c, 'I’ll pass this to our support team with our conversation attached. They usually reply within a day.', 'Main yeh support team ko bhej deta hoon, hamari baat-cheet ke sath. Woh aam tor par ek din mein jawab dete hain.'),
      actions: [{ label: t(c, 'Contact support', 'Support se rabta'), handoff: { category: 'general', priority: 'medium' } }],
    };
  },
  async account_help(c) {
    return {
      text: t(c, 'Profile, password, signed-in devices and closing your account are under Settings. Forgot your password? Use “Forgot password” on the sign-in page.', 'Profile, password aur devices Settings mein hain. Password bhool gaye? Sign-in page par “Forgot password” use karein.'),
      actions: [{ label: 'Settings', path: '/settings/profile' }],
    };
  },
};

/** Facts the LLM may use: only this user's own data. */
async function factsFor(c: Ctx): Promise<string[]> {
  const facts: string[] = [`Matchify supports wallet, bank transfer and cash-at-venue payments; card payments aren't available yet.`];
  if (!isOwner(c.role) && c.role !== 'admin') {
    const [bookings, rel] = await Promise.all([upcomingBookings(c).catch(() => []), reliabilityOf([c.userId], c.db).catch(() => ({}) as Record<string, { score: number }>)]);
    if (bookings.length) facts.push(`Upcoming bookings: ${bookings.map((b) => `${b.ground_name} ${b.d} ${b.st} (${b.booking_status})`).join('; ')}`);
    else facts.push('No upcoming bookings.');
    const r = rel[c.userId];
    if (r) facts.push(`Reliability score ${r.score}/100 (below 40 means no cash payments).`);
  }
  return facts;
}

// ------------------------------------------------------------------ conversation flow
interface Classified {
  intent: string | null;
  confidence: number;
  alternatives: string[];
  source: 'model' | 'keywords';
}

async function classify(text: string): Promise<Classified> {
  const r = await aiCall<{ intent: string; confidence: number; alternatives: { intent: string; confidence: number }[] }>('/chatbot/classify', { message: text });
  if (r) return { intent: r.intent, confidence: r.confidence, alternatives: r.alternatives.filter((a) => a.confidence >= 0.08).map((a) => a.intent), source: 'model' };
  const k = keywordIntent(text);
  return { intent: k, confidence: k ? 0.7 : 0, alternatives: [], source: 'keywords' };
}

export async function respond(c: Ctx, text: string, history: { role: 'user' | 'assistant'; content: string }[]): Promise<{ reply: Reply; intent: string | null; confidence: number; route: 'script' | 'llm' | 'clarify' | 'fallback' }> {
  const cls = await classify(text);
  // Owners asking about "my bookings" etc. get owner answers; players asking owner things get pointed the right way.
  if (cls.intent && cls.confidence >= CONFIDENCE_THRESHOLD && HANDLERS[cls.intent]) {
    return { reply: await HANDLERS[cls.intent]!(c), intent: cls.intent, confidence: cls.confidence, route: 'script' };
  }
  const llm = await aiCall<{ reply: string | null }>(
    '/chatbot/reply',
    { message: text, language: c.lang, name: c.name, role: c.role, facts: await factsFor(c), history },
    { timeoutMs: 15_000 },
  );
  if (llm?.reply) {
    return { reply: { text: llm.reply, actions: [{ label: t(c, 'Talk to support', 'Support se baat'), handoff: { category: 'general', priority: 'low' } }] }, intent: cls.intent, confidence: cls.confidence, route: 'llm' };
  }
  const options = [cls.intent, ...cls.alternatives].filter((i): i is string => !!i && !!INTENT_LABELS[i]).slice(0, 3);
  if (options.length) {
    return {
      reply: {
        text: t(c, 'I’m not sure I understood. Did you mean one of these?', 'Mujhe yaqeen nahi ke main samjha. Kya aap ka matlab in mein se koi hai?'),
        actions: [...options.map((i) => ({ label: INTENT_LABELS[i]!, say: INTENT_LABELS[i]! })), { label: t(c, 'Talk to support', 'Support se baat'), handoff: { category: 'general', priority: 'low' as const } }],
      },
      intent: cls.intent,
      confidence: cls.confidence,
      route: 'clarify',
    };
  }
  return {
    reply: {
      text: t(c, 'I can only help with Matchify: bookings, payments, players, teams, tournaments and facilities. Could you rephrase that?', 'Main sirf Matchify ke baare mein madad kar sakta hoon: bookings, payments, players, teams aur facilities. Dobara likhein?'),
      actions: [{ label: t(c, 'Talk to support', 'Support se baat'), handoff: { category: 'general', priority: 'low' } }],
    },
    intent: cls.intent,
    confidence: cls.confidence,
    route: 'fallback',
  };
}

/** A notification that opens a page. */
async function notifyLink(db: Queryable, userId: string, title: string, message: string, link: string): Promise<void> {
  // Two statements: an UPDATE can't see a row inserted by a function called inside that same UPDATE.
  const { rows } = await db.query<{ notification_id: string }>(`SELECT notification_id FROM create_notification($1, 'system', $2, $3)`, [userId, title, message]);
  if (rows[0]) await db.query('UPDATE notifications SET link = $2 WHERE notification_id = $1', [rows[0].notification_id, link]);
}

// ------------------------------------------------------------------ routes
export const assistantRouter = Router();
assistantRouter.use(requireAuth);

async function ownConversation(db: Queryable, id: string, userId: string) {
  const { rows } = await db.query<{ conversation_id: string }>('SELECT conversation_id FROM assistant_conversations WHERE conversation_id = $1 AND user_id = $2', [id, userId]);
  if (!rows[0]) throw notFound('That conversation no longer exists.');
}

async function profile(db: Queryable, userId: string) {
  const { rows } = await db.query<{ first_name: string }>('SELECT first_name FROM users WHERE user_id = $1', [userId]);
  return rows[0]?.first_name ?? 'there';
}

interface MessageRow {
  message_id: string;
  sender: 'user' | 'assistant';
  body: string;
  route: string | null;
  helpful: boolean | null;
  created_at: Date;
}

function toMessage(r: MessageRow) {
  let text = r.body;
  let actions: Action[] | undefined;
  if (r.sender === 'assistant') {
    try {
      const parsed = JSON.parse(r.body) as Reply;
      text = parsed.text;
      actions = parsed.actions;
    } catch {
      // plain text
    }
  }
  return { id: r.message_id, sender: r.sender, text, ...(actions?.length ? { actions } : {}), ...(r.route ? { route: r.route } : {}), ...(r.helpful !== null ? { helpful: r.helpful } : {}), createdAt: r.created_at.toISOString() };
}

/** The latest conversation (to reopen the chat where the user left it). */
assistantRouter.get('/conversation', async (req, res) => {
  const me = authOf(req).userId;
  const { rows } = await pool.query<{ conversation_id: string }>(
    `SELECT conversation_id FROM assistant_conversations WHERE user_id = $1 AND last_message_at > now() - interval '7 days' ORDER BY last_message_at DESC LIMIT 1`,
    [me],
  );
  if (!rows[0]) return void res.json({ conversationId: null, messages: [] });
  const { rows: msgs } = await pool.query<MessageRow>(
    `SELECT message_id, sender, body, route, helpful, created_at FROM assistant_messages WHERE conversation_id = $1 ORDER BY message_id DESC LIMIT 40`,
    [rows[0].conversation_id],
  );
  res.json({ conversationId: rows[0].conversation_id, messages: msgs.reverse().map(toMessage) });
});

const messageBody = z.object({
  message: z.string().trim().min(1, 'Type a message.').max(500, 'Keep it under 500 characters.'),
  conversationId: z.union([z.string(), z.number()]).transform(String).optional().nullable(),
});

assistantRouter.post('/messages', async (req, res) => {
  const auth = authOf(req);
  const body = messageBody.parse(req.body);
  const { rows: recent } = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM assistant_messages m JOIN assistant_conversations c ON c.conversation_id = m.conversation_id
      WHERE c.user_id = $1 AND m.sender = 'user' AND m.created_at > now() - make_interval(mins => $2)`,
    [auth.userId, RATE_LIMIT.minutes],
  );
  if (recent[0]!.n >= RATE_LIMIT.messages) throw new HttpError(429, 'You’re sending messages very quickly. Wait a few minutes and try again.');

  const lang = detectLanguage(body.message);
  let conversationId = body.conversationId ? parseId(body.conversationId, 'Conversation') : null;
  if (conversationId) await ownConversation(pool, conversationId, auth.userId);
  else {
    const { rows } = await pool.query<{ conversation_id: string }>('INSERT INTO assistant_conversations (user_id, language) VALUES ($1, $2) RETURNING conversation_id', [auth.userId, lang]);
    conversationId = rows[0]!.conversation_id;
  }
  const { rows: hist } = await pool.query<{ sender: 'user' | 'assistant'; body: string }>(
    `SELECT sender, body FROM (SELECT message_id, sender, body FROM assistant_messages WHERE conversation_id = $1 ORDER BY message_id DESC LIMIT 6) x ORDER BY message_id`,
    [conversationId],
  );
  const history = hist.map((h) => ({ role: h.sender, content: h.sender === 'assistant' ? (() => { try { return (JSON.parse(h.body) as Reply).text; } catch { return h.body; } })() : h.body }));

  const ctx: Ctx = { userId: auth.userId, name: await profile(pool, auth.userId), role: auth.role as Role, lang, db: pool };
  const out = await respond(ctx, body.message, history);

  const saved = await withTransaction(async (db) => {
    const { rows: u } = await db.query<MessageRow>(
      `INSERT INTO assistant_messages (conversation_id, sender, body, intent, confidence, route) VALUES ($1, 'user', $2, $3, $4, $5)
       RETURNING message_id, sender, body, route, helpful, created_at`,
      [conversationId, body.message, out.intent, out.confidence, out.route],
    );
    const { rows: a } = await db.query<MessageRow>(
      `INSERT INTO assistant_messages (conversation_id, sender, body, intent, route) VALUES ($1, 'assistant', $2, $3, $4)
       RETURNING message_id, sender, body, route, helpful, created_at`,
      [conversationId, JSON.stringify(out.reply), out.intent, out.route],
    );
    await db.query('UPDATE assistant_conversations SET last_message_at = now(), language = $2 WHERE conversation_id = $1', [conversationId, lang]);
    return [u[0]!, a[0]!];
  });
  res.status(201).json({ conversationId, messages: saved.map(toMessage), intent: out.intent, route: out.route });
});

/** "Was this helpful?" on an answer. Stored on the question too, so helpful pairs can teach the classifier. */
assistantRouter.patch('/messages/:id/feedback', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Message');
  const { helpful } = z.object({ helpful: z.boolean() }).parse(req.body);
  const { rows } = await pool.query<{ conversation_id: string }>(
    `SELECT m.conversation_id FROM assistant_messages m JOIN assistant_conversations c ON c.conversation_id = m.conversation_id
      WHERE m.message_id = $1 AND c.user_id = $2 AND m.sender = 'assistant'`,
    [id, me],
  );
  if (!rows[0]) throw notFound('That message no longer exists.');
  await pool.query('UPDATE assistant_messages SET helpful = $2 WHERE message_id = $1', [id, helpful]);
  await pool.query(
    `UPDATE assistant_messages SET helpful = $3 WHERE message_id = (SELECT max(message_id) FROM assistant_messages WHERE conversation_id = $1 AND sender = 'user' AND message_id < $2)`,
    [rows[0].conversation_id, id, helpful],
  );
  res.json({ success: true });
});

const PRIORITY_BY_CATEGORY: Record<string, 'low' | 'medium' | 'high'> = { payment: 'high', complaint: 'high', safety: 'high', account: 'medium', general: 'medium' };

/** Raise a support ticket from the chat, with the conversation attached and a priority from what it's about. */
assistantRouter.post('/handoff', async (req, res) => {
  const me = authOf(req).userId;
  const body = z
    .object({
      conversationId: z.union([z.string(), z.number()]).transform(String),
      category: z.enum(['general', 'payment', 'complaint', 'safety', 'account']).default('general'),
      details: z.string().trim().max(1000).optional(),
    })
    .parse(req.body);
  const conversationId = parseId(body.conversationId, 'Conversation');
  await ownConversation(pool, conversationId, me);
  const { rows: open } = await pool.query<{ ticket_id: string }>(`SELECT ticket_id FROM support_tickets WHERE conversation_id = $1 AND status IN ('open', 'in_progress')`, [conversationId]);
  if (open[0]) throw conflict(`Ticket #${open[0].ticket_id} for this conversation is already with our team.`);
  const { rows: msgs } = await pool.query<{ sender: string; body: string; intent: string | null }>(
    `SELECT sender, body, intent FROM assistant_messages WHERE conversation_id = $1 ORDER BY message_id DESC LIMIT 20`,
    [conversationId],
  );
  const userMsgs = msgs.filter((m) => m.sender === 'user');
  const text = `${body.details ?? ''} ${userMsgs.map((m) => m.body).join(' ')}`.toLowerCase();
  // Automatic priority: safety and money first.
  const category = /unsafe|injur|hurt|fight|abus|harass|threat/.test(text) ? 'safety' : body.category;
  const priority = PRIORITY_BY_CATEGORY[category] ?? 'medium';
  const subject = (body.details || userMsgs.at(-1)?.body || 'Help needed').replace(/\s+/g, ' ').slice(0, 120);
  const ticket = await withTransaction(async (db) => {
    const { rows } = await db.query<{ ticket_id: string }>(
      `INSERT INTO support_tickets (user_id, subject, description, category, priority, status, conversation_id)
       VALUES ($1, $2, $3, $4, $5, 'open', $6) RETURNING ticket_id`,
      [me, subject, body.details || 'Raised from the chat assistant. See the attached conversation.', category, priority, conversationId],
    );
    const id = rows[0]!.ticket_id;
    const reply: Reply = { text: `Ticket #${id} is with our support team (${priority} priority). We’ll reply in your notifications.` };
    await db.query(`INSERT INTO assistant_messages (conversation_id, sender, body, route) VALUES ($1, 'assistant', $2, 'handoff')`, [conversationId, JSON.stringify(reply)]);
    const { rows: admins } = await db.query<{ user_id: string }>(
      `SELECT DISTINCT ur.user_id FROM user_roles ur JOIN roles r ON r.role_id = ur.role_id JOIN users u ON u.user_id = ur.user_id
        WHERE lower(r.role_name) IN ('admin', 'administrator') AND u.is_active`,
    );
    for (const a of admins) await notifyLink(db, a.user_id, `New ${priority}-priority support ticket`, `#${id}: ${subject}`, '/support');
    return { id, priority, category };
  });
  res.status(201).json(ticket);
});

// ------------------------------------------------------------------ support tickets
export const supportRouter = Router();
supportRouter.use(requireAuth);

interface TicketRow {
  ticket_id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  subject: string;
  description: string;
  category: string;
  status: string;
  priority: string;
  resolution_note: string | null;
  created_at: Date;
  updated_at: Date;
  resolved_at: Date | null;
  conversation_id: string | null;
}

const TICKET_SELECT = `
  SELECT st.ticket_id, st.user_id, concat_ws(' ', u.first_name, u.last_name) AS user_name, u.email AS user_email, st.subject, st.description,
         st.category, st.status, st.priority, st.resolution_note, st.created_at, st.updated_at, st.resolved_at, st.conversation_id
    FROM support_tickets st JOIN users u ON u.user_id = st.user_id`;

function toTicket(r: TicketRow, admin: boolean) {
  return {
    id: r.ticket_id,
    subject: r.subject,
    description: r.description,
    category: r.category,
    status: r.status,
    priority: r.priority,
    ...(r.resolution_note ? { resolutionNote: r.resolution_note } : {}),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    ...(r.resolved_at ? { resolvedAt: r.resolved_at.toISOString() } : {}),
    ...(admin ? { user: { id: r.user_id, name: r.user_name, email: r.user_email } } : {}),
  };
}

supportRouter.get('/tickets', async (req, res) => {
  const auth = authOf(req);
  const admin = auth.role === 'admin';
  const q = z.object({ status: z.enum(['open', 'in_progress', 'resolved', 'all']).optional() }).parse(req.query);
  const status = q.status && q.status !== 'all' ? q.status : null;
  const { rows } = await pool.query<TicketRow>(
    `${TICKET_SELECT} WHERE ($1::boolean OR st.user_id = $2) AND ($3::text IS NULL OR st.status = $3)
      ORDER BY (st.status = 'resolved'), CASE st.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, st.created_at
      LIMIT 200`,
    [admin, auth.userId, status],
  );
  res.json(rows.map((r) => toTicket(r, admin)));
});

supportRouter.get('/tickets/:id', async (req, res) => {
  const auth = authOf(req);
  const admin = auth.role === 'admin';
  const id = parseId(req.params.id, 'Ticket');
  const { rows } = await pool.query<TicketRow>(`${TICKET_SELECT} WHERE st.ticket_id = $1 AND ($2::boolean OR st.user_id = $3)`, [id, admin, auth.userId]);
  if (!rows[0]) throw notFound('That ticket no longer exists.');
  const { rows: msgs } = rows[0].conversation_id
    ? await pool.query<MessageRow>(`SELECT message_id, sender, body, route, helpful, created_at FROM assistant_messages WHERE conversation_id = $1 ORDER BY message_id`, [rows[0].conversation_id])
    : { rows: [] as MessageRow[] };
  res.json({ ...toTicket(rows[0], admin), transcript: msgs.map(toMessage) });
});

supportRouter.patch('/tickets/:id', requireRole('admin'), async (req, res) => {
  const auth = authOf(req);
  const id = parseId(req.params.id, 'Ticket');
  const body = z
    .object({ status: z.enum(['open', 'in_progress', 'resolved']), note: z.string().trim().max(1000).optional() })
    .refine((b) => b.status !== 'resolved' || (b.note && b.note.length >= 5), { message: 'Write a short reply for the user (at least 5 characters).', path: ['note'] })
    .parse(req.body);
  const { rows } = await pool.query<TicketRow>(`${TICKET_SELECT} WHERE st.ticket_id = $1`, [id]);
  const tk = rows[0];
  if (!tk) throw notFound('That ticket no longer exists.');
  await withTransaction(async (db) => {
    await db.query(
      `UPDATE support_tickets SET status = $2::text, resolution_note = coalesce($3, resolution_note), assigned_to = $4,
              resolved_at = CASE WHEN $2::text = 'resolved' THEN now() ELSE NULL END
        WHERE ticket_id = $1`,
      [id, body.status, body.note ?? null, auth.userId],
    );
    if (body.status === 'resolved') {
      await notifyLink(db, tk.user_id, `Support ticket #${id} resolved`, body.note!, '/support');
    } else if (body.status === 'in_progress' && body.note) {
      await notifyLink(db, tk.user_id, `Update on support ticket #${id}`, body.note, '/support');
    }
  });
  const { rows: after } = await pool.query<TicketRow>(`${TICKET_SELECT} WHERE st.ticket_id = $1`, [id]);
  res.json(toTicket(after[0]!, true));
});

// ------------------------------------------------------------------ admin: questions to label (real data for retraining)
export const assistantAdminRouter = Router();
assistantAdminRouter.use(requireAuth, requireRole('admin'));

assistantAdminRouter.get('/questions', async (_req, res) => {
  const { rows } = await pool.query<{ message_id: string; body: string; intent: string | null; confidence: string | null; route: string | null; created_at: Date }>(
    `SELECT message_id, body, intent, confidence, route, created_at FROM assistant_messages
      WHERE sender = 'user' AND label_intent IS NULL AND (confidence IS NULL OR confidence < $1)
      ORDER BY created_at DESC LIMIT 50`,
    [CONFIDENCE_THRESHOLD],
  );
  res.json({
    intents: Object.entries(INTENT_LABELS).map(([id, label]) => ({ id, label })),
    questions: rows.map((r) => ({ id: r.message_id, text: r.body, guess: r.intent, confidence: r.confidence === null ? null : Number(r.confidence), route: r.route, createdAt: r.created_at.toISOString() })),
  });
});

assistantAdminRouter.patch('/questions/:id', async (req, res) => {
  const id = parseId(req.params.id, 'Question');
  const { intent } = z.object({ intent: z.string().refine((i) => i === 'ignore' || i in INTENT_LABELS, 'Choose a topic from the list.') }).parse(req.body);
  const { rowCount } = await pool.query(`UPDATE assistant_messages SET label_intent = $2 WHERE message_id = $1 AND sender = 'user'`, [id, intent === 'ignore' ? 'ignore' : intent]);
  if (!rowCount) throw notFound('That question no longer exists.');
  res.json({ success: true });
});

