import { useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bot, BrainCircuit, CalendarClock, CalendarX2, Eye, HeartPulse, Scale, Search, SlidersHorizontal, Sparkles, Swords, TrendingUp, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { MatchFitCalculator, NoShowCalculator, TrainingLoadCalculator } from '@/components/ai/AiCalculators';
import { Badge } from '@/components/ui/Badge';
import { useAuth } from '@/hooks/useAuth';
import type { RoleName } from '@/types';

type Kind = 'model' | 'rules' | 'both';
const kindText: Record<Kind, { label: string; tone: 'brand' | 'info'; meaning: string }> = {
  model: { label: 'Learns from data', tone: 'brand', meaning: 'A model trained on past bookings. If it isn’t available, a simple estimate takes over.' },
  rules: { label: 'Fixed rules', tone: 'info', meaning: 'The same clear steps every time. It doesn’t learn or change by itself.' },
  both: { label: 'Data and rules', tone: 'brand', meaning: 'Clear rules, helped by a model trained on past data when it’s available.' },
};

interface Module {
  id: string;
  icon: LucideIcon;
  title: string;
  summary: string;
  kind: Kind;
  looksAt: string[];
  decides: string[];
  youSee: string[];
  /** Where to see it, and who can open that page. */
  link?: { to: string; label: string; roles: RoleName[] };
  tryIt?: ReactNode;
  audience: RoleName[];
}

const PLAYERS: RoleName[] = ['player', 'team_captain'];
const VENUE: RoleName[] = ['ground_owner', 'facility_staff'];

/** Every statement here describes what the API does (matchify-backend/src/ai, matchify-ai). Keep them in step. */
const modules: Module[] = [
  {
    id: 'matching', icon: Users, title: 'Player matching', summary: 'Finds players for a match, and matches for a player.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Your level in that sport', 'How far you are from the venue', 'The days and times you usually play', 'Your reliability band, never the exact score'],
    decides: ['Leaves out anyone who is already busy then', 'Gives points: skill 30, distance 25, usual time 25, reliability 20', 'Puts the best total first'],
    youSee: ['Suggested players on your match, each with the reasons', 'Recommended games on Matches', 'A notification when a good match near you needs players'],
    link: { to: '/matches', label: 'See Matches', roles: PLAYERS }, tryIt: <MatchFitCalculator />,
  },
  {
    id: 'venues', icon: Sparkles, title: 'Venue recommendations', summary: 'Picks venues that suit how you play.', kind: 'both', audience: PLAYERS,
    looksAt: ['Your sports, usual area and usual price', 'Open slots in the coming days', 'Reviews of each venue', 'Where players who book the same places also book'],
    decides: ['Scores every venue you can book', 'Skips anything it doesn’t know about you instead of guessing', 'Keeps only reasons backed by real numbers'],
    youSee: ['For you, with the reasons for each pick', 'Recommended facilities on your dashboard'],
    link: { to: '/recommendations', label: 'See For you', roles: PLAYERS },
  },
  {
    id: 'times', icon: CalendarClock, title: 'Suggested times', summary: 'Spots open slots that fit your routine.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Your bookings and matches from the last 120 days', 'Which slots are open in the next week'],
    decides: ['Works out the days and hours you usually play', 'Matches them to open slots at places you play', 'If a slot you want is gone, looks nearby in time and distance'],
    youSee: ['Suggested times on your dashboard', 'Other options when a slot was just taken'],
    link: { to: '/dashboard', label: 'See your dashboard', roles: PLAYERS },
  },
  {
    id: 'load', icon: HeartPulse, title: 'Training load', summary: 'Reminds you to rest when you play a lot.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Your sessions in a 7-day window', 'Rest between sessions, and how long they are', 'How intense the sport is', 'Your age, only if you gave it'],
    decides: ['Adds up a score from 0 to 100', 'Sorts it into Low, Moderate, High or Critical'],
    youSee: ['Training load on your dashboard', 'Rest advice before you book when the load is high', 'It never stops you booking'],
    link: { to: '/dashboard', label: 'See your dashboard', roles: PLAYERS }, tryIt: <TrainingLoadCalculator />,
  },
  {
    id: 'rivals', icon: Swords, title: 'Rivals and rematches', summary: 'Notices teams you keep meeting.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Games between two teams, and the scores', 'Whether players from both teams reviewed each other', 'When both teams usually play'],
    decides: ['Calls it a rivalry after two games, or one close one', 'Keeps it active for 60 days after the last game', 'Finds a ground and times that suit both captains'],
    youSee: ['Head-to-head records on Rivals', 'A rematch to send with a few open times', 'You can switch rivals off'],
    link: { to: '/rivals', label: 'See Rivals', roles: PLAYERS },
  },
  {
    id: 'teams', icon: Scale, title: 'Balanced teams', summary: 'Splits your players into two even sides.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Each player’s own level in the sport', 'Reviews from earlier matches, once there are 3 or more', 'Who played on the same side before'],
    decides: ['Compares every possible split, up to 22 players', 'Picks the most even one', 'Breaks ties by mixing up old team-mates'],
    youSee: ['Two teams on your match page, with each side’s strength', 'You can swap players before saving'],
    link: { to: '/matches', label: 'See Matches', roles: PLAYERS },
  },
  {
    id: 'noshow', icon: CalendarX2, title: 'No-show prediction', summary: 'Estimates whether a player will turn up.', kind: 'model', audience: VENUE,
    looksAt: ['Sessions the player came to or missed before', 'Whether they paid in advance', 'How late they booked'],
    decides: ['Turns these into a chance from 0 to 100%', 'Says “unknown” for someone with no record', 'Acts only above the marks an admin set'],
    youSee: ['The chance and the reasons on each booking', 'A reminder to the player 2 hours before', 'A warning to the venue when it’s high'],
    link: { to: '/bookings', label: 'See Bookings', roles: VENUE }, tryIt: <NoShowCalculator />,
  },
  {
    id: 'demand', icon: TrendingUp, title: 'Demand forecast', summary: 'Shows how busy the next week will be.', kind: 'model', audience: ['ground_owner', 'admin'],
    looksAt: ['Past slots: the day, hour, sport and length', 'The price compared with the court’s normal price', 'What’s already booked'],
    decides: ['Estimates the chance that each coming slot is booked', 'Adds them up for each day and hour', 'Flags tomorrow if it looks at least 30% busier than usual'],
    youSee: ['A 7-day forecast and a heat map on Analytics', 'A “busy day ahead” notification at 6 PM'],
    link: { to: '/analytics', label: 'See Analytics', roles: ['ground_owner', 'admin'] },
  },
  {
    id: 'assistant', icon: Bot, title: 'Chat assistant', summary: 'Answers in English, Urdu or Roman Urdu.', kind: 'both', audience: [...PLAYERS, ...VENUE, 'admin'],
    looksAt: ['Your question and the last few messages', 'Matchify’s own help text', 'Your bookings and payments, when you ask about them'],
    decides: ['Works out what you’re asking, and how sure it is', 'When it’s sure, gives a checked answer with live details', 'When it isn’t, it uses a language model if one is set up, or asks what you meant'],
    youSee: ['The chat button on every page', 'Thumbs up or down on each answer', 'A person from support when it can’t help'],
  },
];

function Step({ n, icon: Icon, title, items }: { n: number; icon: LucideIcon; title: string; items: string[] }) {
  return (
    <li className="relative flex-1 rounded-2xl border border-border bg-surface-raised p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand">
          <Icon size={18} aria-hidden="true" />
        </span>
        <h3 className="text-sm font-semibold text-text">
          <span className="sr-only">Step {n}: </span>
          {title}
        </h3>
      </div>
      <ul className="mt-3 flex flex-col gap-2">
        {items.map((t) => (
          <li key={t} className="flex gap-2 text-sm leading-relaxed text-text-muted">
            <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
            {t}
          </li>
        ))}
      </ul>
    </li>
  );
}

/** Explains each AI feature in three steps, with a calculator for the ones people ask about most. */
export function HowAiWorks() {
  const { user } = useAuth();
  const role = user?.role ?? 'player';
  // What matters to this person comes first; the rest is still there to read.
  const ordered = [...modules.filter((m) => m.audience.includes(role)), ...modules.filter((m) => !m.audience.includes(role))];
  const [id, setId] = useState(ordered[0].id);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const m = ordered.find((x) => x.id === id) ?? ordered[0];
  const kind = kindText[m.kind];

  function onKeyDown(e: KeyboardEvent) {
    const at = ordered.findIndex((x) => x.id === m.id);
    const to = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? ordered.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = ordered[(to + ordered.length) % ordered.length];
    setId(next.id);
    tabRefs.current[next.id]?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="page-title">How the AI works</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-muted">What each smart feature looks at, how it decides, and what you get. Choose one to see it step by step.</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <div role="tablist" aria-label="AI features" aria-orientation="vertical" onKeyDown={onKeyDown} className="scrollbar-none flex gap-2 relative overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
          {ordered.map((x) => {
            const selected = x.id === m.id;
            return (
              <button
                key={x.id}
                ref={(el) => {
                  tabRefs.current[x.id] = el;
                }}
                id={`ai-tab-${x.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls="ai-panel"
                tabIndex={selected ? 0 : -1}
                onClick={() => setId(x.id)}
                className={[
                  'flex shrink-0 items-center gap-3 rounded-2xl border px-4 py-3 text-left text-sm font-medium transition-colors',
                  selected ? 'border-selected bg-selected text-on-selected' : 'border-border bg-surface text-text hover:border-brand/60 hover:text-brand',
                ].join(' ')}
              >
                <x.icon size={17} aria-hidden="true" className="shrink-0" />
                {x.title}
              </button>
            );
          })}
        </div>

        <section key={m.id} id="ai-panel" role="tabpanel" aria-labelledby={`ai-tab-${m.id}`} className="animate-slide-in flex min-w-0 flex-col gap-5 rounded-3xl border border-border bg-surface p-5 shadow-[var(--card-shadow)] lg:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-2xl font-semibold text-text">{m.title}</h2>
              <p className="mt-1 text-sm text-text-muted">{m.summary}</p>
            </div>
            <Badge tone={kind.tone}>
              <BrainCircuit size={13} aria-hidden="true" /> {kind.label}
            </Badge>
          </div>
          <p className="text-xs text-text-muted">{kind.meaning}</p>

          <ol className="stagger-slow flex flex-col gap-3 xl:flex-row">
            <Step n={1} icon={Search} title="What it looks at" items={m.looksAt} />
            <Step n={2} icon={SlidersHorizontal} title="How it decides" items={m.decides} />
            <Step n={3} icon={Eye} title="What you see" items={m.youSee} />
          </ol>

          {m.tryIt && (
            <div>
              <h3 className="mb-3 text-base font-semibold text-text">Try it yourself</h3>
              {m.tryIt}
            </div>
          )}

          {m.link && m.link.roles.includes(role) && (
            <Link to={m.link.to} className="inline-flex items-center gap-1.5 self-start text-sm font-semibold text-brand hover:underline">
              {m.link.label} <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
        </section>
      </div>
    </div>
  );
}
