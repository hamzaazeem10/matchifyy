// The Slot entity itself (court_id, date, start_time, end_time, price, status) lives in entities.ts and
// mirrors the database. These are only the form/result shapes the UI needs.

export interface SlotFormValues {
  courtId: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  price: string; // raw input, validated before use
  /** Let the facility's peak / off-peak rules set the price (default yes). */
  applyPricing?: boolean;
}

export interface BulkSlotFormValues {
  courtId: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  durationMinutes: string;
  price: string;
  applyPricing?: boolean;
}

export interface BulkSlotResult {
  created: number;
  skipped: number;
}
