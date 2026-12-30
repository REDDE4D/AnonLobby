// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { searchAllUsers } from '../api/userApi';
import { useBot } from '../context/BotContext';
import type { GlobalSearchResult } from '../api/userApi';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
}

interface PageResult {
  type: 'page';
  id: string;
  name: string;
  section: string;
  route: string;
  icon: React.ReactNode;
  keywords?: string[];
}

interface UserResult {
  type: 'user';
  id: number;
  alias: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string;
  reputation: number;
  isBanned: boolean;
  telegramId: number | string;
  isArchived?: boolean;
  archiveId?: number;
}

interface ActionResult {
  type: 'action';
  id: string;
  name: string;
  description: string;
  icon: React.ReactNode;
  action: () => void;
}

type SearchResult = PageResult | UserResult | ActionResult;

// ---------------------------------------------------------------------------
// Static page definitions
// ---------------------------------------------------------------------------

const PAGES: PageResult[] = [
  { type: 'page', id: 'dashboard', name: 'Dashboard', section: 'Overview', route: '/dashboard', keywords: ['home', 'overview', 'main'], icon: <HomeIcon /> },
  { type: 'page', id: 'users', name: 'Users', section: 'User Management', route: '/users', keywords: ['members', 'people', 'active'], icon: <UsersIcon /> },
  { type: 'page', id: 'moderation', name: 'Moderation', section: 'User Management', route: '/moderation', keywords: ['flags', 'approvals', 'actions', 'mod'], icon: <ShieldIcon /> },
  { type: 'page', id: 'cases', name: 'Cases', section: 'User Management', route: '/cases', keywords: ['moderation cases', 'evidence', 'incidents'], icon: <CasesIcon /> },
  { type: 'page', id: 'multiban', name: 'Multi-Ban', section: 'User Management', route: '/multiban', keywords: ['bulk ban', 'mass ban', 'ban multiple'], icon: <BanIcon /> },
  { type: 'page', id: 'stats', name: 'Statistics', section: 'Analytics', route: '/stats', keywords: ['analytics', 'charts', 'metrics', 'graphs'], icon: <ChartIcon /> },
  { type: 'page', id: 'network', name: 'Network', section: 'Analytics', route: '/network', keywords: ['cross-bot', 'multi-bot', 'network stats'], icon: <NetworkIcon /> },
  { type: 'page', id: 'network-users', name: 'Cross-Bot Users', section: 'Analytics', route: '/network/users', keywords: ['user search', 'global search', 'cross-bot users'], icon: <SearchIcon /> },
  { type: 'page', id: 'rules', name: 'Rules', section: 'Content', route: '/rules', keywords: ['lobby rules', 'guidelines'], icon: <BookIcon /> },
  { type: 'page', id: 'rejection-reasons', name: 'Rejection Reasons', section: 'Content', route: '/rejection-reasons', keywords: ['reject', 'deny', 'decline reasons'], icon: <ListIcon /> },
  { type: 'page', id: 'announcements', name: 'Announcements', section: 'Content', route: '/announcements', keywords: ['broadcast', 'message all', 'announce'], icon: <MegaphoneIcon /> },
  { type: 'page', id: 'bulk-announcements', name: 'Bulk Announcements', section: 'Content', route: '/bulk-announcements', keywords: ['broadcast all', 'mass announce', 'multi-bot announce'], icon: <BroadcastIcon /> },
  { type: 'page', id: 'blocked-media', name: 'Blocked Media', section: 'Content', route: '/blocked-media', keywords: ['banned media', 'blocked content', 'media filter'], icon: <BanIcon /> },
  { type: 'page', id: 'vouchers', name: 'Vouchers', section: 'Content', route: '/vouchers', keywords: ['codes', 'invite codes', 'voucher codes'], icon: <VoucherIcon /> },
  { type: 'page', id: 'purchases', name: 'Purchases', section: 'Content', route: '/purchases', keywords: ['payments', 'transactions', 'stars', 'refunds'], icon: <PurchasesIcon /> },
  { type: 'page', id: 'topics', name: 'Topics', section: 'Content', route: '/topics', keywords: ['forum topics', 'telegram topics', 'topic mapping'], icon: <TopicsIcon /> },
  { type: 'page', id: 'settings', name: 'Settings', section: 'Administration', route: '/settings', keywords: ['config', 'configuration', 'preferences', 'bot settings'], icon: <CogIcon /> },
  { type: 'page', id: 'roles', name: 'Roles', section: 'Administration', route: '/roles', keywords: ['permissions', 'role management', 'access control'], icon: <RolesIcon /> },
  { type: 'page', id: 'environment', name: 'Environment', section: 'Administration', route: '/environment', keywords: ['env', 'environment variables', 'env vars', '.env'], icon: <ServerIcon /> },
  { type: 'page', id: 'system', name: 'System', section: 'Administration', route: '/system', keywords: ['health', 'status', 'system info', 'diagnostics'], icon: <ServerIcon /> },
  { type: 'page', id: 'admin', name: 'Admin Actions', section: 'Administration', route: '/admin', keywords: ['admin panel', 'admin tools', 'maintenance'], icon: <BoltIcon /> },
  { type: 'page', id: 'archive-integrity', name: 'Archive Integrity', section: 'Administration', route: '/archive-integrity', keywords: ['archive conflicts', 'data integrity', 'cleanup'], icon: <IntegrityIcon /> },
  { type: 'page', id: 'audit-logs', name: 'Audit Logs', section: 'Administration', route: '/audit-logs', keywords: ['activity log', 'history', 'audit trail'], icon: <LogsIcon /> },
  { type: 'page', id: 'bots', name: 'Bots', section: 'Administration', route: '/bots', keywords: ['bot management', 'manage bots', 'bot list'], icon: <BotsIcon /> },
  { type: 'page', id: 'admin-management', name: 'Admin Management', section: 'Administration', route: '/admin-management', keywords: ['manage admins', 'admin users', 'super admin'], icon: <ShieldIcon /> },
  { type: 'page', id: 'notifications', name: 'Notifications', section: 'Account', route: '/notifications', keywords: ['alerts', 'notification history'], icon: <BellIcon /> },
  { type: 'page', id: 'mfa', name: 'MFA Setup', section: 'Account', route: '/security/mfa', keywords: ['two factor', '2fa', 'totp', 'security', 'authenticator'], icon: <LockIcon /> },
  { type: 'page', id: 'sessions', name: 'Sessions', section: 'Account', route: '/security/sessions', keywords: ['active sessions', 'devices', 'login history'], icon: <SessionsIcon /> },
  { type: 'page', id: 'account', name: 'Account Settings', section: 'Account', route: '/account', keywords: ['profile', 'my account', 'account preferences'], icon: <UserIcon /> },
];

// ---------------------------------------------------------------------------
// Rank helpers
// ---------------------------------------------------------------------------

function getRankEmoji(reputation: number): string {
  if (reputation >= 1000) return '\u{1F48E}'; // Diamond
  if (reputation >= 500) return '\u{1F3C6}';  // Platinum
  if (reputation >= 200) return '\u{1F947}';  // Gold
  if (reputation >= 50) return '\u{1F948}';   // Silver
  return '\u{1F949}';                          // Bronze
}

// ---------------------------------------------------------------------------
// Fuzzy matching
// ---------------------------------------------------------------------------

function scoreMatch(query: string, text: string): number {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t === q) return 100;
  if (t.startsWith(q)) return 90;
  if (t.includes(q)) return 70;
  // Fuzzy score based on contiguity
  let qi = 0;
  let gaps = 0;
  let lastMatch = -1;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      if (lastMatch >= 0 && ti - lastMatch > 1) gaps++;
      lastMatch = ti;
      qi++;
    }
  }
  if (qi < q.length) return 0;
  return Math.max(10, 50 - gaps * 10);
}

function matchPage(query: string, page: PageResult): number {
  let best = scoreMatch(query, page.name);
  best = Math.max(best, scoreMatch(query, page.section) * 0.8);
  if (page.keywords) {
    for (const kw of page.keywords) {
      best = Math.max(best, scoreMatch(query, kw) * 0.9);
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Icons (inline SVGs matching Sidebar style)
// ---------------------------------------------------------------------------

function HomeIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955a1.126 1.126 0 011.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
    </svg>
  );
}

function ChartIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
    </svg>
  );
}

function CogIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function ServerIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 14.25h13.5m-13.5 0a3 3 0 01-3-3m3 3a3 3 0 100 6h13.5a3 3 0 100-6m-16.5-3a3 3 0 013-3h13.5a3 3 0 013 3m-19.5 0a4.5 4.5 0 01.9-2.7L5.737 5.1a3.375 3.375 0 012.7-1.35h7.126c1.062 0 2.062.5 2.7 1.35l2.587 3.45a4.5 4.5 0 01.9 2.7m0 0a3 3 0 01-3 3m0 3h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008zm-3 6h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008z" />
    </svg>
  );
}

function BoltIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
    </svg>
  );
}

function BookIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
    </svg>
  );
}

function MegaphoneIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M10.34 15.84c-.688-.06-1.386-.09-2.09-.09H7.5a4.5 4.5 0 110-9h.75c.704 0 1.402-.03 2.09-.09m0 9.18c.253.962.584 1.892.985 2.783.247.55.06 1.21-.463 1.511l-.657.38c-.551.318-1.26.117-1.527-.461a20.845 20.845 0 01-1.44-4.282m3.102.069a18.03 18.03 0 01-.59-4.59c0-1.586.205-3.124.59-4.59m0 9.18a23.848 23.848 0 018.835 2.535M10.34 6.66a23.847 23.847 0 008.835-2.535m0 0A23.74 23.74 0 0018.795 3m.38 1.125a23.91 23.91 0 011.014 5.395m-1.014 8.855c-.118.38-.245.754-.38 1.125m.38-1.125a23.91 23.91 0 001.014-5.395m0-3.46c.495.413.811 1.035.811 1.73 0 .695-.316 1.317-.811 1.73m0-3.46a24.347 24.347 0 010 3.46" />
    </svg>
  );
}

function BroadcastIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.348 14.651a3.75 3.75 0 010-5.303m5.304 0a3.75 3.75 0 010 5.303m-7.425 2.122a6.75 6.75 0 010-9.546m9.546 0a6.75 6.75 0 010 9.546M5.106 18.894c-3.808-3.808-3.808-9.98 0-13.789m13.788 0c3.808 3.808 3.808 9.981 0 13.79M12 12h.008v.007H12V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
    </svg>
  );
}

function BanIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
    </svg>
  );
}

function VoucherIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 6v.75m0 3v.75m0 3v.75m0 3V18m-9-5.25h5.25M7.5 15h3M3.375 5.25c-.621 0-1.125.504-1.125 1.125v3.026a2.999 2.999 0 010 5.198v3.026c0 .621.504 1.125 1.125 1.125h17.25c.621 0 1.125-.504 1.125-1.125v-3.026a2.999 2.999 0 010-5.198V6.375c0-.621-.504-1.125-1.125-1.125H3.375z" />
    </svg>
  );
}

function PurchasesIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z" />
    </svg>
  );
}

function TopicsIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 01.865-.501 48.172 48.172 0 003.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z" />
    </svg>
  );
}

function RolesIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
    </svg>
  );
}

function NetworkIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12.75 3.03v.568c0 .334.148.65.405.864l1.068.89c.442.369.535 1.01.216 1.49l-.51.766a2.25 2.25 0 01-1.161.886l-.143.048a1.107 1.107 0 00-.57 1.664c.369.555.169 1.307-.427 1.592L9 13.125l.423 1.059a.956.956 0 01-1.652.928l-.679-.906a1.125 1.125 0 00-1.906.172L4.5 15.75l-.612.153M12.75 3.031a9 9 0 00-8.862 12.872M12.75 3.031a9 9 0 016.69 14.036m0 0l-.177-.529A2.25 2.25 0 0017.128 15H16.5l-.324-.324a1.453 1.453 0 00-2.328.377l-.036.073a1.586 1.586 0 01-.982.816l-.99.282c-.55.157-.894.702-.8 1.267l.073.438a2.25 2.25 0 01-1.228 2.39l-.403.2m3.756-7.469a9.002 9.002 0 01-3.756 7.469" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
    </svg>
  );
}

function CasesIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 14.15v4.25c0 1.094-.787 2.036-1.872 2.18-2.087.277-4.216.42-6.378.42s-4.291-.143-6.378-.42c-1.085-.144-1.872-1.086-1.872-2.18v-4.25m16.5 0a2.18 2.18 0 00.75-1.661V8.706c0-1.081-.768-2.015-1.837-2.175a48.114 48.114 0 00-3.413-.387m4.5 8.006c-.194.165-.42.295-.673.38A23.978 23.978 0 0112 15.75c-2.648 0-5.195-.429-7.577-1.22a2.016 2.016 0 01-.673-.38m0 0A2.18 2.18 0 013 12.489V8.706c0-1.081.768-2.015 1.837-2.175a48.111 48.111 0 013.413-.387m7.5 0V5.25A2.25 2.25 0 0013.5 3h-3a2.25 2.25 0 00-2.25 2.25v.894m7.5 0a48.667 48.667 0 00-7.5 0" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
    </svg>
  );
}

function SessionsIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25m18 0A2.25 2.25 0 0018.75 3H5.25A2.25 2.25 0 003 5.25m18 0V12a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 12V5.25" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
    </svg>
  );
}

function BotsIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
    </svg>
  );
}

function LogsIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
    </svg>
  );
}

function IntegrityIcon() {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12c0 1.268-.63 2.39-1.593 3.068a3.745 3.745 0 01-1.043 3.296 3.745 3.745 0 01-3.296 1.043A3.745 3.745 0 0112 21c-1.268 0-2.39-.63-3.068-1.593a3.746 3.746 0 01-3.296-1.043 3.745 3.745 0 01-1.043-3.296A3.745 3.745 0 013 12c0-1.268.63-2.39 1.593-3.068a3.745 3.745 0 011.043-3.296 3.746 3.746 0 013.296-1.043A3.746 3.746 0 0112 3c1.268 0 2.39.63 3.068 1.593a3.746 3.746 0 013.296 1.043 3.745 3.745 0 011.043 3.296A3.745 3.745 0 0121 12z" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const CommandPalette = React.memo(function CommandPalette({ isOpen, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { currentBot } = useBot();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [userResults, setUserResults] = useState<UserResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset state when opened
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setUserResults([]);
      setIsSearching(false);
      // Focus input after a frame so the DOM is ready
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  // Debounced user search
  useEffect(() => {
    if (!isOpen) return;

    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }

    if (query.length < 2 || !currentBot) {
      setUserResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const result: GlobalSearchResult = await searchAllUsers(query, 8);
        const users: UserResult[] = [];
        for (const u of result.active) {
          users.push({
            type: 'user',
            id: u.id,
            alias: u.alias,
            username: u.username,
            firstName: u.firstName,
            lastName: u.lastName,
            role: u.role,
            reputation: u.reputation,
            isBanned: u.isBanned,
            telegramId: u.telegramId,
          });
        }
        for (const a of result.archived) {
          users.push({
            type: 'user',
            id: a.archiveId,
            alias: a.alias ?? 'Unknown',
            username: a.username,
            firstName: a.firstName,
            lastName: a.lastName,
            role: a.role,
            reputation: a.reputation,
            isBanned: a.isBanned,
            telegramId: a.telegramId,
            isArchived: true,
            archiveId: a.archiveId,
          });
        }
        setUserResults(users);
      } catch {
        setUserResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 250);

    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, [query, isOpen, currentBot]);

  // Build filtered results
  const results = useMemo<SearchResult[]>(() => {
    if (!query.trim()) {
      // Show popular pages when empty
      return PAGES.slice(0, 8);
    }

    const scored: { result: SearchResult; score: number }[] = [];

    // Pages
    for (const page of PAGES) {
      const score = matchPage(query, page);
      if (score > 0) {
        scored.push({ result: page, score });
      }
    }

    // Users
    for (const user of userResults) {
      // Users from API already match, give them a base score
      scored.push({ result: user, score: 65 });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.result);
  }, [query, userResults]);

  // Reset selection when results change
  useEffect(() => {
    setSelectedIndex(0);
  }, [results.length, query]);

  // Group results for rendering
  const grouped = useMemo(() => {
    const groups: { label: string; items: SearchResult[] }[] = [];
    const pages = results.filter((r): r is PageResult => r.type === 'page');
    const users = results.filter((r): r is UserResult => r.type === 'user');
    const actions = results.filter((r): r is ActionResult => r.type === 'action');

    if (pages.length > 0) groups.push({ label: 'Pages', items: pages });
    if (users.length > 0) groups.push({ label: 'Users', items: users });
    if (actions.length > 0) groups.push({ label: 'Actions', items: actions });
    return groups;
  }, [results]);

  // Navigate to selected result
  const openResult = useCallback(
    (result: SearchResult) => {
      if (result.type === 'page') {
        navigate(result.route);
      } else if (result.type === 'user') {
        if (result.isArchived && result.archiveId) {
          navigate(`/users/archived/${result.archiveId}`);
        } else {
          navigate(`/users/${result.id}`);
        }
      } else if (result.type === 'action') {
        result.action();
      }
      onClose();
    },
    [navigate, onClose],
  );

  // Keyboard handling
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % Math.max(results.length, 1));
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + results.length) % Math.max(results.length, 1));
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        if (results[selectedIndex]) {
          openResult(results[selectedIndex]);
        }
        return;
      }
    },
    [results, selectedIndex, onClose, openResult],
  );

  // Scroll selected item into view
  useEffect(() => {
    if (!listRef.current) return;
    const selected = listRef.current.querySelector('[data-selected="true"]');
    if (selected) {
      selected.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  // Close on click outside
  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );

  if (!isOpen) return null;

  // Build a flat index mapping for selected highlighting
  let flatIndex = 0;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[15vh]"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)', backdropFilter: 'blur(4px)' }}
      onClick={handleBackdropClick}
    >
      <div
        className="w-full max-w-xl rounded-xl shadow-2xl overflow-hidden palette-enter"
        style={{
          background: 'var(--color-card, #1e1e2e)',
          border: '1px solid var(--color-border, #313244)',
        }}
        onKeyDown={handleKeyDown}
      >
        {/* Search input */}
        <div
          className="flex items-center gap-3 px-4 py-3"
          style={{ borderBottom: '1px solid var(--color-border, #313244)' }}
        >
          <svg
            className="w-5 h-5 flex-shrink-0"
            fill="none"
            viewBox="0 0 24 24"
            stroke="var(--color-accent, #cba6f7)"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="flex-1 bg-transparent text-sm outline-none placeholder-opacity-50"
            style={{ color: 'var(--color-text, #cdd6f4)' }}
            placeholder="Search pages, users, actions..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd
            className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono"
            style={{
              background: 'var(--color-surface, #313244)',
              color: 'var(--color-text-secondary, #a6adc8)',
              border: '1px solid var(--color-border, #45475a)',
            }}
          >
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div
          ref={listRef}
          className="max-h-[50vh] overflow-y-auto py-2"
          style={{ scrollbarWidth: 'thin' }}
        >
          {isSearching && results.length === 0 && (
            <div className="px-4 py-6 text-center text-sm" style={{ color: 'var(--color-text-secondary, #a6adc8)' }}>
              Searching...
            </div>
          )}

          {!isSearching && query.length >= 2 && results.length === 0 && (
            <div className="px-4 py-6 text-center text-sm" style={{ color: 'var(--color-text-secondary, #a6adc8)' }}>
              No results found for &ldquo;{query}&rdquo;
            </div>
          )}

          {grouped.map((group) => {
            const header = (
              <div
                key={`header-${group.label}`}
                className="px-4 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wider"
                style={{ color: 'var(--color-text-secondary, #a6adc8)' }}
              >
                {group.label}
              </div>
            );

            const items = group.items.map((result) => {
              const idx = flatIndex++;
              const isSelected = idx === selectedIndex;

              if (result.type === 'page') {
                return (
                  <button
                    key={`page-${result.id}`}
                    data-selected={isSelected}
                    className="w-full flex items-center gap-3 px-4 py-2 text-left text-sm transition-colors cursor-pointer"
                    style={{
                      color: 'var(--color-text, #cdd6f4)',
                      background: isSelected ? 'var(--color-surface, #313244)' : 'transparent',
                      borderLeft: isSelected ? '2px solid var(--color-accent, #cba6f7)' : '2px solid transparent',
                    }}
                    onClick={() => openResult(result)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                  >
                    <span style={{ color: 'var(--color-text-secondary, #a6adc8)' }}>{result.icon}</span>
                    <span className="flex-1 truncate">{result.name}</span>
                    <span className="text-xs" style={{ color: 'var(--color-text-secondary, #a6adc8)' }}>
                      {result.section}
                    </span>
                  </button>
                );
              }

              if (result.type === 'user') {
                const displayName = result.alias || result.firstName || 'Unknown';
                const rankEmoji = getRankEmoji(result.reputation);
                return (
                  <button
                    key={`user-${result.isArchived ? 'a' : ''}${result.id}`}
                    data-selected={isSelected}
                    className="w-full flex items-center gap-3 px-4 py-2 text-left text-sm transition-colors cursor-pointer"
                    style={{
                      color: 'var(--color-text, #cdd6f4)',
                      background: isSelected ? 'var(--color-surface, #313244)' : 'transparent',
                      borderLeft: isSelected ? '2px solid var(--color-accent, #cba6f7)' : '2px solid transparent',
                    }}
                    onClick={() => openResult(result)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                  >
                    {/* Avatar placeholder */}
                    <span
                      className="flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold"
                      style={{
                        background: 'var(--color-surface, #313244)',
                        color: 'var(--color-accent, #cba6f7)',
                      }}
                    >
                      {displayName.charAt(0).toUpperCase()}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="text-sm">{rankEmoji}</span>
                        <span className="font-medium truncate">{displayName}</span>
                        {result.username && (
                          <span className="text-xs" style={{ color: 'var(--color-text-secondary, #a6adc8)' }}>
                            @{result.username}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--color-text-secondary, #a6adc8)' }}>
                        <span>{result.role}</span>
                        <span>ID: {result.telegramId}</span>
                        {result.isBanned && (
                          <span className="text-red-400">Banned</span>
                        )}
                        {result.isArchived && (
                          <span className="text-yellow-400">Archived</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              }

              if (result.type === 'action') {
                return (
                  <button
                    key={`action-${result.id}`}
                    data-selected={isSelected}
                    className="w-full flex items-center gap-3 px-4 py-2 text-left text-sm transition-colors cursor-pointer"
                    style={{
                      color: 'var(--color-text, #cdd6f4)',
                      background: isSelected ? 'var(--color-surface, #313244)' : 'transparent',
                      borderLeft: isSelected ? '2px solid var(--color-accent, #cba6f7)' : '2px solid transparent',
                    }}
                    onClick={() => openResult(result)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                  >
                    <span style={{ color: 'var(--color-text-secondary, #a6adc8)' }}>{result.icon}</span>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate">{result.name}</div>
                      <div className="text-[11px]" style={{ color: 'var(--color-text-secondary, #a6adc8)' }}>
                        {result.description}
                      </div>
                    </div>
                  </button>
                );
              }

              return null;
            });

            return [header, ...items];
          })}
        </div>

        {/* Footer with keyboard hints */}
        <div
          className="flex items-center justify-between px-4 py-2 text-[11px]"
          style={{
            borderTop: '1px solid var(--color-border, #313244)',
            color: 'var(--color-text-secondary, #a6adc8)',
          }}
        >
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <kbd
                className="inline-flex items-center px-1 py-0.5 rounded font-mono text-[10px]"
                style={{
                  background: 'var(--color-surface, #313244)',
                  border: '1px solid var(--color-border, #45475a)',
                }}
              >
                &uarr;&darr;
              </kbd>
              navigate
            </span>
            <span className="flex items-center gap-1">
              <kbd
                className="inline-flex items-center px-1 py-0.5 rounded font-mono text-[10px]"
                style={{
                  background: 'var(--color-surface, #313244)',
                  border: '1px solid var(--color-border, #45475a)',
                }}
              >
                &crarr;
              </kbd>
              open
            </span>
            <span className="flex items-center gap-1">
              <kbd
                className="inline-flex items-center px-1 py-0.5 rounded font-mono text-[10px]"
                style={{
                  background: 'var(--color-surface, #313244)',
                  border: '1px solid var(--color-border, #45475a)',
                }}
              >
                esc
              </kbd>
              close
            </span>
          </div>
          {isSearching && (
            <span className="animate-pulse">Searching users...</span>
          )}
        </div>
      </div>
    </div>
  );
});

export default CommandPalette;
