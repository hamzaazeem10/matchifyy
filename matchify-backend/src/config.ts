import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Path to Supabase's CA certificate (Project Settings -> Database -> SSL). Enables full TLS verification. */
  DATABASE_CA_CERT: z.string().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  APP_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /**
   * log: print emails to the console (development). smtp: send them through an SMTP server. gmail: send them from a
   * Gmail account through the Gmail API over HTTPS, signed in with Google OAuth (works where SMTP ports are blocked,
   * e.g. Render's free plan). disabled: drop them.
   */
  MAIL_MODE: z.enum(['log', 'smtp', 'gmail', 'disabled']).default('log'),
  /** MAIL_MODE=gmail: an OAuth client of the Google Cloud project with the Gmail API on (defaults to GOOGLE_CLIENT_ID). */
  GMAIL_CLIENT_ID: z.string().default(''),
  GMAIL_CLIENT_SECRET: z.string().optional(),
  /** MAIL_MODE=gmail: a refresh token for the sending Gmail account, granted the gmail.send scope. */
  GMAIL_REFRESH_TOKEN: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  /** true for port 465 (implicit TLS); otherwise STARTTLS is used when the server offers it. */
  SMTP_SECURE: z
    .enum(['true', 'false', '']) // left blank, as in .env.example, means not set
    .optional()
    .transform((v) => (v ? v === 'true' : undefined)),
  /** Sender, e.g. "Matchify <no-reply@matchify.pk>" (a domain your provider has verified). */
  MAIL_FROM: z.string().optional(),
  RATE_LIMIT: z
    .enum(['on', 'off'])
    .default('on')
    .transform((v) => v === 'on'),
  /**
   * on: wallet top-ups and payouts are simulated (no payment provider is connected; no real money moves).
   * off: they're refused. Unset: on in development and tests, OFF in production, so a live site never pretends to
   * take money. Paying for bookings from an existing balance works either way.
   */
  WALLET_DEMO_MONEY: z.enum(['on', 'off']).optional(),
  /**
   * off (default): Matchify takes no online payments. A booking is paid to the venue owner directly and the owner
   * approves it, so paying from the wallet is refused. on: the old wallet payment is accepted again (the automated
   * tests use it to keep the wallet and refund rules covered for bookings paid that way before).
   */
  WALLET_PAYMENTS: z
    .enum(['on', 'off'])
    .default('off')
    .transform((v) => v === 'on'),
  /**
   * The main admin. With ADMIN_EMAIL and ADMIN_PASSWORD set, the server makes sure at start-up that this account exists,
   * is an admin and signs in with exactly this password (no strength rules: the operator chose it). Only the main
   * admin can add or remove other ("junior") admins. Unset: every admin counts as a main admin, as before.
   * Keep the password in the host's environment settings, never in the repository.
   */
  ADMIN_EMAIL: z.preprocess((v) => (typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : undefined), z.string().email('ADMIN_EMAIL must be an email address').optional()),
  ADMIN_PASSWORD: z.preprocess((v) => (typeof v === 'string' && v !== '' ? v : undefined), z.string().max(72, 'ADMIN_PASSWORD: at most 72 characters').optional()),
  ADMIN_NAME: z.string().trim().min(1).default('Matchify Admin'),
  /**
   * SameSite of the refresh cookie. lax: the website and the API share a site (one domain, or localhost ports).
   * none: they are on different sites (e.g. a Vercel frontend and a Render API); needs HTTPS, so production only.
   */
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  /** Where rate-limit counts live. database: shared by every API instance (migration 017). Unset: database in production, memory otherwise. */
  RATE_LIMIT_STORE: z.enum(['memory', 'database']).optional(),
  /** Slot lengths owners may offer, in minutes (comma separated). */
  SLOT_DURATIONS: z.string().regex(/^\d+(,\d+)*$/, 'comma-separated minutes').default('30,45,60,90,120,180,240'),
  /** Public venue search: the largest radius (km) and the largest bounding box (degrees per side) a search may cover. */
  GEO_MAX_RADIUS_KM: z.coerce.number().positive().max(500).default(50),
  GEO_MAX_BBOX_DEGREES: z.coerce.number().positive().max(20).default(2),
  /** Most a user may top up (simulated) per Pakistan calendar day, in whole PKR. */
  WALLET_DAILY_TOPUP_CAP: z.coerce.number().int().positive().default(200_000),
  /** on: the scheduler flags unmarked sessions as no-shows (attendance/penalties.ts detectNoShows). Off until decided. */
  NO_SHOW_AUTO_FLAG: z
    .enum(['on', 'off'])
    .default('off')
    .transform((v) => v === 'on'),
  /** Address search (OpenStreetMap Nominatim, free): the service URL, the country to search (ISO code; empty = any) and an optional contact for its User-Agent. */
  GEOCODER_URL: z.string().url().default('https://nominatim.openstreetmap.org'),
  GEOCODER_COUNTRY: z.string().regex(/^([a-z]{2}(,[a-z]{2})*)?$/, 'comma-separated two-letter country codes').default('pk'),
  GEOCODER_CONTACT: z.string().max(200).optional(),
  /**
   * Road routes from a player to a venue (geo/routing.ts), OpenStreetMap only, no keys: OSRM for cars, Valhalla's
   * motorcycle profile for bikes. Defaults are the free public servers (light use only); for production point both at
   * your own servers. An empty URL turns that mode off; ROUTING=off turns both off.
   */
  ROUTING: z.enum(['on', 'off']).default('on'),
  OSRM_URL: z.union([z.string().url(), z.literal('')]).default('https://router.project-osrm.org'),
  VALHALLA_URL: z.union([z.string().url(), z.literal('')]).default('https://valhalla1.openstreetmap.de'),
  ROUTING_TIMEOUT_MS: z.coerce.number().int().min(500).max(20_000).default(6000),
  /** Email providers accepted for new accounts (auth/emailDomains.ts). Comma separated; REPLACES the built-in list. */
  EMAIL_DOMAIN_ALLOWLIST: z.string().optional(),
  /** Comma separated domains ADDED to the list (e.g. another university). */
  EMAIL_DOMAIN_ALLOWLIST_EXTRA: z.string().optional(),
  /** on: an unverified email can't book, list a facility or move wallet money until verified. off: verification is asked for, not required. */
  EMAIL_VERIFICATION_REQUIRED: z
    .enum(['on', 'off'])
    .default('off')
    .transform((v) => v === 'on'),
  /** Path to the built web app (matchify-web/dist) to serve it from this server too. Empty = API only. */
  WEB_DIST: z.string().default(''),
  /**
   * Firebase service account for push notifications to the Android app: the JSON key file's contents, as is or base64
   * encoded. Empty = no push (notifications still appear inside the apps).
   */
  FIREBASE_SERVICE_ACCOUNT: z.string().default(''),
  FCM_BASE_URL: z.string().url().default('https://fcm.googleapis.com'),
  /** The AI service (matchify-ai). Empty = AI features use their rule-based fallbacks only. */
  AI_SERVICE_URL: z.string().default(''),
  AI_API_KEY: z.string().default(''),
  AI_TIMEOUT_MS: z.coerce.number().int().min(200).max(30_000).default(2500),
  /** Smart notifications and scheduled retraining. "off" for tests and one-off scripts. */
  AI_JOBS: z.enum(['on', 'off']).default('on'),
  /** When the weekly retraining runs, Pakistan time: day 0 = Sunday ... 6 = Saturday. */
  AI_RETRAIN_DAY: z.coerce.number().int().min(0).max(6).default(0),
  AI_RETRAIN_HOUR: z.coerce.number().int().min(0).max(23).default(3),
  /**
   * The chat assistant's language model, for questions its scripted answers don't cover. "none" turns it off (the
   * assistant then offers "did you mean" choices). Keys stay on the server and never reach the browser.
   */
  AI_PROVIDER: z.enum(['groq', 'gemini', 'none']).default('groq'),
  /** Tried when the main provider fails (bad key, rate limit, timeout, outage). "none" = no second try. */
  LLM_FALLBACK_PROVIDER: z.enum(['groq', 'gemini', 'none']).default('none'),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),
  GROQ_API_KEY: z.string().default(''),
  GROQ_MODEL: z.string().min(1).default('openai/gpt-oss-120b'),
  GROQ_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
  GEMINI_API_KEY: z.string().default(''),
  /** "gemini-flash-latest" follows Google's current Flash model; pin one (e.g. gemini-3.8-flash) for fixed behaviour. */
  GEMINI_MODEL: z.string().min(1).default('gemini-flash-latest'),
  GEMINI_BASE_URL: z.string().url().default('https://generativelanguage.googleapis.com/v1beta'),
  /**
   * "Sign in with Google": the OAuth 2.0 Web client ID from Google Cloud Console (APIs & Services -> Credentials).
   * Public by design (the browser needs it too); empty = the Google button is hidden and /auth/google is refused.
   */
  GOOGLE_CLIENT_ID: z.string().default(''),
  /** on: notifications are also emailed to users who switched email on for that category (Settings -> Notifications). */
  NOTIFICATION_EMAILS: z
    .enum(['on', 'off'])
    .default('on')
    .transform((v) => v === 'on'),
});

const parsed = schema
  .superRefine((env, ctx) => {
    if (env.MAIL_MODE === 'smtp') {
      if (!env.SMTP_HOST) ctx.addIssue({ code: 'custom', path: ['SMTP_HOST'], message: 'required when MAIL_MODE=smtp' });
      if (!env.MAIL_FROM) ctx.addIssue({ code: 'custom', path: ['MAIL_FROM'], message: 'required when MAIL_MODE=smtp' });
      // A user without a password (or the reverse) is always a half-finished setup: say so now, not at the first email.
      if (env.SMTP_USER?.trim() && !env.SMTP_PASS?.trim()) ctx.addIssue({ code: 'custom', path: ['SMTP_PASS'], message: 'required when SMTP_USER is set' });
      if (env.SMTP_PASS?.trim() && !env.SMTP_USER?.trim()) ctx.addIssue({ code: 'custom', path: ['SMTP_USER'], message: 'required when SMTP_PASS is set' });
      if (/^smtp\.(gmail|googlemail)\.com$/i.test(env.SMTP_HOST?.trim() ?? '')) {
        if (!env.SMTP_USER?.trim()) ctx.addIssue({ code: 'custom', path: ['SMTP_USER'], message: 'Gmail needs your full Gmail address here' });
        else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(env.SMTP_USER.trim())) ctx.addIssue({ code: 'custom', path: ['SMTP_USER'], message: 'Gmail needs the full address, e.g. name@gmail.com' });
        if (env.SMTP_PASS?.trim() && env.SMTP_PASS.replace(/\s+/g, '').length !== 16) {
          ctx.addIssue({ code: 'custom', path: ['SMTP_PASS'], message: 'Gmail needs a 16-character App Password (Google Account -> Security -> App passwords), not your normal password' });
        }
      }
    }
    if (env.MAIL_MODE === 'gmail') {
      if (!(env.GMAIL_CLIENT_ID.trim() || env.GOOGLE_CLIENT_ID.trim())) ctx.addIssue({ code: 'custom', path: ['GMAIL_CLIENT_ID'], message: 'required when MAIL_MODE=gmail (or set GOOGLE_CLIENT_ID)' });
      if (!env.GMAIL_CLIENT_SECRET?.trim()) ctx.addIssue({ code: 'custom', path: ['GMAIL_CLIENT_SECRET'], message: 'required when MAIL_MODE=gmail' });
      if (!env.GMAIL_REFRESH_TOKEN?.trim()) ctx.addIssue({ code: 'custom', path: ['GMAIL_REFRESH_TOKEN'], message: 'required when MAIL_MODE=gmail' });
      if (!env.MAIL_FROM?.trim()) ctx.addIssue({ code: 'custom', path: ['MAIL_FROM'], message: 'required when MAIL_MODE=gmail: the Gmail address, e.g. Matchify <name@gmail.com>' });
    }
    if (env.COOKIE_SAMESITE === 'none' && env.NODE_ENV !== 'production') {
      ctx.addIssue({ code: 'custom', path: ['COOKIE_SAMESITE'], message: 'none needs HTTPS (Secure cookies): use it in production only; localhost ports already share a site' });
    }
    if (env.NODE_ENV === 'production') {
      // Sign-in cookies are Secure in production, so the site must be served over HTTPS (localhost is fine for a trial run).
      if (!/^https:\/\/|^http:\/\/localhost[:/]/.test(env.APP_URL + '/')) ctx.addIssue({ code: 'custom', path: ['APP_URL'], message: 'must be https:// in production' });
      if (env.AI_SERVICE_URL && env.AI_API_KEY.length < 24) ctx.addIssue({ code: 'custom', path: ['AI_API_KEY'], message: 'use a long random key (24+ characters) in production' });
    }
  })
  .safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // Fail fast: a server with a missing secret or database URL must not start.
  throw new Error(`Invalid configuration:\n${problems}\nSee .env.example.`);
}

const env = parsed.data;

export const config = {
  ...env,
  isProduction: env.NODE_ENV === 'production',
  RATE_LIMIT_STORE: env.RATE_LIMIT_STORE ?? (env.NODE_ENV === 'production' ? 'database' : 'memory'),
  /** Nominatim's policy asks for an identifying User-Agent; it never contains secrets. */
  geocoderUserAgent: `Matchify/1.0 (${env.GEOCODER_CONTACT || env.APP_URL})`,
  slotDurations: env.SLOT_DURATIONS.split(',').map(Number).filter((n) => n >= 15 && n <= 480).sort((a, b) => a - b),
  walletDemoMoney: env.WALLET_DEMO_MONEY ? env.WALLET_DEMO_MONEY === 'on' : env.NODE_ENV !== 'production',
  corsOrigins: [env.APP_URL, ...env.CORS_ORIGINS.split(',')]
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter((o, i, all) => o && all.indexOf(o) === i),
  accessTokenTtlSeconds: 15 * 60,
  /** "Remember me" sessions last 30 days; others end after 12 hours. */
  sessionTtlMs: { remember: 30 * 24 * 60 * 60 * 1000, standard: 12 * 60 * 60 * 1000 },
  passwordResetTtlMinutes: 30,
  emailVerifyTtlHours: 24,
  /** A rotated refresh token presented again within this window is two tabs refreshing at once, not theft. */
  refreshReuseGraceMs: 60 * 1000,
  /** The Android app retries a refresh whose answer got lost (tunnel, lift, app in the background), so it gets longer. */
  mobileRefreshReuseGraceMs: 10 * 60 * 1000,
  refreshCookieName: 'mf_refresh',
  refreshCookiePath: '/api/auth',
};
