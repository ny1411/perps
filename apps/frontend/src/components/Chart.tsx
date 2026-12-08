import React, { useEffect, useRef, useState } from 'react';
import { formatPrice, getPricePrecision, type MarketInfo, type Trade } from '../types/exchange';
import { BarChart3, Maximize2, Minimize2, TrendingUp } from 'lucide-react';

interface ChartProps {
  market: MarketInfo | null;
  trades?: Trade[];
}

interface Candle {
  bucketStart: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const TIMEFRAME_MS: Record<'1m' | '5m' | '15m' | '1h' | '4h' | '1D', number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1D': 86_400_000,
};

export const Chart: React.FC<ChartProps> = ({ market, trades = [] }) => {
  const [timeframe, setTimeframe] = useState<'1m' | '5m' | '15m' | '1h' | '4h' | '1D'>('1m');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  const lastTradeCountRef = useRef(0);
  const animationFrameRef = useRef<number | null>(null);

  const marketId = market?.id ?? '';
  const markPrice = market?.markPrice ?? 0;

  // Reset live session candles when market or timeframe changes
  useEffect(() => {
    candlesRef.current = [];
    lastTradeCountRef.current = trades.length;
    if (markPrice > 0) {
      const intervalMs = TIMEFRAME_MS[timeframe];
      const bucketStart = Math.floor(Date.now() / intervalMs) * intervalMs;
      candlesRef.current.push({
        bucketStart,
        open: markPrice,
        high: markPrice,
        low: markPrice,
        close: markPrice,
        volume: 0,
      });
    }
  }, [marketId, timeframe]);

  // Append/update live candle on markPrice ticks
  useEffect(() => {
    if (!marketId || markPrice <= 0) return;
    const intervalMs = TIMEFRAME_MS[timeframe];
    const nowBucket = Math.floor(Date.now() / intervalMs) * intervalMs;
    const list = candlesRef.current;
    const last = list[list.length - 1];

    if (!last) {
      list.push({
        bucketStart: nowBucket,
        open: markPrice,
        high: markPrice,
        low: markPrice,
        close: markPrice,
        volume: 0,
      });
      return;
    }

    if (nowBucket > last.bucketStart) {
      list.push({
        bucketStart: nowBucket,
        open: last.close,
        high: Math.max(last.close, markPrice),
        low: Math.min(last.close, markPrice),
        close: markPrice,
        volume: 0,
      });
      if (list.length > 120) {
        list.splice(0, list.length - 120);
      }
    } else {
      last.close = markPrice;
      if (markPrice > last.high) last.high = markPrice;
      if (markPrice < last.low) last.low = markPrice;
    }
  }, [marketId, timeframe, markPrice]);

  // Fold incoming live trades into the active candle's volume and high/low
  useEffect(() => {
    if (trades.length <= lastTradeCountRef.current) {
      lastTradeCountRef.current = trades.length;
      return;
    }
    const latest = trades[0];
    lastTradeCountRef.current = trades.length;
    if (!latest || latest.price <= 0) return;

    const intervalMs = TIMEFRAME_MS[timeframe];
    const nowBucket = Math.floor(Date.now() / intervalMs) * intervalMs;
    const list = candlesRef.current;
    const last = list[list.length - 1];
    if (!last || nowBucket > last.bucketStart) {
      list.push({
        bucketStart: nowBucket,
        open: last?.close ?? latest.price,
        high: latest.price,
        low: latest.price,
        close: latest.price,
        volume: latest.size,
      });
    } else {
      last.high = Math.max(last.high, latest.price);
      last.low = Math.min(last.low, latest.price);
      last.close = latest.price;
      last.volume += latest.size;
    }
  }, [trades, timeframe]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && containerRef.current) {
        await containerRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore browser fullscreen denials
    }
  };

  // Canvas drawing loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let isRunning = true;

    const render = () => {
      if (!isRunning) return;

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        (canvas.width !== rect.width * dpr || canvas.height !== rect.height * dpr)
      ) {
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const width = rect.width;
      const height = rect.height;

      ctx.fillStyle = '#0e1017';
      ctx.fillRect(0, 0, width, height);

      const candles = candlesRef.current;
      if (candles.length === 0 || markPrice <= 0) {
        ctx.restore();
        animationFrameRef.current = requestAnimationFrame(render);
        return;
      }

      const paddingRight = 76;
      const paddingBottom = 26;
      const plotWidth = Math.max(40, width - paddingRight);
      const plotHeight = Math.max(40, height - paddingBottom);

      let minPrice = Infinity;
      let maxPrice = -Infinity;
      let maxVolume = 0;

      for (const c of candles) {
        if (c.low < minPrice) minPrice = c.low;
        if (c.high > maxPrice) maxPrice = c.high;
        if (c.volume > maxVolume) maxVolume = c.volume;
      }

      const rawSpan = maxPrice - minPrice;
      const minSpan = Math.max(markPrice * 0.004, 0.0001);
      const span = Math.max(rawSpan, minSpan);
      const mid = (maxPrice + minPrice) / 2;
      const paddedMin = mid - span * 0.6;
      const paddedMax = mid + span * 0.6;
      const finalRange = paddedMax - paddedMin;
      const precision = getPricePrecision(markPrice);

      const getY = (p: number) =>
        plotHeight - ((p - paddedMin) / finalRange) * plotHeight;

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.lineWidth = 1;
      const gridSteps = 5;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.font = '10px monospace';
      ctx.textAlign = 'left';

      for (let i = 0; i <= gridSteps; i++) {
        const p = paddedMin + (finalRange / gridSteps) * i;
        const y = getY(p);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();
        ctx.fillText(p.toFixed(precision), plotWidth + 6, y + 3);
      }

      const slotCount = Math.max(candles.length, 30);
      const candleGap = plotWidth / slotCount;
      const candleWidth = Math.max(4, Math.min(18, candleGap * 0.65));
      const startIndex = slotCount - candles.length;

      candles.forEach((c, i) => {
        const x = (startIndex + i) * candleGap + candleGap / 2;
        const isUp = c.close >= c.open;
        const color = isUp ? '#00c087' : '#f6465d';

        if (maxVolume > 0 && c.volume > 0) {
          const volHeight = (c.volume / maxVolume) * (plotHeight * 0.18);
          ctx.fillStyle = isUp ? 'rgba(0, 192, 135, 0.2)' : 'rgba(246, 70, 93, 0.2)';
          ctx.fillRect(x - candleWidth / 2, plotHeight - volHeight, candleWidth, volHeight);
        }

        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x, getY(c.high));
        ctx.lineTo(x, getY(c.low));
        ctx.stroke();

        const top = getY(Math.max(c.open, c.close));
        const bottom = getY(Math.min(c.open, c.close));
        const bodyHeight = Math.max(bottom - top, 2);

        ctx.fillStyle = color;
        ctx.fillRect(x - candleWidth / 2, top, candleWidth, bodyHeight);
      });

      const currentY = getY(markPrice);
      const lastCandle = candles[candles.length - 1]!;
      const isLiveUp = lastCandle.close >= lastCandle.open;
      const lineColor = isLiveUp ? '#00c087' : '#f6465d';

      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, currentY);
      ctx.lineTo(plotWidth, currentY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = lineColor;
      ctx.fillRect(plotWidth, currentY - 9, paddingRight, 18);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(markPrice.toFixed(precision), plotWidth + 6, currentY + 3);

      ctx.restore();
      animationFrameRef.current = requestAnimationFrame(render);
    };

    render();

    return () => {
      isRunning = false;
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [markPrice]);

  return (
    <div
      ref={containerRef}
      className="flex flex-col h-full w-full bg-[#0e1017] border-b border-white/10 select-none"
    >
      {/* Chart Toolbar */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/5 bg-[#12141d] text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-zinc-400 font-medium mr-2 flex items-center gap-1">
            <BarChart3 className="w-3.5 h-3.5 text-zinc-500" />
            Session
          </span>
          {(['1m', '5m', '15m', '1h', '4h', '1D'] as const).map((t) => (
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

      {/* Canvas Area */}
      <div className="relative flex-1 w-full min-h-[260px]">
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block" />
        {(!market || markPrice <= 0) && (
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
