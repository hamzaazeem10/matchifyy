import { z } from 'zod';
import { KNOCKOUT_SIZES, LEAGUE_SIZES, type TournamentFormat } from '@/api/community';

/* The server's rules for teams and tournaments (teams/routes.ts, tournaments/routes.ts), with its messages. */

export const teamSchema = z.object({
  name: z
    .string()
    .transform((s) => s.trim().replace(/\s+/g, ' '))
    .pipe(
      z
        .string()
        .min(3, 'Give the team a name between 3 and 40 characters.')
        .max(40, 'Give the team a name between 3 and 40 characters.')
        .regex(/^[\p{L}\p{N} '&.-]+$/u, 'Team names can use letters, numbers, spaces and - . & \' only.'),
    ),
  sportId: z.string().min(1, 'Choose a sport for the team.'),
});

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const realDate = (v: string) => DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const dateField = (label: string) => z.string().trim().refine(realDate, `${label}: use a date like 2027-01-31.`);
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export const sizesFor = (format: TournamentFormat): readonly number[] => (format === 'league' ? LEAGUE_SIZES : KNOCKOUT_SIZES);

export const tournamentSchema = (today: string) =>
  z
    .object({
      facilityId: z.string().min(1, 'Choose the venue.'),
      sportId: z.string().min(1, 'Choose a sport.'),
      name: z.string().trim().min(3, 'Give the tournament a name between 3 and 60 characters.').max(60, 'Give the tournament a name between 3 and 60 characters.'),
      format: z.enum(['knockout', 'league']),
      maxTeams: z.number(),
      startDate: dateField('Start'),
      endDate: dateField('End'),
      description: z.string().trim().max(500, 'Keep the description under 500 characters.'),
    })
    .superRefine((v, ctx) => {
      if (!sizesFor(v.format).includes(v.maxTeams))
        ctx.addIssue({ code: 'custom', path: ['maxTeams'], message: v.format === 'league' ? 'Choose 4, 6, 8 or 10 teams.' : 'Choose 4, 8 or 16 teams.' });
      if (!realDate(v.startDate) || !realDate(v.endDate)) return;
      if (v.startDate < today) ctx.addIssue({ code: 'custom', path: ['startDate'], message: 'The start date can’t be in the past.' });
      if (v.endDate < v.startDate) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'The end date must be on or after the start date.' });
      else if (days(v.startDate, v.endDate) > 60) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'A tournament can last at most 60 days.' });
    });

/** Whole numbers 0 to 99, as the server takes them. */
export const scoreProblem = (a: string, b: string, knockout: boolean): string | null => {
  const ok = (v: string) => /^\d{1,2}$/.test(v.trim());
  if (!ok(a) || !ok(b)) return 'Scores must be whole numbers from 0 to 99.';
  if (knockout && Number(a) === Number(b)) return 'A knockout game needs a winner. Enter the score after extra time or penalties.';
  return null;
};
