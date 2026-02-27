import type { User } from '../../types';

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

interface UserInfoCardProps {
  user: User;
}

export default function UserInfoCard({ user }: UserInfoCardProps) {
  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">User Information</h2>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div>
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Alias</dt>
          <dd className="text-[15px] font-medium text-gray-900 dark:text-white">{user.alias}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Telegram ID</dt>
          <dd className="text-[15px] font-medium font-mono text-gray-900 dark:text-white">{user.telegramId}</dd>
        </div>
        <div>
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Username</dt>
          <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
            {user.username ? `@${user.username}` : 'Not set'}
          </dd>
        </div>
        <div>
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Name</dt>
          <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
            {[user.firstName, user.lastName].filter(Boolean).join(' ') || 'Not available'}
          </dd>
        </div>
        <div>
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Joined</dt>
          <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
            {user.joinedAt
              ? `${new Date(user.joinedAt).toLocaleDateString()} (${getAccountAge(user.joinedAt)})`
              : 'Unknown'}
          </dd>
        </div>
        <div>
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Last Active</dt>
          <dd className="text-[15px] font-medium text-gray-900 dark:text-white">
            {user.lastActiveAt
              ? new Date(user.lastActiveAt).toLocaleString()
              : 'Never'}
          </dd>
        </div>
      </dl>
    </div>
  );
}
