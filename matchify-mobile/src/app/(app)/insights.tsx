import { BarChart3 } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useDemandInsights, useRevenueForecast } from '@/api/ai';
import { PERIODS, useAnalytics, type AnalyticsReport, type Period } from '@/api/admin';
import { useOwnFacilities } from '@/api/owner';
import { useUser } from '@/auth/session';
import { Stats } from '@/components/cards/cards';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Chip } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { formatDay, formatPKR, pkDate } from '@/lib/format';
import { roleLabels } from '@/lib/roles';
import { useTheme } from '@/theme/ThemeProvider';

/** A labelled bar per row, scaled to the largest value: enough to see peaks at a glance on a phone. */
function Bars({ rows, testID }: { rows: { label: string; value: number; detail?: string }[]; testID?: string }) {
  const { colors } = useTheme();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <View style={{ gap: 7 }} testID={testID}>
      {rows.map((r) => (
        <View key={r.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessible accessibilityLabel={`${r.label}: ${r.detail ?? r.value}`}>
          <Text variant="small" color="textMuted" style={{ width: 64 }}>
            {r.label}
          </Text>
          <View style={{ flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.border }}>
            <View style={{ width: `${(r.value / max) * 100}%`, height: 10, borderRadius: 5, backgroundColor: colors.brand }} />
          </View>
          <Text variant="smallStrong" style={{ minWidth: 44, textAlign: 'right' }}>
            {r.detail ?? r.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card style={{ gap: 12 }}>
      <Text variant="overline" color="textFaint">
        {title}
      </Text>
      {children}
    </Card>
  );
}

function Report({ report: r, admin }: { report: AnalyticsReport; admin: boolean }) {
  const empty = r.kpis.totalBookings === 0;
  const h = r.highlights;
  return (
    <>
      <Stats
        items={[
          { label: 'Bookings', value: r.kpis.totalBookings },
          { label: admin ? 'Venues kept' : 'Revenue', value: formatPKR(r.kpis.revenue) },
          { label: 'Courts booked', value: `${r.kpis.utilization}%` },
          { label: 'Cancelled', value: `${r.kpis.cancellationRate}%` },
        ]}
      />
      {empty ? (
        <Card>
          <EmptyState icon={BarChart3} title="No bookings in this period" message="Try a longer period." />
        </Card>
      ) : (
        <>
          {(h.busiestHour || h.busiestDay || h.topCourt) && (
            <Section title="Highlights">
              {h.busiestDay && <Text variant="small">Busiest day: {h.busiestDay}</Text>}
              {h.busiestHour && <Text variant="small">Busiest start time: {h.busiestHour}</Text>}
              {h.topCourt && <Text variant="small">Most booked court: {h.topCourt}</Text>}
              {h.topSport && <Text variant="small">Top sport: {h.topSport}</Text>}
            </Section>
          )}
          <Section title="Peak hours">
            <Bars testID="peak-hours" rows={r.peakHours.filter((p) => p.bookings > 0).map((p) => ({ label: p.label, value: p.bookings }))} />
          </Section>
          <Section title="Peak days">
            <Bars testID="peak-days" rows={r.peakDays.map((d) => ({ label: d.day, value: d.bookings }))} />
          </Section>
          <Section title="Ground usage">
            <Text variant="small" color="textMuted">
              {r.kpis.bookedHours} of {r.kpis.availableHours} bookable hours were booked.
            </Text>
            <Bars testID="court-usage" rows={r.courts.slice(0, 8).map((c) => ({ label: c.name, value: c.utilization, detail: `${c.utilization}%` }))} />
          </Section>
          <Section title="Revenue by sport">
            <Bars rows={r.sports.map((s) => ({ label: s.name, value: s.revenue, detail: formatPKR(s.revenue) }))} />
          </Section>
          <Section title="Players">
            <Text variant="small">
              {r.kpis.activePlayers} played · {r.customers.newPlayers} new · {r.customers.returningPlayers} returning
            </Text>
            {r.customers.topPlayers.map((p) => (
              <Text key={p.playerId} variant="small" color="textMuted">
                {p.name}: {p.bookings} {p.bookings === 1 ? 'booking' : 'bookings'}, {formatPKR(p.spent)}
              </Text>
            ))}
          </Section>
        </>
      )}
      {r.userActivity && (
        <Section title="User activity">
          <Stats
            items={[
              { label: 'New accounts', value: r.userActivity.newUsers },
              { label: 'Active users', value: r.userActivity.activeUsers },
            ]}
          />
          <Text variant="small" color="textMuted">
            {r.userActivity.signIns} sign-ins.{' '}
            {Object.entries(r.userActivity.newUsersByRole)
              .filter(([, n]) => n)
              .map(([role, n]) => `${n} ${roleLabels[role as keyof typeof roleLabels].toLowerCase()}${n === 1 ? '' : 's'}`)
              .join(', ')}
          </Text>
        </Section>
      )}
    </>
  );
}

/** Owners: the week ahead for one venue (14.4): expected revenue with its range, and the busiest and emptiest hours. */
function Forecast({ facilityId, name }: { facilityId: string; name: string }) {
  const revenue = useRevenueForecast(facilityId);
  const demand = useDemandInsights(facilityId);
  const r = revenue.data;
  const d = demand.data;
  // Forecasts add to the report; when the AI service can't answer, the report still stands on its own.
  if (!r && !d) return null;
  return (
    <>
      {r && (
        <Section title={`Next 7 days · ${name}`}>
          <Stats
            items={[
              { label: 'Booked so far', value: formatPKR(r.total.confirmed) },
              { label: 'Expected', value: formatPKR(r.total.expected) },
            ]}
          />
          <Text variant="small" color="textMuted">
            Likely between {formatPKR(r.total.low)} and {formatPKR(r.total.high)}.
          </Text>
          <Bars testID="forecast-bars" rows={r.days.map((x) => ({ label: formatDay(x.date), value: x.expected, detail: formatPKR(x.expected) }))} />
          {r.limitations.length > 0 && (
            <Text variant="small" color="textFaint">
              {r.limitations.join(' ')}
            </Text>
          )}
        </Section>
      )}
      {d && (
        <Section title="When courts fill up">
          {d.busiest.length > 0 && (
            <Text variant="small">
              Busiest: {d.busiest.slice(0, 3).map((w) => `${w.label} (${Math.round(w.fillRate * 100)}%)`).join(', ')}
            </Text>
          )}
          {d.underused.length > 0 && (
            <Text variant="small">
              Emptiest: {d.underused.slice(0, 3).map((w) => `${w.label} (${Math.round(w.fillRate * 100)}%)`).join(', ')}
            </Text>
          )}
          <Text variant="small" color="textFaint">
            {d.sufficiency.note}
          </Text>
        </Section>
      )}
    </>
  );
}

/** Owners: how their own venues are doing. Admins: the whole platform, plus who signed up and signed in (10.2 to 10.6). */
export default function Insights() {
  const { role } = useUser();
  const admin = role === 'admin';
  const [period, setPeriod] = useState<Period>(30);
  const [facilityId, setFacilityId] = useState<string | null>(null);
  const facilities = useOwnFacilities();
  const { data, error, refetch, isFetching } = useAnalytics(pkDate(-(period - 1)), pkDate(), facilityId);
  // Forecasts are per venue: the one picked, or the first when there's only one (or "All venues" is picked).
  const forecastFor = facilities.data?.find((f) => f.id === facilityId) ?? facilities.data?.[0];
  return (
    <Screen onRefresh={refetch}>
      <Text variant="small" color="textMuted">
        {admin ? 'Every venue on Matchify.' : 'Your venues only.'} Revenue is what venues keep: paid bookings and the part of late cancellations that isn’t refunded.
      </Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {PERIODS.map((p) => (
          <Chip key={p} label={`${p} days`} selected={period === p} onPress={() => setPeriod(p)} />
        ))}
      </View>
      {!admin && facilities.data && facilities.data.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -18, paddingHorizontal: 18 }}>
          <Chip label="All venues" selected={facilityId === null} onPress={() => setFacilityId(null)} />
          {facilities.data.map((f) => (
            <Chip key={f.id} label={f.name} selected={facilityId === f.id} onPress={() => setFacilityId(f.id)} />
          ))}
        </ScrollView>
      )}
      {!admin && forecastFor && <Forecast key={forecastFor.id} facilityId={forecastFor.id} name={forecastFor.name} />}
      {data ? <View style={{ gap: 14, opacity: isFetching ? 0.6 : 1 }}><Report report={data} admin={admin} /></View> : error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingCards />}
    </Screen>
  );
}
