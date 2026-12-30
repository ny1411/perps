import type { CandlestickData, HistogramData, UTCTimestamp } from 'lightweight-charts';

export type ChartTimeframe = '1s' | '1m' | '5m' | '15m' | '1h' | '4h' | '1D';

export const CHART_TIMEFRAMES: readonly ChartTimeframe[] = [
  '1s',
  '1m',
  '5m',
  '15m',
  '1h',
  '4h',
  '1D',
];

export const TIMEFRAME_SECONDS: Record<ChartTimeframe, number> = {
  '1s': 1,
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3_600,
  '4h': 14_400,
  '1D': 86_400,
};

export type ChartCandleBar = CandlestickData<UTCTimestamp>;
export interface ChartCandleWithVolume extends ChartCandleBar {
  volume?: number;
}
export type ChartVolumeBar = HistogramData<UTCTimestamp>;

export interface ChartTick {
  timeMs: number;
  price: number;
  volume: number;
}

export const UP_CANDLE_COLOR = '#25e69a';
export const DOWN_CANDLE_COLOR = '#ff5368';
export const UP_VOLUME_COLOR = 'rgba(37, 230, 154, 0.32)';
export const DOWN_VOLUME_COLOR = 'rgba(255, 83, 104, 0.32)';

export function toUtcTimestampSeconds(ms: number): UTCTimestamp {
  return Math.floor(ms / 1000) as UTCTimestamp;
}

export function toCandleBucketTimestamp(
  ms: number,
  timeframe: ChartTimeframe
): UTCTimestamp {
  const intervalSec = TIMEFRAME_SECONDS[timeframe];
  const sec = Math.floor(ms / 1000);
  return (Math.floor(sec / intervalSec) * intervalSec) as UTCTimestamp;
}

export function volumeColorForBar(open: number, close: number): string {
  return close >= open ? UP_VOLUME_COLOR : DOWN_VOLUME_COLOR;
}

export function buildCandlesFromTicks(
  ticks: readonly ChartTick[],
  timeframe: ChartTimeframe,
  initialCandles?: readonly ChartCandleWithVolume[]
): { candles: ChartCandleBar[]; volumes: ChartVolumeBar[] } {
  const byTime = new Map<number, { candle: ChartCandleBar; volume: number }>();

  if (initialCandles) {
    for (const bar of initialCandles) {
      const timeSec = Number(bar.time);
      if (
        !Number.isFinite(timeSec) ||
        bar.open <= 0 ||
        bar.high <= 0 ||
        bar.low <= 0 ||
        bar.close <= 0
      ) {
        continue;
      }
      const time = Math.floor(timeSec) as UTCTimestamp;
      const initialVol =
        typeof bar.volume === 'number' && Number.isFinite(bar.volume) && bar.volume > 0
          ? bar.volume
          : 0;
      byTime.set(time, {
        candle: {
          time,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
        },
        volume: initialVol,
      });
    }
  }

  const orderedTicks = [...ticks].sort((a, b) => a.timeMs - b.timeMs);

  for (const tick of orderedTicks) {
    if (!Number.isFinite(tick.price) || tick.price <= 0 || !Number.isFinite(tick.timeMs)) {
      continue;
    }
    const bucket = toCandleBucketTimestamp(tick.timeMs, timeframe);
    const vol = Number.isFinite(tick.volume) && tick.volume > 0 ? tick.volume : 0;
    const existing = byTime.get(bucket);

    if (!existing) {
      byTime.set(bucket, {
        candle: {
          time: bucket,
          open: tick.price,
          high: tick.price,
          low: tick.price,
          close: tick.price,
        },
        volume: vol,
      });
    } else {
      existing.candle = {
        time: bucket,
        open: existing.candle.open,
        high: Math.max(existing.candle.high, tick.price),
        low: Math.min(existing.candle.low, tick.price),
        close: tick.price,
      };
      existing.volume += vol;
    }
  }

  const sortedEntries = [...byTime.entries()].sort((a, b) => a[0] - b[0]);
  const candles: ChartCandleBar[] = [];
  const volumes: ChartVolumeBar[] = [];

  for (const [, entry] of sortedEntries) {
    candles.push(entry.candle);
    volumes.push({
      time: entry.candle.time,
      value: entry.volume,
      color: volumeColorForBar(entry.candle.open, entry.candle.close),
    });
  }

  return { candles, volumes };
}

export function upsertCandleFromMark(
  current: ChartCandleBar | null,
  bucketTime: UTCTimestamp,
  markPrice: number
): ChartCandleBar {
  if (!current || bucketTime > current.time) {
    const open = current ? current.close : markPrice;
    return {
      time: bucketTime,
      open,
      high: Math.max(open, markPrice),
      low: Math.min(open, markPrice),
      close: markPrice,
    };
  }

  return {
    time: current.time,
    open: current.open,
    high: Math.max(current.high, markPrice),
    low: Math.min(current.low, markPrice),
    close: markPrice,
  };
}

export function upsertCandleFromTrade(
  current: ChartCandleBar | null,
  currentVolume: number,
  bucketTime: UTCTimestamp,
  price: number,
  size: number
): { candle: ChartCandleBar; volume: ChartVolumeBar; totalVolume: number } {
  const safeSize = Number.isFinite(size) && size > 0 ? size : 0;

  if (!current || bucketTime > current.time) {
    const open = current ? current.close : price;
    const candle: ChartCandleBar = {
      time: bucketTime,
      open,
      high: Math.max(open, price),
      low: Math.min(open, price),
      close: price,
    };
    return {
      candle,
      volume: {
        time: bucketTime,
        value: safeSize,
        color: volumeColorForBar(candle.open, candle.close),
      },
      totalVolume: safeSize,
    };
  }

  const nextTotalVolume = currentVolume + safeSize;
  const candle: ChartCandleBar = {
    time: current.time,
    open: current.open,
    high: Math.max(current.high, price),
    low: Math.min(current.low, price),
    close: price,
  };

  return {
    candle,
    volume: {
      time: current.time,
      value: nextTotalVolume,
      color: volumeColorForBar(candle.open, candle.close),
    },
    totalVolume: nextTotalVolume,
  };
}
