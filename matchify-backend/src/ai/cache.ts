/**
 * A small in-memory cache for per-user suggestions (recommendations, suggested slots), so a dashboard opened again
 * soon after doesn't recompute them. Bounded in size; entries expire on their own.
 */
export class TtlCache<T> {
  private map = new Map<string, { at: number; value: T }>();
  constructor(
    private ttlMs: number,
    private max = 2000,
  ) {}

  async get(key: string, load: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.map.get(key);
    if (hit && now - hit.at < this.ttlMs) return hit.value;
    const value = await load();
    this.map.delete(key);
    this.map.set(key, { at: now, value });
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
    return value;
  }

  /** Forget everything for one user (after they book, their suggestions change). */
  forget(prefix: string): void {
    for (const k of this.map.keys()) if (k.startsWith(prefix)) this.map.delete(k);
  }

  clear(): void {
    this.map.clear();
  }
}
