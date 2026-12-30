import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  CHART_TIMEFRAMES,
  DOWN_CANDLE_COLOR,
  UP_CANDLE_COLOR,
  buildCandlesFromTicks,
  toCandleBucketTimestamp,
  upsertCandleFromMark,
  upsertCandleFromTrade,
  volumeColorForBar,
  type ChartCandleBar,
  type ChartCandleWithVolume,
  type ChartTick,
  type ChartTimeframe,
} from '../lib/chartUtils';
import { useMarketCandlesQuery } from '../hooks/useExchangeQueries';
import { useMarketStore } from '../stores/marketStore';
import {
  formatPrice,
  formatSize,
  getPricePrecision,
  type MarketInfo,
  type Position,
  type Trade,
} from '../types/exchange';
import { BarChart3, Maximize2, Minimize2, TrendingUp } from 'lucide-react';

interface ChartProps {
  market: MarketInfo | null;
  trades?: Trade[];
  activePosition?: Position | null;
  initialCandles?: ChartCandleWithVolume[];
}

interface OhlcvReadout {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  timeSec: number;
}

// Empty placeholder constant removed; boolean selector is used directly above.

function formatReadoutTime(timeSec: number, timeframe: ChartTimeframe): string {
  const date = new Date(timeSec * 1000);
  if (timeframe === '1D') {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  if (timeframe === '1s') {
    return date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const Chart: React.FC<ChartProps> = ({
  market,
  trades = [],
  activePosition = null,
  initialCandles,
}) => {
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('1m');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hoverBar, setHoverBar] = useState<OhlcvReadout | null>(null);
  const [latestBar, setLatestBar] = useState<OhlcvReadout | null>(null);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const entryLineRef = useRef<IPriceLine | null>(null);
  const liqLineRef = useRef<IPriceLine | null>(null);

  const activeCandleRef = useRef<ChartCandleBar | null>(null);
  const activeVolumeRef = useRef<number>(0);
  const processedTradeIdsRef = useRef<Set<string>>(new Set());
  const timeframeRef = useRef<ChartTimeframe>(timeframe);
  timeframeRef.current = timeframe;

  const marketId = market?.id ?? '';
  const marketSymbol = market?.symbol ?? '';
  const markPrice = market?.markPrice ?? 0;

  const candlesQuery = useMarketCandlesQuery(
    initialCandles === undefined && marketId ? marketId : null,
    timeframe,
    300
  );
  const resolvedInitialCandles = initialCandles ?? candlesQuery.data;

  const hasTicks = useMarketStore((state) =>
    Boolean(marketSymbol && (state.ticksBySymbol[marketSymbol]?.length ?? 0) > 0)
  );
  const hasBars = useMemo(
    () =>
      Boolean(
        marketId &&
          (markPrice > 0 ||
            hasTicks ||
            trades.length > 0 ||
            (resolvedInitialCandles && resolvedInitialCandles.length > 0))
      ),
    [marketId, markPrice, hasTicks, trades.length, resolvedInitialCandles]
  );

  // Create one chart instance per mount and clean it up on unmount
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#161616' },
        textColor: '#a1a1aa',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(255, 255, 255, 0.25)',
          labelBackgroundColor: '#27272a',
        },
        horzLine: {
          color: 'rgba(255, 255, 255, 0.25)',
          labelBackgroundColor: '#27272a',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        scaleMargins: { top: 0.08, bottom: 0.2 },
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.08)',
        timeVisible: true,
        secondsVisible: true,
        rightOffset: 4,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: UP_CANDLE_COLOR,
      downColor: DOWN_CANDLE_COLOR,
      wickUpColor: UP_CANDLE_COLOR,
      wickDownColor: DOWN_CANDLE_COLOR,
      borderVisible: false,
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const handleCrosshairMove = (param: MouseEventParams<Time>) => {
      if (!param.time || !candleSeriesRef.current || !volumeSeriesRef.current) {
        setHoverBar(null);
        return;
      }
      const candlePoint = param.seriesData.get(candleSeriesRef.current) as
        | CandlestickData<Time>
        | undefined;
      if (!candlePoint || typeof candlePoint.open !== 'number') {
        setHoverBar(null);
        return;
      }
      const volumePoint = param.seriesData.get(volumeSeriesRef.current) as
        | { value?: number }
        | undefined;
      setHoverBar({
        open: candlePoint.open,
        high: candlePoint.high,
        low: candlePoint.low,
        close: candlePoint.close,
        volume: typeof volumePoint?.value === 'number' ? volumePoint.value : 0,
        timeSec: Number(param.time),
      });
    };

    chart.subscribeCrosshairMove(handleCrosshairMove);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      entryLineRef.current = null;
      liqLineRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      chartRef.current = null;
      chart.remove();
    };
  }, []);

  // Update time scale seconds visibility when timeframe changes
  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({
      secondsVisible: timeframe === '1s' || timeframe === '1m' || timeframe === '5m',
    });
  }, [timeframe]);

  // Load dataset only when market, timeframe, or fetched history changes
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!candleSeries || !volumeSeries) return;

    processedTradeIdsRef.current = new Set();
    setHoverBar(null);

    if (!marketId) {
      activeCandleRef.current = null;
      activeVolumeRef.current = 0;
      setLatestBar(null);
      candleSeries.setData([]);
      volumeSeries.setData([]);
      return;
    }

    const storedTicks = marketSymbol
      ? useMarketStore.getState().ticksBySymbol[marketSymbol] ?? []
      : [];

    const lastDbBar =
      resolvedInitialCandles && resolvedInitialCandles.length > 0
        ? resolvedInitialCandles[resolvedInitialCandles.length - 1]
        : undefined;
    const lastDbBucket = lastDbBar ? Number(lastDbBar.time) : null;
    const candlesWatermarkMs =
      candlesQuery.dataUpdatedAt > 0
        ? candlesQuery.dataUpdatedAt - 1_500
        : lastDbBucket !== null
          ? lastDbBucket * 1000
          : 0;

    const combinedTicks: ChartTick[] = storedTicks.filter((tick) => {
      if (lastDbBucket === null) return true;
      const bucket = Number(toCandleBucketTimestamp(tick.timeMs, timeframe));
      if (bucket > lastDbBucket) return true;
      if (
        bucket === lastDbBucket &&
        tick.volume === 0 &&
        (lastDbBar?.volume ?? 0) === 0
      ) {
        return true;
      }
      return false;
    });

    if (storedTicks.length === 0 && (!resolvedInitialCandles || resolvedInitialCandles.length === 0)) {
      for (const trade of trades) {
        if (trade.price > 0) {
          combinedTicks.push({
            timeMs: trade.timestampMs ?? Date.now(),
            price: trade.price,
            volume: trade.size,
          });
        }
      }
      if (markPrice > 0) {
        combinedTicks.push({
          timeMs: Date.now(),
          price: markPrice,
          volume: 0,
        });
      }
    }

    for (const trade of trades) {
      if (lastDbBucket === null || (trade.timestampMs ?? 0) <= candlesWatermarkMs) {
        processedTradeIdsRef.current.add(trade.id);
      }
    }

    const { candles, volumes } = buildCandlesFromTicks(
      combinedTicks,
      timeframe,
      resolvedInitialCandles
    );

    candleSeries.setData(candles);
    volumeSeries.setData(volumes);

    const lastCandle = candles[candles.length - 1] ?? null;
    const lastVolume = volumes[volumes.length - 1];
    activeCandleRef.current = lastCandle;
    activeVolumeRef.current = lastVolume?.value ?? 0;

    if (lastCandle) {
      setLatestBar({
        open: lastCandle.open,
        high: lastCandle.high,
        low: lastCandle.low,
        close: lastCandle.close,
        volume: lastVolume?.value ?? 0,
        timeSec: Number(lastCandle.time),
      });
      chartRef.current?.timeScale().fitContent();
    } else {
      setLatestBar(null);
    }
  }, [marketId, marketSymbol, timeframe, resolvedInitialCandles]);

  // Apply live mark price updates in place via series.update without resetting zoom/pan
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!candleSeries || !volumeSeries || !marketId || markPrice <= 0) return;

    const rawBucket = toCandleBucketTimestamp(Date.now(), timeframe);
    const prevCandle = activeCandleRef.current;
    const bucketTime = (
      prevCandle && rawBucket < prevCandle.time ? prevCandle.time : rawBucket
    ) as UTCTimestamp;
    const isNewBucket = !prevCandle || bucketTime > prevCandle.time;

    // Preserve matched-trade OHLCV when the active bucket already contains fills.
    if (!isNewBucket && activeVolumeRef.current > 0) return;

    const nextCandle = upsertCandleFromMark(prevCandle, bucketTime, markPrice);
    const nextVolumeValue = isNewBucket ? 0 : activeVolumeRef.current;

    activeCandleRef.current = nextCandle;
    activeVolumeRef.current = nextVolumeValue;

    candleSeries.update(nextCandle);
    volumeSeries.update({
      time: nextCandle.time,
      value: nextVolumeValue,
      color: volumeColorForBar(nextCandle.open, nextCandle.close),
    });

    setLatestBar({
      open: nextCandle.open,
      high: nextCandle.high,
      low: nextCandle.low,
      close: nextCandle.close,
      volume: nextVolumeValue,
      timeSec: Number(nextCandle.time),
    });
  }, [marketId, timeframe, markPrice]);

  // Fold newly received trades in place via series.update
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!candleSeries || !volumeSeries || !marketId || trades.length === 0) return;

    const orderedTrades = [...trades].reverse();
    let updatedCandle = activeCandleRef.current;
    let updatedVolume = activeVolumeRef.current;
    let changed = false;

    for (const trade of orderedTrades) {
      if (processedTradeIdsRef.current.has(trade.id)) continue;
      processedTradeIdsRef.current.add(trade.id);

      if (
        marketSymbol &&
        trade.symbol &&
        trade.symbol !== marketSymbol
      ) {
        continue;
      }
      if (!Number.isFinite(trade.price) || trade.price <= 0) continue;

      const rawBucket = toCandleBucketTimestamp(
        trade.timestampMs ?? Date.now(),
        timeframe
      );
      if (updatedCandle && rawBucket < updatedCandle.time) {
        continue;
      }

      const result = upsertCandleFromTrade(
        updatedCandle,
        updatedVolume,
        rawBucket,
        trade.price,
        trade.size
      );
      updatedCandle = result.candle;
      updatedVolume = result.totalVolume;
      candleSeries.update(result.candle);
      volumeSeries.update(result.volume);
      changed = true;
    }

    if (changed && updatedCandle) {
      activeCandleRef.current = updatedCandle;
      activeVolumeRef.current = updatedVolume;
      setLatestBar({
        open: updatedCandle.open,
        high: updatedCandle.high,
        low: updatedCandle.low,
        close: updatedCandle.close,
        volume: updatedVolume,
        timeSec: Number(updatedCandle.time),
      });
    }
  }, [marketId, marketSymbol, timeframe, trades]);

  // Keep series price precision matched to market price magnitude
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;
    const referencePrice =
      markPrice > 0 ? markPrice : activePosition?.entryPrice ?? 100;
    const precision = getPricePrecision(referencePrice);
    const minMove = Number(Math.pow(10, -precision).toFixed(precision));
    candleSeries.applyOptions({
      priceFormat: {
        type: 'price',
        precision,
        minMove,
      },
    });
  }, [markPrice, activePosition?.entryPrice]);

  // Draw optional entry and liquidation price lines for an open position
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    if (entryLineRef.current) {
      candleSeries.removePriceLine(entryLineRef.current);
      entryLineRef.current = null;
    }
    if (liqLineRef.current) {
      candleSeries.removePriceLine(liqLineRef.current);
      liqLineRef.current = null;
    }

    if (!activePosition || !marketId || activePosition.marketId !== marketId) {
      return;
    }

    if (activePosition.entryPrice > 0) {
      entryLineRef.current = candleSeries.createPriceLine({
        price: activePosition.entryPrice,
        color:
          activePosition.side === 'long' ? UP_CANDLE_COLOR : DOWN_CANDLE_COLOR,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'Entry',
      });
    }

    if (activePosition.liquidationPrice > 0) {
      liqLineRef.current = candleSeries.createPriceLine({
        price: activePosition.liquidationPrice,
        color: '#f59e0b',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: true,
        title: 'Liq',
      });
    }
  }, [
    marketId,
    activePosition?.marketId,
    activePosition?.entryPrice,
    activePosition?.liquidationPrice,
    activePosition?.side,
  ]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && shellRef.current) {
        await shellRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore browser fullscreen denials
    }
  };

  const displayBar = hoverBar ?? latestBar;
  const barIsUp = displayBar ? displayBar.close >= displayBar.open : true;

  return (
    <div
      ref={shellRef}
      className="flex flex-col h-full w-full bg-[#161616] border-b border-white/10"
    >
      {/* Chart Toolbar */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/5 bg-[#12141d] text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-zinc-400 font-medium mr-2 flex items-center gap-1">
            <BarChart3 className="w-3.5 h-3.5 text-zinc-500" />
            Chart
          </span>
          {CHART_TIMEFRAMES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTimeframe(t)}
              className={`px-2 py-0.5 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                timeframe === t
                  ? 'bg-white/15 text-white font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-zinc-400 text-[11px] font-mono">
          <span
            className={`flex items-center gap-1 ${
              markPrice > 0 ? 'text-emerald-400' : 'text-zinc-500'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            {markPrice > 0
              ? `Live Mark $${formatPrice(markPrice)}`
              : 'Awaiting Mark Feed'}
          </span>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="hover:text-white transition-colors cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* TradingView Lightweight Charts Container */}
      <div className="relative flex-1 w-full min-h-[260px]">
        <div ref={chartContainerRef} className="absolute inset-0 w-full h-full" />

        {displayBar && (
          <div className="absolute top-2 left-3 z-10 pointer-events-none flex flex-wrap items-center gap-2.5 rounded-md bg-black/55 px-2.5 py-1 text-[11px] font-mono backdrop-blur-sm">
            <span className="text-zinc-400">
              {formatReadoutTime(displayBar.timeSec, timeframe)}
            </span>
            <span>
              O{' '}
              <strong className={barIsUp ? 'text-[#25e69a]' : 'text-[#ff5368]'}>
                {formatPrice(displayBar.open)}
              </strong>
            </span>
            <span>
              H{' '}
              <strong className={barIsUp ? 'text-[#25e69a]' : 'text-[#ff5368]'}>
                {formatPrice(displayBar.high)}
              </strong>
            </span>
            <span>
              L{' '}
              <strong className={barIsUp ? 'text-[#25e69a]' : 'text-[#ff5368]'}>
                {formatPrice(displayBar.low)}
              </strong>
            </span>
            <span>
              C{' '}
              <strong className={barIsUp ? 'text-[#25e69a]' : 'text-[#ff5368]'}>
                {formatPrice(displayBar.close)}
              </strong>
            </span>
            <span>
              V <strong className="text-zinc-200">{formatSize(displayBar.volume)}</strong>
            </span>
          </div>
        )}

        {(!market || !hasBars) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 pointer-events-none">
            <p className="text-sm font-medium text-zinc-300">
              {market
                ? `Waiting for live price index & mark price for ${market.symbol}...`
                : 'Select or create a perpetual market to view live price action.'}
            </p>
            <p className="text-xs text-zinc-500 mt-1">
              Live session candles render automatically from incoming WebSocket mark &amp; trade updates.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
