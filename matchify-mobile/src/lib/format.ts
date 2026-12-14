/** "800 m" under a kilometre, "3.4 km" above. */
export const formatKm = (km: number) => (km < 1 ? `${Math.max(100, Math.round(km * 10) * 100)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`);

export const formatPKR = (amount: number) => `PKR ${Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

/** "08:00" -> "8:00 AM" */
export function formatTime(time: string): string {
  const [h = 0, m = 0] = time.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
export const formatTimeRange = (start: string, end: string) => `${formatTime(start)} – ${formatTime(end)}`;

/** Venue dates are days in Pakistan, wherever the phone is: "today" is today in Pakistan (UTC+5, no summer time). */
export function pkDate(offsetDays = 0, now = Date.now()): string {
  return new Date(now + 5 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Today", "Tomorrow", or "Sat, 12 Oct" for a YYYY-MM-DD day. */
export function formatDay(date: string, now = Date.now()): string {
  if (date === pkDate(0, now)) return 'Today';
  if (date === pkDate(1, now)) return 'Tomorrow';
  const d = new Date(`${date}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** The parts of a day for a date strip. */
export function dayParts(date: string): { weekday: string; day: number } {
  const d = new Date(`${date}T00:00:00Z`);
  return { weekday: DAYS[d.getUTCDay()]!, day: d.getUTCDate() };
}

export function formatAgo(iso: string, now = Date.now()): string {
  const minutes = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

/** The time of an instant in Pakistan: "6:05 PM". */
export const formatTimeAt = (iso: string) => formatTime(new Date(new Date(iso).getTime() + 5 * 3_600_000).toISOString().slice(11, 16));
/** An instant on the booking tracker: "Sat, 12 Dec, 6:05 PM". */
export const formatStamp = (iso: string, now = Date.now()) => `${formatDay(pkDate(0, new Date(iso).getTime()), now)}, ${formatTimeAt(iso)}`;

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');
