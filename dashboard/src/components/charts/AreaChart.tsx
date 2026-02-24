import type { Formatter } from 'recharts/types/component/DefaultTooltipContent';
import {
  AreaChart as RechartsAreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';

export interface AreaChartSeries {
  dataKey: string;
  name: string;
  color: string;
  fillOpacity?: number;
  stackId?: string;
}

export interface AreaChartProps {
  data: Record<string, any>[];
  xAxisKey: string;
  series: AreaChartSeries[];
  height?: number;
  showGrid?: boolean;
  showLegend?: boolean;
  xAxisFormatter?: (value: any) => string;
  yAxisFormatter?: (value: any) => string;
  tooltipFormatter?: Formatter<any, string>;
}

export default function AreaChart({
  data,
  xAxisKey,
  series,
  height = 300,
  showGrid = true,
  showLegend = true,
  xAxisFormatter,
  yAxisFormatter,
  tooltipFormatter,
}: AreaChartProps) {
  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-500 dark:text-gray-400">
        No data available
      </div>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={height}>
      <RechartsAreaChart data={data} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
        <defs>
          {series.map((s) => (
            <linearGradient key={`gradient-${s.dataKey}`} id={`gradient-${s.dataKey}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={s.color} stopOpacity={0.3} />
              <stop offset="95%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        {showGrid && (
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="currentColor"
            className="text-gray-200 dark:text-gray-700"
          />
        )}
        <XAxis
          dataKey={xAxisKey}
          tick={{ fontSize: 12 }}
          tickFormatter={xAxisFormatter}
          stroke="currentColor"
          className="text-gray-500 dark:text-gray-400"
        />
        <YAxis
          tick={{ fontSize: 12 }}
          tickFormatter={yAxisFormatter}
          stroke="currentColor"
          className="text-gray-500 dark:text-gray-400"
        />
        <Tooltip
          contentStyle={{
            backgroundColor: 'var(--tooltip-bg, #fff)',
            border: '1px solid var(--tooltip-border, #e5e7eb)',
            borderRadius: '8px',
            fontSize: '13px',
          }}
          formatter={tooltipFormatter}
        />
        {showLegend && (
          <Legend wrapperStyle={{ fontSize: '13px' }} />
        )}
        {series.map((s) => (
          <Area
            key={s.dataKey}
            type="monotone"
            dataKey={s.dataKey}
            name={s.name}
            stroke={s.color}
            fill={`url(#gradient-${s.dataKey})`}
            fillOpacity={s.fillOpacity || 1}
            stackId={s.stackId}
          />
        ))}
      </RechartsAreaChart>
    </ResponsiveContainer>
  );
}
