import React, { memo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';

interface IconRailProps {
  activeSection: string;
  onSectionClick: (section: string) => void;
  onSearchClick: () => void;
  pendingCount: number;
  notificationCount: number;
}

const HomeIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955a1.126 1.126 0 011.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
  </svg>
);

const UsersIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
  </svg>
);

const ShieldIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
  </svg>
);

const ChartIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
  </svg>
);

const ContentIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
  </svg>
);

const AdminIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
  </svg>
);

const SearchIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
  </svg>
);

const BellIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
  </svg>
);

const UserCircleIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M17.982 18.725A7.488 7.488 0 0012 15.75a7.488 7.488 0 00-5.982 2.975m11.963 0a9 9 0 10-11.963 0m11.963 0A8.966 8.966 0 0112 21a8.966 8.966 0 01-5.982-2.275M15 9.75a3 3 0 11-6 0 3 3 0 016 0z" />
  </svg>
);

interface SectionDef {
  id: string;
  label: string;
  icon: React.ReactNode;
  adminOnly: boolean;
  permission?: string;
}

const SECTIONS: SectionDef[] = [
  { id: 'overview', label: 'Overview', icon: <HomeIcon />, adminOnly: false, permission: 'dashboard.view' },
  { id: 'users', label: 'Users', icon: <UsersIcon />, adminOnly: false, permission: 'users.view' },
  { id: 'moderation', label: 'Moderation', icon: <ShieldIcon />, adminOnly: false, permission: 'moderation.view' },
  { id: 'analytics', label: 'Analytics', icon: <ChartIcon />, adminOnly: false, permission: 'stats.view' },
  { id: 'content', label: 'Content', icon: <ContentIcon />, adminOnly: true, permission: 'rules.manage' },
  { id: 'admin', label: 'Admin', icon: <AdminIcon />, adminOnly: true, permission: 'settings.manage' },
];

function IconRail({ activeSection, onSectionClick, onSearchClick, pendingCount, notificationCount }: IconRailProps) {
  const navigate = useNavigate();
  const { isSuperAdmin, hasPermission, user } = useAuth();
  const { currentBot } = useBot();

  const canSeeSection = (section: SectionDef): boolean => {
    if (isSuperAdmin) return true;
    if (section.adminOnly && !isSuperAdmin) {
      // Check if user has admin-level permission for this bot
      if (!currentBot) return false;
      if (section.permission) {
        return hasPermission(currentBot.id, section.permission);
      }
      return false;
    }
    if (section.permission && currentBot) {
      return hasPermission(currentBot.id, section.permission);
    }
    return true;
  };

  const visibleSections = SECTIONS.filter(canSeeSection);

  // Derive bot avatar initials from bot name or telegramBotUsername
  const botName = currentBot?.name || currentBot?.telegramBotUsername || 'Bot';
  const botInitials = botName
    .split(/[\s_-]/)
    .map((w: string) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const userInitials = user?.username
    ? user.username.slice(0, 2).toUpperCase()
    : 'U';

  return (
    <div className="flex flex-col items-center w-[60px] h-full bg-white/[0.02] border-r border-white/[0.06] py-3 gap-1 select-none shrink-0">
      {/* Bot Avatar */}
      <div
        className="w-9 h-9 rounded-xl mb-2 flex items-center justify-center text-xs font-bold text-white shrink-0"
        style={{
          background: 'linear-gradient(135deg, var(--color-accent, #6366f1), var(--color-accent-hover, #818cf8))',
          boxShadow: '0 0 12px color-mix(in srgb, var(--color-accent, #6366f1) 40%, transparent)',
        }}
        title={botName}
      >
        {botInitials}
      </div>

      {/* Divider */}
      <div className="w-8 h-px bg-white/[0.06] mb-1" />

      {/* Section Icons */}
      <nav className="flex flex-col items-center gap-1 flex-1">
        {visibleSections.map((section) => {
          const isActive = activeSection === section.id;
          const isMod = section.id === 'moderation';

          return (
            <button
              key={section.id}
              onClick={() => onSectionClick(section.id)}
              title={section.label}
              className={[
                'relative w-10 h-10 rounded-xl flex items-center justify-center transition-all duration-150 group',
                isActive
                  ? 'bg-white/[0.08] border border-white/[0.12] text-white glow-accent'
                  : 'text-white/40 hover:text-white/70 hover:bg-white/[0.04] border border-transparent',
              ].join(' ')}
            >
              {section.icon}

              {/* Pending badge on moderation */}
              {isMod && pendingCount > 0 && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-red-500 ring-1 ring-black/30" />
              )}

              {/* Tooltip */}
              <span className="pointer-events-none absolute left-full ml-2 px-2 py-1 rounded-md bg-black/80 text-white text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-50">
                {section.label}
                {isMod && pendingCount > 0 && (
                  <span className="ml-1 text-red-400">({pendingCount})</span>
                )}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Bottom utilities */}
      <div className="flex flex-col items-center gap-1 mt-auto">
        {/* Search */}
        <button
          onClick={onSearchClick}
          title="Search"
          className="w-10 h-10 rounded-xl flex items-center justify-center text-white/40 hover:text-white/70 hover:bg-white/[0.04] border border-transparent transition-all duration-150 group relative"
        >
          <SearchIcon />
          <span className="pointer-events-none absolute left-full ml-2 px-2 py-1 rounded-md bg-black/80 text-white text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-50">
            Search
          </span>
        </button>

        {/* Notifications */}
        <button
          onClick={() => navigate('/notifications')}
          title="Notifications"
          className="relative w-10 h-10 rounded-xl flex items-center justify-center text-white/40 hover:text-white/70 hover:bg-white/[0.04] border border-transparent transition-all duration-150 group"
        >
          <BellIcon />
          {notificationCount > 0 && (
            <span className="absolute top-1 right-1 min-w-[16px] h-4 px-0.5 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center ring-1 ring-black/30">
              {notificationCount > 99 ? '99+' : notificationCount}
            </span>
          )}
          <span className="pointer-events-none absolute left-full ml-2 px-2 py-1 rounded-md bg-black/80 text-white text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-50">
            Notifications
            {notificationCount > 0 && (
              <span className="ml-1 text-red-400">({notificationCount})</span>
            )}
          </span>
        </button>

        {/* Account avatar */}
        <button
          onClick={() => navigate('/account')}
          title={user?.username ?? 'Account'}
          className="w-10 h-10 rounded-xl flex items-center justify-center text-white/40 hover:text-white/70 hover:bg-white/[0.04] border border-transparent transition-all duration-150 group relative"
        >
          {user ? (
            <span className="w-7 h-7 rounded-lg bg-white/[0.08] flex items-center justify-center text-xs font-semibold text-white/70">
              {userInitials}
            </span>
          ) : (
            <UserCircleIcon />
          )}
          <span className="pointer-events-none absolute left-full ml-2 px-2 py-1 rounded-md bg-black/80 text-white text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-50">
            {user?.username ?? 'Account'}
          </span>
        </button>
      </div>
    </div>
  );
}

export default memo(IconRail);
