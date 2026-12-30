import { describe, expect, test } from 'bun:test';
import {
  CHART_TIMEFRAMES,
  DOWN_VOLUME_COLOR,
  UP_VOLUME_COLOR,
  buildCandlesFromTicks,
  toCandleBucketTimestamp,
  toUtcTimestampSeconds,
  upsertCandleFromMark,
  upsertCandleFromTrade,
} from '../src/lib/chartUtils';

describe('Chart candle and UTCTimestamp helpers', () => {
  test('normalizes millisecond timestamps to ascending unique UTCTimestamp seconds across timeframes', () => {
    const baseMs = 1_735_400_123_456;
    expect(toUtcTimestampSeconds(baseMs)).toBe(Math.floor(baseMs / 1000) as any);

    for (const tf of CHART_TIMEFRAMES) {
      const t1 = toCandleBucketTimestamp(baseMs, tf);
      const t2 = toCandleBucketTimestamp(baseMs + 86_400_000, tf);
      expect(Number.isInteger(t1)).toBe(true);
      expect(t1).toBeLessThan(10_000_000_000);
      expect(t2).toBeGreaterThan(t1);
    }
  });

  test('aggregates unsorted ticks and optional historical candles into unique ascending bars', () => {
    const baseSec = 1_735_400_040; // aligned to 60s
    const ticks = [
      { timeMs: (baseSec + 75) * 1000, price: 105, volume: 2 },
      { timeMs: (baseSec + 10) * 1000, price: 101, volume: 1.5 },
      { timeMs: (baseSec + 30) * 1000, price: 99, volume: 3 },
      { timeMs: (baseSec + 20) * 1000, price: 103, volume: 0 },
      { timeMs: (baseSec + 65) * 1000, price: 102, volume: 4 },
    ];

    const { candles, volumes } = buildCandlesFromTicks(ticks, '1m', [
      {
        time: (baseSec - 60) as any,
        open: 98,
        high: 100,
        low: 97,
        close: 100,
      },
    ]);

    expect(candles).toHaveLength(3);
    expect(candles[0]!.time).toBeLessThan(candles[1]!.time);
    expect(candles[1]!.time).toBeLessThan(candles[2]!.time);

    // Bucket 1: open 101 (t+10), high 103 (t+20), low 99 (t+30), close 99 (t+30)
    expect(candles[1]).toEqual({
      time: baseSec as any,
      open: 101,
      high: 103,
      low: 99,
      close: 99,
    });
    expect(volumes[1]).toEqual({
      time: baseSec as any,
      value: 4.5,
      color: DOWN_VOLUME_COLOR,
    });

    // Bucket 2: open 102 (t+65), close 105 (t+75)
    expect(candles[2]).toEqual({
      time: (baseSec + 60) as any,
      open: 102,
      high: 105,
      low: 102,
      close: 105,
    });
    expect(volumes[2]).toEqual({
      time: (baseSec + 60) as any,
      value: 6,
      color: UP_VOLUME_COLOR,
    });
  });

  test('upsertCandleFromMark updates active bucket in place and rolls over cleanly', () => {
    const t1 = 1_735_400_040 as any;
    const t2 = 1_735_400_100 as any;

    const first = upsertCandleFromMark(null, t1, 100);
    expect(first).toEqual({ time: t1, open: 100, high: 100, low: 100, close: 100 });

    const updated = upsertCandleFromMark(first, t1, 104);
    expect(updated).toEqual({ time: t1, open: 100, high: 104, low: 100, close: 104 });

    const rolled = upsertCandleFromMark(updated, t2, 102);
    expect(rolled).toEqual({ time: t2, open: 104, high: 104, low: 102, close: 102 });
  });

  test('upsertCandleFromTrade accumulates volume inside bucket and resets volume on new bucket', () => {
    const t1 = 1_735_400_040 as any;
    const t2 = 1_735_400_100 as any;

    const step1 = upsertCandleFromTrade(null, 0, t1, 100, 2.5);
    expect(step1.candle).toEqual({ time: t1, open: 100, high: 100, low: 100, close: 100 });
    expect(step1.totalVolume).toBe(2.5);

    const step2 = upsertCandleFromTrade(step1.candle, step1.totalVolume, t1, 103, 1.5);
    expect(step2.candle).toEqual({ time: t1, open: 100, high: 103, low: 100, close: 103 });
    expect(step2.totalVolume).toBe(4);
    expect(step2.volume.color).toBe(UP_VOLUME_COLOR);

    const step3 = upsertCandleFromTrade(step2.candle, step2.totalVolume, t2, 101, 3);
    expect(step3.candle).toEqual({ time: t2, open: 103, high: 103, low: 101, close: 101 });
    expect(step3.totalVolume).toBe(3);
    expect(step3.volume.color).toBe(DOWN_VOLUME_COLOR);
  });

  test('keeps 1m as minimum timeframe and preserves initialCandles volume', () => {
    const tSec = 1_735_400_040;
    expect(CHART_TIMEFRAMES).toEqual(['1m', '5m', '15m', '1h', '4h', '1D']);
    expect(toCandleBucketTimestamp(tSec * 1000 + 35_000, '1m')).toBe(tSec as any);

    const { candles, volumes } = buildCandlesFromTicks(
      [
        { timeMs: (tSec + 65) * 1000, price: 60, volume: 0 },
        { timeMs: (tSec + 75) * 1000, price: 61, volume: 2 },
      ],
      '1m',
      [
        {
          time: tSec as any,
          open: 58,
          high: 59.5,
          low: 57.5,
          close: 59,
          volume: 12.5,
        },
      ]
    );

    expect(candles).toHaveLength(2);
    expect(volumes[0]).toEqual({
      time: tSec as any,
      value: 12.5,
      color: UP_VOLUME_COLOR,
    });
    expect(volumes[1]).toEqual({
      time: (tSec + 60) as any,
      value: 2,
      color: UP_VOLUME_COLOR,
    });
  });
});
