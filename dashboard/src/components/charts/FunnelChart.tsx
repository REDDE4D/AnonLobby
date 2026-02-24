
export interface FunnelStage {
  name: string;
  value: number;
  color?: string;
}

interface FunnelChartProps {
  stages: FunnelStage[];
  title?: string;
  showConversionRates?: boolean;
}

const DEFAULT_COLORS = [
  '#3B82F6', // blue-500
  '#6366F1', // indigo-500
  '#8B5CF6', // violet-500
  '#A855F7', // purple-500
  '#D946EF', // fuchsia-500
  '#EC4899', // pink-500
];

export function FunnelChart({
  stages,
  title,
  showConversionRates = true,
}: FunnelChartProps) {
  if (stages.length === 0) {
    return (
      <div className="text-center py-8 text-gray-500 dark:text-gray-400">
        No data available
      </div>
    );
  }

  const maxValue = Math.max(...stages.map((s) => s.value));

  return (
    <div className="space-y-4">
      {title && (
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h3>
      )}

      <div className="space-y-3">
        {stages.map((stage, index) => {
          const width = maxValue > 0 ? (stage.value / maxValue) * 100 : 0;
          const color = stage.color || DEFAULT_COLORS[index % DEFAULT_COLORS.length];
          const previousStage = index > 0 ? stages[index - 1] : null;
          const conversionRate = previousStage && previousStage.value > 0
            ? ((stage.value / previousStage.value) * 100).toFixed(1)
            : null;

          return (
            <div key={stage.name}>
              <div className="flex items-center justify-between mb-1">
                <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {stage.name}
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-gray-900 dark:text-white">
                    {stage.value.toLocaleString()}
                  </span>
                  {showConversionRates && conversionRate && (
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                      ({conversionRate}%)
                    </span>
                  )}
                </div>
              </div>
              <div className="h-8 bg-gray-100 dark:bg-gray-700 rounded-lg overflow-hidden">
                <div
                  className="h-full transition-all duration-500 ease-out rounded-lg flex items-center justify-center"
                  style={{
                    width: `${Math.max(width, 2)}%`,
                    backgroundColor: color,
                  }}
                >
                  {width > 20 && (
                    <span className="text-xs font-medium text-white">
                      {Math.round(width)}%
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Overall conversion rate */}
      {stages.length >= 2 && stages[0].value > 0 && (
        <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-600 dark:text-gray-400">
              Overall Conversion
            </span>
            <span className="text-sm font-semibold text-gray-900 dark:text-white">
              {((stages[stages.length - 1].value / stages[0].value) * 100).toFixed(1)}%
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-500 mt-1">
            {stages[0].name} &rarr; {stages[stages.length - 1].name}
          </p>
        </div>
      )}
    </div>
  );
}

// User journey funnel with predefined stages
interface UserJourneyFunnelProps {
  data: {
    registered: number;
    onboarding: number;
    pendingApproval: number;
    approved: number;
    active7Days: number;
    retained30Days: number;
  };
}

export function UserJourneyFunnel({ data }: UserJourneyFunnelProps) {
  const stages: FunnelStage[] = [
    { name: 'Registered', value: data.registered, color: '#3B82F6' },
    { name: 'Started Onboarding', value: data.onboarding, color: '#6366F1' },
    { name: 'Pending Approval', value: data.pendingApproval, color: '#8B5CF6' },
    { name: 'Approved', value: data.approved, color: '#10B981' },
    { name: 'Active (7 days)', value: data.active7Days, color: '#F59E0B' },
    { name: 'Retained (30+ days)', value: data.retained30Days, color: '#EF4444' },
  ];

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl p-6 border border-gray-100 dark:border-gray-700">
      <FunnelChart
        stages={stages}
        title="User Journey Funnel"
        showConversionRates={true}
      />
    </div>
  );
}

export default FunnelChart;
