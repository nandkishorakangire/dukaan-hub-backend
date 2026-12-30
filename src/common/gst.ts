/**
 * GST registration helpers for India online/marketplace sellers (CGST Act).
 *
 * Registration is turnover-based (s.22), not triggered merely by selling
 * online: services threshold Rs 20 lakh, exclusively-goods threshold
 * Rs 40 lakh in/notified states, lower in specified special-category
 * states. Aggregate turnover is all-India per PAN (all brands/accounts
 * under the same PAN together). Eligible unregistered sellers may supply
 * goods intra-State through an e-commerce operator (since 1 Oct 2023)
 * with PAN + GST-portal enrolment instead of a GSTIN. An unregistered
 * person must never collect GST from customers as a registered supplier.
 * Once liable, registration must be sought within 30 days (s.25).
 */

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export type GstSupplyType = 'goods' | 'services' | 'mixed';
export type GstRegistrationStatus = 'unregistered' | 'registered';

/**
 * Normal states: goods Rs 40L, services/mixed Rs 20L.
 * Specified special-category states: goods Rs 20L, services/mixed Rs 10L.
 * (Some special states have opted for the normal thresholds; callers pass
 * `specialCategoryState` only where the notification applies to that state.)
 */
export function gstRegistrationThreshold(
  supplyType: GstSupplyType,
  specialCategoryState = false,
): number {
  if (specialCategoryState) return supplyType === 'goods' ? 2_000_000 : 1_000_000;
  // Mixed suppliers are assessed on the lower (services) threshold.
  return supplyType === 'goods' ? 4_000_000 : 2_000_000;
}

/** Indian financial year (1 Apr - 31 Mar) containing `date`. */
export function indianFinancialYearRange(date = new Date()): { start: Date; end: Date } {
  const year = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return { start: new Date(year, 3, 1), end: new Date(year + 1, 3, 1) };
}

/** State comparison for place-of-supply checks (case/space/punctuation-insensitive). */
export function normalizeState(state: string | null | undefined): string {
  return (state ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isInterState(
  sellerState: string | null | undefined,
  buyerState: string | null | undefined,
): boolean {
  const seller = normalizeState(sellerState);
  const buyer = normalizeState(buyerState);
  return Boolean(seller && buyer && seller !== buyer);
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Section 52 TCS collected by an e-commerce operator: 0.5% of net taxable
 * value (0.25% CGST + 0.25% SGST intra-State, 0.5% IGST inter-State).
 * Applies only when the platform collects the consideration for a
 * GST-registered seller; unregistered sellers and non-taxable value are 0.
 */
export function calculateTcs(input: {
  netTaxableValue: number;
  interState: boolean;
  sellerRegistered: boolean;
  platformCollects: boolean;
}): { total: number; cgst: number; sgst: number; igst: number } {
  const zero = { total: 0, cgst: 0, sgst: 0, igst: 0 };
  if (!input.sellerRegistered || !input.platformCollects || !(input.netTaxableValue > 0)) {
    return zero;
  }
  const total = round2(input.netTaxableValue * 0.005);
  if (input.interState) return { total, cgst: 0, sgst: 0, igst: total };
  const half = round2(total / 2);
  return { total, cgst: half, sgst: round2(total - half), igst: 0 };
}

/** GSTR-8 for a month's TCS is due on the 10th of the following month. */
export function tcsFilingDueDate(period = new Date()): Date {
  return new Date(period.getFullYear(), period.getMonth() + 1, 10);
}

export function assessGstRegistration(input: {
  aggregateTurnover: number;
  supplyType: GstSupplyType;
  specialCategoryState?: boolean;
  status: GstRegistrationStatus;
}): { threshold: number; thresholdCrossed: boolean; registrationRequired: boolean } {
  const threshold = gstRegistrationThreshold(input.supplyType, input.specialCategoryState ?? false);
  const thresholdCrossed = input.aggregateTurnover > threshold;
  return {
    threshold,
    thresholdCrossed,
    registrationRequired: thresholdCrossed && input.status !== 'registered',
  };
}
