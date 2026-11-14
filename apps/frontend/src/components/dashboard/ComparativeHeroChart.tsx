import React, { useState, useId } from 'react';
import { motion } from 'framer-motion';

export type Timeframe = '1d' | '1w' | '1m' | 'YTD' | '1y';

interface DataPoint {
  time: string;
  spy: number;
  qqq: number;
  btc: number;
}

const TIMEFRAME_DATA: Record<Timeframe, { data: DataPoint[]; spyCurrent: number; qqqCurrent: number; btcCurrent: number }> = {
  '1d': {
    spyCurrent: -1.00,
    qqqCurrent: -2.03,
    btcCurrent: -2.67,
    data: [
      { time: '09:30', spy: 0.2, qqq: 0.1, btc: 0.5 },
      { time: '10:30', spy: 0.4, qqq: 0.6, btc: 1.2 },
      { time: '11:30', spy: 0.1, qqq: 0.3, btc: 0.8 },
      { time: '12:30', spy: -0.2, qqq: -0.4, btc: 0.1 },
      { time: '13:30', spy: 0.3, qqq: 0.5, btc: 1.4 },
      { time: '14:00', spy: -0.4, qqq: -0.8, btc: 0.4 },
      { time: '14:30', spy: -0.5, qqq: -1.1, btc: -0.8 },
      { time: '15:00', spy: -0.8, qqq: -1.6, btc: -1.9 },
      { time: '15:30', spy: -0.7, qqq: -1.5, btc: -2.4 },
      { time: '16:00', spy: -1.0, qqq: -2.03, btc: -2.67 },
    ],
  },
  '1w': {
    spyCurrent: 1.15,
    qqqCurrent: 0.82,
    btcCurrent: -1.45,
    data: [
      { time: 'Mon', spy: -0.5, qqq: -0.8, btc: -2.1 },
      { time: 'Tue', spy: 0.3, qqq: 0.2, btc: -1.5 },
      { time: 'Wed', spy: 1.8, qqq: 1.4, btc: 0.6 },
      { time: 'Thu', spy: 2.2, qqq: 1.9, btc: 0.2 },
      { time: 'Fri', spy: 1.15, qqq: 0.82, btc: -1.45 },
    ],
  },
  '1m': {
    spyCurrent: 2.40,
    qqqCurrent: 3.10,
    btcCurrent: 8.45,
    data: [
      { time: 'W1', spy: -1.2, qqq: -1.5, btc: 1.0 },
      { time: 'W2', spy: 0.4, qqq: 0.8, btc: 3.8 },
      { time: 'W3', spy: 1.6, qqq: 2.2, btc: 6.2 },
      { time: 'W4', spy: 2.4, qqq: 3.1, btc: 8.45 },
    ],
  },
  'YTD': {
    spyCurrent: 14.8,
    qqqCurrent: 18.2,
    btcCurrent: 42.5,
    data: [
      { time: 'Jan', spy: 1.5, qqq: 2.1, btc: 5.4 },
      { time: 'Mar', spy: 5.2, qqq: 7.4, btc: 19.8 },
      { time: 'Jun', spy: 9.8, qqq: 12.3, btc: 28.4 },
      { time: 'Sep', spy: 11.4, qqq: 14.9, btc: 34.0 },
      { time: 'Now', spy: 14.8, qqq: 18.2, btc: 42.5 },
    ],
  },
  '1y': {
    spyCurrent: 22.4,
    qqqCurrent: 28.6,
    btcCurrent: 76.1,
    data: [
      { time: 'Q1', spy: 4.2, qqq: 6.0, btc: 15.5 },
      { time: 'Q2', spy: 9.8, qqq: 13.2, btc: 32.0 },
      { time: 'Q3', spy: 15.1, qqq: 20.4, btc: 54.8 },
      { time: 'Q4', spy: 22.4, qqq: 28.6, btc: 76.1 },
    ],
  },
};

export const ComparativeHeroChart: React.FC = () => {
  const [timeframe, setTimeframe] = useState<Timeframe>('1d');
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const chartId = useId();

  const currentDataset = TIMEFRAME_DATA[timeframe];
  const { data } = currentDataset;

  const minVal = -3.5;
  const maxVal = 4.5;
  const valRange = maxVal - minVal;

  const width = 520;
  const height = 180;
  const paddingLeft = 10;
  const paddingRight = 45;
  const paddingTop = 20;
  const paddingBottom = 20;

  const chartW = width - paddingLeft - paddingRight;
  const chartH = height - paddingTop - paddingBottom;

  const getY = (val: number) => {
    const norm = (val - minVal) / valRange;
    return paddingTop + chartH * (1 - norm);
  };

  const getX = (idx: number) => {
    return paddingLeft + (idx / (data.length - 1)) * chartW;
  };

  // Build SVG path strings
  const buildPath = (key: 'spy' | 'qqq' | 'btc') => {
    return data
      .map((d, i) => {
        const x = getX(i);
        const y = getY(d[key]);
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const pathSpy = buildPath('spy');
  const pathQqq = buildPath('qqq');
  const pathBtc = buildPath('btc');

  const hoveredPoint = hoverIndex !== null ? data[hoverIndex] : null;

  const gridLevels = [
    { label: '+4.0%', val: 4.0 },
    { label: '+2.0%', val: 2.0 },
    { label: '0.0%', val: 0.0 },
    { label: '-2.0%', val: -2.0 },
  ];

  return (
    <div className="flex flex-col w-full h-full justify-between">
      {/* Top Header: Legend & Timeframe Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-white/5">
        {/* Legend */}
        <div className="flex items-center gap-4 text-xs font-medium">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-zinc-300" />
            <span className="text-zinc-300">SPY</span>
            <span className={currentDataset.spyCurrent >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'}>
              {currentDataset.spyCurrent >= 0 ? `+${currentDataset.spyCurrent}%` : `${currentDataset.spyCurrent}%`}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#f43f5e]" />
            <span className="text-zinc-300">QQQ</span>
            <span className={currentDataset.qqqCurrent >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'}>
              {currentDataset.qqqCurrent >= 0 ? `+${currentDataset.qqqCurrent}%` : `${currentDataset.qqqCurrent}%`}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#eab308]" />
            <span className="text-zinc-300">BTC</span>
            <span className={currentDataset.btcCurrent >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'}>
              {currentDataset.btcCurrent >= 0 ? `+${currentDataset.btcCurrent}%` : `${currentDataset.btcCurrent}%`}
            </span>
          </div>
        </div>

        {/* Timeframes */}
        <div className="flex items-center bg-[#1a1b22] rounded-full p-0.5 border border-white/10 text-xs">
          {(['1d', '1w', '1m', 'YTD', '1y'] as Timeframe[]).map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              className={`px-2.5 py-1 rounded-full font-medium transition-all ${
                timeframe === tf
                  ? 'bg-[#28282a] text-white shadow-sm'
                  : 'text-[#8e8e8e] hover:text-white'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>
      </div>

      {/* SVG Chart */}
      <div className="relative w-full flex-1 min-h-[160px] select-none mt-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-full overflow-visible"
          preserveAspectRatio="none"
          onMouseLeave={() => setHoverIndex(null)}
        >
          {/* Horizontal Gridlines & Right Axis Labels */}
          {gridLevels.map((lvl) => {
            const y = getY(lvl.val);
            return (
              <g key={lvl.label}>
                <line
                  x1={paddingLeft}
                  y1={y}
                  x2={width - paddingRight}
                  y2={y}
                  stroke="rgba(255, 255, 255, 0.08)"
                  strokeDasharray={lvl.val === 0 ? 'none' : '3 3'}
                  strokeWidth={lvl.val === 0 ? 1 : 0.8}
                />
                <text
                  x={width - paddingRight + 8}
                  y={y + 3.5}
                  fill="#8e8e8e"
                  fontSize="10"
                  fontFamily="Inter, sans-serif"
                >
                  {lvl.label}
                </text>
              </g>
            );
          })}

          {/* SPY Line */}
          <motion.path
            key={`spy-${timeframe}`}
            d={pathSpy}
            fill="none"
            stroke="#d4d4d8"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0, opacity: 0.5 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 0.65, ease: 'easeOut' }}
          />

          {/* QQQ Line */}
          <motion.path
            key={`qqq-${timeframe}`}
            d={pathQqq}
            fill="none"
            stroke="#f43f5e"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0, opacity: 0.5 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 0.75, ease: 'easeOut' }}
          />

          {/* BTC Line */}
          <motion.path
            key={`btc-${timeframe}`}
            d={pathBtc}
            fill="none"
            stroke="#eab308"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0, opacity: 0.5 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ duration: 0.85, ease: 'easeOut' }}
          />

          {/* End points */}
          {data.length > 0 && (
            <>
              <circle
                cx={getX(data.length - 1)}
                cy={getY(data[data.length - 1].spy)}
                r="3"
                fill="#d4d4d8"
              />
              <circle
                cx={getX(data.length - 1)}
                cy={getY(data[data.length - 1].qqq)}
                r="3"
                fill="#f43f5e"
              />
              <circle
                cx={getX(data.length - 1)}
                cy={getY(data[data.length - 1].btc)}
                r="3"
                fill="#eab308"
              />
            </>
          )}

          {/* Hover Crosshair & Circles */}
          {hoverIndex !== null && (
            <g>
              <line
                x1={getX(hoverIndex)}
                y1={paddingTop}
                x2={getX(hoverIndex)}
                y2={height - paddingBottom}
                stroke="rgba(255, 255, 255, 0.3)"
                strokeDasharray="2 2"
                strokeWidth="1"
              />
              <circle
                cx={getX(hoverIndex)}
                cy={getY(data[hoverIndex].spy)}
                r="4"
                fill="#d4d4d8"
                stroke="#000"
                strokeWidth="1.5"
              />
              <circle
                cx={getX(hoverIndex)}
                cy={getY(data[hoverIndex].qqq)}
                r="4"
                fill="#f43f5e"
                stroke="#000"
                strokeWidth="1.5"
              />
              <circle
                cx={getX(hoverIndex)}
                cy={getY(data[hoverIndex].btc)}
                r="4"
                fill="#eab308"
                stroke="#000"
                strokeWidth="1.5"
              />
            </g>
          )}

          {/* Invisible hover capture rects */}
          {data.map((_, i) => {
            const stepW = chartW / data.length;
            const x = getX(i) - stepW / 2;
            return (
              <rect
                key={i}
                x={Math.max(paddingLeft, x)}
                y={paddingTop}
                width={stepW}
                height={chartH}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoverIndex(i)}
              />
            );
          })}
        </svg>

        {/* Hover Tooltip */}
        {hoveredPoint && hoverIndex !== null && (
          <div
            className="absolute top-0 pointer-events-none z-20 bg-[#1e2029]/95 backdrop-blur-md border border-white/15 rounded-lg px-2.5 py-1.5 text-[11px] shadow-xl text-white whitespace-nowrap transform -translate-x-1/2"
            style={{
              left: `${(getX(hoverIndex) / width) * 100}%`,
            }}
          >
            <div className="text-zinc-400 font-semibold mb-1">{hoveredPoint.time}</div>
            <div className="flex items-center gap-3">
              <span className="text-zinc-300">SPY: <b className={hoveredPoint.spy >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'}>{hoveredPoint.spy}%</b></span>
              <span className="text-pink-400">QQQ: <b className={hoveredPoint.qqq >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'}>{hoveredPoint.qqq}%</b></span>
              <span className="text-amber-400">BTC: <b className={hoveredPoint.btc >= 0 ? 'text-[#00c087]' : 'text-[#f6465d]'}>{hoveredPoint.btc}%</b></span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
