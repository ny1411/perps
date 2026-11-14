import React, { useId } from 'react';
import { motion } from 'framer-motion';

interface AreaSparklineProps {
  data: number[];
  isPositive?: boolean;
  width?: number;
  height?: number;
  className?: string;
}

export const AreaSparkline: React.FC<AreaSparklineProps> = ({
  data,
  isPositive,
  width = 120,
  height = 42,
  className = '',
}) => {
  const gradientId = useId();
  if (!data || data.length < 2) return null;

  const determinedPositive = isPositive !== undefined ? isPositive : data[data.length - 1] >= data[0];
  const strokeColor = determinedPositive ? '#00c087' : '#f6465d';
  const fillColor = determinedPositive ? '#00c087' : '#f6465d';

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;

  const paddingTop = 4;
  const paddingBottom = 4;
  const usableHeight = height - paddingTop - paddingBottom;

  const points = data.map((val, i) => {
    const x = (i / (data.length - 1)) * width;
    const y = paddingTop + usableHeight * (1 - (val - min) / range);
    return { x, y };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

  return (
    <div className={`relative overflow-hidden ${className}`} style={{ width, height }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-full overflow-visible"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={fillColor} stopOpacity={0.28} />
            <stop offset="100%" stopColor={fillColor} stopOpacity={0.0} />
          </linearGradient>
        </defs>

        {/* Filled Area with Gradient */}
        <motion.path
          d={areaPath}
          fill={`url(#${gradientId})`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, ease: 'easeOut' }}
        />

        {/* Animated Stroke Line */}
        <motion.path
          d={linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.6, ease: 'easeOut' }}
        />
      </svg>
    </div>
  );
};
