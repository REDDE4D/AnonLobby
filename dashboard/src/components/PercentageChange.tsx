import React from 'react';

interface PercentageChangeProps {
  current: number;
  previous: number;
  invertColors?: boolean; // True if decrease is good (e.g., for bans)
  showArrow?: boolean;
  className?: string;
}

export function calculatePercentageChange(current: number, previous: number): number {
  if (previous === 0) {
    return current > 0 ? 100 : 0;
  }
  return ((current - previous) / previous) * 100;
}

export function PercentageChange({
  current,
  previous,
  invertColors = false,
  showArrow = true,
  className = '',
}: PercentageChangeProps) {
  const change = calculatePercentageChange(current, previous);
  const isPositive = change > 0;
  const isNegative = change < 0;
  const isNeutral = change === 0;

  // Determine color based on direction and invertColors
  let colorClass: string;
  if (isNeutral) {
    colorClass = 'text-gray-500 dark:text-gray-400';
  } else if (invertColors) {
    // Inverted: decrease is good (green), increase is bad (red)
    colorClass = isPositive
      ? 'text-red-600 dark:text-red-400'
      : 'text-green-600 dark:text-green-400';
  } else {
    // Normal: increase is good (green), decrease is bad (red)
    colorClass = isPositive
      ? 'text-green-600 dark:text-green-400'
      : 'text-red-600 dark:text-red-400';
  }

  const formattedChange = Math.abs(change).toFixed(1);

  return (
    <span className={`inline-flex items-center gap-0.5 text-sm font-medium ${colorClass} ${className}`}>
      {showArrow && !isNeutral && (
        <svg
          className={`w-4 h-4 ${isNegative ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M5 10l7-7m0 0l7 7m-7-7v18" />
        </svg>
      )}
      {isNeutral ? '0%' : `${isPositive ? '+' : '-'}${formattedChange}%`}
    </span>
  );
}

interface StatCardWithComparisonProps {
  label: string;
  value: number | string;
  previousValue?: number;
  invertColors?: boolean;
  icon?: React.ReactNode;
  formatValue?: (value: number | string) => string;
}

export function StatCardWithComparison({
  label,
  value,
  previousValue,
  invertColors = false,
  icon,
  formatValue,
}: StatCardWithComparisonProps) {
  const displayValue = formatValue ? formatValue(value) : value;
  const numericValue = typeof value === 'number' ? value : parseFloat(value) || 0;

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl p-5 border border-gray-100 dark:border-gray-700">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">{label}</p>
          <p className="text-2xl font-semibold text-gray-900 dark:text-white">{displayValue}</p>
          {previousValue !== undefined && (
            <div className="mt-1 flex items-center gap-1.5">
              <PercentageChange
                current={numericValue}
                previous={previousValue}
                invertColors={invertColors}
              />
              <span className="text-xs text-gray-400 dark:text-gray-500">vs previous period</span>
            </div>
          )}
        </div>
        {icon && (
          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-900/30 flex items-center justify-center text-blue-600 dark:text-blue-400">
            {icon}
          </div>
        )}
      </div>
    </div>
  );
}

export default PercentageChange;
