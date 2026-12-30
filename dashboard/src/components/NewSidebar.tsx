// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface NavItem {
  to: string;
  label: string;
  adminOnly?: boolean;
  superAdminOnly?: boolean;
  permission?: string;
  featureFlag?: 'topics' | 'multiBot';
}

interface Section {
  id: string;
  label: string;
  items: NavItem[];
}

interface NewSidebarProps {
  onSearchClick: () => void;
  pendingCount: number;
  notificationCount: number;
  isOpen: boolean;
  onClose: () => void;
}

// ---------------------------------------------------------------------------
// Section definitions (merged from FlyoutPanel)
// ---------------------------------------------------------------------------

const SECTIONS: Section[] = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      { to: '/dashboard', label: 'Dashboard', permission: 'dashboard.view' },
    ],
  },
  {
    id: 'users',
    label: 'Users',
    items: [
      { to: '/users', label: 'All Users', permission: 'users.view' },
      { to: '/users?tab=inactive', label: 'Inactive', adminOnly: true, permission: 'users.view' },
      { to: '/users?tab=archived', label: 'Archived', adminOnly: true, permission: 'users.view' },
      { to: '/users?tab=blocked', label: 'Check Blocked', adminOnly: true, permission: 'users.view' },
      { to: '/multiban', label: 'Multi-Ban', adminOnly: true, permission: 'moderation.actions', featureFlag: 'multiBot' },
      { to: '/network/users', label: 'Cross-Bot Search', adminOnly: true, permission: 'users.view' },
    ],
  },
  {
    id: 'moderation',
    label: 'Moderation',
    items: [
      { to: '/moderation', label: 'Queue', permission: 'moderation.view' },
      { to: '/cases', label: 'Cases', permission: 'moderation.view' },
      { to: '/invitations', label: 'Invitations', permission: 'moderation.view' },
      { to: '/appeals', label: 'Appeals', permission: 'moderation.view' },
      { to: '/blocked-media', label: 'Blocked Media', adminOnly: true, permission: 'blocked_media.manage' },
      { to: '/crosspost-protection', label: 'Crosspost Protection', adminOnly: true, permission: 'crosspost.manage', featureFlag: 'multiBot' },
    ],
  },
  {
    id: 'analytics',
    label: 'Analytics',
    items: [
      { to: '/stats', label: 'Statistics', permission: 'stats.view' },
      { to: '/network', label: 'Network Stats', adminOnly: true, permission: 'stats.view' },
    ],
  },
  {
    id: 'content',
    label: 'Content',
    items: [
      { to: '/rules', label: 'Rules', permission: 'rules.manage' },
      { to: '/rejection-reasons', label: 'Rejection Reasons', permission: 'rejection_reasons.manage' },
      { to: '/announcements', label: 'Announcements', permission: 'announcements.manage' },
      { to: '/bulk-announcements', label: 'Bulk Announce', adminOnly: true, permission: 'announcements.manage', featureFlag: 'multiBot' },
      { to: '/vouchers', label: 'Vouchers', permission: 'vouchers.manage' },
      { to: '/purchases', label: 'Purchases', permission: 'vouchers.manage' },
      { to: '/topics', label: 'Topics', permission: 'topics.manage', featureFlag: 'topics' },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    items: [
      { to: '/settings', label: 'Settings', permission: 'settings.manage' },
      { to: '/roles', label: 'Roles', permission: 'roles.manage' },
      { to: '/environment', label: 'Environment', adminOnly: true, permission: 'environment.manage' },
      { to: '/system', label: 'System', permission: 'system.manage' },
      { to: '/admin', label: 'Admin Actions', adminOnly: true, permission: 'system.manage' },
      { to: '/archive-integrity', label: 'Archive Integrity', adminOnly: true, permission: 'system.manage' },
      { to: '/audit-logs', label: 'Audit Logs', adminOnly: true, permission: 'audit_logs.view' },
      { to: '/bots', label: 'Bots', superAdminOnly: true, permission: 'bots.manage' },
      { to: '/admin-management', label: 'Manage Admins', superAdminOnly: true, permission: 'bots.manage' },
      { to: '/federation', label: 'Federation', superAdminOnly: true, permission: 'federation.manage' },
      { to: '/telegram-accounts', label: 'Telegram Accounts', superAdminOnly: true, permission: 'bots.manage' },
      { to: '/bot-profiles', label: 'Bot Profiles', superAdminOnly: true, permission: 'bots.manage' },
      { to: '/security/sessions', label: 'Sessions' },
      { to: '/security/mfa', label: 'MFA Setup' },
      { to: '/account', label: 'Account Settings' },
      { to: '/notifications', label: 'Notifications' },
    ],
  },
];

// ---------------------------------------------------------------------------
// Route-to-section mapping (for auto-expanding the active section)
// ---------------------------------------------------------------------------

function deriveSection(pathname: string): string {
  if (pathname === '/dashboard' || pathname === '/') return 'overview';
  if (pathname.startsWith('/users') || pathname === '/multiban' || pathname === '/network/users') return 'users';
  if (pathname === '/moderation' || pathname === '/cases' || pathname === '/invitations' || pathname === '/appeals' || pathname === '/blocked-media' || pathname === '/crosspost-protection') return 'moderation';
  if (pathname === '/stats' || pathname === '/network') return 'analytics';
  if (
    pathname === '/rules' ||
    pathname === '/rejection-reasons' ||
    pathname === '/announcements' ||
    pathname === '/bulk-announcements' ||
    pathname === '/vouchers' ||
    pathname === '/purchases' ||
    pathname === '/topics'
  ) return 'content';
  return 'admin';
}

// ---------------------------------------------------------------------------
// Bot status colors
// ---------------------------------------------------------------------------

const botStatusColors: Record<string, string> = {
  connected: 'bg-green-500',
  disconnected: 'bg-gray-400',
  error: 'bg-red-500',
  unknown: 'bg-yellow-500',
};

const botStatusLabels: Record<string, string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  error: 'Error',
  unknown: 'Unknown',
};

// ---------------------------------------------------------------------------
// Chevron icon
// ---------------------------------------------------------------------------

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`w-3.5 h-3.5 transition-transform duration-200 ${open ? 'rotate-90' : ''}`}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// NewSidebar
// ---------------------------------------------------------------------------

function NewSidebarInner({
  onSearchClick,
  pendingCount,
  notificationCount,
  isOpen,
  onClose,
}: NewSidebarProps) {
  const { isSuperAdmin, hasPermission, user } = useAuth();
  const { bots, currentBot, setCurrentBot } = useBot();
  const navigate = useNavigate();
  const location = useLocation();

  // Sidebar should only list active bots; deactivated ones live in /bots management.
  // Recompute multi-bot off the visible list so a single active bot doesn't show a chevron.
  const visibleBots = bots.filter((bot) => !bot.deactivated);
  const isMultiBot = visibleBots.length > 1;

  // Collapsed sections state
  const activeSection = deriveSection(location.pathname);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    // Start with all sections expanded that contain the active route
    const initial: Record<string, boolean> = {};
    SECTIONS.forEach((s) => {
      initial[s.id] = s.id !== activeSection;
    });
    return initial;
  });

  // Auto-expand the section containing the active route
  useEffect(() => {
    const section = deriveSection(location.pathname);
    setCollapsed((prev) => {
      if (prev[section] === false) return prev;
      return { ...prev, [section]: false };
    });
  }, [location.pathname]);

  // Bot switcher dropdown
  const [botDropdownOpen, setBotDropdownOpen] = useState(false);
  const botDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (botDropdownRef.current && !botDropdownRef.current.contains(event.target as Node)) {
        setBotDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toggleSection = useCallback((id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  // Permission check (same logic as FlyoutPanel)
  const canSee = useCallback(
    (item: NavItem): boolean => {
      if (isSuperAdmin) {
        if (item.featureFlag === 'topics') {
          // Handled below via botFeatures; just check currentBot
        }
        return true;
      }
      if (item.superAdminOnly) return false;
      if (item.permission) {
        if (!currentBot?.id) return false;
        if (!hasPermission(currentBot.id, item.permission)) return false;
      }
      if (item.featureFlag === 'multiBot') return false;
      return true;
    },
    [isSuperAdmin, currentBot?.id, hasPermission],
  );

  // Section visibility: a section is visible if at least one item is visible
  const canSeeSection = useCallback(
    (section: Section): boolean => {
      return section.items.some(canSee);
    },
    [canSee],
  );

  const visibleSections = SECTIONS.filter(canSeeSection);

  const botName = currentBot?.lobbyName || currentBot?.name || 'Select Bot';
  const botInitials = (currentBot?.name || currentBot?.telegramBotUsername || 'B')
    .split(/[\s_-]/)
    .map((w: string) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const userInitials = user?.username ? user.username.slice(0, 2).toUpperCase() : 'U';

  // Close mobile sidebar on navigation
  useEffect(() => {
    onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  // Sidebar content (shared between desktop and mobile)
  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* ------------------------------------------------------------------ */}
      {/* Top: Bot identity + switcher                                       */}
      {/* ------------------------------------------------------------------ */}
      <div className="px-3 pt-4 pb-2 shrink-0">
        <div className="relative" ref={botDropdownRef}>
          <button
            onClick={() => {
              if (isMultiBot) {
                setBotDropdownOpen((prev) => !prev);
              } else {
                navigate('/bots');
              }
            }}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-white/[0.04] transition-colors"
          >
            {/* Avatar */}
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[11px] font-bold text-white shrink-0"
              style={{
                background: 'linear-gradient(135deg, var(--color-accent, #6366f1), var(--color-accent-hover, #818cf8))',
                boxShadow: '0 0 10px color-mix(in srgb, var(--color-accent, #6366f1) 35%, transparent)',
              }}
            >
              {botInitials}
            </div>

            {/* Name + status */}
            <div className="flex-1 text-left min-w-0">
              <p className="text-sm font-semibold text-white truncate leading-tight">{botName}</p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    currentBot ? botStatusColors[currentBot.status] || 'bg-gray-400' : 'bg-gray-400'
                  }`}
                />
                <span className="text-[10px] text-white/40 capitalize">
                  {currentBot ? botStatusLabels[currentBot.status] || 'Unknown' : 'No bot'}
                </span>
              </div>
            </div>

            {/* Chevron for multi-bot */}
            {isMultiBot && (
              <svg
                className={`w-3.5 h-3.5 text-white/30 shrink-0 transition-transform ${botDropdownOpen ? 'rotate-180' : ''}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
              </svg>
            )}
          </button>

          {/* Bot switcher dropdown */}
          {botDropdownOpen && isMultiBot && (
            <div className="absolute left-0 right-0 top-full mt-1 glass-panel-strong rounded-xl overflow-hidden z-50 shadow-[0_16px_48px_rgba(0,0,0,0.4)]">
              <div className="max-h-56 overflow-y-auto">
                {visibleBots.map((bot) => (
                  <button
                    key={bot.id}
                    onClick={() => {
                      setCurrentBot(bot.id);
                      setBotDropdownOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 hover:bg-white/[0.05] transition-colors text-left ${
                      bot.id === currentBot?.id ? 'bg-indigo-500/10' : ''
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full shrink-0 ${botStatusColors[bot.status] || 'bg-gray-400'}`} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-white truncate">{bot.lobbyName || bot.name}</p>
                      <div className="flex items-center gap-2 text-[10px] text-slate-500">
                        {bot.telegramBotUsername && <span className="truncate">@{bot.telegramBotUsername}</span>}
                        <span className="capitalize">{botStatusLabels[bot.status] || 'Unknown'}</span>
                      </div>
                    </div>
                    {bot.id === currentBot?.id && (
                      <svg className="w-4 h-4 text-indigo-400 shrink-0" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                      </svg>
                    )}
                  </button>
                ))}
              </div>
              <div className="border-t border-white/[0.06]">
                <button
                  onClick={() => {
                    setBotDropdownOpen(false);
                    navigate('/bots');
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs text-indigo-400 hover:bg-white/[0.05] transition-colors"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                  </svg>
                  Manage Bots
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Divider */}
      <div className="mx-3 h-px bg-white/[0.06] shrink-0" />

      {/* ------------------------------------------------------------------ */}
      {/* Navigation sections (scrollable)                                   */}
      {/* ------------------------------------------------------------------ */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1 sidebar-scroll">
        {visibleSections.map((section) => {
          const isCollapsed = collapsed[section.id] ?? false;
          const visibleItems = section.items.filter(canSee);
          if (visibleItems.length === 0) return null;

          const isMod = section.id === 'moderation';

          return (
            <div key={section.id}>
              {/* Section header */}
              <button
                onClick={() => toggleSection(section.id)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-white/[0.03] transition-colors group"
              >
                <span className="text-white/25 group-hover:text-white/40 transition-colors">
                  <ChevronIcon open={!isCollapsed} />
                </span>
                <span
                  className="text-[10px] uppercase tracking-widest font-semibold flex-1 text-left"
                  style={{ color: 'var(--color-accent, #8b5cf6)', opacity: 0.7 }}
                >
                  {section.label}
                </span>

                {/* Badge for moderation pending count */}
                {isMod && pendingCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-500/90 text-white text-[10px] font-bold flex items-center justify-center">
                    {pendingCount > 99 ? '99+' : pendingCount}
                  </span>
                )}
              </button>

              {/* Items (collapsible) */}
              {!isCollapsed && (
                <div className="mt-0.5 mb-1 ml-1 flex flex-col gap-px">
                  {visibleItems.map((item) => {
                    // For items with query params (e.g., /users?tab=inactive),
                    // NavLink's isActive won't match, so we check manually
                    const hasQuery = item.to.includes('?');
                    const isTabActive = hasQuery
                      ? location.pathname + location.search === item.to
                      : false;

                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.to === '/dashboard' || hasQuery}
                        className={({ isActive }) => {
                          const active = hasQuery ? isTabActive : isActive;
                          return [
                            'flex items-center gap-2 pl-7 pr-2.5 py-[7px] rounded-lg text-[13px] transition-colors duration-150',
                            active
                              ? 'bg-violet-500/15 text-white font-medium'
                              : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-white/[0.04]',
                          ].join(' ');
                        }}
                      >
                        {item.label}
                      </NavLink>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* ------------------------------------------------------------------ */}
      {/* Bottom: Search, notifications, user                                */}
      {/* ------------------------------------------------------------------ */}
      <div className="shrink-0 border-t border-white/[0.06] px-2.5 py-2.5 space-y-0.5">
        {/* Search */}
        <button
          onClick={onSearchClick}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-white/40 hover:text-white/70 hover:bg-white/[0.04] transition-colors text-sm"
        >
          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
          </svg>
          <span className="flex-1 text-left">Search</span>
          <span className="text-[10px] font-mono text-white/20">
            {navigator.platform?.includes('Mac') ? '\u2318K' : 'Ctrl+K'}
          </span>
        </button>

        {/* Notifications */}
        <button
          onClick={() => navigate('/notifications')}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-white/40 hover:text-white/70 hover:bg-white/[0.04] transition-colors text-sm relative"
        >
          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
          </svg>
          <span className="flex-1 text-left">Notifications</span>
          {notificationCount > 0 && (
            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-500/90 text-white text-[10px] font-bold flex items-center justify-center">
              {notificationCount > 99 ? '99+' : notificationCount}
            </span>
          )}
        </button>

        {/* Divider */}
        <div className="h-px bg-white/[0.04] my-1" />

        {/* User */}
        <button
          onClick={() => navigate('/account-settings')}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-white/[0.04] transition-colors"
        >
          <span className="w-7 h-7 rounded-lg bg-white/[0.08] flex items-center justify-center text-xs font-semibold text-white/70 shrink-0">
            {userInitials}
          </span>
          <span className="text-sm text-white/60 truncate">{user?.username ?? 'Account'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar: always visible */}
      <aside
        className="hidden md:flex flex-col w-[240px] h-full shrink-0 bg-white/[0.02] border-r border-white/[0.06] select-none"
      >
        {sidebarContent}
      </aside>

      {/* Mobile: backdrop + slide-in sidebar */}
      {isOpen && (
        <>
          <div
            className="fixed inset-0 bg-black/60 z-40 md:hidden"
            onClick={onClose}
          />
          <aside
            className="fixed inset-y-0 left-0 z-50 w-[260px] flex flex-col bg-[var(--color-surface-primary,#0f0f17)] border-r border-white/[0.06] select-none md:hidden sidebar-slide-in"
          >
            {sidebarContent}
          </aside>
        </>
      )}
    </>
  );
}

const NewSidebar = React.memo(NewSidebarInner);
export default NewSidebar;
