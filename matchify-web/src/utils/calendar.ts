/**
 * "Add to calendar": a standard iCalendar (.ics) file for a booking, opened by Google Calendar, Outlook and Apple
 * Calendar alike. Slot times are Pakistan time (UTC+5 all year, no daylight saving), written here in UTC.
 */
const PKT_OFFSET_HOURS = 5;

function utcStamp(date: string, time: string): string {
  const [y, mo, d] = date.split('-').map(Number);
  const [h = 0, mi = 0] = time.split(':').map(Number);
  const t = new Date(Date.UTC(y!, mo! - 1, d!, h - PKT_OFFSET_HOURS, mi));
  return t.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

// Commas, semicolons and backslashes are special in iCalendar text.
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\n/g, '\\n');

export interface CalendarBooking {
  id: string;
  reference: string;
  facilityName: string;
  courtName: string;
  sportName: string;
  booking_date: string;
  start_time: string;
  end_time: string;
}

export function bookingIcs(b: CalendarBooking, now = new Date()): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Matchify//Bookings//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:booking-${b.id}@matchify`,
    `DTSTAMP:${now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`,
    `DTSTART:${utcStamp(b.booking_date, b.start_time)}`,
    `DTEND:${utcStamp(b.booking_date, b.end_time)}`,
    `SUMMARY:${esc(`${b.sportName} at ${b.facilityName}`)}`,
    `LOCATION:${esc(`${b.courtName}, ${b.facilityName}`)}`,
    `DESCRIPTION:${esc(`Matchify booking ${b.reference}`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

/** Downloads the booking as matchify-<reference>.ics. */
export function downloadBookingIcs(b: CalendarBooking): void {
  const url = URL.createObjectURL(new Blob([bookingIcs(b)], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `matchify-${b.reference}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
