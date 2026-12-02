import { Injectable } from '@nestjs/common';

import {
  ANALYTICS_HISTORY_DAYS,
  type AnalyticsBucket,
  type AnalyticsOverview,
  type AnalyticsRange,
  type AnalyticsSeriesPoint,
  CITY_SHARE,
  CHANNEL_SHARE,
  PLATFORM_SHARE,
} from './analytics.data';

const DAY_MS = 24 * 60 * 60 * 1000;

/** FNV-1a: stable across processes, unlike Math.random(). */
function hash(input: string): number {
  let value = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    value ^= input.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function unit(seed: number, key: string): number {
  return (hash(`${seed}:${key}`) % 10000) / 10000;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function sum(points: AnalyticsSeriesPoint[], key: 'users' | 'sessions' | 'orders' | 'revenue') {
  return points.reduce((total, point) => total + point[key], 0);
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

@Injectable()
export class AnalyticsService {
  /** Builds a fixed-length history ending on the current UTC day. */
  private buildHistory(now: Date): AnalyticsSeriesPoint[] {
    const anchor = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const seed = hash(isoDate(new Date(anchor)));

    return Array.from({ length: ANALYTICS_HISTORY_DAYS }, (_, index) => {
      const day = new Date(anchor - (ANALYTICS_HISTORY_DAYS - 1 - index) * DAY_MS);
      const date = isoDate(day);
      const weekday = day.getUTCDay();
      const weekend = weekday === 0 || weekday === 6 ? 1.12 : 1;
      const growth = 1 + index * 0.0015;
      const wave = 1 + 0.12 * Math.sin(index / 4.5);
      const jitter = 0.85 + unit(seed, `${date}:users`) * 0.3;
      const users = Math.round(210 * growth * wave * weekend * jitter);
      const sessions = Math.round(users * (2.05 + unit(seed, `${date}:sessions`) * 0.5));
      const conversion = 0.052 + unit(seed, `${date}:orders`) * 0.018;
      const orders = Math.round(sessions * conversion);
      const revenue = Math.round(orders * (610 + unit(seed, `${date}:revenue`) * 280));

      return {
        date,
        users,
        sessions,
        orders,
        revenue,
        conversionRate: ratio(orders, sessions),
      };
    });
  }

  private buckets(
    totalSessions: number,
    shares: ReadonlyArray<{ label: string; share: number }>,
  ): AnalyticsBucket[] {
    return shares.map(({ label, share }) => ({
      label,
      value: Math.round(totalSessions * share),
    }));
  }

  overview(days: AnalyticsRange = 30): AnalyticsOverview {
    const now = new Date();
    const history = this.buildHistory(now);
    const current = history.slice(-days);
    const previous = history.slice(-days * 2, -days);

    const activeUsers = sum(current, 'users');
    const previousActiveUsers = sum(previous, 'users');
    const sessions = sum(current, 'sessions');
    const previousSessions = sum(previous, 'sessions');
    const orders = sum(current, 'orders');
    const previousOrders = sum(previous, 'orders');
    const revenue = sum(current, 'revenue');
    const previousRevenue = sum(previous, 'revenue');
    const reinstallsObserved = Math.round(activeUsers * 0.11);
    const testerIds = Math.round(activeUsers * 0.03);
    const signedInUsers = Math.round(activeUsers * 0.78);

    return {
      days,
      from: current[0].date,
      to: current[current.length - 1].date,
      generatedAt: now.toISOString(),
      sample: true,
      kpis: {
        activeUsers,
        previousActiveUsers,
        sessions,
        previousSessions,
        orders,
        previousOrders,
        revenue,
        previousRevenue,
        conversionRate: ratio(orders, sessions),
        previousConversionRate: ratio(previousOrders, previousSessions),
        avgOrderValue: ratio(revenue, orders),
        repeatRate: 0.28,
      },
      series: current,
      breakdowns: {
        platforms: this.buckets(sessions, PLATFORM_SHARE),
        cities: this.buckets(sessions, CITY_SHARE),
        channels: this.buckets(sessions, CHANNEL_SHARE),
      },
      funnel: {
        steps: [
          { label: 'Visits', value: sessions },
          { label: 'Product views', value: Math.round(sessions * 0.68) },
          { label: 'Add to bag', value: Math.round(sessions * 0.31) },
          { label: 'Checkout', value: Math.round(sessions * 0.14) },
          { label: 'Paid', value: orders },
        ],
      },
      identity: {
        appInstanceIds: activeUsers + reinstallsObserved,
        signedInUsers,
        unifiedUsers: signedInUsers + testerIds,
        testerIds,
        reinstallsObserved,
      },
    };
  }
}
