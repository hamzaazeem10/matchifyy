import { config } from '../config.js';
import type { Queryable } from '../db.js';
import { LOW_RELIABILITY, reliabilityOf } from '../people/reliability.js';
import { injuryRisk } from '../ai/injury.js';
import { personalSuggestions } from '../ai/suggestions.js';
import { recommendFor } from '../ai/recommendations.js';
import type { Category, Priority } from './complaints.js';
import {
  endedBookings, isOwnerSide, ownerMonth, ownerToday, paymentSummary, pendingInvitations, upcomingBookings, walletBalance, type Role,
} from './context.js';
import { MAX_MEMBERS } from '../teams/routes.js';
import { dayLabel } from './dates.js';
import type { Entities } from './intents.js';
import { knowledgeText } from './knowledge.js';
import type { Lang } from './language.js';
import { catalogue, groundPrices, slotBookable } from './retrieval.js';
import { sportAnswer } from './sports.js';

/*
 * Scripted answers (confidence >= 0.65): written replies filled with the user's live data, with buttons that open the
 * right page. Every answer exists in English, Roman Urdu and Urdu. A few return `preferLlm` (an English fact that reads
 * better from the language model in the user's language) or null (nothing scripted fits: the model answers).
 */

export interface Action {
  label: string;
  path?: string;
  /** Sends this text as the user's next message. */
  say?: string;
  /** Opens the "send to support" step, pre-filled. */
  handoff?: { category: Category; priority: Priority; details?: string; escalate?: boolean };
}

export interface Reply {
  text: string;
  actions?: Action[];
  /** The text is correct but English-only or generic: let the language model phrase it when one is available. */
  preferLlm?: boolean;
}

export interface Ctx {
  /** Null for a visitor who isn't signed in. */
  userId: string | null;
  name: string;
  role: Role | 'guest';
  lang: Lang;
  db: Queryable;
  text: string;
  entities: Entities;
}

export const t = (c: { lang: Lang }, en: string, roman: string, ur: string) => (c.lang === 'ur' ? ur : c.lang === 'ur-roman' ? roman : en);
const pkr = (n: number) => `PKR ${Math.round(n).toLocaleString('en-US')}`;

export const support = (c: Ctx, category: Category = 'other', priority: Priority = 'low'): Action => ({
  label: t(c, 'Talk to support', 'Support se baat', 'سپورٹ سے بات'),
  handoff: { category, priority },
});

export function signInReply(c: Ctx): Reply {
  return {
    text: t(
      c,
      'I can show your own bookings, payments, invitations and scores once you’re signed in. Sign in, or create a free account.',
      'Sign in karne ke baad main aap ki bookings, payments, invitations aur score dikha sakta hoon. Sign in karein ya free account banayein.',
      'سائن اِن کرنے کے بعد میں آپ کی بُکنگز، ادائیگیاں، دعوت نامے اور اسکور دکھا سکتا ہوں۔ سائن اِن کریں یا مفت اکاؤنٹ بنائیں۔',
    ),
    actions: [{ label: t(c, 'Sign in', 'Sign in', 'سائن اِن'), path: '/login' }, { label: t(c, 'Create an account', 'Account banayein', 'اکاؤنٹ بنائیں'), path: '/register' }],
  };
}

type Handler = (c: Ctx) => Promise<Reply | null>;

export const HANDLERS: Record<string, Handler> = {
  async greeting(c) {
    const name = c.userId ? ` ${c.name}` : '';
    return {
      text: t(
        c,
        `Hi${name}! I'm the Matchify assistant. I can help with sports, bookings, payments, Matchify features and general questions. What do you need?`,
        `Assalam o alaikum${name}! Main Matchify assistant hoon. Sports, bookings, payments aur Matchify features mein madad kar sakta hoon. Kya chahiye?`,
        `السلام علیکم${name}! میں Matchify اسسٹنٹ ہوں۔ کھیل، بُکنگ، ادائیگی اور Matchify کے فیچرز میں مدد کر سکتا ہوں۔ بتائیں کیا چاہیے؟`,
      ),
      actions: isOwnerSide(c.role)
        ? [{ label: 'Pending requests', say: 'show my bookings' }, { label: 'Slots and pricing', say: 'how do I set peak pricing' }, support(c, 'other', 'low')]
        : [{ label: t(c, 'Book a court', 'Court book karein', 'کورٹ بُک کریں'), say: 'how do I book a court' }, { label: t(c, 'My bookings', 'Meri bookings', 'میری بُکنگز'), say: 'show my bookings' }, { label: t(c, 'Find a match', 'Match dhoondein', 'میچ تلاش کریں'), say: 'find a match I can join' }],
    };
  },

  async thanks_bye(c) {
    return { text: t(c, 'You’re welcome! Have a great game.', 'Koi baat nahi! Acha khelein.', 'کوئی بات نہیں! اچھا کھیلیں۔') };
  },

  async platform_info(c) {
    // Where venues are comes from the database now; the launch market is a plan, not a list of venues.
    const cat = await catalogue(c.db);
    const where = cat.totalGrounds
      ? t(c, ` Approved venues are listed today in: ${cat.locations.map((l) => l.region).join(', ')}.`, ` Aaj approved venues yahan listed hain: ${cat.locations.map((l) => l.region).join(', ')}.`, ` آج منظور شدہ سہولیات یہاں درج ہیں: ${cat.locations.map((l) => l.region).join('، ')}۔`)
      : t(c, ' No venues are approved yet.', ' Abhi koi venue approve nahi hui.', ' ابھی کوئی سہولت منظور نہیں ہوئی۔');
    return {
      text: t(
        c,
        'Matchify is a sports booking and player-matching platform in Pakistan, planned to launch in Islamabad and Rawalpindi. Players find facilities, book courts and pay from a wallet (simulated money in this version), by bank transfer or in cash, find matches and teammates, and join teams, tournaments and leagues. Ground owners list facilities and manage courts, slots, prices, staff, bookings and reports. Smart features recommend places, suggest slots, match players and help owners forecast demand.',
        'Matchify Pakistan mein sports booking aur player-matching platform hai, jo Islamabad aur Rawalpindi mein launch hone ke liye planned hai. Players facilities dhoondte hain, courts book karte hain, wallet (is version mein simulated paisa), bank transfer ya cash se pay karte hain, matches aur teammates dhoondte hain, aur teams, tournaments aur leagues mein hissa lete hain. Ground owners facilities list karke courts, slots, prices, staff aur bookings manage karte hain.',
        'Matchify پاکستان میں کھیلوں کی بُکنگ اور کھلاڑیوں کو ملانے کا پلیٹ فارم ہے، جو اسلام آباد اور راولپنڈی میں لانچ کے لیے منصوبہ بند ہے۔ کھلاڑی سہولیات تلاش کرتے ہیں، کورٹ بُک کرتے ہیں، والٹ (اس ورژن میں فرضی رقم)، بینک ٹرانسفر یا نقد ادائیگی کرتے ہیں، میچ اور ساتھی کھلاڑی ڈھونڈتے ہیں، اور ٹیموں، ٹورنامنٹس اور لیگز میں حصہ لیتے ہیں۔ گراؤنڈ مالکان اپنی سہولت لسٹ کر کے کورٹس، سلاٹس، قیمتیں، اسٹاف اور بُکنگز سنبھالتے ہیں۔',
      ) + where,
      actions: [{ label: t(c, 'Explore facilities', 'Facilities dekhein', 'سہولیات دیکھیں'), path: '/discover' }, { label: t(c, 'AI features', 'AI features', 'AI فیچرز'), say: 'Explain Matchify’s AI features' }],
    };
  },

  async book_venue(c) {
    const suggested = c.userId ? (await personalSuggestions(c.userId, null, 1, c.db).catch(() => ({ suggestions: [] }))).suggestions[0] : undefined;
    // Only mentioned if the booking rules would accept it right now (open, in the booking window, not the user's own venue).
    const s = suggested && (await slotBookable(c.db, suggested.slotId, c.userId ?? undefined).catch(() => false)) ? suggested : undefined;
    const hint = s
      ? t(c, ` Your usual time is open: ${s.facilityName}, ${dayLabel(s.date, c.lang)} at ${s.startTime} (${pkr(s.price)}).`, ` Aap ka usual time khula hai: ${s.facilityName}, ${dayLabel(s.date, c.lang)} ${s.startTime} (${pkr(s.price)}).`, ` آپ کا معمول کا وقت خالی ہے: ${s.facilityName}، ${dayLabel(s.date, c.lang)} ${s.startTime} (${pkr(s.price)})۔`)
      : '';
    return {
      text:
        t(
          c,
          'Open Discover, pick a facility, choose a free time and pay by wallet, bank transfer or at the venue.',
          'Discover kholein, facility chunein, khali time select karein aur wallet, bank transfer ya venue par cash se pay karein.',
          'Discover کھولیں، سہولت منتخب کریں، خالی وقت چُنیں اور والٹ، بینک ٹرانسفر یا موقع پر نقد ادائیگی کریں۔',
        ) + hint,
      actions: [{ label: t(c, 'Open Discover', 'Discover kholein', 'Discover کھولیں'), path: '/discover' }, ...(s ? [{ label: s.facilityName, path: `/discover/${s.facilityId}?date=${s.date}` }] : [])],
    };
  },

  async my_bookings(c) {
    if (!c.userId) return signInReply(c);
    if (isOwnerSide(c.role)) {
      const r = await ownerToday(c.db, c.userId);
      return {
        text: t(c, `You have ${r.today} bookings today and ${r.pending} waiting for confirmation.`, `Aaj ${r.today} bookings hain aur ${r.pending} confirmation ka intezar kar rahi hain.`, `آج ${r.today} بُکنگز ہیں اور ${r.pending} تصدیق کی منتظر ہیں۔`),
        actions: [{ label: t(c, 'Pending requests', 'Pending requests', 'زیرِ التوا درخواستیں'), path: '/bookings?status=pending' }, { label: 'Schedule', path: '/schedule' }],
      };
    }
    const list = await upcomingBookings(c.db, c.userId);
    if (!list.length) return { text: t(c, 'You have no upcoming bookings.', 'Aap ki koi upcoming booking nahi hai.', 'آپ کی کوئی آنے والی بُکنگ نہیں ہے۔'), actions: [{ label: t(c, 'Book a court', 'Court book karein', 'کورٹ بُک کریں'), path: '/discover' }] };
    const lines = list.map(
      (b) => `• ${b.ground_name}, ${b.court_name}: ${b.d} ${b.st} (${b.booking_status === 'Pending' ? t(c, 'waiting for the facility', 'facility ka intezar', 'سہولت کی تصدیق کا انتظار') : t(c, 'confirmed', 'confirmed', 'تصدیق شدہ')}${b.payment_status === 'Paid' ? t(c, ', paid', ', paid', '، ادا شدہ') : ''})`,
    );
    return { text: `${t(c, 'Your next bookings:', 'Aap ki agli bookings:', 'آپ کی اگلی بُکنگز:')}\n${lines.join('\n')}`, actions: [{ label: t(c, 'My bookings', 'Meri bookings', 'میری بُکنگز'), path: '/my-bookings' }] };
  },

  async cancel_booking(c) {
    const next = c.userId ? (await upcomingBookings(c.db, c.userId, 1))[0] : undefined;
    const policy = next
      ? t(c, ` ${next.ground_name} lets you cancel free up to ${next.free_hours} hours before.`, ` ${next.ground_name} mein ${next.free_hours} ghante pehle tak cancel free hai.`, ` ${next.ground_name} میں ${next.free_hours} گھنٹے پہلے تک مفت منسوخی ہے۔`)
      : '';
    return {
      text:
        t(
          c,
          'Open My bookings, choose the booking and press Cancel. Wallet payments come back to your wallet straight away; cash and bank transfers are refunded by the facility.',
          'My bookings kholein, booking chunein aur Cancel dabayein. Wallet payment foran wallet mein wapas aati hai; cash aur bank transfer facility wapas karti hai.',
          'My bookings کھولیں، بُکنگ منتخب کریں اور Cancel دبائیں۔ والٹ سے کی گئی ادائیگی فوراً والٹ میں واپس آتی ہے؛ نقد اور بینک ٹرانسفر کی رقم سہولت واپس کرتی ہے۔',
        ) + policy,
      actions: [{ label: t(c, 'My bookings', 'Meri bookings', 'میری بُکنگز'), path: c.userId ? '/my-bookings' : '/login' }],
    };
  },

  async booking_cancelled(c) {
    if (!c.userId) return signInReply(c);
    const ended = await endedBookings(c.db, c.userId, c.entities.bookingId, 1);
    const b = ended[0];
    if (!b) {
      return {
        text: t(c, 'I can’t find a cancelled or declined booking of yours in the last 30 days. If something looks wrong, our support team can check.', 'Pichle 30 din mein aap ki koi cancel ya decline booking nahi mili. Agar kuch ghalat lag raha hai to support team check kar sakti hai.', 'پچھلے 30 دن میں آپ کی کوئی منسوخ یا مسترد بُکنگ نہیں ملی۔ اگر کچھ غلط لگے تو سپورٹ ٹیم دیکھ سکتی ہے۔'),
        actions: [{ label: t(c, 'My bookings', 'Meri bookings', 'میری بُکنگز'), path: '/my-bookings' }, support(c, 'booking', 'medium')],
      };
    }
    const who: Record<string, [string, string, string]> = {
      owner: ['the facility', 'facility ne', 'سہولت نے'],
      admin: ['Matchify’s admin team', 'Matchify admin ne', 'Matchify ایڈمن نے'],
      system: ['the system, because the facility didn’t confirm it before the session started', 'system ne, kyunke facility ne session se pehle confirm nahi kiya', 'سسٹم نے، کیونکہ سہولت نے سیشن سے پہلے تصدیق نہیں کی'],
      player: ['you', 'aap ne', 'آپ نے'],
    };
    const [en, roman, ur] = who[b.cancelled_by ?? ''] ?? ['the facility', 'facility ne', 'سہولت نے'];
    const status = b.booking_status === 'Rejected' ? t(c, 'declined', 'decline', 'مسترد') : t(c, 'cancelled', 'cancel', 'منسوخ');
    const reason = b.cancellation_reason ? t(c, ` Reason given: “${b.cancellation_reason}”.`, ` Wajah: “${b.cancellation_reason}”.`, ` وجہ: “${b.cancellation_reason}”۔`) : '';
    const money =
      b.payment_status === 'Refunded'
        ? t(c, ' Your payment was refunded (wallet payments go straight back to your wallet; cash and transfers are returned by the facility).', ' Aap ki payment refund ho gayi (wallet payment foran wallet mein; cash/transfer facility wapas karti hai).', ' آپ کی ادائیگی واپس کر دی گئی (والٹ کی رقم فوراً والٹ میں؛ نقد/ٹرانسفر سہولت واپس کرتی ہے)۔')
        : '';
    return {
      text: t(
        c,
        `Your booking #${b.booking_id} at ${b.ground_name} (${b.d} ${b.st}) was ${status} by ${en}.${reason}${money}`,
        `Aap ki booking #${b.booking_id} (${b.ground_name}, ${b.d} ${b.st}) ${roman} ${status} ki.${reason}${money}`,
        `آپ کی بُکنگ #${b.booking_id} (${b.ground_name}، ${b.d} ${b.st}) ${ur} ${status} کی۔${reason}${money}`,
      ),
      actions: [{ label: t(c, 'Book another time', 'Doosra time book karein', 'دوسرا وقت بُک کریں'), path: '/discover' }, support(c, 'booking', 'medium')],
    };
  },

  async refund_payment(c) {
    const status = c.userId ? await paymentSummary(c.db, c.userId).catch(() => null) : null;
    const extra =
      status && (status.refunded_30d || status.pending)
        ? t(c, ` You have ${status.refunded_30d} refund${status.refunded_30d === 1 ? '' : 's'} in the last 30 days and ${status.pending} payment${status.pending === 1 ? '' : 's'} still pending.`, ` Pichle 30 din mein ${status.refunded_30d} refund aur ${status.pending} pending payment.`, ` پچھلے 30 دن میں ${status.refunded_30d} واپسیاں اور ${status.pending} زیرِ التوا ادائیگیاں۔`)
        : '';
    return {
      text:
        t(
          c,
          'You can pay from your Matchify wallet (instant), by bank transfer (the facility confirms it) or in cash at the venue; card payments aren’t available yet. Refunds to the wallet are instant; cash and transfer refunds come from the facility. If a payment failed, nothing is booked until it succeeds — try again or pick another method. Wallet money is simulated in this version of Matchify: top-ups and payouts don’t move real money.',
          'Aap wallet (foran), bank transfer (facility confirm karti hai) ya venue par cash se pay kar sakte hain; card payment abhi available nahi. Wallet refund foran hota hai; cash aur transfer refund facility deti hai. Is version mein wallet ka paisa simulated hai: asal paisa nahi lagta.',
          'آپ والٹ (فوری)، بینک ٹرانسفر (سہولت تصدیق کرتی ہے) یا موقع پر نقد ادائیگی کر سکتے ہیں؛ کارڈ سے ادائیگی ابھی دستیاب نہیں۔ والٹ میں رقم فوراً واپس آتی ہے؛ نقد اور ٹرانسفر کی رقم سہولت واپس کرتی ہے۔ اس ورژن میں والٹ کی رقم فرضی ہے: اصل رقم استعمال نہیں ہوتی۔',
        ) + extra,
      actions: [{ label: 'Wallet', path: c.userId ? '/wallet' : '/login' }, { label: t(c, 'Still a problem?', 'Masla hal nahi hua?', 'مسئلہ حل نہیں ہوا؟'), handoff: { category: 'payment', priority: 'high' } }],
    };
  },

  async payment_history(c) {
    if (!c.userId) return signInReply(c);
    const p = await paymentSummary(c.db, c.userId);
    const recent = p.recent.map((r) => `• ${r.d}: ${pkr(r.amount)} ${r.method} — ${r.status} (${r.ground_name})`).join('\n');
    return {
      text:
        t(c, `You have ${p.pending} pending payment${p.pending === 1 ? '' : 's'} (${pkr(p.pending_amount)}) and ${p.refunded_30d} refund${p.refunded_30d === 1 ? '' : 's'} in the last 30 days.`, `Aap ki ${p.pending} pending payments (${pkr(p.pending_amount)}) hain aur pichle 30 din mein ${p.refunded_30d} refunds.`, `آپ کی ${p.pending} زیرِ التوا ادائیگیاں (${pkr(p.pending_amount)}) ہیں اور پچھلے 30 دن میں ${p.refunded_30d} واپسیاں۔`) +
        (recent ? `\n${t(c, 'Latest:', 'Haaliya:', 'حالیہ:')}\n${recent}` : ''),
      actions: [{ label: t(c, 'Payments', 'Payments', 'ادائیگیاں'), path: '/payments' }, { label: 'Wallet', path: '/wallet' }],
    };
  },

  async pricing(c) {
    // The same bookable-court rule as the live answers (approved, open venue; active court).
    const r = await groundPrices(c.db, {});
    const range = r.lowest !== null && r.highest !== null ? t(c, `Courts on Matchify cost ${pkr(r.lowest)} to ${pkr(r.highest)} an hour right now.`, `Is waqt Matchify par courts ${pkr(r.lowest)} se ${pkr(r.highest)} fi ghanta hain.`, `اس وقت Matchify پر کورٹس ${pkr(r.lowest)} سے ${pkr(r.highest)} فی گھنٹہ ہیں۔`) : '';
    return {
      text: `${range} ${t(c, 'Each facility sets its own prices, and some charge more at busy times (peak pricing) or less at quiet ones. The price you see on a slot is what you pay.', 'Har facility apni qeemat rakhti hai; kuch rush ke waqt zyada (peak pricing) aur khali waqt kam leti hain. Slot par jo price hai wohi dena hai.', 'ہر سہولت اپنی قیمت خود رکھتی ہے؛ کچھ رش کے وقت زیادہ (peak pricing) اور خالی وقت میں کم لیتی ہیں۔ سلاٹ پر جو قیمت لکھی ہے وہی ادا کرنی ہے۔')}`.trim(),
      actions: [{ label: t(c, 'Cheapest first', 'Sab se sasta', 'سب سے سستا'), path: '/discover?sort=price_asc' }],
    };
  },

  async wallet(c) {
    if (!c.userId) return signInReply(c);
    const balance = await walletBalance(c.db, c.userId);
    return {
      text: config.walletDemoMoney
        ? t(c, `Your wallet balance is ${pkr(balance)} (simulated money: in this version of Matchify top-ups and payouts don’t move real money). Top up from the Wallet page and pay for bookings in one tap; refunds come back here instantly.`, `Aap ke wallet mein ${pkr(balance)} hain (simulated paisa: is version mein top-up aur payout mein asal paisa nahi lagta). Wallet page se top up karein; refunds foran yahan aate hain.`, `آپ کے والٹ میں ${pkr(balance)} ہیں (فرضی رقم: اس ورژن میں ٹاپ اپ اور ادائیگیوں میں اصل رقم استعمال نہیں ہوتی)۔ Wallet صفحے سے رقم شامل کریں؛ واپسی کی رقم فوراً یہاں آتی ہے۔`)
        : // No payment provider and simulated money switched off (WALLET_DEMO_MONEY): never suggest a top-up.
          t(c, `Your wallet balance is ${pkr(balance)}. Adding or withdrawing money isn’t available yet, so pay at the venue or by bank transfer; refunds of wallet payments still come back here.`, `Aap ke wallet mein ${pkr(balance)} hain. Abhi paisa add ya withdraw nahi ho sakta, is liye venue par ya bank transfer se payment karein; wallet payments ke refunds yahan aate rahenge.`, `آپ کے والٹ میں ${pkr(balance)} ہیں۔ ابھی رقم شامل یا نکالی نہیں جا سکتی، اس لیے مقام پر یا بینک ٹرانسفر سے ادائیگی کریں؛ والٹ ادائیگیوں کی واپسی یہیں آتی رہے گی۔`),
      actions: [{ label: 'Wallet', path: '/wallet' }],
    };
  },

  async find_match(c) {
    const { rows } = await c.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM matches m JOIN bookings b ON b.booking_id = m.booking_id JOIN slots s ON s.slot_id = b.slot_id
        WHERE m.match_status = 'Open' AND (s.slot_date + s.start_time) > app_now() AND s.slot_date <= app_now()::date + 7
          AND (SELECT count(*) FROM match_players mp WHERE mp.match_id = m.match_id AND mp.player_status = 'Active') < m.max_players`,
    );
    const n = rows[0]!.n;
    return {
      text: t(
        c,
        `There ${n === 1 ? 'is 1 open match' : `are ${n} open matches`} this week. Ask to join one, or turn your own booking into a match and the organizer page will suggest players who fit.`,
        `Is hafte ${n} open matches hain. Kisi mein join karne ki request bhejein, ya apni booking ko match banayein — hum munasib players suggest karenge.`,
        `اس ہفتے ${n} کھلے میچ ہیں۔ کسی میں شامل ہونے کی درخواست بھیجیں، یا اپنی بُکنگ کو میچ بنائیں — ہم موزوں کھلاڑی تجویز کریں گے۔`,
      ),
      actions: [{ label: t(c, 'Find a match', 'Match dhoondein', 'میچ تلاش کریں'), path: '/matches' }],
    };
  },

  async match_invites(c) {
    if (!c.userId) return signInReply(c);
    const list = await pendingInvitations(c.db, c.userId);
    if (!list.length) return { text: t(c, 'You have no pending match invitations right now.', 'Abhi aap ki koi pending match invitation nahi hai.', 'ابھی آپ کا کوئی زیرِ التوا میچ دعوت نامہ نہیں ہے۔'), actions: [{ label: t(c, 'Find a match', 'Match dhoondein', 'میچ تلاش کریں'), path: '/matches' }] };
    return {
      text: `${t(c, `You have ${list.length} match invitation${list.length === 1 ? '' : 's'}:`, `Aap ke ${list.length} match invitations hain:`, `آپ کے ${list.length} میچ دعوت نامے ہیں:`)}\n${list.map((i) => `• ${i.title} — ${i.ground_name}, ${i.d} ${i.st}`).join('\n')}`,
      actions: [{ label: t(c, 'Open Matches', 'Matches kholein', 'میچز کھولیں'), path: '/matches' }],
    };
  },

  async teams(c) {
    return {
      text: t(c, `Team captains create teams and invite players; players can also ask to join. A team can have up to ${MAX_MEMBERS} members.`, `Captain team banata hai aur players ko invite karta hai; players join request bhi bhej sakte hain. Zyada se zyada ${MAX_MEMBERS} members.`, `کپتان ٹیم بناتا ہے اور کھلاڑیوں کو مدعو کرتا ہے؛ کھلاڑی شامل ہونے کی درخواست بھی بھیج سکتے ہیں۔ ایک ٹیم میں زیادہ سے زیادہ ${MAX_MEMBERS} ارکان ہو سکتے ہیں۔`),
      actions: [{ label: t(c, 'Teams', 'Teams', 'ٹیمیں'), path: '/teams' }],
    };
  },

  async tournaments(c) {
    const { rows } = await c.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM tournaments WHERE tournament_status = 'Open' AND tournament_start > app_now()::date`);
    const n = rows[0]!.n;
    return {
      text: t(c, `${n} tournament${n === 1 ? ' is' : 's are'} open for registration. Captains register their team; knockouts need a winner each game, leagues give 3 points a win and 1 a draw.`, `${n} tournaments mein registration khuli hai. Captain team register karta hai; league mein jeet ke 3 aur draw ka 1 point.`, `${n} ٹورنامنٹس میں رجسٹریشن کھلی ہے۔ کپتان ٹیم رجسٹر کرتا ہے؛ لیگ میں جیت کے 3 اور برابری کا 1 پوائنٹ ملتا ہے۔`),
      actions: [{ label: t(c, 'Tournaments', 'Tournaments', 'ٹورنامنٹس'), path: '/tournaments' }],
    };
  },

  async rivals(c) {
    return {
      text: t(c, 'Teams that played each other twice, or once in a close game, become rivals. The Rivals page shows your head-to-head record and suggests a rematch time and place that suit both captains.', 'Jo teams do dafa, ya ek dafa qareebi muqable mein khel chuki hon, rivals ban jati hain. Rivals page par head-to-head aur rematch ka mashwara milta hai.', 'جو ٹیمیں دو بار، یا ایک بار قریبی مقابلے میں کھیل چکی ہوں، حریف بن جاتی ہیں۔ Rivals صفحے پر آمنے سامنے کا ریکارڈ اور دوبارہ میچ کا وقت اور جگہ تجویز ہوتی ہے۔'),
      actions: [{ label: t(c, 'Rivals', 'Rivals', 'حریف'), path: '/rivals' }],
    };
  },

  async reliability(c) {
    const how = t(
      c,
      `Everyone starts at 80; turning up raises it, and a no-show counts double. Good ratings from other players add a little. Below ${LOW_RELIABILITY} you can’t pay at the venue until it recovers.`,
      `Har koi 80 se shuru karta hai; aana score barhata hai aur no-show double count hota hai. ${LOW_RELIABILITY} se kam par venue par cash payment band hai jab tak score theek na ho.`,
      `ہر کوئی 80 سے شروع کرتا ہے؛ حاضری اسکور بڑھاتی ہے اور غیر حاضری دوگنی گنی جاتی ہے۔ ${LOW_RELIABILITY} سے کم پر جب تک اسکور بہتر نہ ہو، موقع پر نقد ادائیگی نہیں ہو سکتی۔`,
    );
    if (!c.userId) return { text: `${t(c, 'Your reliability score (0–100) shows how often you turn up to what you book.', 'Reliability score (0–100) batata hai ke aap booking par kitni dafa aate hain.', 'ریلائبلٹی اسکور (0–100) بتاتا ہے کہ آپ اپنی بُکنگ پر کتنی بار آتے ہیں۔')} ${how}` };
    const r = (await reliabilityOf([c.userId], c.db))[c.userId];
    if (!r) return { text: t(c, 'I couldn’t find your score.', 'Aap ka score nahi mila.', 'آپ کا اسکور نہیں ملا۔') };
    const low = r.score < LOW_RELIABILITY;
    return {
      text: t(
        c,
        `Your reliability score is ${r.score}/100: you turned up ${r.attended} time${r.attended === 1 ? '' : 's'} and missed ${r.noShows}. Everyone starts at 80; a no-show counts double, and good reviews from other players add a little.${low ? ` Below ${LOW_RELIABILITY} you can’t pay at the venue until it recovers: turning up to a few prepaid bookings brings it back.` : ''}`,
        `Aap ka reliability score ${r.score}/100 hai: ${r.attended} dafa aaye aur ${r.noShows} dafa nahi aaye. Har koi 80 se shuru karta hai; no-show double count hota hai.${low ? ` ${LOW_RELIABILITY} se kam par venue par cash payment band hai jab tak score theek na ho.` : ''}`,
        `آپ کا ریلائبلٹی اسکور ${r.score}/100 ہے: آپ ${r.attended} بار آئے اور ${r.noShows} بار نہیں آئے۔ ہر کوئی 80 سے شروع کرتا ہے؛ غیر حاضری دوگنی گنی جاتی ہے۔${low ? ` ${LOW_RELIABILITY} سے کم پر جب تک اسکور بہتر نہ ہو، موقع پر نقد ادائیگی نہیں ہو سکتی۔` : ''}`,
      ),
      actions: [{ label: t(c, 'My profile', 'Mera profile', 'میری پروفائل'), path: '/settings/profile' }],
    };
  },

  async injury_risk(c) {
    const general = t(
      c,
      'Injury risk on Matchify is a workload guide from how often and how hard you play (sessions per week, back-to-back games, rest between them). It’s not medical advice and never stops a booking; for pain or an injury, see a doctor or physiotherapist.',
      'Injury risk aap ke khelne ki frequency se ek guide hai (hafte ke sessions, lagataar games, aaram). Yeh medical mashwara nahi aur booking kabhi nahi rokta; dard ya chot ho to doctor ya physio ko dikhayein.',
      'انجری رسک آپ کے کھیلنے کی تعداد اور شدت سے بننے والی رہنمائی ہے (ہفتے کے سیشن، لگاتار میچ، آرام کا وقفہ)۔ یہ طبی مشورہ نہیں اور بُکنگ کبھی نہیں روکتا؛ درد یا چوٹ ہو تو ڈاکٹر یا فزیوتھراپسٹ سے رجوع کریں۔',
    );
    if (!c.userId || isOwnerSide(c.role)) return { text: general };
    const risk = await injuryRisk(c.userId, undefined, c.db);
    const signals = risk.signals.map((s) => s.text).join(', ');
    return {
      text: t(
        c,
        `This week: ${risk.week.sessions} session${risk.week.sessions === 1 ? '' : 's'} (${risk.week.hours} hours). Load level: ${risk.level}.${signals ? ` Why: ${signals}.` : ''} ${risk.advice ?? 'Nothing to worry about.'} This is a guide from how often you play, not medical advice, and it never stops a booking.`,
        `Is hafte: ${risk.week.sessions} sessions (${risk.week.hours} ghante). Level: ${risk.level}. ${risk.level === 'Low' ? 'Fikar ki koi baat nahi.' : 'Aaram ka ek din zaroor rakhein.'} Yeh medical mashwara nahi, aur booking kabhi nahi rokta.`,
        `اس ہفتے: ${risk.week.sessions} سیشن (${risk.week.hours} گھنٹے)۔ سطح: ${risk.level}۔ ${risk.level === 'Low' ? 'فکر کی کوئی بات نہیں۔' : 'ایک دن آرام ضرور کریں۔'} یہ طبی مشورہ نہیں، اور بُکنگ کبھی نہیں روکتا۔`,
      ),
    };
  },

  async ai_features(c) {
    const q = c.text.toLowerCase();
    const specific = /match(ing)?|compatib|quality/.test(q) ? 'ai_matching' : /no[- ]?show|demand|forecast|predict|behaviou?r/.test(q) ? 'ai_noshow_demand' : /recommend|suggest|alternative|dynamic/.test(q) ? 'ai_recommend_suggest' : null;
    const text = specific ? knowledgeText(specific) : null;
    if (text) return { text, preferLlm: c.lang !== 'en' };
    return {
      text: t(
        c,
        'Matchify’s AI features: facility recommendations, smart player matching, personalised slot suggestions (and alternatives when a slot is taken), no-show risk prediction, demand forecasts for owners, reliability scores, injury-risk (workload) tips, rival team detection with rematch suggestions, smart notifications, and this assistant. Only three use trained models (no-show risk, demand forecasts and recommendations), and those were trained mostly on synthetic data because Matchify has few real bookings so far; player matching, slot suggestions, alternatives, injury risk and rival detection are rule-based. If the AI service is down, each feature falls back to simple rules.',
        'Matchify ke AI features: facility recommendations, smart player matching, personalised slot suggestions, no-show risk prediction, owners ke liye demand forecast, reliability score, injury-risk tips, rival team detection aur rematch suggestions, smart notifications, aur yeh assistant. Sirf teen (no-show, demand forecast, recommendations) trained models hain, aur woh zyada tar synthetic data par train hue kyunke abhi asal bookings kam hain; baqi rule-based hain.',
        'Matchify کے AI فیچرز: سہولیات کی سفارشات، کھلاڑیوں کی سمارٹ میچنگ، آپ کے معمول کے مطابق سلاٹ تجاویز، غیر حاضری کے خطرے کی پیشگوئی، مالکان کے لیے طلب کی پیشگوئی، ریلائبلٹی اسکور، انجری رسک تجاویز، حریف ٹیموں کی پہچان اور دوبارہ میچ کی تجاویز، سمارٹ اطلاعات، اور یہ اسسٹنٹ۔ صرف تین (غیر حاضری، طلب کی پیشگوئی، سفارشات) تربیت یافتہ ماڈل ہیں، اور وہ زیادہ تر مصنوعی ڈیٹا پر تربیت یافتہ ہیں کیونکہ ابھی اصل بُکنگز کم ہیں؛ باقی اصولوں پر مبنی ہیں۔',
      ),
      actions: [
        { label: t(c, 'Player matching', 'Player matching', 'کھلاڑیوں کی میچنگ'), say: 'How does player matching work?' },
        { label: t(c, 'No-show prediction', 'No-show prediction', 'غیر حاضری کی پیشگوئی'), say: 'What is no-show prediction?' },
        { label: t(c, 'Recommendations', 'Recommendations', 'سفارشات'), say: 'How do recommendations work?' },
      ],
    };
  },

  async recommend_venue(c) {
    const recs = c.userId ? await recommendFor(c.userId, null, 3).catch(() => []) : [];
    if (!recs.length) return { text: t(c, 'Have a look at Discover: you can sort by rating, distance or price, or use the map.', 'Discover dekhein: rating, distance ya price se sort karein, ya map use karein.', 'Discover دیکھیں: ریٹنگ، فاصلے یا قیمت سے ترتیب دیں، یا نقشہ استعمال کریں۔'), actions: [{ label: 'Discover', path: '/discover' }] };
    return {
      text: `${t(c, 'You might like (from your past bookings and the venues listed now; with few real bookings on Matchify so far, treat these as rough suggestions):', 'Shayad aap ko pasand aayein (aap ki purani bookings aur listed venues se; abhi asal bookings kam hain, is liye yeh mota andaza hai):', 'شاید آپ کو یہ پسند آئیں (آپ کی پچھلی بُکنگز اور درج سہولیات سے؛ ابھی اصل بُکنگز کم ہیں، اس لیے یہ موٹا اندازہ ہے):')}\n${recs.map((r) => `• ${r.facility.name} (${r.facility.area})`).join('\n')}`,
      actions: recs.map((r) => ({ label: r.facility.name, path: `/discover/${r.facility.id}` })),
    };
  },

  async sports_info(c) {
    const fact = sportAnswer(c.entities.sport, c.text);
    if (!fact) return null; // tips, comparisons, other sports: the language model answers, with the facts as context
    return { text: fact, preferLlm: c.lang !== 'en', actions: [{ label: t(c, `Book ${c.entities.sport}`, `${c.entities.sport} book karein`, `${c.entities.sport} بُک کریں`), path: '/discover' }] };
  },

  async account_help(c) {
    if (!c.userId && /\b(create|make|open|register|sign ?up|new)\b|banana/i.test(c.text)) {
      return {
        text: t(c, 'Press “Create an account”, choose Player, Team captain or Ground owner, and fill in your name, email, phone and a password. Staff accounts are created by their facility owner.', '“Create an account” dabayein, Player, Team captain ya Ground owner chunein aur naam, email, phone aur password likhein.', '“Create an account” دبائیں، کھلاڑی، ٹیم کپتان یا گراؤنڈ مالک منتخب کریں، اور اپنا نام، ای میل، فون اور پاس ورڈ لکھیں۔'),
        actions: [{ label: t(c, 'Create an account', 'Account banayein', 'اکاؤنٹ بنائیں'), path: '/register' }],
      };
    }
    return {
      text: t(c, 'Profile, password, signed-in devices, notifications and closing your account are under Settings. Forgot your password? Use “Forgot password” on the sign-in page; the link expires after 30 minutes.', 'Profile, password, devices aur notifications Settings mein hain. Password bhool gaye? Sign-in page par “Forgot password” use karein.', 'پروفائل، پاس ورڈ، ڈیوائسز اور اطلاعات Settings میں ہیں۔ پاس ورڈ بھول گئے؟ سائن اِن صفحے پر “Forgot password” استعمال کریں؛ لنک 30 منٹ بعد ختم ہو جاتا ہے۔'),
      actions: [{ label: 'Settings', path: c.userId ? '/settings/profile' : '/login' }],
    };
  },

  async owner_add_facility(c) {
    if (c.role !== 'ground_owner') {
      return {
        text: t(c, 'To list a facility you need a Ground Owner account: sign up as a Ground Owner, add your facility and courts, and an admin approves it before players can see it.', 'Facility list karne ke liye Ground Owner account banayein, facility aur courts add karein; admin approve karta hai phir players dekh sakte hain.', 'سہولت لسٹ کرنے کے لیے Ground Owner اکاؤنٹ بنائیں، اپنی سہولت اور کورٹس شامل کریں؛ ایڈمن منظوری دیتا ہے، پھر کھلاڑی اسے دیکھ سکتے ہیں۔'),
        actions: c.userId ? [] : [{ label: t(c, 'Create an account', 'Account banayein', 'اکاؤنٹ بنائیں'), path: '/register' }],
      };
    }
    const { rows } = await c.db.query<{ pending: number; rejected: number }>(
      `SELECT count(*) FILTER (WHERE approval_status = 'pending')::int AS pending, count(*) FILTER (WHERE approval_status = 'rejected')::int AS rejected FROM grounds WHERE owner_id = $1`,
      [c.userId],
    );
    const r = rows[0]!;
    return {
      text: t(
        c,
        `Add your facility, then at least one court; an admin reviews it.${r.pending ? ` ${r.pending} of yours ${r.pending === 1 ? 'is' : 'are'} waiting for review.` : ''}${r.rejected ? ` ${r.rejected} ${r.rejected === 1 ? 'was' : 'were'} rejected: edit it with the admin’s note in mind and it goes back for review.` : ''} Place it on the map so players can find you by distance.`,
        `Facility aur kam az kam ek court add karein; admin review karta hai.${r.pending ? ` ${r.pending} review mein hain.` : ''}${r.rejected ? ` ${r.rejected} reject hui: admin ka note dekh kar edit karein.` : ''}`,
        `سہولت اور کم از کم ایک کورٹ شامل کریں؛ ایڈمن جائزہ لیتا ہے۔${r.pending ? ` ${r.pending} جائزے کی منتظر ہیں۔` : ''}${r.rejected ? ` ${r.rejected} مسترد ہوئیں: ایڈمن کا نوٹ دیکھ کر ترمیم کریں۔` : ''}`,
      ),
      actions: [{ label: 'Facilities', path: '/facilities' }],
    };
  },

  async owner_slots(c) {
    return {
      text: t(c, 'Create slots on Schedule (one at a time, or “Generate slots” for a range of days). Pricing rules charge more at busy times or less at quiet ones, and Booking rules set auto-confirm, advance payment and the free-cancellation window.', 'Schedule par slots banayein (ya “Generate slots”). Pricing rules se rush waqt ka rate, aur Booking rules se auto-confirm aur cancellation set karein.', 'Schedule پر سلاٹس بنائیں (ایک ایک کر کے، یا کئی دنوں کے لیے “Generate slots”)۔ Pricing rules سے رش کے وقت کی قیمت، اور Booking rules سے auto-confirm، پیشگی ادائیگی اور مفت منسوخی کا وقت مقرر کریں۔'),
      actions: [{ label: 'Schedule', path: '/schedule' }, { label: 'Pricing', path: '/pricing' }, { label: t(c, 'Booking rules', 'Booking rules', 'بُکنگ کے اصول'), path: '/settings/booking' }],
    };
  },

  async owner_payouts(c) {
    if (c.role !== 'ground_owner' || !c.userId) return { text: t(c, 'Owners receive wallet payments in their Matchify wallet when a session is completed, and withdraw from the Wallet page; reports show revenue by session date.', 'Owners ko wallet payments session complete hone par wallet mein milti hain aur Wallet page se withdraw hoti hain.', 'مالکان کو والٹ کی ادائیگیاں سیشن مکمل ہونے پر ان کے والٹ میں ملتی ہیں اور Wallet صفحے سے نکالی جا سکتی ہیں۔') };
    const balance = await walletBalance(c.db, c.userId);
    return {
      text: t(c, `Wallet payments reach your Matchify wallet when a session is completed; your balance is ${pkr(balance)}. Withdraw from the Wallet page, and download revenue reports under Reports.`, `Wallet payments session complete hone par aap ke wallet mein aati hain; balance ${pkr(balance)}. Wallet page se withdraw karein.`, `والٹ کی ادائیگیاں سیشن مکمل ہونے پر آپ کے والٹ میں آتی ہیں؛ بیلنس ${pkr(balance)}۔ Wallet صفحے سے رقم نکالیں۔`),
      actions: [{ label: 'Wallet', path: '/wallet' }, { label: 'Reports', path: '/reports' }],
    };
  },

  async owner_staff(c) {
    return {
      text: t(c, 'On the Staff page, add your front desk with their name, a work email and mobile number. They get a link to set a password and can then confirm bookings, take cash and record attendance, but never see your revenue or settings.', 'Staff page par front desk ko add karein; unhein password set karne ka link milta hai. Woh bookings sambhal sakte hain magar revenue nahi dekh sakte.', 'Staff صفحے پر فرنٹ ڈیسک کو نام، ای میل اور موبائل نمبر کے ساتھ شامل کریں۔ انہیں پاس ورڈ بنانے کا لنک ملتا ہے؛ وہ بُکنگز سنبھال سکتے ہیں مگر آمدنی یا سیٹنگز نہیں دیکھ سکتے۔'),
      actions: [{ label: 'Staff', path: '/staff' }],
    };
  },

  async owner_analytics(c) {
    if (c.role !== 'ground_owner' || !c.userId) {
      return { text: t(c, 'Ground owners see Analytics and Reports: bookings, occupancy, revenue and money still to collect, plus a demand forecast for their facilities. Reports can be downloaded.', 'Ground owners Analytics aur Reports mein bookings, occupancy, revenue aur demand forecast dekhte hain.', 'گراؤنڈ مالکان Analytics اور Reports میں بُکنگز، استعمال کی شرح، آمدنی اور طلب کی پیشگوئی دیکھتے ہیں۔') };
    }
    const m = await ownerMonth(c.db, c.userId);
    return {
      text: t(
        c,
        `Last 30 days at your facilities: ${m.bookings} bookings, ${m.completed} completed, ${m.no_shows} no-shows, ${m.cancelled} cancelled or declined, ${pkr(m.revenue)} paid. Analytics shows trends and occupancy; Reports can be downloaded.`,
        `Pichle 30 din: ${m.bookings} bookings, ${m.completed} complete, ${m.no_shows} no-shows, ${m.cancelled} cancel/decline, ${pkr(m.revenue)} paid.`,
        `پچھلے 30 دن: ${m.bookings} بُکنگز، ${m.completed} مکمل، ${m.no_shows} غیر حاضری، ${m.cancelled} منسوخ/مسترد، ${pkr(m.revenue)} ادا شدہ۔`,
      ),
      actions: [{ label: 'Analytics', path: '/analytics' }, { label: 'Reports', path: '/reports' }],
    };
  },

  async human_agent(c) {
    if (!c.userId) {
      return {
        text: t(c, 'Our support team replies to tickets, and a ticket needs an account so we can reply to you. Please sign in, then ask me again.', 'Support team tickets ka jawab deti hai, aur jawab ke liye account zaroori hai. Sign in karke dobara poochein.', 'سپورٹ ٹیم ٹکٹ کا جواب دیتی ہے، اور جواب کے لیے اکاؤنٹ ضروری ہے۔ سائن اِن کر کے دوبارہ پوچھیں۔'),
        actions: [{ label: t(c, 'Sign in', 'Sign in', 'سائن اِن'), path: '/login' }],
      };
    }
    return {
      text: t(
        c,
        'I can pass this to our support team with our conversation attached. A person replies to your ticket (usually within a day) in your notifications and on the Support page — there’s no live chat. Shall I send it?',
        'Main yeh support team ko bhej sakta hoon, hamari baat-cheet ke sath. Ek insaan aap ke ticket ka jawab notifications mein dega (aam tor par ek din mein). Bhej doon?',
        'میں یہ گفتگو کے ساتھ سپورٹ ٹیم کو بھیج سکتا ہوں۔ ایک نمائندہ آپ کے ٹکٹ کا جواب اطلاعات اور Support صفحے پر دے گا (عام طور پر ایک دن میں)۔ بھیج دوں؟',
      ),
      actions: [{ label: t(c, 'Yes, contact support', 'Haan, support ko bhejein', 'ہاں، سپورٹ کو بھیجیں'), handoff: { category: 'other', priority: 'medium', escalate: true } }],
    };
  },
};
