import { useQuery } from '@tanstack/react-query';
import { getUserTelegramInfo } from '../../api/client';
import type { User } from '../../types';

const languageNames: Record<string, string> = {
  en: 'English', de: 'German', es: 'Spanish', fr: 'French', it: 'Italian',
  pt: 'Portuguese', ru: 'Russian', zh: 'Chinese', ja: 'Japanese', ko: 'Korean',
  ar: 'Arabic', hi: 'Hindi', tr: 'Turkish', nl: 'Dutch', pl: 'Polish', uk: 'Ukrainian',
};

interface TelegramProfileProps {
  user: User;
}

export default function TelegramProfile({ user }: TelegramProfileProps) {
  const { data: telegramInfo, isLoading } = useQuery({
    queryKey: ['user-telegram-info', user.id],
    queryFn: () => getUserTelegramInfo(user.id),
    staleTime: 5 * 60 * 1000,
  });

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Telegram Account</h2>

      {isLoading ? (
        <div className="flex items-center justify-center py-4">
          <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600" />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Profile Photo + Basic Info */}
          <div className="flex items-start gap-4">
            {telegramInfo?.profilePhotoUrl ? (
              <img
                src={telegramInfo.profilePhotoUrl}
                alt="Profile"
                className="w-16 h-16 rounded-2xl object-cover shadow-sm"
              />
            ) : (
              <div className="w-16 h-16 bg-gradient-to-br from-gray-300 to-gray-400 dark:from-gray-600 dark:to-gray-700 rounded-2xl flex items-center justify-center text-white text-xl font-semibold">
                {user.alias?.charAt(0).toUpperCase() || '?'}
              </div>
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[15px] font-medium text-gray-900 dark:text-white">
                  {user.firstName || ''} {user.lastName || ''}
                </span>
                {(telegramInfo?.isPremium || user.isPremium) && (
                  <span className="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-yellow-100 dark:bg-yellow-500/15 text-yellow-700 dark:text-yellow-400">
                    Premium
                  </span>
                )}
              </div>
              {user.username && (
                <p className="text-[13px] text-gray-500 dark:text-gray-400">@{user.username}</p>
              )}
              <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-0.5">
                ID: {user.telegramId}
              </p>
            </div>
          </div>

          {/* Telegram Bio */}
          {telegramInfo?.bio && (
            <div className="p-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
              <p className="text-[12px] font-medium text-gray-500 dark:text-gray-400 mb-1">Telegram Bio</p>
              <p className="text-[14px] text-gray-700 dark:text-gray-300">{telegramInfo.bio}</p>
            </div>
          )}

          {/* In-app Bio */}
          {user.profileBio && (
            <div className="p-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
              <p className="text-[12px] font-medium text-gray-500 dark:text-gray-400 mb-1">Profile Bio</p>
              <p className="text-[14px] text-gray-700 dark:text-gray-300">{user.profileBio}</p>
            </div>
          )}

          {/* Details Grid */}
          <div className="grid grid-cols-2 gap-3">
            {user.languageCode && (
              <div className="p-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
                <p className="text-[12px] font-medium text-gray-500 dark:text-gray-400">Language</p>
                <p className="text-[14px] text-gray-900 dark:text-white mt-0.5">
                  {languageNames[user.languageCode.toLowerCase()] || user.languageCode}
                </p>
              </div>
            )}

            {telegramInfo?.hasPrivateForwards !== undefined && (
              <div className="p-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
                <p className="text-[12px] font-medium text-gray-500 dark:text-gray-400">Private Forwards</p>
                <p className="text-[14px] text-gray-900 dark:text-white mt-0.5">
                  {telegramInfo.hasPrivateForwards ? 'Enabled' : 'Disabled'}
                </p>
              </div>
            )}
          </div>

          {/* Custom Reactions */}
          {user.customReactions && user.customReactions.length > 0 && (
            <div>
              <p className="text-[12px] font-medium text-gray-500 dark:text-gray-400 mb-2">Custom Reactions</p>
              <div className="flex flex-wrap gap-2">
                {user.customReactions.map((emoji, i) => (
                  <span key={i} className="text-xl px-2 py-1 bg-gray-50 dark:bg-white/[0.04] rounded-lg">
                    {emoji}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
