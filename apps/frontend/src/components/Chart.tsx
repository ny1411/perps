import React, { useEffect, useRef, useState } from 'react';
import { MarketInfo } from '../types/exchange';
import { BarChart3, TrendingUp, Maximize2 } from 'lucide-react';

interface ChartProps {
  market: MarketInfo;
}

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export const Chart: React.FC<ChartProps> = ({ market }) => {
  const [timeframe, setTimeframe] = useState<'1m' | '5m' | '15m' | '1h' | '4h' | '1D'>('15m');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  const animationFrameRef = useRef<number | null>(null);

  // Generate initial historical candles based on base price
  useEffect(() => {
    const count = 75;
    const initial: Candle[] = [];
    let price = market.markPrice * 0.96;
    const now = Date.now();
    const intervalMs =
      timeframe === '1m'
        ? 60000
        : timeframe === '5m'
        ? 300000
        : timeframe === '15m'
        ? 900000
        : timeframe === '1h'
        ? 3600000
        : timeframe === '4h'
        ? 14400000
        : 86400000;

    for (let i = count; i >= 0; i--) {
      const volatility = price * 0.007;
      const change = (Math.random() - 0.49) * volatility;
      const open = price;
      const close = price + change;
      const high = Math.max(open, close) + Math.random() * volatility * 0.6;
      const low = Math.min(open, close) - Math.random() * volatility * 0.6;
      const volume = Math.random() * 500 + 50;

      initial.push({
        time: now - i * intervalMs,
        open,
        high,
        low,
        close,
        volume,
      });

      price = close;
    }

    // Set last candle close to current mark price
    if (initial.length > 0) {
      initial[initial.length - 1].close = market.markPrice;
    }
    candlesRef.current = initial;
  }, [market.id, timeframe]);

  // Update current live candle with incoming mark price
  useEffect(() => {
    if (candlesRef.current.length === 0) return;
    const last = candlesRef.current[candlesRef.current.length - 1];
    last.close = market.markPrice;
    if (market.markPrice > last.high) last.high = market.markPrice;
    if (market.markPrice < last.low) last.low = market.markPrice;
  }, [market.markPrice]);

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
      if (canvas.width !== rect.width * dpr || canvas.height !== rect.height * dpr) {
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const width = rect.width;
      const height = rect.height;

      // Background
      ctx.fillStyle = '#0e1017';
      ctx.fillRect(0, 0, width, height);

      const candles = candlesRef.current;
      if (candles.length === 0) {
        ctx.restore();
        animationFrameRef.current = requestAnimationFrame(render);
        return;
      }

      const paddingRight = 65;
      const paddingBottom = 26;
      const plotWidth = width - paddingRight;
      const plotHeight = height - paddingBottom;

      // Find Min / Max Price
      let minPrice = Infinity;
      let maxPrice = -Infinity;
      let maxVolume = 0;

      for (const c of candles) {
        if (c.low < minPrice) minPrice = c.low;
        if (c.high > maxPrice) maxPrice = c.high;
        if (c.volume > maxVolume) maxVolume = c.volume;
      }

      const priceRange = Math.max(maxPrice - minPrice, 0.01);
      const paddedMin = minPrice - priceRange * 0.05;
      const paddedMax = maxPrice + priceRange * 0.05;
      const finalRange = paddedMax - paddedMin;

      const getY = (p: number) => plotHeight - ((p - paddedMin) / finalRange) * plotHeight;

      // Grid Lines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.lineWidth = 1;

      // Horizontal price grid
      const gridSteps = 5;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.font = '10px monospace';
      ctx.textAlign = 'left';

      for (let i = 0; i <= gridSteps; i++) {
        const p = paddedMin + (finalRange / gridSteps) * i;
        const y = getY(p);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();

        // Right axis price label
        ctx.fillText(p.toFixed(2), plotWidth + 6, y + 3);
      }

      // Draw Candlesticks & Volume
      const candleWidth = Math.max(3, (plotWidth / candles.length) * 0.65);
      const candleGap = plotWidth / candles.length;

      candles.forEach((c, i) => {
        const x = i * candleGap + candleGap / 2;
        const isUp = c.close >= c.open;
        const color = isUp ? '#00c087' : '#f6465d';

        // Volume Bar (bottom 18% of chart)
        const volHeight = (c.volume / (maxVolume || 1)) * (plotHeight * 0.18);
        ctx.fillStyle = isUp ? 'rgba(0, 192, 135, 0.2)' : 'rgba(246, 70, 93, 0.2)';
        ctx.fillRect(x - candleWidth / 2, plotHeight - volHeight, candleWidth, volHeight);

        // Candlestick Wick
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x, getY(c.high));
        ctx.lineTo(x, getY(c.low));
        ctx.stroke();

        // Candlestick Body
        const top = getY(Math.max(c.open, c.close));
        const bottom = getY(Math.min(c.open, c.close));
        const bodyHeight = Math.max(bottom - top, 1.5);

        ctx.fillStyle = color;
        ctx.fillRect(x - candleWidth / 2, top, candleWidth, bodyHeight);
      });

      // Current Price Horizontal Line
      const currentY = getY(market.markPrice);
      ctx.strokeStyle = market.change24h >= 0 ? '#00c087' : '#f6465d';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, currentY);
      ctx.lineTo(plotWidth, currentY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Current Price Tag Badge on right
      ctx.fillStyle = market.change24h >= 0 ? '#00c087' : '#f6465d';
      ctx.fillRect(plotWidth, currentY - 9, paddingRight, 18);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(market.markPrice.toFixed(2), plotWidth + 6, currentY + 3);

      ctx.restore();
      animationFrameRef.current = requestAnimationFrame(render);
    };

    render();

    return () => {
      isRunning = false;
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [market.markPrice, market.change24h]);

  return (
    <div className="flex flex-col h-full w-full bg-[#0e1017] border-b border-white/10 select-none">
      {/* Chart Toolbar */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/5 bg-[#12141d] text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-zinc-400 font-medium mr-2 flex items-center gap-1">
            <BarChart3 className="w-3.5 h-3.5 text-zinc-500" />
            Time
          </span>
          {(['1m', '5m', '15m', '1h', '4h', '1D'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTimeframe(t)}
              className={`px-2 py-0.5 rounded text-[11px] font-mono transition-colors ${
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
          <span className="flex items-center gap-1 text-emerald-400">
            <TrendingUp className="w-3.5 h-3.5" />
            Live Market
          </span>
          <button className="hover:text-white transition-colors" title="Fullscreen">
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Canvas Area */}
      <div className="relative flex-1 w-full min-h-[280px]">
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full block" />
      </div>
    </div>
  );
};
