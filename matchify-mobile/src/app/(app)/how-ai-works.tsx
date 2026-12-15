import { router } from 'expo-router';
import { Bot, CalendarClock, CalendarX2, HeartPulse, Scale, Sparkles, Swords, TrendingUp, Users, type LucideIcon } from 'lucide-react-native';
import { View } from 'react-native';
import type { RoleName } from '@/api/types';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { Badge, Card } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useTheme } from '@/theme/ThemeProvider';

type Kind = 'rules' | 'model' | 'both';
interface Module {
  id: string;
  icon: LucideIcon;
  title: string;
  summary: string;
  kind: Kind;
  looksAt: string[];
  decides: string[];
  youSee: string[];
  link?: { to: string; label: string };
  audience: RoleName[];
}

const PLAYERS: RoleName[] = ['player', 'team_captain'];
const VENUE: RoleName[] = ['ground_owner', 'facility_staff'];
const kindLabel: Record<Kind, string> = { rules: 'Clear rules', model: 'Trained model', both: 'Rules and a model' };

/** The website's "How the AI works" (matchify-web/src/pages/ai/HowAiWorks.tsx): keep the two in step. */
const modules: Module[] = [
  {
    id: 'matching', icon: Users, title: 'Player matching', summary: 'Finds players for a match, and matches for a player.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Your level in that sport', 'How far you are from the venue', 'The days and times you usually play', 'Your reliability band, never the exact score'],
    decides: ['Leaves out anyone who is already busy then', 'Gives points: skill 30, distance 25, usual time 25, reliability 20', 'Puts the best total first'],
    youSee: ['Suggested players on your match, each with the reasons', 'Recommended games on Matches', 'A notification when a good match near you needs players'],
    link: { to: '/matches', label: 'See Matches' },
  },
  {
    id: 'venues', icon: Sparkles, title: 'Venue recommendations', summary: 'Picks venues that suit how you play.', kind: 'both', audience: PLAYERS,
    looksAt: ['Your sports, usual area and usual price', 'Open slots in the coming days', 'Reviews of each venue', 'Where players who book the same places also book'],
    decides: ['Scores every venue you can book', 'Skips anything it doesn’t know about you instead of guessing', 'Keeps only reasons backed by real numbers'],
    youSee: ['For you, with the reasons for each pick', 'Recommended facilities on your home screen'],
    link: { to: '/for-you', label: 'See For you' },
  },
  {
    id: 'times', icon: CalendarClock, title: 'Suggested times', summary: 'Spots open slots that fit your routine.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Your bookings and matches from the last 120 days', 'Which slots are open in the next week'],
    decides: ['Works out the days and hours you usually play', 'Matches them to open slots at places you play', 'If a slot you want is gone, looks nearby in time and distance'],
    youSee: ['Suggested times on your home screen', 'Other options when a slot was just taken'],
  },
  {
    id: 'load', icon: HeartPulse, title: 'Training load', summary: 'Reminds you to rest when you play a lot.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Your sessions in a 7-day window', 'Rest between sessions, and how long they are', 'How intense the sport is', 'Your age, only if you gave it'],
    decides: ['Adds up a score from 0 to 100', 'Sorts it into Low, Moderate, High or Critical'],
    youSee: ['Training load on your home screen', 'Rest advice before you book when the load is high', 'It never stops you booking'],
  },
  {
    id: 'rivals', icon: Swords, title: 'Rivals and rematches', summary: 'Notices teams you keep meeting.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Games between two teams, and the scores', 'Whether players from both teams reviewed each other', 'When both teams usually play'],
    decides: ['Calls it a rivalry after two games, or one close one', 'Keeps it active for 60 days after the last game', 'Finds a ground and times that suit both captains'],
    youSee: ['Head-to-head records on Rivals', 'A rematch to send with a few open times', 'You can switch rivals off'],
    link: { to: '/rivals', label: 'See Rivals' },
  },
  {
    id: 'teams', icon: Scale, title: 'Balanced teams', summary: 'Splits your players into two even sides.', kind: 'rules', audience: PLAYERS,
    looksAt: ['Each player’s own level in the sport', 'Reviews from earlier matches, once there are 3 or more', 'Who played on the same side before'],
    decides: ['Compares every possible split, up to 22 players', 'Picks the most even one', 'Breaks ties by mixing up old team-mates'],
    youSee: ['Two teams on your match page, with each side’s strength', 'You can swap players before saving'],
    link: { to: '/matches', label: 'See Matches' },
  },
  {
    id: 'noshow', icon: CalendarX2, title: 'No-show prediction', summary: 'Estimates whether a player will turn up.', kind: 'model', audience: VENUE,
    looksAt: ['Sessions the player came to or missed before', 'Whether they paid in advance', 'How late they booked'],
    decides: ['Turns these into a chance from 0 to 100%', 'Says “unknown” for someone with no record', 'Acts only above the marks an admin set'],
    youSee: ['The chance and the reasons on each booking', 'A reminder to the player 2 hours before', 'A warning to the venue when it’s high'],
    link: { to: '/bookings', label: 'See Bookings' },
  },
  {
    id: 'demand', icon: TrendingUp, title: 'Demand forecast', summary: 'Shows how busy the next week will be.', kind: 'model', audience: ['ground_owner', 'admin'],
    looksAt: ['Past slots: the day, hour, sport and length', 'The price compared with the court’s normal price', 'What’s already booked'],
    decides: ['Estimates the chance that each coming slot is booked', 'Adds them up for each day and hour', 'Flags tomorrow if it looks at least 30% busier than usual'],
    youSee: ['A 7-day forecast and a heat map on Analytics', 'A “busy day ahead” notification at 6 PM'],
    link: { to: '/insights', label: 'See Analytics' },
  },
  {
    id: 'assistant', icon: Bot, title: 'Chat assistant', summary: 'Answers in English, Urdu or Roman Urdu.', kind: 'both', audience: [...PLAYERS, ...VENUE, 'admin'],
    looksAt: ['Your question and the last few messages', 'Matchify’s own help text', 'Your bookings and payments, when you ask about them'],
    decides: ['Works out what you’re asking, and how sure it is', 'When it’s sure, gives a checked answer with live details', 'When it isn’t, it uses a language model if one is set up, or asks what you meant'],
    youSee: ['Ask Matchify, from your profile', 'Thumbs up or down on each answer', 'A person from support when it can’t help'],
    link: { to: '/assistant', label: 'Ask Matchify' },
  },
];

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <View style={{ gap: 3 }}>
      <Text variant="overline" color="textFaint">
        {title}
      </Text>
      {items.map((t) => (
        <Text key={t} variant="small" color="textMuted">
          • {t}
        </Text>
      ))}
    </View>
  );
}

/** Plain-language explanations of each AI feature, for the viewer's role (website: How the AI works). */
export default function HowAiWorks() {
  const { role } = useUser();
  const { colors } = useTheme();
  const mine = modules.filter((m) => role === 'admin' || m.audience.includes(role));
  return (
    <Screen>
      <Text variant="small" color="textMuted">
        Matchify’s AI suggests; it never decides for you. Each feature below says what it looks at, how it decides, and where you see it.
      </Text>
      {mine.map((m) => {
        const Icon = m.icon;
        return (
          <Card key={m.id} style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Icon size={20} color={colors.brand} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="heading">{m.title}</Text>
                <Text variant="small" color="textMuted">
                  {m.summary}
                </Text>
              </View>
            </View>
            <Badge label={kindLabel[m.kind]} tone={m.kind === 'rules' ? 'neutral' : 'info'} />
            <List title="What it looks at" items={m.looksAt} />
            <List title="How it decides" items={m.decides} />
            <List title="Where you see it" items={m.youSee} />
            {m.link && <Button label={m.link.label} variant="secondary" size="md" onPress={() => router.push(m.link!.to as never)} />}
          </Card>
        );
      })}
    </Screen>
  );
}
