import {
  assessGstRegistration,
  calculateTcs,
  indianFinancialYearRange,
  isInterState,
  tcsFilingDueDate,
} from './gst';

describe('gst thresholds', () => {
  it('uses 40L goods / 20L services normally, 20L / 10L in special-category states', () => {
    expect(
      assessGstRegistration({
        aggregateTurnover: 4_000_001,
        supplyType: 'goods',
        status: 'unregistered',
      }).registrationRequired,
    ).toBe(true);
    expect(
      assessGstRegistration({
        aggregateTurnover: 4_000_000,
        supplyType: 'goods',
        status: 'unregistered',
      }).registrationRequired,
    ).toBe(false);
    expect(
      assessGstRegistration({
        aggregateTurnover: 1_000_001,
        supplyType: 'services',
        specialCategoryState: true,
        status: 'unregistered',
      }).registrationRequired,
    ).toBe(true);
    expect(
      assessGstRegistration({
        aggregateTurnover: 2_000_001,
        supplyType: 'goods',
        specialCategoryState: true,
        status: 'unregistered',
      }).registrationRequired,
    ).toBe(true);
    // Mixed suppliers use the lower (services) threshold.
    expect(
      assessGstRegistration({
        aggregateTurnover: 2_000_001,
        supplyType: 'mixed',
        status: 'unregistered',
      }).threshold,
    ).toBe(2_000_000);
    // Already registered: never "required".
    expect(
      assessGstRegistration({
        aggregateTurnover: 9_999_999,
        supplyType: 'goods',
        status: 'registered',
      }).registrationRequired,
    ).toBe(false);
  });
});

describe('calculateTcs (Section 52, 0.5%)', () => {
  it('splits intra-State as CGST+SGST and inter-State as IGST', () => {
    expect(
      calculateTcs({
        netTaxableValue: 1000,
        interState: false,
        sellerRegistered: true,
        platformCollects: true,
      }),
    ).toEqual({ total: 5, cgst: 2.5, sgst: 2.5, igst: 0 });
    expect(
      calculateTcs({
        netTaxableValue: 1000,
        interState: true,
        sellerRegistered: true,
        platformCollects: true,
      }),
    ).toEqual({ total: 5, cgst: 0, sgst: 0, igst: 5 });
  });

  it('collects nothing for unregistered sellers or non-platform-collected payments', () => {
    const zero = { total: 0, cgst: 0, sgst: 0, igst: 0 };
    expect(
      calculateTcs({
        netTaxableValue: 1000,
        interState: false,
        sellerRegistered: false,
        platformCollects: true,
      }),
    ).toEqual(zero);
    expect(
      calculateTcs({
        netTaxableValue: 1000,
        interState: false,
        sellerRegistered: true,
        platformCollects: false,
      }),
    ).toEqual(zero);
  });
});

describe('helpers', () => {
  it('detects inter-State supply case-insensitively', () => {
    expect(isInterState('Maharashtra', ' maharashtra ')).toBe(false);
    expect(isInterState('Maharashtra', 'Gujarat')).toBe(true);
    expect(isInterState('Maharashtra', '')).toBe(false);
    expect(isInterState(null, 'Gujarat')).toBe(false);
  });

  it('computes the Indian FY (Apr-Mar) and the GSTR-8 due date (10th of next month)', () => {
    const { start, end } = indianFinancialYearRange(new Date(2026, 5, 15));
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(3);
    expect(end.getFullYear()).toBe(2027);
    const due = tcsFilingDueDate(new Date(2026, 11, 20));
    expect(due.getFullYear()).toBe(2027);
    expect(due.getMonth()).toBe(0);
    expect(due.getDate()).toBe(10);
  });
});
