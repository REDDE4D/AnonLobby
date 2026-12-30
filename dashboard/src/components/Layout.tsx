// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Outlet, Navigate, useLocation } from 'react-router-dom';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';
import { setBotId } from '../api/client';
import { onApiError } from '../api/apiBase';
import { getUnreadCount } from '../api/notificationClient';
import { getStatsOverview } from '../api/client';
import NewSidebar from './NewSidebar';
import StatsStrip from './StatsStrip';
import SystemStatusBar from './SystemStatusBar';
import CommandPalette from './CommandPalette';

interface ErrorToast {
  id: number;
  message: string;
}

// ---------------------------------------------------------------------------
// Route → breadcrumb labels
// ---------------------------------------------------------------------------

const PAGE_LABELS: Record<string, [string, string]> = {
  '/dashboard': ['Overview', 'Dashboard'],
  '/users': ['Users', 'All Users'],
  '/multiban': ['Users', 'Multi-Ban'],
  '/moderation': ['Moderation', 'Queue'],
  '/cases': ['Moderation', 'Cases'],
  '/blocked-media': ['Moderation', 'Blocked Media'],
  '/crosspost-protection': ['Moderation', 'Crosspost Protection'],
  '/stats': ['Analytics', 'Statistics'],
  '/network': ['Analytics', 'Network Stats'],
  '/network/users': ['Users', 'Cross-Bot Search'],
  '/rules': ['Content', 'Rules'],
  '/rejection-reasons': ['Content', 'Rejection Reasons'],
  '/announcements': ['Content', 'Announcements'],
  '/bulk-announcements': ['Content', 'Bulk Announce'],
  '/vouchers': ['Content', 'Vouchers'],
  '/purchases': ['Content', 'Purchases'],
  '/topics': ['Content', 'Topics'],
  '/settings': ['Admin', 'Settings'],
  '/roles': ['Admin', 'Roles'],
  '/environment': ['Admin', 'Environment'],
  '/system': ['Admin', 'System'],
  '/admin': ['Admin', 'Admin Actions'],
  '/archive-integrity': ['Admin', 'Archive Integrity'],
  '/audit-logs': ['Admin', 'Audit Logs'],
  '/bots': ['Admin', 'Bots'],
  '/admin-management': ['Admin', 'Manage Admins'],
  '/federation': ['Admin', 'Federation'],
  '/security/sessions': ['Admin', 'Sessions'],
  '/security/mfa': ['Admin', 'MFA Setup'],
  '/account': ['Admin', 'Account Settings'],
  '/notifications': ['Admin', 'Notifications'],
};

const TAB_LABELS: Record<string, [string, string]> = {
  'inactive': ['Users', 'Inactive'],
  'archived': ['Users', 'Archived'],
  'blocked': ['Users', 'Check Blocked'],
};

function getBreadcrumb(pathname: string, search: string): [string, string] {
  // Handle tab-based pages (e.g., /users?tab=inactive)
  if (pathname === '/users' && search) {
    const params = new URLSearchParams(search);
    const tab = params.get('tab');
    if (tab && TAB_LABELS[tab]) return TAB_LABELS[tab];
  }
  const exact = PAGE_LABELS[pathname];
  if (exact) return exact;
  if (pathname.startsWith('/users/')) return ['Users', 'User Details'];
  if (pathname.startsWith('/bots/') && pathname.includes('/environment')) return ['Admin', 'Bot Environment'];
  return ['Overview', 'Dashboard'];
}

// ---------------------------------------------------------------------------
// Page title map (kept from original)
// ---------------------------------------------------------------------------

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/users': 'Users',
  '/moderation': 'Moderation',
  '/stats': 'Statistics',
  '/settings': 'Settings',
  '/roles': 'Roles',
  '/rules': 'Rules',
  '/announcements': 'Announcements',
  '/vouchers': 'Vouchers',
  '/topics': 'Topics',
  '/blocked-media': 'Blocked Media',
  '/crosspost-protection': 'Crosspost Protection',
  '/system': 'System',
  '/admin': 'Admin',
  '/admin-management': 'Admin Management',
  '/bots': 'Bot Management',
  '/audit-logs': 'Audit Logs',
  '/multiban': 'Multi-Ban',
  '/federation': 'Federation',
  '/security/sessions': 'Sessions',
  '/security/mfa': 'MFA Setup',
  '/account': 'Account Settings',
  '/notifications': 'Notifications',
  '/network': 'Network',
  '/network/users': 'User Search',
  '/cases': 'Cases',
  '/purchases': 'Purchases',
  '/rejection-reasons': 'Rejection Reasons',
  '/bulk-announcements': 'Bulk Announcements',
  '/environment': 'Environment',
  '/archive-integrity': 'Archive Integrity',
};

export default function Layout() {
  const { isAuthenticated, isLoading: authLoading, isSuperAdmin } = useAuth();
  const { currentBot, hasBots, isLoading: botsLoading } = useBot();
  const location = useLocation();
  const queryClient = useQueryClient();
  const previousBotIdRef = useRef<string | null>(null);
  const [errorToasts, setErrorToasts] = useState<ErrorToast[]>([]);
  const toastIdRef = useRef(0);

  // New state
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // ---------------------------------------------------------------------------
  // Preserved: Global API error toast handler
  // ---------------------------------------------------------------------------
  const addErrorToast = useCallback((message: string) => {
    const id = ++toastIdRef.current;
    setErrorToasts(prev => [...prev.slice(-4), { id, message }]); // Keep max 5
    setTimeout(() => setErrorToasts(prev => prev.filter(t => t.id !== id)), 5000);
  }, []);

  useEffect(() => {
    return onApiError((message) => addErrorToast(message));
  }, [addErrorToast]);

  // ---------------------------------------------------------------------------
  // Preserved: Document title sync
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const path = location.pathname;
    let pageTitle = PAGE_TITLES[path];
    if (!pageTitle) {
      if (path.startsWith('/users/')) pageTitle = 'User Details';
      else if (path.startsWith('/bots/') && path.includes('/environment')) pageTitle = 'Bot Environment';
      else pageTitle = 'Dashboard';
    }
    const botName = currentBot?.lobbyName || currentBot?.name;
    document.title = botName ? `${pageTitle} · ${botName}` : pageTitle;
  }, [location.pathname, currentBot]);

  // ---------------------------------------------------------------------------
  // Preserved: Bot change → query invalidation
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const newBotId = currentBot?.id || null;
    setBotId(newBotId);
    if (previousBotIdRef.current !== null && previousBotIdRef.current !== newBotId) {
      queryClient.invalidateQueries();
    }
    previousBotIdRef.current = newBotId;
  }, [currentBot?.id, queryClient]);

  // ---------------------------------------------------------------------------
  // Global Cmd+K / Ctrl+K handler
  // ---------------------------------------------------------------------------
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setPaletteOpen(prev => !prev);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // ---------------------------------------------------------------------------
  // Derived state
  // ---------------------------------------------------------------------------
  const [sectionLabel, pageLabel] = useMemo(() => getBreadcrumb(location.pathname, location.search), [location.pathname, location.search]);

  // ---------------------------------------------------------------------------
  // Pending counts for sidebar badges
  // ---------------------------------------------------------------------------
  const botId = currentBot?.id;

  const { data: statsData } = useQuery({
    queryKey: ['stats-overview', botId],
    queryFn: getStatsOverview,
    enabled: !!botId,
    refetchInterval: 30000,
  });

  const { data: unreadCount = 0 } = useQuery({
    queryKey: ['notification-unread-count', botId],
    queryFn: () => getUnreadCount(botId || undefined),
    refetchInterval: 30000,
    enabled: true,
  });

  const pendingCount = (statsData?.pendingApprovals ?? 0) + (statsData?.openFlags ?? 0);

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------
  const handleSearchClick = useCallback(() => {
    setPaletteOpen(true);
  }, []);

  const handleSidebarClose = useCallback(() => {
    setSidebarOpen(false);
  }, []);

  // ---------------------------------------------------------------------------
  // Loading / auth guards (preserved)
  // ---------------------------------------------------------------------------
  const isLoading = authLoading || botsLoading;

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-atmospheric">
        <div className="text-center animate-fade-in">
          <div className="w-12 h-12 mx-auto mb-4">
            <div
              className="w-full h-full rounded-xl bg-gradient-to-br from-[var(--gradient-from,#6366f1)] to-[var(--gradient-to,#ec4899)] flex items-center justify-center shadow-lg animate-pulse"
              style={{ boxShadow: '0 8px 20px -4px var(--glow-color, rgba(99,102,241,0.4))' }}
            >
              <svg className="w-7 h-7 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
            </div>
          </div>
          <p className="text-[var(--color-text-secondary)] text-sm font-medium">Loading...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  // Allow access to bots page even without a selected bot
  const isBotManagementPage = location.pathname === '/bots';
  const showNoBotSelected = !hasBots && !isBotManagementPage;

  return (
    <div className="flex h-screen bg-atmospheric">
      {/* Sidebar */}
      <NewSidebar
        onSearchClick={handleSearchClick}
        pendingCount={pendingCount}
        notificationCount={unreadCount}
        isOpen={sidebarOpen}
        onClose={handleSidebarClose}
      />

      {/* Main content area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <div className="h-12 border-b border-white/[0.06] flex items-center justify-between px-5 bg-white/[0.01] shrink-0">
          {/* Left: Hamburger (mobile) + breadcrumbs */}
          <div className="flex items-center gap-3 min-w-0">
            {/* Hamburger for mobile */}
            <button
              onClick={() => setSidebarOpen(true)}
              className="md:hidden flex items-center justify-center w-8 h-8 rounded-lg text-white/50 hover:text-white/80 hover:bg-white/[0.06] transition-colors shrink-0"
              aria-label="Open sidebar"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
              </svg>
            </button>

            {/* Breadcrumbs */}
            <div className="flex items-center gap-1.5 text-sm min-w-0">
              <span className="text-white/40 truncate">{sectionLabel}</span>
              <svg className="w-3 h-3 text-white/20 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>
              <span className="text-white/70 font-medium truncate">{pageLabel}</span>
            </div>
          </div>

          {/* Right: Cmd+K hint */}
          <div className="hidden sm:flex items-center shrink-0">
            <button
              onClick={() => setPaletteOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/[0.08] text-white/30 hover:text-white/50 hover:bg-white/[0.06] transition-colors text-xs"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
              </svg>
              <span className="font-mono text-[10px]">
                {navigator.platform?.includes('Mac') ? '\u2318K' : 'Ctrl+K'}
              </span>
            </button>
          </div>
        </div>

        {/* Stats Strip */}
        <StatsStrip />

        {/* Page content */}
        <main className="flex-1 overflow-auto p-4 md:p-5">
          <div className="max-w-7xl mx-auto animate-fade-in">
            {showNoBotSelected ? (
              <div className="flex flex-col items-center justify-center min-h-[60vh]">
                <div className="w-20 h-20 mb-6 bg-[var(--color-surface-tertiary)] rounded-full flex items-center justify-center">
                  <svg className="w-10 h-10 text-[var(--color-text-tertiary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                  </svg>
                </div>
                <h2 className="text-xl font-semibold text-[var(--color-text-primary)] mb-2">
                  {isSuperAdmin ? 'No Bots Registered' : 'No Bots Available'}
                </h2>
                <p className="text-[var(--color-text-secondary)] mb-6 text-center max-w-md">
                  {isSuperAdmin
                    ? "Add your first bot to start managing your lobbies. You'll need the bot's API URL and Dashboard API key."
                    : 'You have not been assigned access to any bots yet. Contact a super-admin to get access.'}
                </p>
                {isSuperAdmin && (
                  <a
                    href="/bots"
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-500 hover:bg-blue-600 text-white rounded-xl font-medium transition-colors"
                  >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                    </svg>
                    Add Your First Bot
                  </a>
                )}
              </div>
            ) : (
              <div key={location.pathname} className="page-enter">
                <Outlet />
              </div>
            )}
          </div>
        </main>

        {/* System Status Bar */}
        <SystemStatusBar />
      </div>

      {/* Command Palette overlay */}
      <CommandPalette isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} />

      {/* API Error Toasts */}
      {errorToasts.length > 0 && (
        <div className="fixed bottom-8 right-4 z-50 flex flex-col gap-2 max-w-sm">
          {errorToasts.map(toast => (
            <div
              key={toast.id}
              className="bg-red-600 text-white px-4 py-3 rounded-lg shadow-lg flex items-center gap-3 animate-slide-up"
            >
              <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L3.732 16.5c-.77.833.192 2.5 1.732 2.5z" />
              </svg>
              <p className="text-sm">{toast.message}</p>
              <button
                onClick={() => setErrorToasts(prev => prev.filter(t => t.id !== toast.id))}
                className="ml-auto text-white/70 hover:text-white"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
