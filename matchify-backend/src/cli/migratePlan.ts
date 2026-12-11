/** The decisions of the migration runner (cli/migrate.ts), kept pure so they can be tested without a database. */

export interface Plan {
  applied: string[];
  pending: string[];
  changed: string[];
  unknown: string[];
}

/** What a run would do, from the files and what schema_migrations records. Pure, so it can be tested. */
export function plan(files: { name: string; checksum: string }[], recorded: Map<string, string>): Plan {
  const p: Plan = { applied: [], pending: [], changed: [], unknown: [] };
  for (const f of files) {
    const prev = recorded.get(f.name);
    if (prev === undefined) p.pending.push(f.name);
    else if (prev === f.checksum) p.applied.push(f.name);
    else p.changed.push(f.name);
  }
  const known = new Set(files.map((f) => f.name));
  p.unknown = [...recorded.keys()].filter((n) => !known.has(n)).sort();
  return p;
}

/** Why production must not migrate now, or null. */
export function productionRefusal(p: Plan, confirm: string | undefined): string | null {
  if (p.changed.length) return `These migrations were edited after they were applied: ${p.changed.join(', ')}. Restore the original files, or add a new migration instead.`;
  if (p.unknown.length) return `The database has migrations this version doesn't include: ${p.unknown.join(', ')}. This looks like an older version than the database; deploy the newer one.`;
  const newest = p.pending.at(-1);
  if (newest && confirm !== newest) {
    return `Pending migrations: ${p.pending.join(', ')}. Take a database backup, then set MIGRATE_CONFIRM=${newest} and deploy again.`;
  }
  return null;
}
