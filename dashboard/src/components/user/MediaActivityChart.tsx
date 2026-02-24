import { BarChart } from '../charts';
import type { MediaActivityEntry } from '../../api/client';

interface MediaActivityChartProps {
  activity: MediaActivityEntry[];
  isLoading?: boolean;
}

const TYPE_COLORS: Record<string, string> = {
  photo: '#3b82f6',
  video: '#10b981',
  animation: '#f59e0b',
  document: '#8b5cf6',
  audio: '#ec4899',
  voice: '#06b6d4',
  sticker: '#84cc16',
  video_note: '#f97316',
  text: '#6b7280',
};

const TYPE_LABELS: Record<string, string> = {
  photo: 'Photo',
  video: 'Video',
  animation: 'GIF',
  document: 'Document',
  audio: 'Audio',
  voice: 'Voice',
  sticker: 'Sticker',
  video_note: 'Video Note',
  text: 'Text',
};

function formatDate(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export default function MediaActivityChart({ activity, isLoading }: MediaActivityChartProps) {
  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
        <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Daily Activity</h2>
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
        </div>
      </div>
    );
  }

  if (!activity || activity.length === 0) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
        <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Daily Activity</h2>
        <div className="flex items-center justify-center h-32 text-[15px] text-gray-400 dark:text-gray-500">
          No activity data available
        </div>
      </div>
    );
  }

  // Discover which media types exist in the data
  const typesInData = new Set<string>();
  for (const entry of activity) {
    for (const key of Object.keys(entry)) {
      if (key !== 'date' && key !== 'total') {
        typesInData.add(key);
      }
    }
  }

  const series = Array.from(typesInData)
    .sort((a, b) => (TYPE_LABELS[a] || a).localeCompare(TYPE_LABELS[b] || b))
    .map((type) => ({
      dataKey: type,
      name: TYPE_LABELS[type] || type,
      color: TYPE_COLORS[type] || '#9ca3af',
      stackId: 'media',
    }));

  // Summary stats
  const totalMessages = activity.reduce((sum, d) => sum + d.total, 0);
  const avgPerDay = (totalMessages / activity.length).toFixed(1);
  const peakDay = activity.reduce((max, d) => (d.total > max.total ? d : max), activity[0]);

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-[17px] font-semibold text-gray-900 dark:text-white">Daily Activity</h2>
        <div className="flex items-center gap-4 text-[13px] text-gray-500 dark:text-gray-400">
          <span>{activity.length} days</span>
          <span>{totalMessages.toLocaleString()} total</span>
          <span>{avgPerDay}/day avg</span>
        </div>
      </div>

      <BarChart
        data={activity}
        xAxisKey="date"
        series={series}
        height={260}
        showGrid={true}
        showLegend={true}
        barSize={activity.length > 60 ? 4 : activity.length > 30 ? 8 : 14}
        xAxisFormatter={formatDate}
      />

      {peakDay && (
        <p className="mt-3 text-[13px] text-gray-400 dark:text-gray-500">
          Peak: {peakDay.total} messages on {formatDate(peakDay.date as string)}
        </p>
      )}
    </div>
  );
}
