import { FileDown, FileSpreadsheet, FileText } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { messageOf } from '@/api/http';
import { reportParams, useReport, type Report, type ReportQuery, type ReportType } from '@/api/more';
import { useOwnFacilities } from '@/api/owner';
import { useSports } from '@/api/queries';
import { useUser } from '@/auth/session';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { EmptyState, ErrorState, LoadingCards } from '@/components/ui/States';
import { Card, Chip, Notice } from '@/components/ui/Surface';
import { Text } from '@/components/ui/Text';
import { useToast } from '@/components/ui/Toast';
import { downloadAndShare } from '@/lib/download';
import { pkDate } from '@/lib/format';
import { isAdmin, ownsVenues } from '@/lib/roles';
import { useTheme } from '@/theme/ThemeProvider';

const TYPES: { key: ReportType; label: string; adminOnly?: boolean }[] = [
  { key: 'bookings', label: 'Bookings' },
  { key: 'revenue', label: 'Revenue' },
  { key: 'tournaments', label: 'Tournaments' },
  { key: 'analytics', label: 'Analytics' },
  { key: 'users', label: 'User activity', adminOnly: true },
];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ROWS = 30;

function Section({ s }: { s: Report['sections'][number] }) {
  const { colors } = useTheme();
  const cols = s.columns.filter((c) => !c.csvOnly);
  return (
    <Card style={{ gap: 8 }}>
      <Text variant="heading">{s.title}</Text>
      {s.rows.length === 0 ? (
        <Text variant="small" color="textFaint">
          Nothing in this period.
        </Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <View>
            <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.border, paddingBottom: 6 }}>
              {cols.map((c) => (
                <Text key={c.key} variant="smallStrong" style={{ width: 120, paddingRight: 8, textAlign: c.align === 'right' ? 'right' : 'left' }}>
                  {c.label}
                </Text>
              ))}
            </View>
            {s.rows.slice(0, ROWS).map((r, i) => (
              <View key={i} style={{ flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                {cols.map((c) => (
                  <Text key={c.key} variant="small" color="textMuted" style={{ width: 120, paddingRight: 8, textAlign: c.align === 'right' ? 'right' : 'left' }}>
                    {r[c.key] === null || r[c.key] === undefined ? '–' : String(r[c.key])}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
      {s.rows.length > ROWS && (
        <Text variant="small" color="textFaint">
          Showing {ROWS} of {s.rows.length} rows. Export the report to see them all.
        </Text>
      )}
      {!!s.note && (
        <Text variant="small" color="textFaint">
          {s.note}
        </Text>
      )}
    </Card>
  );
}

/** Booking, revenue, tournament, analytics and user reports, with PDF and CSV export (website: Reports, 6.13). */
export default function Reports() {
  const { role } = useUser();
  const toast = useToast();
  const sports = useSports();
  const facilities = useOwnFacilities();
  const [type, setType] = useState<ReportType>('bookings');
  const [from, setFrom] = useState(`${pkDate(0).slice(0, 8)}01`);
  const [to, setTo] = useState(pkDate(0));
  const [facilityId, setFacilityId] = useState('');
  const [sportId, setSportId] = useState('');
  const [query, setQuery] = useState<ReportQuery | null>(null);
  const [dateError, setDateError] = useState<string>();
  const [exporting, setExporting] = useState<'pdf' | 'csv' | null>(null);
  const { data, error, isFetching } = useReport(query);

  const make = () => {
    if (!DATE.test(from) || !DATE.test(to)) return setDateError('Enter both dates as YYYY-MM-DD.');
    if (from > to) return setDateError('The first day must be on or before the last day.');
    setDateError(undefined);
    setQuery({ type, from, to, facilityId: facilityId || undefined, sportId: sportId || undefined });
  };
  const exportAs = async (format: 'pdf' | 'csv') => {
    if (!query) return;
    setExporting(format);
    try {
      await downloadAndShare(`/reports/${query.type}`, { ...reportParams(query), format }, `matchify-${query.type}-${query.from}-to-${query.to}.${format}`, format === 'pdf' ? 'application/pdf' : 'text/csv');
    } catch (e) {
      toast(messageOf(e), 'error');
    } finally {
      setExporting(null);
    }
  };

  return (
    <Screen>
      <Text variant="small" color="textMuted">
        {isAdmin(role) ? 'Every venue on Matchify.' : 'Your own venues only.'} Pick a report and a period, then export it as PDF or CSV.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {TYPES.filter((t) => !t.adminOnly || isAdmin(role)).map((t) => (
          <Chip key={t.key} label={t.label} selected={type === t.key} onPress={() => setType(t.key)} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Input label="From" value={from} onChangeText={setFrom} placeholder="YYYY-MM-DD" maxLength={10} />
        </View>
        <View style={{ flex: 1 }}>
          <Input label="To" value={to} onChangeText={setTo} placeholder="YYYY-MM-DD" maxLength={10} />
        </View>
      </View>
      {dateError && <Notice>{dateError}</Notice>}
      {ownsVenues(role) && (facilities.data?.length ?? 0) > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label="All my venues" selected={!facilityId} onPress={() => setFacilityId('')} />
          {facilities.data!.map((f) => (
            <Chip key={f.id} label={f.name} selected={facilityId === f.id} onPress={() => setFacilityId(f.id)} />
          ))}
        </View>
      )}
      {(type === 'bookings' || type === 'revenue') && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label="All sports" selected={!sportId} onPress={() => setSportId('')} />
          {sports.data?.map((s) => (
            <Chip key={s.id} label={s.name} selected={sportId === s.id} onPress={() => setSportId(s.id)} />
          ))}
        </View>
      )}
      <Button label="Make the report" icon={FileText} loading={isFetching} onPress={make} />
      {query &&
        (data ? (
          <>
            <Card style={{ gap: 6 }}>
              <Text variant="heading">{data.title}</Text>
              <Text variant="small" color="textMuted">
                {data.subtitle}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 4 }}>
                {data.summary.map((s) => (
                  <View key={s.label} style={{ minWidth: '40%' }}>
                    <Text variant="strong">{s.value}</Text>
                    <Text variant="small" color="textFaint">
                      {s.label}
                    </Text>
                  </View>
                ))}
              </View>
            </Card>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button label="PDF" icon={FileDown} variant="secondary" size="md" style={{ flex: 1 }} loading={exporting === 'pdf'} disabled={exporting !== null} onPress={() => void exportAs('pdf')} />
              <Button label="CSV" icon={FileSpreadsheet} variant="secondary" size="md" style={{ flex: 1 }} loading={exporting === 'csv'} disabled={exporting !== null} onPress={() => void exportAs('csv')} />
            </View>
            {data.sections.map((s) => (
              <Section key={s.title} s={s} />
            ))}
          </>
        ) : error ? (
          <ErrorState error={error} onRetry={make} />
        ) : (
          <LoadingCards count={2} />
        ))}
      {!query && <EmptyState icon={FileText} title="No report yet" message="Choose the report and dates above, then tap Make the report." />}
    </Screen>
  );
}
