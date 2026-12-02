/**
 * Deterministic sample data for the admin analytics dashboard.
 *
 * These values are illustrative only: no real user, order, or Firebase data is
 * exposed here. The service derives every number from a date-seeded generator,
 * so a given day always produces the same report.
 */

export const ANALYTICS_DAYS = [7, 30, 90] as const;
export type AnalyticsRange = (typeof ANALYTICS_DAYS)[number];

/** Enough history to compare any supported range with the period before it. */
export const ANALYTICS_HISTORY_DAYS = 180;

export type AnalyticsBucket = { label: string; value: number };

export type AnalyticsSeriesPoint = {
  date: string;
  users: number;
  sessions: number;
  orders: number;
  revenue: number;
  conversionRate: number;
};

export type AnalyticsKpis = {
  activeUsers: number;
  previousActiveUsers: number;
  sessions: number;
  previousSessions: number;
  orders: number;
  previousOrders: number;
  revenue: number;
  previousRevenue: number;
  conversionRate: number;
  previousConversionRate: number;
  avgOrderValue: number;
  repeatRate: number;
};

export type AnalyticsIdentitySample = {
  appInstanceIds: number;
  signedInUsers: number;
  unifiedUsers: number;
  testerIds: number;
  reinstallsObserved: number;
};

export type AnalyticsOverview = {
  days: AnalyticsRange;
  from: string;
  to: string;
  generatedAt: string;
  sample: true;
  kpis: AnalyticsKpis;
  series: AnalyticsSeriesPoint[];
  breakdowns: {
    platforms: AnalyticsBucket[];
    cities: AnalyticsBucket[];
    channels: AnalyticsBucket[];
  };
  funnel: { steps: { label: string; value: number }[] };
  identity: AnalyticsIdentitySample;
};

export const PLATFORM_SHARE = [
  { label: 'Android', share: 0.62 },
  { label: 'iOS', share: 0.27 },
  { label: 'Web', share: 0.11 },
] as const;

export const CITY_SHARE = [
  { label: 'Bengaluru', share: 0.24 },
  { label: 'Mumbai', share: 0.19 },
  { label: 'Delhi', share: 0.16 },
  { label: 'Hyderabad', share: 0.13 },
  { label: 'Chennai', share: 0.1 },
  { label: 'Other', share: 0.18 },
] as const;

export const CHANNEL_SHARE = [
  { label: 'Organic', share: 0.34 },
  { label: 'Referral', share: 0.23 },
  { label: 'Ads', share: 0.19 },
  { label: 'Social', share: 0.14 },
  { label: 'Direct', share: 0.1 },
] as const;
