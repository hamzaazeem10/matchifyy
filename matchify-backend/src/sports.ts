import { Router } from 'express';
import { pool, type Queryable } from './db.js';
import { badRequest } from './errors.js';

/**
 * The web app identifies sports by stable slugs ("sport_futsal", "sport_table_tennis")
 * rather than database ids, so the same ids work in demo mode and against any database.
 */
export function sportSlug(name: string): string {
  return `sport_${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
}

export interface SportDto {
  id: string;
  name: string;
}

interface SportRow {
  sport_id: number;
  sport_name: string;
}

export async function listSports(db: Queryable = pool): Promise<(SportDto & { dbId: number })[]> {
  const { rows } = await db.query<SportRow>('SELECT sport_id, sport_name FROM sports WHERE is_active ORDER BY sport_id');
  return rows.map((r) => ({ id: sportSlug(r.sport_name), name: r.sport_name, dbId: r.sport_id }));
}

/** Database ids for the given slugs, in order. Unknown slugs are a 400. */
export async function resolveSportIds(slugs: string[], db: Queryable = pool): Promise<number[]> {
  const sports = await listSports(db);
  return slugs.map((slug) => {
    const match = sports.find((s) => s.id === slug);
    if (!match) throw badRequest('Choose a sport from the list.', { sportId: 'Unknown sport.' });
    return match.dbId;
  });
}

export const sportsRouter = Router();

sportsRouter.get('/', async (_req, res) => {
  res.json((await listSports()).map(({ id, name }) => ({ id, name })));
});
