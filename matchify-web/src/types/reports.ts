/** A downloadable report (bookings, revenue, tournaments, user activity, analytics), as the backend returns it. */
export type ReportType = 'bookings' | 'revenue' | 'tournaments' | 'users' | 'analytics';
export type ReportFormat = 'csv' | 'pdf';

export interface ReportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
  width?: number;
  kind?: 'money' | 'number' | 'percent' | 'text';
  csvOnly?: boolean;
}

export interface ReportSection {
  title: string;
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  note?: string;
}

export interface Report {
  title: string;
  subtitle: string;
  generatedAt: string;
  summary: { label: string; value: string }[];
  sections: ReportSection[];
}

export interface ReportQuery {
  type: ReportType;
  from: string;
  to: string;
  facilityId?: string;
  sportId?: string;
  courtId?: string;
}
