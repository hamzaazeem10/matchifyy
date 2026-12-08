import type { Sport } from './intents.js';

/*
 * Short, checked facts about the sports people book on Matchify. Common questions ("how many players in futsal?") are
 * answered straight from here, without a language model; anything else about sport goes to the model with these facts
 * as context. Rules are the usual international ones (FIFA futsal and football, ICC cricket, FIBA basketball, FIP
 * padel, BWF badminton); local and friendly games often change them, which the answers say.
 */

export type Aspect = 'overview' | 'players' | 'rules' | 'equipment' | 'scoring' | 'duration';

type Facts = Partial<Record<Aspect, string>>;

export const SPORT_FACTS: Partial<Record<Sport, Facts>> = {
  futsal: {
    overview: 'Futsal is a fast, five-a-side version of football played indoors on a hard court about the size of a basketball court, with a smaller, heavier ball that bounces less.',
    players: 'Each futsal team has 5 players on court, one of them the goalkeeper. Substitutions are unlimited and “rolling”: players can come on and off at any time, and up to 9 substitutes may be named.',
    rules: 'Key futsal rules: the ball is put back in play with a kick-in from the touchline (not a throw-in); restarts must be taken within 4 seconds; the goalkeeper can only control the ball in their own half for 4 seconds; there is no offside; from a team’s 6th accumulated foul in a half, the other team gets a direct free kick from 10 metres with no wall.',
    equipment: 'For futsal you need a size 4 low-bounce futsal ball, flat-soled indoor shoes (non-marking), shin guards and a team kit; goalkeepers often wear padded trousers.',
    scoring: 'A goal is scored when the whole ball crosses the goal line between the posts and under the crossbar; the team with more goals wins.',
    duration: 'An official futsal match is two halves of 20 minutes of stopped-clock time (the clock stops when the ball is out of play), with a 15-minute break. Casual games booked by the hour are usually played on a running clock.',
  },
  football: {
    overview: 'Football (soccer) is played between two teams of 11 on a large grass or turf pitch; the aim is to put the ball in the other team’s goal without using hands or arms (except the goalkeeper in their own penalty area).',
    players: 'A football team has 11 players on the pitch, including one goalkeeper. In most competitions up to 5 substitutes can be used. Smaller formats like 5-a-side, 6-a-side and 7-a-side are popular for indoor and turf bookings.',
    rules: 'Key football rules: offside (when a teammate plays the ball, an attacker in the opponents’ half must not be nearer the goal line than both the ball and the second-last defender); fouls give a free kick, or a penalty inside the penalty area; yellow cards are cautions and a red card sends a player off; throw-ins restart play from the touchline.',
    equipment: 'For football you need a size 5 ball (size 4 for younger players), boots suited to the surface (studs for grass, turf shoes for artificial turf), shin guards and a team kit; goalkeepers wear gloves.',
    scoring: 'A goal counts when the whole ball crosses the goal line between the posts and under the crossbar. Most goals wins; knockout games can go to extra time and penalties.',
    duration: 'A full football match is two halves of 45 minutes plus stoppage time, with a 15-minute half-time break.',
  },
  cricket: {
    overview: 'Cricket is a bat-and-ball game between two teams of 11. One team bats to score runs while the other bowls and fields to get batters out; then they swap.',
    players: 'A cricket team has 11 players. Indoor and tape-ball cricket often use fewer per side (6 or 8), depending on the venue’s format.',
    rules: 'Key cricket rules: a bowler delivers an over of 6 legal balls; a batter is out by being bowled, caught, LBW (leg before wicket), run out, stumped or hit wicket, among others; no-balls and wides give the batting side an extra run and must be re-bowled.',
    equipment: 'For cricket you need a bat, a ball (hard leather ball, or tape ball / tennis ball for casual games), stumps and bails, and for hard-ball cricket pads, batting gloves, a helmet and an abdominal guard; the wicket-keeper wears keeping gloves.',
    scoring: 'Cricket scoring: batters score runs by running between the wickets; a ball reaching the boundary along the ground scores 4, and clearing it in the air scores 6. Extras (wides, no-balls, byes, leg-byes) are added to the total. The side with more runs wins.',
    duration: 'Cricket formats: T20 is 20 overs per side (about 3 hours), One-Day Internationals are 50 overs per side, and Test matches last up to 5 days. Indoor games are usually much shorter, often 6 to 8 overs.',
  },
  basketball: {
    overview: 'Basketball is played by two teams of 5 on a court with a hoop at each end; teams score by shooting the ball through the opponent’s hoop.',
    players: 'Each basketball team has 5 players on court; substitutions are unlimited and are made when play is stopped. A FIBA team can have up to 12 players.',
    rules: 'Key basketball rules: you must dribble while moving with the ball (no travelling); a team has 24 seconds to attempt a shot (the shot clock) and 8 seconds to get the ball past half court; under FIBA rules a player is out of the game after 5 personal fouls.',
    equipment: 'For basketball you need a basketball (size 7 for men, size 6 for women and youth), basketball shoes with good ankle support and grip, and comfortable sportswear.',
    scoring: 'Basketball scoring: a basket from inside the three-point line is worth 2 points, from beyond it 3 points, and each free throw 1 point.',
    duration: 'A FIBA basketball game is four quarters of 10 minutes (the NBA uses 12-minute quarters), with overtime of 5 minutes if tied.',
  },
  padel: {
    overview: 'Padel is a racket sport that mixes tennis and squash. It’s played mostly in doubles on an enclosed court (20 m × 10 m) with glass and mesh walls, and the ball can be played off the walls.',
    players: 'Padel is almost always played as doubles, 2 against 2. Singles exists on narrower courts but is rare.',
    rules: 'Key padel rules: serves are underarm, hit at or below waist height after one bounce, diagonally into the opponent’s service box; the ball must bounce once on the ground before it may touch a wall; after it bounces, players can play it off the walls; it’s a fault if the ball hits the opponents’ wall or fence before bouncing.',
    equipment: 'For padel you need a solid, perforated padel racket (no strings), padel balls (like tennis balls with slightly lower pressure) and padel or tennis shoes with grip for the court surface.',
    scoring: 'Padel uses tennis scoring: 15, 30, 40, game; six games win a set (by two, or a tie-break at 6–6), and matches are usually best of three sets. Some competitions use a “golden point” at deuce.',
    duration: 'A padel match usually takes 60 to 90 minutes, so most players book a 1.5-hour slot.',
  },
  badminton: {
    overview: 'Badminton is a racket sport played with a shuttlecock over a high net, in singles (1 v 1) or doubles (2 v 2).',
    players: 'Badminton is played as singles (one player a side) or doubles (two a side), including mixed doubles.',
    rules: 'Key badminton rules: the serve is hit underarm, below the waist, diagonally into the opponent’s service court; a rally ends when the shuttle lands or a fault is made (hitting it into the net or out, touching the net, or hitting it twice).',
    equipment: 'For badminton you need a racket, shuttlecocks (feather for competition, nylon for practice) and non-marking indoor court shoes.',
    scoring: 'Badminton scoring: every rally wins a point (rally scoring). A game is to 21 points, won by 2, up to a maximum of 30; a match is best of three games.',
    duration: 'A badminton match usually lasts 30 to 60 minutes.',
  },
};

const ASPECTS: [Aspect, RegExp][] = [
  ['players', /\b(how many (players|people|members)|players? (are|in|per|on)|team size|kitne (players|log|khiladi)|a side|per side|squad size|singles|doubles)\b/i],
  ['equipment', /\b(equipment|gear|kit|what (do i|to) (need|bring|wear)|shoes|ball size|racket|bat)\b|saman/i],
  ['scoring', /\b(scor(e|es|ing)|points?|runs?|how (do you|to) win|goal counts?)\b/i],
  ['duration', /\b(how long|duration|minutes|halves|quarters|overs|time limit|kitni der)\b/i],
  ['rules', /\b(rules?|laws?|offside|foul|penalt(y|ies)|how (do you|to) play|qawaid|kaise khelte|regulations?)\b/i],
  ['overview', /\b(what is|what's|tell me about|explain|kya (hai|hota))\b/i],
];

/** Which part of a sport the question is about, or null when it's broader ("tips", "difference between ..."). */
export function aspectOf(text: string): Aspect | null {
  if (/\b(difference|vs\.?|versus|compare|better|tips|improve|beginners?|techniques?|skills?|history|best)\b/i.test(text)) return null;
  for (const [aspect, re] of ASPECTS) if (re.test(text)) return aspect;
  return null;
}

/** A ready answer, or null (the language model answers instead, with sportContext as background). */
export function sportAnswer(sport: Sport | undefined, text: string): string | null {
  if (!sport) return null;
  const aspect = aspectOf(text);
  return aspect ? (SPORT_FACTS[sport]?.[aspect] ?? null) : null;
}

/** Background facts for the language model about the sports in the question. */
export function sportContext(...sports: (Sport | undefined)[]): string[] {
  return [...new Set(sports.filter((s): s is Sport => !!s))].flatMap((s) => {
    const f = SPORT_FACTS[s];
    return f ? [`${s}: ${Object.values(f).join(' ')}`] : [];
  });
}
