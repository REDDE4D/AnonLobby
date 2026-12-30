// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';
import {
 LineChart as RechartsLineChart,
 Line,
 XAxis,
 YAxis,
 CartesianGrid,
 Tooltip,
 Legend,
 ResponsiveContainer,
} from 'recharts';
import type { ComponentProps } from 'react';

export interface LineChartSeries {
 dataKey: string;
 name: string;
 color: string;
 strokeWidth?: number;
 dot?: boolean;
}

export interface LineChartProps {
 data: Record<string, any>[];
 xAxisKey: string;
 series: LineChartSeries[];
 height?: number;
 showGrid?: boolean;
 showLegend?: boolean;
 xAxisFormatter?: (value: any) => string;
 yAxisFormatter?: (value: any) => string;
 tooltipFormatter?: ComponentProps<typeof Tooltip>['formatter'];
}

function LineChart({
 data,
 xAxisKey,
 series,
 height = 300,
 showGrid = true,
 showLegend = true,
 xAxisFormatter,
 yAxisFormatter,
 tooltipFormatter,
}: LineChartProps) {
 if (!data || data.length === 0) {
 return (
 <div className="flex items-center justify-center h-64 text-[var(--color-text-secondary)]">
 No data available
 </div>
 );
 }

 return (
 <ResponsiveContainer width="100%" height={height}>
 <RechartsLineChart data={data} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
 {showGrid && (
 <CartesianGrid
 strokeDasharray="3 3"
 stroke="currentColor"
 className="text-[var(--color-border-default)]"
 />
 )}
 <XAxis
 dataKey={xAxisKey}
 tick={{ fontSize: 12 }}
 tickFormatter={xAxisFormatter}
 stroke="currentColor"
 className="text-[var(--color-text-secondary)]"
 />
 <YAxis
 tick={{ fontSize: 12 }}
 tickFormatter={yAxisFormatter}
 stroke="currentColor"
 className="text-[var(--color-text-secondary)]"
 />
 <Tooltip
 contentStyle={{
 backgroundColor: 'var(--color-surface-primary, #fff)',
 border: '1px solid var(--color-border-default, #e5e7eb)',
 borderRadius: '12px',
 fontSize: '13px',
 boxShadow: 'var(--shadow-lg)',
 }}
 formatter={tooltipFormatter}
 />
 {showLegend && (
 <Legend
 wrapperStyle={{ fontSize: '13px' }}
 />
 )}
 {series.map((s) => (
 <Line
 key={s.dataKey}
 type="monotone"
 dataKey={s.dataKey}
 name={s.name}
 stroke={s.color}
 strokeWidth={s.strokeWidth || 2}
 dot={s.dot !== false ? { r: 3 } : false}
 activeDot={{ r: 5 }}
 />
 ))}
 </RechartsLineChart>
 </ResponsiveContainer>
 );
}

export default React.memo(LineChart);
