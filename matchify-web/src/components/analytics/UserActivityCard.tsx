import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardHeader } from '@/components/ui/Card';
import { roleLabels } from '@/utils/roles';
import type { RoleName, UserActivity } from '@/types';

const axisTick = { fill: 'var(--color-text-faint)', fontSize: 12 };

/** Admins: who joined and who signed in over the period. */
export function UserActivityCard({ activity }: { activity: UserActivity }) {
  const roles = (Object.entries(activity.newUsersByRole) as [RoleName, number][]).filter(([, n]) => n > 0);
  const summary = `${activity.newUsers} new ${activity.newUsers === 1 ? 'account' : 'accounts'}, ${activity.activeUsers} people active, ${activity.signIns} sign-ins.`;
  return (
    <Card>
      <CardHeader title="User activity" description="Sign-ups and sign-ins across the platform" />
      <dl className="mb-4 grid grid-cols-3 gap-3">
        {[
          ['New accounts', activity.newUsers],
          ['People active', activity.activeUsers],
          ['Sign-ins', activity.signIns],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border px-3 py-2">
            <dt className="text-xs text-text-faint">{label}</dt>
            <dd className="text-lg tabular-nums text-text">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="h-56 w-full" role="img" aria-label={`User activity. ${summary}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={activity.trend} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="3 3" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval={activity.trend.length > 14 ? 'preserveStartEnd' : 0} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={axisTick} />
            <Tooltip
              cursor={{ fill: 'var(--color-surface-raised)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const p = payload[0].payload as UserActivity['trend'][number];
                return (
                  <div className="rounded-lg border border-border bg-surface-raised px-3 py-2 shadow-lg">
                    <p className="text-xs text-text-muted">{p.label}</p>
                    <p className="text-sm tabular-nums text-text">{p.signups} sign-ups</p>
                    <p className="text-sm tabular-nums text-text">{p.signIns} sign-ins</p>
                  </div>
                );
              }}
            />
            <Bar dataKey="signIns" name="Sign-ins" fill="var(--color-info, #4c9eeb)" radius={[4, 4, 0, 0]} animationDuration={800} />
            <Bar dataKey="signups" name="Sign-ups" fill="var(--color-brand)" radius={[4, 4, 0, 0]} animationDuration={800} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-3 text-xs text-text-faint">
        {summary}
        {roles.length > 0 && ` New: ${roles.map(([r, n]) => `${n} ${roleLabels[r]?.toLowerCase() ?? r}`).join(', ')}.`}
      </p>
    </Card>
  );
}
