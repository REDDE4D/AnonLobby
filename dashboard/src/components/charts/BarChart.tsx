import {
  BarChart as RechartsBarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import type { Formatter } from 'recharts/types/component/DefaultTooltipContent';

export interface BarChartSeries {
  dataKey: string;
  name: string;
  color: string;
  stackId?: string;
}

export interface BarChartProps {
  data: Record<string, any>[];
  xAxisKey: string;
  series: BarChartSeries[];
  height?: number;
  showGrid?: boolean;
  showLegend?: boolean;
  layout?: 'horizontal' | 'vertical';
  barSize?: number;
  xAxisFormatter?: (value: any) => string;
  yAxisFormatter?: (value: any) => string;
  tooltipFormatter?: Formatter<any, string>;
  // For single series with different colors per bar
  colorByData?: boolean;
  colorKey?: string;
  colors?: string[];
}

const DEFAULT_COLORS = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ef4444', // red
  '#8b5cf6', // violet
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#84cc16', // lime
];

export default function BarChart({
  data,
  xAxisKey,
  series,
  height = 300,
  showGrid = true,
  showLegend = true,
  layout = 'horizontal',
  barSize,
  xAxisFormatter,
  yAxisFormatter,
  tooltipFormatter,
  colorByData = false,
  colors = DEFAULT_COLORS,
}: BarChartProps) {
  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-500 dark:text-gray-400">
        No data available
      </div>
    );
  }

  const isVertical = layout === 'vertical';

  return (
    <ResponsiveContainer width="100%" height={height}>
      <RechartsBarChart
        data={data}
        layout={layout}
        margin={{ top: 5, right: 20, left: isVertical ? 80 : 0, bottom: 5 }}
      >
        {showGrid && (
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="currentColor"
            className="text-gray-200 dark:text-gray-700"
          />
        )}
        {isVertical ? (
          <>
            <XAxis
              type="number"
              tick={{ fontSize: 12 }}
              tickFormatter={yAxisFormatter}
              stroke="currentColor"
              className="text-gray-500 dark:text-gray-400"
            />
            <YAxis
              type="category"
              dataKey={xAxisKey}
              tick={{ fontSize: 12 }}
              tickFormatter={xAxisFormatter}
              stroke="currentColor"
              className="text-gray-500 dark:text-gray-400"
              width={70}
            />
          </>
        ) : (
          <>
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
          </>
        )}
        <Tooltip
          contentStyle={{
            backgroundColor: 'var(--tooltip-bg, #fff)',
            border: '1px solid var(--tooltip-border, #e5e7eb)',
            borderRadius: '8px',
            fontSize: '13px',
          }}
          formatter={tooltipFormatter}
        />
        {showLegend && !colorByData && (
          <Legend wrapperStyle={{ fontSize: '13px' }} />
        )}
        {series.map((s) => (
          <Bar
            key={s.dataKey}
            dataKey={s.dataKey}
            name={s.name}
            fill={s.color}
            stackId={s.stackId}
            barSize={barSize}
            radius={[4, 4, 0, 0]}
          >
            {colorByData &&
              data.map((_, index) => (
                <Cell key={`cell-${index}`} fill={colors[index % colors.length]} />
              ))}
          </Bar>
        ))}
      </RechartsBarChart>
    </ResponsiveContainer>
  );
}
