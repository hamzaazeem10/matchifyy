/** 1 = Monday ... 7 = Sunday (ISO weekdays). */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** A peak or off-peak price for some weekdays and hours, at a whole facility or one court. */
export interface PricingRule {
  id: string;
  facilityId: string;
  facilityName: string;
  courtId?: string;
  courtName?: string;
  name: string;
  days: IsoWeekday[];
  startTime: string; // HH:mm
  endTime: string; // HH:mm, "24:00" = end of day
  adjustType: 'percent' | 'fixed';
  /** percent: -90..300 (change to the normal price); fixed: price per hour in PKR */
  adjustValue: number;
  validFrom?: string;
  validTo?: string;
  active: boolean;
  createdAt: string;
  /** Open upcoming slots currently priced by this rule. */
  openSlots: number;
}

export interface PricingRuleInput {
  facilityId: string;
  courtId?: string | null;
  name: string;
  days: IsoWeekday[];
  startTime: string;
  endTime: string;
  adjustType: 'percent' | 'fixed';
  adjustValue: number;
  validFrom?: string | null;
  validTo?: string | null;
  active?: boolean;
}

export interface PricePreview {
  price: number;
  rule?: { id: string; name: string };
}
