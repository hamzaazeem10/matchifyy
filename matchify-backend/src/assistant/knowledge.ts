/*
 * What the assistant knows about Matchify itself, as short sections. Only the sections that match a question are sent
 * to the language model, never the whole list. Every statement here is taken from how the app actually works (the
 * backend code and its README); features that are only planned are not described, and anything not covered here the
 * assistant must say it can't verify.
 */

export interface Section {
  id: string;
  /** Words that make this section relevant (lower case; English and Roman Urdu). */
  tags: string[];
  text: string;
}

export const KNOWLEDGE: Section[] = [
  {
    id: 'overview',
    tags: ['matchify', 'platform', 'app', 'website', 'services', 'offer', 'about', 'who', 'use'],
    text: 'Matchify is a city-based platform for indoor and outdoor sports facilities in Islamabad and Rawalpindi (futsal, football, cricket, padel, badminton, basketball, tennis, squash and more). Players find facilities, book courts, pay, find matches and teammates, join teams, tournaments and leagues. Ground owners list facilities and manage courts, time slots, prices, staff, bookings and reports. Admins approve facilities, moderate reviews and manage users. Roles: player, team captain, ground owner, facility staff, admin.',
  },
  {
    id: 'discover_booking',
    tags: ['book', 'booking', 'reserve', 'slot', 'slots', 'available', 'discover', 'search', 'map', 'court', 'ground', 'karna', 'karni'],
    text: 'Booking: open Discover, search or use the map (sort by distance, rating or price), open a facility, pick a court, date and free time slot, choose a payment method and confirm. Only approved, open facilities and active courts appear. Two people can never book the same slot, and a player can’t hold two bookings at the same time. A booking is either confirmed straight away (when the facility uses auto-confirm) or waits for the facility to accept it; requests not accepted before the session starts expire. A facility may limit how far ahead you can book (30 days unless it sets otherwise).',
  },
  {
    id: 'payments',
    tags: ['pay', 'payment', 'payments', 'cash', 'card', 'bank', 'transfer', 'wallet', 'method', 'fail', 'failed', 'paise', 'charged', 'deducted'],
    text: 'Payment methods: the Matchify wallet (instant), bank transfer (the booking waits until the facility marks the transfer received), or cash at the venue. Card payments are not available yet. Some facilities require payment in advance. Players with a reliability score below 40 can’t choose cash at the venue until their score recovers. A booking request is processed once even if you press the button twice. Payment history is under Payments/Wallet in the app.',
  },
  {
    id: 'cancel_refund',
    tags: ['cancel', 'cancellation', 'refund', 'refunds', 'money', 'back', 'wapas', 'reschedule', 'rejected', 'declined', 'expired'],
    text: 'Cancelling: a player can cancel from My bookings inside the facility’s free-cancellation window (24 hours before the session unless the facility sets another window). The facility can always decline or cancel a booking, with a reason shown to the player. Refunds: wallet payments go straight back to the wallet; cash and bank-transfer payments are marked refunded and the facility returns the money; unpaid bookings are simply voided. Requests the facility never accepted expire when the session starts. There is no automatic rescheduling: cancel and book the new time.',
  },
  {
    id: 'wallet',
    tags: ['wallet', 'balance', 'top', 'topup', 'recharge', 'withdraw'],
    text: 'Wallet: players top up their Matchify wallet and pay bookings from it in one tap; refunds of wallet payments return to it instantly. Owners receive wallet payments in their wallet when a session is completed and can withdraw from the Wallet page. The wallet can never go below zero.',
  },
  {
    id: 'reliability',
    tags: ['reliability', 'score', 'no-show', 'noshow', 'absent', 'attendance', 'penalty', 'trust'],
    text: 'Reliability score (0–100): based on attendance — round(100 × (attended + 4) / (attended + 2 × no-shows + 5)), adjusted a little by the average rating other players give (±4 points per star above or below 3). New players start at 80 and a no-show counts double. Below 40, a player can’t pay cash at the venue (wallet or bank transfer only) until the score recovers by turning up to bookings. Owners see a warning on low-reliability bookings.',
  },
  {
    id: 'matches_teams',
    tags: ['match', 'matches', 'players', 'teammates', 'join', 'team', 'teams', 'captain', 'squad', 'invite', 'invitation', 'invitations'],
    text: 'Matches: a player can turn their booking into a match with open spots (public or private, with a skill level); others ask to join or are invited. Teams: team captains create teams, invite players, and players can ask to join (up to 20 members). Match invitations appear in notifications and on the Matches page.',
  },
  {
    id: 'tournaments',
    tags: ['tournament', 'tournaments', 'league', 'leagues', 'fixtures', 'knockout', 'bracket', 'points', 'table'],
    text: 'Tournaments and leagues: captains register their team for open tournaments. Knockouts need a winner in every game; leagues give 3 points for a win and 1 for a draw, with a points table and fixtures shown on the tournament page.',
  },
  {
    id: 'reviews_notifications',
    tags: ['review', 'reviews', 'rating', 'rate', 'stars', 'notification', 'notifications', 'alert', 'alerts', 'reminder'],
    text: 'Reviews: a player can review a facility (1–5 stars and a short comment) once, after a completed booking there; owners are told and admins moderate reviews. Notifications arrive live in the app (bookings, cancellations, invitations, tickets, smart suggestions); optional smart suggestions can be turned off in notification settings.',
  },
  {
    id: 'account',
    tags: ['account', 'register', 'signup', 'sign', 'login', 'password', 'profile', 'email', 'phone', 'delete', 'close', 'suspended', 'logout'],
    text: 'Account: register as a player, team captain or ground owner (staff accounts are created by owners). Profile, password, signed-in devices, notification settings and closing the account are under Settings. Forgot your password: use “Forgot password” on the sign-in page; the link works once and expires after 30 minutes. After 10 wrong passwords in 15 minutes an account pauses sign-in for a while. Suspended accounts must contact support.',
  },
  {
    id: 'owner',
    tags: ['owner', 'facility', 'facilities', 'list', 'listing', 'approval', 'approve', 'court', 'courts', 'register', 'ground', 'venue', 'manage'],
    text: 'Ground owners: add a facility (details, sports, location on the map) and at least one court; an admin reviews it before players can see it, and a rejected facility can be edited and sent back with the admin’s note in mind. Owners manage courts, slots, prices, booking rules, staff, bookings, payouts, analytics and reports.',
  },
  {
    id: 'owner_slots_pricing',
    tags: ['slots', 'slot', 'schedule', 'generate', 'pricing', 'price', 'peak', 'rules', 'auto-confirm', 'confirm', 'advance', 'block'],
    text: 'Slots and pricing: owners create slots one at a time or generate them for a range of days on the Schedule page, and can block or unblock slots. Pricing rules raise or lower the price at certain weekdays and hours (a percentage or a fixed hourly price), for a whole facility or one court; a court’s rule beats a facility-wide one. Changed rules only reach existing free slots when applied; booked slots never change price. Booking rules set auto-confirm, advance payment, the free-cancellation window, how far ahead players can book and the default slot length.',
  },
  {
    id: 'owner_staff_reports',
    tags: ['staff', 'receptionist', 'employee', 'front', 'desk', 'analytics', 'report', 'reports', 'revenue', 'earnings', 'payout', 'payouts', 'occupancy'],
    text: 'Staff: owners add front-desk staff, who get a link to set a password; staff can see their facilities’ schedule and bookings, confirm or cancel bookings, block slots, mark cash or transfers received and record attendance, but can’t see revenue, payments, the wallet, analytics, pricing or settings. Analytics and Reports show bookings, occupancy, revenue (paid payments by session date) and money still to collect, and reports can be downloaded.',
  },
  {
    id: 'ai_overview',
    tags: ['ai', 'smart', 'artificial', 'intelligence', 'machine', 'learning', 'model', 'models', 'features', 'algorithm'],
    text: 'Matchify’s AI features: facility recommendations, smart player matching, demand forecasts for owners, no-show risk prediction, personalised slot suggestions and alternatives when a slot is taken, reliability scoring, injury-risk (workload) tips, rival team detection with rematch suggestions, smart notifications, and this assistant. The models learn from Matchify’s own bookings and attendance; while real data is still thin they are helped by synthetic data, and a retrained model only goes live if it does at least as well. If the AI service is down, every feature falls back to simpler rules.',
  },
  {
    id: 'ai_recommend_suggest',
    tags: ['recommend', 'recommendation', 'recommendations', 'suggest', 'suggestion', 'suggestions', 'personalised', 'personalized', 'alternatives', 'dynamic', 'habits', 'usual'],
    text: 'Recommendations rank facilities for a player with a hybrid of collaborative filtering (what similar players book) and content-based filtering (their sports, distance, rating); without the AI service it uses the content-based part, and reasons are always shown. Personalised slot suggestions look at the days and hours a player usually plays (their last 120 days) and offer up to 3 matching open slots in the next week. When a wanted slot is taken, alternatives try the same facility at nearby times, then nearby facilities at the same time, then both.',
  },
  {
    id: 'ai_matching',
    tags: ['matching', 'match', 'quality', 'player', 'players', 'compatible', 'teammate', 'skill'],
    text: 'Smart player matching: when a match has open spots, candidates are ranked by a weighted score — location 25% (within 5 km best), skill level 30% (same level best), availability 25% (usually plays at that day and hour) and reliability 20%. Only players of that sport who are free at that time are suggested; the organiser invites from the list and the best matches may get a “match found” notification.',
  },
  {
    id: 'ai_noshow_demand',
    tags: ['no-show', 'noshow', 'prediction', 'predict', 'risk', 'demand', 'forecast', 'forecasts', 'busy', 'busiest', 'occupancy'],
    text: 'No-show prediction estimates the chance a booking won’t be attended (from things like the player’s reliability, prepayment and how late they booked); players with a high risk get a reminder 2 hours before, and owners are warned about risky bookings. Demand forecasts predict how busy each facility’s days and hours will be (from the last weeks’ booking rates and the model), helping owners plan prices and staff; owners get a “busy day ahead” notice when tomorrow looks much busier than usual. Admins also see an anonymised behaviour summary (busiest hours and days, booking lead time, repeat players, no-show rate) with no names.',
  },
  {
    id: 'ai_injury',
    tags: ['injury', 'injuries', 'risk', 'rest', 'fatigue', 'overuse', 'load', 'tired', 'health', 'wellness'],
    text: 'Injury-risk flagging is a workload guide, not a medical assessment, and it never blocks a booking. It looks at the 7 days around a session: number of sessions (10+ is overuse), more than 2 a day, back-to-back sessions, sessions over 3 hours, less than 12 hours’ rest, sport intensity, and age over 35 if given. Levels: Low 0–30, Moderate 31–60 (a tip), High 61–80 (a notification), Critical 81–100 (a warning to acknowledge). For pain or an injury, see a doctor or physiotherapist.',
  },
  {
    id: 'ai_rivals',
    tags: ['rival', 'rivals', 'rivalry', 'rematch', 'challenge', 'head', 'detection'],
    text: 'Rival team detection: two teams become rivals after meeting twice or more, or once in a close game (within 2 goals/points); a rivalry stays active while they met in the last 60 days. Tiers: Casual, Regular (2–4 games), Top (5+ mostly close). Rematch suggestions pick a ground near the midpoint of both captains with times both usually play; a captain sends a challenge, the rival accepts or suggests other times, and both captains confirm the score afterwards. Captains can switch rivals off.',
  },
  {
    id: 'assistant_support',
    tags: ['support', 'help', 'human', 'agent', 'ticket', 'tickets', 'complaint', 'complaints', 'report', 'problem', 'contact', 'escalate'],
    text: 'Support: the assistant can raise a support ticket with the conversation attached; the team sees urgent ones (safety, security, money) first and replies in the user’s notifications and on the Support page. There is no live chat with a person: a human replies to the ticket. Signing in is needed to raise a ticket.',
  },
];

const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'do', 'does', 'how', 'what', 'i', 'my', 'to', 'of', 'in', 'on', 'for', 'and', 'can', 'it', 'me', 'kya', 'hai', 'ka', 'ki', 'ke', 'se', 'ko']);

/** Sections relevant to a question, best first; the overview is added when nothing specific matches. */
export function retrieveKnowledge(text: string, limit = 3): Section[] {
  const words = new Set((text.toLowerCase().match(/[a-z][a-z-]*/g) ?? []).filter((w) => !STOP.has(w)));
  const scored = KNOWLEDGE.map((s) => ({ s, n: s.tags.filter((t) => words.has(t) || [...words].some((w) => w.length > 4 && t.startsWith(w.slice(0, 5)))).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((x) => x.s);
  return scored.length ? scored : KNOWLEDGE.filter((s) => s.id === 'overview');
}
