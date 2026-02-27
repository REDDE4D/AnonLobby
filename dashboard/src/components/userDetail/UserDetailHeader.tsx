import type { User, Role, TelegramInfo } from '../../types';

function getAccountAge(joinedAt: string): string {
  const joined = new Date(joinedAt);
  const now = new Date();
  const diffMs = now.getTime() - joined.getTime();
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (days < 1) return 'Today';
  if (days === 1) return '1 day';
  if (days < 30) return `${days} days`;
  const months = Math.floor(days / 30);
  if (months === 1) return '1 month';
  if (months < 12) return `${months} months`;
  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  if (remainingMonths === 0) return `${years} year${years > 1 ? 's' : ''}`;
  return `${years}y ${remainingMonths}m`;
}

interface UserDetailHeaderProps {
  user: User;
  userRole?: Role;
  telegramInfo?: TelegramInfo;
  onBack: () => void;
}

export default function UserDetailHeader({ user, userRole, telegramInfo, onBack }: UserDetailHeaderProps) {
  return (
    <div className="flex items-center gap-3 sm:gap-6">
      <button
        onClick={onBack}
        className="p-2 -ml-2 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors"
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
      </button>
      <div className="flex items-center gap-4 flex-1">
        {telegramInfo?.profilePhotoUrl ? (
          <img
            src={telegramInfo.profilePhotoUrl}
            alt={user.alias || 'User'}
            className="w-16 h-16 rounded-2xl object-cover shadow-lg"
          />
        ) : (
          <div className="w-16 h-16 bg-gradient-to-br from-indigo-400 to-purple-500 rounded-2xl flex items-center justify-center text-white text-2xl font-semibold shadow-lg">
            {user.alias?.charAt(0).toUpperCase() || '?'}
          </div>
        )}
        <div className="flex-1">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
              {user.stats?.rankEmoji} {user.alias}
            </h1>
            {/* Role badge */}
            <span
              className={`px-2.5 py-0.5 text-[12px] font-semibold rounded-lg ${
                userRole?.color
                  ? ''
                  : user.role === 'admin'
                  ? 'bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-400'
                  : user.role === 'mod'
                  ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400'
                  : 'bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400'
              }`}
              style={userRole?.color ? {
                backgroundColor: `${userRole.color}1A`,
                color: userRole.color,
              } : undefined}
            >
              {userRole?.emoji && `${userRole.emoji} `}
              {userRole?.display_tag || userRole?.name || user.role}
            </span>
            {user.isWhitelisted && (
              <span className="px-2.5 py-0.5 text-[12px] font-semibold rounded-lg bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400">
                Whitelisted
              </span>
            )}
            {user.isBanned && (
              <span className="px-2.5 py-0.5 text-[12px] font-semibold rounded-lg bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400">
                Banned
              </span>
            )}
            {user.activeMute && (
              <span className="px-2.5 py-0.5 text-[12px] font-semibold rounded-lg bg-orange-100 dark:bg-orange-500/20 text-orange-700 dark:text-orange-400">
                Muted
              </span>
            )}
          </div>
          <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-0.5">
            {user.joinedAt ? `Member for ${getAccountAge(user.joinedAt)}` : 'Join date unknown'}
            {user.lastActiveAt && ` · Last active ${new Date(user.lastActiveAt).toLocaleDateString()}`}
          </p>
        </div>
      </div>
    </div>
  );
}
