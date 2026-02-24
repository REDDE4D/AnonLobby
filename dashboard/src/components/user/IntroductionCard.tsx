import { useQuery } from '@tanstack/react-query';
import { getUserIntroduction } from '../../api/client';

interface IntroductionCardProps {
  userId: number;
}

export default function IntroductionCard({ userId }: IntroductionCardProps) {
  const { data, isLoading } = useQuery({
    queryKey: ['user-introduction', userId],
    queryFn: () => getUserIntroduction(userId),
  });

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
        <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Introduction</h2>
        <div className="flex items-center justify-center py-4">
          <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600" />
        </div>
      </div>
    );
  }

  if (!data?.introduction) return null;

  const intro = data.introduction;

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-[17px] font-semibold text-gray-900 dark:text-white">Introduction</h2>
        <span className="text-[12px] text-gray-400 dark:text-gray-500">
          {intro.characterCount} chars
        </span>
      </div>

      <div className="p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
        <p className="text-[14px] text-gray-700 dark:text-gray-300 whitespace-pre-wrap leading-relaxed">
          {intro.text}
        </p>
      </div>

      <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-3">
        Submitted {new Date(intro.submittedAt).toLocaleDateString('en-US', {
          month: 'short', day: 'numeric', year: 'numeric',
        })}
      </p>
    </div>
  );
}
