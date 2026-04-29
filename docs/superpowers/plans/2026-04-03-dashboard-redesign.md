# Dashboard Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the dashboard with a glass-atmospheric aesthetic, icon rail navigation, command palette, dense power-user layout, and system status bar — while retaining 100% of existing functionality.

**Architecture:** Incremental shell-first approach across 5 phases. Phase 1 replaces the sidebar with icon rail + flyout + top bar + stats strip + status bar + command palette. Phase 2 redesigns all UI primitives. Phase 3 redesigns core pages (Dashboard, Users, Moderation, UserDetail). Phase 4 updates remaining pages. Phase 5 adds polish and animations.

**Tech Stack:** React 18, TypeScript, Tailwind CSS 4, Recharts, @tanstack/react-query, @tanstack/react-virtual, socket.io-client. No new UI libraries.

**Spec:** `docs/superpowers/specs/2026-04-03-dashboard-redesign-design.md`

---

## Phase 1: Shell

### Task 1: Update CSS Variables and Glass Utilities

**Files:**
- Modify: `dashboard/src/index.css`

This task updates the CSS foundation — new dark-mode glass tokens, glow utilities, and background gradients that all subsequent components build on.

- [ ] **Step 1: Update dark mode surface colors**

Replace the existing dark mode color variables in `index.css` (inside the `.dark` or `@media (prefers-color-scheme: dark)` block) with deeper, more atmospheric values:

```css
/* Dark mode surfaces — deep navy atmospheric */
--color-surface-primary: #0e0d24;
--color-surface-secondary: #08071a;
--color-surface-tertiary: #1a1935;
--color-surface-elevated: #14132e;

/* Glass surfaces */
--color-glass-bg: rgba(255, 255, 255, 0.03);
--color-glass-bg-hover: rgba(255, 255, 255, 0.05);
--color-glass-border: rgba(255, 255, 255, 0.06);
--color-glass-border-strong: rgba(255, 255, 255, 0.1);
```

- [ ] **Step 2: Add glass utility classes**

Add these utility classes after the existing custom utilities section in `index.css`:

```css
/* Glass panels */
.glass-panel {
  background: var(--color-glass-bg);
  border: 1px solid var(--color-glass-border);
  backdrop-filter: blur(12px);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.15),
              0 0 0 1px rgba(255, 255, 255, 0.02) inset;
}

.glass-panel-strong {
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--color-glass-border-strong);
  backdrop-filter: blur(20px);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2),
              0 0 0 1px rgba(255, 255, 255, 0.04) inset;
}

/* Glow effects */
.glow-accent {
  box-shadow: 0 0 12px rgba(99, 102, 241, 0.2);
}

.glow-success {
  box-shadow: 0 0 8px rgba(74, 222, 128, 0.5);
}

.glow-danger {
  box-shadow: 0 0 8px rgba(239, 68, 68, 0.5);
}

.glow-warning {
  box-shadow: 0 0 8px rgba(249, 115, 22, 0.4);
}

/* Status dot with glow */
.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.status-dot-online {
  background: #4ade80;
  box-shadow: 0 0 6px rgba(74, 222, 128, 0.5);
}

.status-dot-offline {
  background: #ef4444;
  box-shadow: 0 0 6px rgba(239, 68, 68, 0.5);
}

/* Atmospheric background */
.bg-atmospheric {
  background:
    radial-gradient(ellipse at 20% 0%, rgba(99, 102, 241, 0.08) 0%, transparent 50%),
    radial-gradient(ellipse at 80% 100%, rgba(139, 92, 246, 0.06) 0%, transparent 50%),
    var(--color-surface-secondary);
}
```

- [ ] **Step 3: Verify build**

Run: `cd dashboard && npm run build`
Expected: Build succeeds with no errors.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/index.css
git commit -m "feat(dashboard): update CSS tokens for glass-atmospheric design system"
```

---

### Task 2: Create Icon Rail Component

**Files:**
- Create: `dashboard/src/components/IconRail.tsx`

The icon rail is the 60px-wide always-visible navigation column on the left edge. It shows the bot avatar, 6 section icons, and bottom utility icons (search, notifications, account).

- [ ] **Step 1: Create IconRail component**

```tsx
import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';

interface NavSection {
  id: string;
  icon: React.ReactNode;
  label: string;
  basePath: string;
  requiredPermission?: string;
  adminOnly?: boolean;
}

const sections: NavSection[] = [
  { id: 'overview', icon: '🏠', label: 'Overview', basePath: '/dashboard' },
  { id: 'users', icon: '👥', label: 'Users', basePath: '/users' },
  { id: 'moderation', icon: '🛡', label: 'Moderation', basePath: '/moderation' },
  { id: 'analytics', icon: '📈', label: 'Analytics', basePath: '/stats' },
  { id: 'content', icon: '📄', label: 'Content', basePath: '/rules', adminOnly: true },
  { id: 'admin', icon: '⚙', label: 'Admin', basePath: '/settings', adminOnly: true },
];

interface IconRailProps {
  activeSection: string;
  onSectionClick: (sectionId: string) => void;
  onSearchClick: () => void;
  pendingCount: number;
  notificationCount: number;
}

function IconRail({ activeSection, onSectionClick, onSearchClick, pendingCount, notificationCount }: IconRailProps) {
  const { isSuperAdmin, hasPermission } = useAuth();
  const { currentBot } = useBot();
  const navigate = useNavigate();

  const visibleSections = sections.filter(s => {
    if (s.adminOnly && !isSuperAdmin && currentBot && !hasPermission(currentBot.id, 'manage_settings')) return false;
    return true;
  });

  const getSectionColor = (id: string, isActive: boolean) => {
    if (!isActive) return '';
    const colors: Record<string, string> = {
      overview: 'bg-indigo-500/15 border border-indigo-500/30',
      users: 'bg-violet-500/15 border border-violet-500/30',
      moderation: 'bg-rose-500/15 border border-rose-500/30',
      analytics: 'bg-cyan-500/15 border border-cyan-500/30',
      content: 'bg-amber-500/15 border border-amber-500/30',
      admin: 'bg-red-500/15 border border-red-500/30',
    };
    return colors[id] || '';
  };

  return (
    <div className="w-[60px] flex-shrink-0 flex flex-col items-center py-3 gap-1 border-r border-white/[0.06] bg-white/[0.02]">
      {/* Bot avatar */}
      <button
        onClick={() => navigate('/dashboard')}
        className="w-9 h-9 rounded-[10px] bg-gradient-to-br from-indigo-500 to-violet-500 flex items-center justify-center text-white text-sm font-bold mb-3 shadow-[0_0_20px_rgba(99,102,241,0.4)] hover:scale-105 transition-transform"
        title={currentBot?.name || 'Dashboard'}
      >
        {(currentBot?.name || 'A').charAt(0).toUpperCase()}
      </button>

      {/* Section icons */}
      {visibleSections.map(section => {
        const isActive = activeSection === section.id;
        return (
          <button
            key={section.id}
            onClick={() => onSectionClick(section.id)}
            className={`w-10 h-10 rounded-[10px] flex items-center justify-center text-base transition-all relative ${
              isActive
                ? `${getSectionColor(section.id, true)} glow-accent`
                : 'hover:bg-white/[0.05]'
            }`}
            title={section.label}
          >
            <span>{section.icon}</span>
            {section.id === 'moderation' && pendingCount > 0 && (
              <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-red-500 glow-danger border-2 border-[var(--color-surface-primary)]" />
            )}
          </button>
        );
      })}

      {/* Spacer */}
      <div className="flex-1" />

      {/* Search */}
      <button
        onClick={onSearchClick}
        className="w-10 h-10 rounded-[10px] flex items-center justify-center text-base hover:bg-white/[0.05] transition-colors"
        title="Search (⌘K)"
      >
        🔍
      </button>

      {/* Notifications */}
      <button
        onClick={() => navigate('/notifications')}
        className="w-10 h-10 rounded-[10px] flex items-center justify-center text-sm relative hover:bg-white/[0.05] transition-colors"
        title="Notifications"
      >
        🔔
        {notificationCount > 0 && (
          <span className="absolute top-1 right-0.5 min-w-[16px] h-4 rounded-full bg-red-500 glow-danger border-2 border-[var(--color-surface-primary)] flex items-center justify-center text-[8px] text-white font-bold px-1">
            {notificationCount > 99 ? '99+' : notificationCount}
          </span>
        )}
      </button>

      {/* Account */}
      <button
        onClick={() => navigate('/account')}
        className="w-8 h-8 rounded-lg bg-white/[0.08] flex items-center justify-center text-xs mt-1 hover:bg-white/[0.12] transition-colors"
        title="Account"
      >
        👤
      </button>
    </div>
  );
}

export default React.memo(IconRail);
```

- [ ] **Step 2: Verify build**

Run: `cd dashboard && npm run build`
Expected: Build succeeds.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/IconRail.tsx
git commit -m "feat(dashboard): add IconRail navigation component"
```

---

### Task 3: Create Flyout Panel Component

**Files:**
- Create: `dashboard/src/components/FlyoutPanel.tsx`

The flyout panel slides out from the icon rail when a section is clicked, showing sub-navigation items for that section. It reuses the navigation structure from the existing Sidebar.

- [ ] **Step 1: Create FlyoutPanel component**

```tsx
import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';

interface FlyoutItem {
  to: string;
  label: string;
  icon: string;
  permission?: string;
  adminOnly?: boolean;
  superAdminOnly?: boolean;
}

interface FlyoutSection {
  label: string;
  items: FlyoutItem[];
}

const sectionConfig: Record<string, FlyoutSection[]> = {
  overview: [
    { label: 'Overview', items: [
      { to: '/dashboard', label: 'Dashboard', icon: '📊' },
    ]},
  ],
  users: [
    { label: 'Users', items: [
      { to: '/users', label: 'All Users', icon: '👥' },
      { to: '/users?tab=inactive', label: 'Inactive', icon: '💤', adminOnly: true },
      { to: '/users?tab=archived', label: 'Archived', icon: '🗃', adminOnly: true },
      { to: '/users?tab=blocked', label: 'Check Blocked', icon: '⛔', adminOnly: true },
    ]},
    { label: 'Quick Actions', items: [
      { to: '/multiban', label: 'Multi-Ban', icon: '🚫', adminOnly: true },
      { to: '/network/users', label: 'Cross-Bot Search', icon: '🔍', adminOnly: true },
    ]},
  ],
  moderation: [
    { label: 'Moderation', items: [
      { to: '/moderation', label: 'Queue', icon: '📋' },
      { to: '/cases', label: 'Cases', icon: '📁' },
      { to: '/blocked-media', label: 'Blocked Media', icon: '🖼', adminOnly: true },
    ]},
  ],
  analytics: [
    { label: 'Analytics', items: [
      { to: '/stats', label: 'Statistics', icon: '📈' },
      { to: '/network', label: 'Network Stats', icon: '🌐', adminOnly: true },
    ]},
  ],
  content: [
    { label: 'Content', items: [
      { to: '/rules', label: 'Rules', icon: '📜' },
      { to: '/rejection-reasons', label: 'Rejection Reasons', icon: '✋' },
      { to: '/announcements', label: 'Announcements', icon: '📢' },
      { to: '/bulk-announcements', label: 'Bulk Announce', icon: '📡', adminOnly: true },
      { to: '/vouchers', label: 'Vouchers', icon: '🎟' },
      { to: '/purchases', label: 'Purchases', icon: '💳' },
      { to: '/topics', label: 'Topics', icon: '💬' },
    ]},
  ],
  admin: [
    { label: 'Configuration', items: [
      { to: '/settings', label: 'Settings', icon: '⚙' },
      { to: '/roles', label: 'Roles', icon: '🏷' },
      { to: '/environment', label: 'Environment', icon: '🔧', adminOnly: true },
    ]},
    { label: 'System', items: [
      { to: '/system', label: 'System Health', icon: '💻' },
      { to: '/admin', label: 'Admin Actions', icon: '🔨', adminOnly: true },
      { to: '/archive-integrity', label: 'Archive Integrity', icon: '🔍', adminOnly: true },
      { to: '/audit-logs', label: 'Audit Logs', icon: '📝', adminOnly: true },
    ]},
    { label: 'Super Admin', items: [
      { to: '/bots', label: 'Bots', icon: '🤖', superAdminOnly: true },
      { to: '/admin-management', label: 'Manage Admins', icon: '👑', superAdminOnly: true },
    ]},
    { label: 'Account', items: [
      { to: '/security/sessions', label: 'Sessions', icon: '🔐' },
      { to: '/security/mfa', label: 'MFA Setup', icon: '🛡' },
      { to: '/account', label: 'Account Settings', icon: '👤' },
      { to: '/notifications', label: 'Notifications', icon: '🔔' },
    ]},
  ],
};

interface FlyoutPanelProps {
  sectionId: string | null;
  onNavigate: () => void;
}

function FlyoutPanel({ sectionId, onNavigate }: FlyoutPanelProps) {
  const { isSuperAdmin, hasPermission } = useAuth();
  const { currentBot } = useBot();

  if (!sectionId) return null;

  const groups = sectionConfig[sectionId] || [];

  const isItemVisible = (item: FlyoutItem) => {
    if (item.superAdminOnly && !isSuperAdmin) return false;
    if (item.adminOnly && !isSuperAdmin && currentBot && !hasPermission(currentBot.id, 'manage_settings')) return false;
    return true;
  };

  return (
    <div className="w-[200px] flex-shrink-0 border-r border-white/[0.06] bg-white/[0.03] backdrop-blur-[20px] p-4 overflow-y-auto">
      {groups.map((group, gi) => {
        const visibleItems = group.items.filter(isItemVisible);
        if (visibleItems.length === 0) return null;

        return (
          <div key={gi} className={gi > 0 ? 'mt-4' : ''}>
            <div className="text-[10px] uppercase tracking-[0.1em] text-indigo-300/80 font-semibold mb-2 px-2">
              {group.label}
            </div>
            <div className="flex flex-col gap-0.5">
              {visibleItems.map(item => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    `flex items-center gap-2 px-2.5 py-[7px] rounded-lg text-xs transition-colors ${
                      isActive
                        ? 'bg-violet-500/15 text-white font-medium'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                    }`
                  }
                >
                  <span className="text-[13px]">{item.icon}</span>
                  {item.label}
                </NavLink>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default React.memo(FlyoutPanel);
```

- [ ] **Step 2: Verify build**

Run: `cd dashboard && npm run build`
Expected: Build succeeds.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/FlyoutPanel.tsx
git commit -m "feat(dashboard): add FlyoutPanel navigation component"
```

---

### Task 4: Create Stats Strip Component

**Files:**
- Create: `dashboard/src/components/StatsStrip.tsx`

A compact row of 5 key metrics below the top bar, updating in real-time via WebSocket.

- [ ] **Step 1: Create StatsStrip component**

```tsx
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBot } from '../context/BotContext';
import { getStatsOverview } from '../api/client';

function StatsStrip() {
  const { currentBot } = useBot();

  const { data: stats } = useQuery({
    queryKey: ['stats-overview', currentBot?.id],
    queryFn: getStatsOverview,
    enabled: !!currentBot,
    refetchInterval: 30000,
  });

  const metrics = [
    { icon: '👥', value: stats?.totalUsers ?? '—', label: 'Total Users', color: 'bg-indigo-500/12' },
    { icon: '⚡', value: stats?.activeUsers ?? '—', label: 'Active Now', color: 'bg-emerald-500/12', valueColor: 'text-emerald-400' },
    { icon: '⏳', value: stats?.pendingApprovals ?? '—', label: 'Pending', color: 'bg-orange-500/12', valueColor: 'text-orange-400' },
    { icon: '⚑', value: stats?.openFlags ?? '—', label: 'Open Flags', color: 'bg-red-500/12', valueColor: 'text-red-400' },
    { icon: '💬', value: stats?.mediaToday ?? '—', label: 'Media Today', color: 'bg-cyan-500/12', valueColor: 'text-cyan-400' },
  ];

  return (
    <div className="flex border-b border-white/[0.06] bg-white/[0.04]">
      {metrics.map((m, i) => (
        <React.Fragment key={m.label}>
          {i > 0 && <div className="w-px bg-white/[0.06]" />}
          <div className="flex-1 flex items-center gap-2.5 px-4 py-2.5">
            <div className={`w-8 h-8 rounded-lg ${m.color} flex items-center justify-center text-sm`}>
              {m.icon}
            </div>
            <div>
              <div className={`text-base font-bold leading-none ${m.valueColor || 'text-white'}`}>
                {typeof m.value === 'number' && m.value >= 1000
                  ? `${(m.value / 1000).toFixed(1)}K`
                  : m.value}
              </div>
              <div className="text-[10px] text-slate-500">{m.label}</div>
            </div>
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

export default React.memo(StatsStrip);
```

- [ ] **Step 2: Verify build**

Run: `cd dashboard && npm run build`
Expected: Build succeeds.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/StatsStrip.tsx
git commit -m "feat(dashboard): add StatsStrip real-time metrics component"
```

---

### Task 5: Create System Status Bar Component

**Files:**
- Create: `dashboard/src/components/SystemStatusBar.tsx`

A 28px bar at the bottom showing bot health, queue status, workers, last relay, memory, and version.

- [ ] **Step 1: Create SystemStatusBar component**

```tsx
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSocket } from '../context/SocketContext';
import { useBot } from '../context/BotContext';
import { getSystemHealth } from '../api/client';

function SystemStatusBar() {
  const { isConnected } = useSocket();
  const { currentBot } = useBot();

  const { data: health } = useQuery({
    queryKey: ['system-health', currentBot?.id],
    queryFn: getSystemHealth,
    enabled: !!currentBot,
    refetchInterval: 60000,
  });

  const items = [
    {
      label: isConnected ? 'Bot Online' : 'Bot Offline',
      dot: isConnected ? 'status-dot-online' : 'status-dot-offline',
    },
    { label: 'Queue', value: health?.queueHealthy !== false ? 'Healthy' : 'Issue', valueColor: health?.queueHealthy !== false ? 'text-emerald-400' : 'text-red-400' },
    { label: 'Workers', value: health?.workers ?? '—' },
    { label: 'Last Relay', value: health?.lastRelay ?? '—' },
    { label: 'Mem', value: health?.memory ?? '—' },
    { label: health?.version ?? '' },
  ];

  return (
    <div className="h-7 flex-shrink-0 border-t border-white/[0.06] flex items-center px-4 gap-4 bg-white/[0.015] text-[10px]">
      {items.map((item, i) => (
        <React.Fragment key={i}>
          {i > 0 && <div className="w-px h-3.5 bg-white/[0.06]" />}
          <div className="flex items-center gap-1.5">
            {item.dot && <div className={`status-dot ${item.dot}`} />}
            <span className="text-slate-500">{item.label}{item.value ? ':' : ''}</span>
            {item.value && <span className={item.valueColor || 'text-slate-200'}>{item.value}</span>}
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

export default React.memo(SystemStatusBar);
```

- [ ] **Step 2: Verify build**

Run: `cd dashboard && npm run build`
Expected: Build succeeds.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/SystemStatusBar.tsx
git commit -m "feat(dashboard): add SystemStatusBar health indicator component"
```

---

### Task 6: Create Command Palette Component

**Files:**
- Create: `dashboard/src/components/CommandPalette.tsx`

The Cmd+K overlay that searches users, pages, settings, and actions with keyboard navigation.

- [ ] **Step 1: Create CommandPalette component**

```tsx
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useBot } from '../context/BotContext';
import { searchAllUsers } from '../api/userApi';

interface PaletteResult {
  id: string;
  type: 'user' | 'page' | 'action';
  title: string;
  subtitle: string;
  icon: string;
  action: () => void;
}

const pageResults: Omit<PaletteResult, 'action'>[] = [
  { id: 'p-dashboard', type: 'page', title: 'Dashboard', subtitle: 'Overview', icon: '📊' },
  { id: 'p-users', type: 'page', title: 'All Users', subtitle: 'Users', icon: '👥' },
  { id: 'p-moderation', type: 'page', title: 'Moderation', subtitle: 'Approvals & Flags', icon: '🛡' },
  { id: 'p-cases', type: 'page', title: 'Cases', subtitle: 'Moderation', icon: '📁' },
  { id: 'p-stats', type: 'page', title: 'Statistics', subtitle: 'Analytics', icon: '📈' },
  { id: 'p-settings', type: 'page', title: 'Settings', subtitle: 'Admin', icon: '⚙' },
  { id: 'p-roles', type: 'page', title: 'Roles', subtitle: 'Admin', icon: '🏷' },
  { id: 'p-rules', type: 'page', title: 'Rules', subtitle: 'Content', icon: '📜' },
  { id: 'p-announcements', type: 'page', title: 'Announcements', subtitle: 'Content', icon: '📢' },
  { id: 'p-audit', type: 'page', title: 'Audit Logs', subtitle: 'Admin', icon: '📝' },
  { id: 'p-system', type: 'page', title: 'System', subtitle: 'Admin', icon: '💻' },
  { id: 'p-bots', type: 'page', title: 'Bots', subtitle: 'Super Admin', icon: '🤖' },
  { id: 'p-vouchers', type: 'page', title: 'Vouchers', subtitle: 'Content', icon: '🎟' },
  { id: 'p-blocked-media', type: 'page', title: 'Blocked Media', subtitle: 'Moderation', icon: '🖼' },
  { id: 'p-sessions', type: 'page', title: 'Sessions', subtitle: 'Security', icon: '🔐' },
  { id: 'p-mfa', type: 'page', title: 'MFA Setup', subtitle: 'Security', icon: '🛡' },
  { id: 'p-notifications', type: 'page', title: 'Notifications', subtitle: 'Account', icon: '🔔' },
  { id: 'p-topics', type: 'page', title: 'Topics', subtitle: 'Content', icon: '💬' },
  { id: 'p-purchases', type: 'page', title: 'Purchases', subtitle: 'Content', icon: '💳' },
  { id: 'p-multiban', type: 'page', title: 'Multi-Ban', subtitle: 'Users', icon: '🚫' },
  { id: 'p-network', type: 'page', title: 'Network Stats', subtitle: 'Analytics', icon: '🌐' },
  { id: 'p-rejection', type: 'page', title: 'Rejection Reasons', subtitle: 'Content', icon: '✋' },
  { id: 'p-environment', type: 'page', title: 'Environment', subtitle: 'Admin', icon: '🔧' },
  { id: 'p-archive', type: 'page', title: 'Archive Integrity', subtitle: 'Admin', icon: '🔍' },
  { id: 'p-account', type: 'page', title: 'Account Settings', subtitle: 'Account', icon: '👤' },
];

const pageRoutes: Record<string, string> = {
  'p-dashboard': '/dashboard', 'p-users': '/users', 'p-moderation': '/moderation',
  'p-cases': '/cases', 'p-stats': '/stats', 'p-settings': '/settings',
  'p-roles': '/roles', 'p-rules': '/rules', 'p-announcements': '/announcements',
  'p-audit': '/audit-logs', 'p-system': '/system', 'p-bots': '/bots',
  'p-vouchers': '/vouchers', 'p-blocked-media': '/blocked-media',
  'p-sessions': '/security/sessions', 'p-mfa': '/security/mfa',
  'p-notifications': '/notifications', 'p-topics': '/topics',
  'p-purchases': '/purchases', 'p-multiban': '/multiban',
  'p-network': '/network', 'p-rejection': '/rejection-reasons',
  'p-environment': '/environment', 'p-archive': '/archive-integrity',
  'p-account': '/account',
};

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
}

function CommandPalette({ isOpen, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { currentBot } = useBot();

  const { data: userResults } = useQuery({
    queryKey: ['command-palette-users', query, currentBot?.id],
    queryFn: () => searchAllUsers(query),
    enabled: isOpen && query.length >= 2 && !!currentBot,
    staleTime: 5000,
  });

  const getResults = useCallback((): PaletteResult[] => {
    const results: PaletteResult[] = [];
    const q = query.toLowerCase();

    // Users
    if (userResults?.active) {
      userResults.active.slice(0, 5).forEach((u: any) => {
        results.push({
          id: `u-${u.id}`,
          type: 'user',
          title: `${u.alias || u.username || 'Unknown'}`,
          subtitle: `${u.role || 'User'} · ID: ${u.telegram_id}`,
          icon: '👤',
          action: () => navigate(`/users/${u.id}`),
        });
      });
    }

    // Pages
    const matchingPages = q
      ? pageResults.filter(p => p.title.toLowerCase().includes(q) || p.subtitle.toLowerCase().includes(q))
      : pageResults.slice(0, 6);

    matchingPages.forEach(p => {
      results.push({ ...p, action: () => navigate(pageRoutes[p.id] || '/dashboard') });
    });

    return results;
  }, [query, userResults, navigate]);

  const results = getResults();

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(i => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(i => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && results[selectedIndex]) {
      results[selectedIndex].action();
      onClose();
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  if (!isOpen) return null;

  // Group results by type
  const grouped: Record<string, PaletteResult[]> = {};
  results.forEach(r => {
    const key = r.type === 'user' ? 'Users' : r.type === 'page' ? 'Pages' : 'Actions';
    (grouped[key] ||= []).push(r);
  });

  let flatIndex = 0;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh]" onClick={onClose}>
      <div className="absolute inset-0 bg-[rgba(8,7,26,0.9)] backdrop-blur-sm" />
      <div
        className="relative w-[480px] max-h-[60vh] glass-panel-strong rounded-[14px] overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.6),0_0_60px_rgba(99,102,241,0.08)]"
        onClick={e => e.stopPropagation()}
      >
        {/* Search input */}
        <div className="flex items-center gap-2.5 px-4 py-3.5 border-b border-white/[0.06]">
          <span className="text-indigo-400 text-base">🔍</span>
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search users, pages, actions..."
            className="flex-1 bg-transparent text-white text-sm outline-none placeholder:text-slate-500"
          />
          <kbd className="bg-white/[0.06] border border-white/[0.1] rounded px-1.5 py-0.5 text-[10px] text-slate-500">ESC</kbd>
        </div>

        {/* Results */}
        <div className="p-2 overflow-y-auto max-h-[calc(60vh-56px-40px)]">
          {Object.entries(grouped).map(([groupLabel, items]) => (
            <div key={groupLabel}>
              <div className="text-[10px] uppercase tracking-[0.08em] text-slate-500 font-semibold px-2.5 py-1.5">
                {groupLabel}
              </div>
              {items.map(item => {
                const idx = flatIndex++;
                return (
                  <button
                    key={item.id}
                    onClick={() => { item.action(); onClose(); }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                      idx === selectedIndex
                        ? 'bg-indigo-500/10 border border-indigo-500/15'
                        : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="w-7 h-7 rounded-[7px] bg-white/[0.05] flex items-center justify-center text-[13px] flex-shrink-0">
                      {item.icon}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className={`text-[13px] truncate ${idx === selectedIndex ? 'text-white font-medium' : 'text-slate-400'}`}>
                        {item.title}
                      </div>
                      <div className="text-[10px] text-slate-600 truncate">{item.subtitle}</div>
                    </div>
                    {idx === selectedIndex && (
                      <kbd className="bg-white/[0.06] border border-white/[0.08] rounded px-1.5 py-0.5 text-[9px] text-slate-500 flex-shrink-0">⏎</kbd>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
          {results.length === 0 && query.length > 0 && (
            <div className="text-center text-slate-500 text-xs py-8">No results for "{query}"</div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center gap-3 px-4 py-2.5 border-t border-white/[0.06] bg-white/[0.015]">
          <div className="flex items-center gap-1">
            <kbd className="bg-white/[0.06] border border-white/[0.08] rounded px-1.5 py-0.5 text-[9px] text-slate-500">↑↓</kbd>
            <span className="text-[10px] text-slate-500">Navigate</span>
          </div>
          <div className="flex items-center gap-1">
            <kbd className="bg-white/[0.06] border border-white/[0.08] rounded px-1.5 py-0.5 text-[9px] text-slate-500">⏎</kbd>
            <span className="text-[10px] text-slate-500">Open</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default React.memo(CommandPalette);
```

- [ ] **Step 2: Verify build**

Run: `cd dashboard && npm run build`
Expected: Build succeeds.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/CommandPalette.tsx
git commit -m "feat(dashboard): add CommandPalette with fuzzy search across users, pages, and actions"
```

---

### Task 7: Rewrite Layout Component with New Shell

**Files:**
- Modify: `dashboard/src/components/Layout.tsx`

This is the main integration task — replaces the sidebar-based layout with the new icon rail + flyout + top bar + stats strip + status bar shell. The existing Layout.tsx is ~225 lines; we replace its render structure while keeping its error toast logic and auth/bot context usage.

- [ ] **Step 1: Rewrite Layout.tsx**

Read the current `dashboard/src/components/Layout.tsx` first, then replace its entire content. Keep the existing error toast management logic, document title sync, and bot change handling. Replace the sidebar + main content rendering with:

- Icon rail (left, always visible)
- Flyout panel (toggleable)
- Main area with: top bar (bot pill + breadcrumbs), stats strip, page content outlet, system status bar
- Command palette overlay (Cmd+K)
- Global Cmd+K keyboard shortcut listener

The component should:
1. Track `activeSection` derived from current route path
2. Track `flyoutOpen` (boolean) — toggled by icon rail clicks
3. Track `paletteOpen` (boolean) — toggled by Cmd+K
4. Keep existing error toast array and API error handler
5. Keep existing bot change → query invalidation logic
6. Keep existing document title sync

Key structure of the returned JSX:
```
<div className="flex h-screen bg-atmospheric">
  <IconRail ... />
  {flyoutOpen && <FlyoutPanel ... />}
  <div className="flex-1 flex flex-col min-w-0">
    <TopBar (bot pill + breadcrumbs + cmd+k hint) />
    <StatsStrip />
    <main className="flex-1 overflow-auto p-4 md:p-5">
      <Outlet />
    </main>
    <SystemStatusBar />
  </div>
  <CommandPalette isOpen={paletteOpen} onClose={...} />
  {/* Error toasts */}
</div>
```

- [ ] **Step 2: Verify build and test navigation**

Run: `cd dashboard && npm run build`
Expected: Build succeeds. All routes should render within the new shell.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/Layout.tsx
git commit -m "feat(dashboard): replace sidebar layout with icon rail + flyout + top bar + stats strip + status bar shell"
```

---

### Task 8: Update Theme System for Glass Aesthetic

**Files:**
- Modify: `dashboard/src/themes/index.ts`

Update all 5 themes to work with the glass-atmospheric design. The `ThemeConfig` interface stays the same. Tune each theme's colors for dark glass surfaces.

- [ ] **Step 1: Update theme color values**

Read the current `dashboard/src/themes/index.ts` and update the color values for each theme to work better with the glass dark backgrounds. Focus on:
- `sections` colors should be slightly more muted/saturated for glass overlays
- `gradientFrom/Via/To` should complement the dark atmospheric backgrounds
- `glowColor` should match the theme's accent

Keep the existing interface and structure. Only change color values.

- [ ] **Step 2: Verify build**

Run: `cd dashboard && npm run build`
Expected: Build succeeds.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/themes/index.ts
git commit -m "feat(dashboard): tune theme color palettes for glass-atmospheric design"
```

---

## Phase 2: Component Library

### Task 9: Redesign Button Component

**Files:**
- Modify: `dashboard/src/components/ui/Button.tsx`

Update the button variants to match the glass design system. Keep the existing props interface (`ButtonVariant`, `ButtonSize`, `isLoading`, `icon`). Change only the CSS classes.

- [ ] **Step 1: Update button variant styles**

Read current `Button.tsx`. Replace the variant class mappings with glass-appropriate styles:
- **primary**: `bg-gradient-to-br from-indigo-500 to-violet-600` + `shadow-[0_0_16px_rgba(99,102,241,0.3)]`
- **secondary**: `bg-white/[0.06] border border-white/[0.1]` + `hover:bg-white/[0.1]`
- **danger**: `bg-red-500/12 border border-red-500/25 text-red-400`
- **success**: `bg-emerald-500/12 border border-emerald-500/25 text-emerald-400`
- **warning**: `bg-orange-500/12 border border-orange-500/25 text-orange-400`
- **ghost**: transparent, `hover:bg-white/[0.05] text-slate-400`
- **info**: `bg-cyan-500/12 border border-cyan-500/25 text-cyan-400`
- **purple**: `bg-violet-500/12 border border-violet-500/25 text-violet-400`

Update border-radius to `rounded-lg` (8px) for all sizes.

- [ ] **Step 2: Verify build**

Run: `cd dashboard && npm run build`

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/ui/Button.tsx
git commit -m "feat(dashboard): redesign Button for glass-atmospheric theme"
```

---

### Task 10: Redesign Card Component

**Files:**
- Modify: `dashboard/src/components/ui/Card.tsx`

Update card to use glass panel styling. Keep existing props interface.

- [ ] **Step 1: Update card variant styles**

Read current `Card.tsx`. Replace variant classes:
- **default**: `glass-panel rounded-xl` (uses the CSS utility from Task 1)
- **glass**: `glass-panel-strong rounded-xl`
- **flat**: `bg-transparent`

Update hover effect: `hover:shadow-[0_8px_24px_rgba(0,0,0,0.2)]`
Remove the old top-3px-accent-border pattern — replace with optional subtle left border.

- [ ] **Step 2: Verify build**

Run: `cd dashboard && npm run build`

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/ui/Card.tsx
git commit -m "feat(dashboard): redesign Card with glass panel styling"
```

---

### Task 11: Redesign Badge Component

**Files:**
- Modify: `dashboard/src/components/ui/Badge.tsx`

Update badge to use tinted pill styling with no borders.

- [ ] **Step 1: Update badge variant styles**

Read current `Badge.tsx`. Replace variant classes:
- **success**: `bg-emerald-500/12 text-emerald-400`
- **warning**: `bg-amber-500/12 text-amber-400`
- **danger**: `bg-red-500/12 text-red-400`
- **info**: `bg-indigo-500/12 text-indigo-300`
- **neutral**: `bg-white/[0.06] text-slate-400`

Remove the border from all variants. Keep rounded-full. Update dot indicator to use glow shadow.

- [ ] **Step 2: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/components/ui/Badge.tsx && git commit -m "feat(dashboard): redesign Badge with glass-tinted pill styling"
```

---

### Task 12: Redesign Modal Component

**Files:**
- Modify: `dashboard/src/components/ui/Modal.tsx`

Update modal to use glass backdrop and panel styling.

- [ ] **Step 1: Update modal styles**

Read current `Modal.tsx`. Replace:
- Backdrop: `bg-[rgba(8,7,26,0.9)] backdrop-blur-sm`
- Panel: `glass-panel-strong rounded-[14px] shadow-[0_24px_64px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.04)_inset]`
- Close button: `text-slate-500 hover:text-white`

- [ ] **Step 2: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/components/ui/Modal.tsx && git commit -m "feat(dashboard): redesign Modal with glass panel and blur backdrop"
```

---

### Task 13: Redesign Input and Select Components

**Files:**
- Modify: `dashboard/src/components/ui/Input.tsx`
- Modify: `dashboard/src/components/ui/Select.tsx`

- [ ] **Step 1: Update Input styles**

Read current `Input.tsx`. Replace input field classes:
- Base: `bg-white/[0.04] border border-white/[0.1] rounded-lg px-3 py-2 text-white text-[13px]`
- Focus: `focus:border-indigo-500/40 focus:ring-1 focus:ring-indigo-500/20`
- Label: `text-slate-400 text-[11px] font-medium`
- Error: `border-red-500/40`

- [ ] **Step 2: Update Select styles**

Read current `Select.tsx`. Apply same glass input styling. Update dropdown chevron color to slate-500.

- [ ] **Step 3: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/components/ui/Input.tsx dashboard/src/components/ui/Select.tsx && git commit -m "feat(dashboard): redesign Input and Select with glass styling"
```

---

### Task 14: Redesign DataTable for Dense Power-User Layout

**Files:**
- Modify: `dashboard/src/components/DataTable.tsx`

This is the largest component update. Add: hover quick actions, row checkboxes, filter chips, column toggle, dense row styling, pagination with rows-per-page selector.

- [ ] **Step 1: Update table container and header styling**

Read current `DataTable.tsx`. Update the outer container to `glass-panel rounded-xl overflow-hidden`. Update header row to use `bg-white/[0.03] border-b border-white/[0.06]` with uppercase letter-spaced column headers. Reduce vertical padding to `py-1.5 px-3.5` for dense rows.

- [ ] **Step 2: Add hover row styling**

Add hover state: `hover:bg-violet-500/[0.04] hover:border-l-2 hover:border-l-violet-500/40`. Apply zebra striping with `even:bg-white/[0.01]`.

- [ ] **Step 3: Update filter bar styling**

Update filter inputs to use glass pill styling: `bg-white/[0.04] border border-white/[0.08] rounded-lg`. Active filters render as dismissible accent-tinted chips: `bg-indigo-500/12 border border-indigo-500/25`.

- [ ] **Step 4: Update pagination styling**

Update pagination to show: rows-per-page dropdown (25/50/100/200), range display, page number buttons with accent active state.

- [ ] **Step 5: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/components/DataTable.tsx && git commit -m "feat(dashboard): redesign DataTable with dense glass styling, hover actions, and improved pagination"
```

---

### Task 15: Redesign StatCard Component

**Files:**
- Modify: `dashboard/src/components/StatCard.tsx`

- [ ] **Step 1: Update StatCard styling**

Read current `StatCard.tsx`. Replace the color-border-top pattern with glass panel styling. Update to use:
- Container: `glass-panel rounded-xl p-3`
- Icon: tinted background circle (e.g., `bg-indigo-500/12 rounded-lg`)
- Value: `text-xl font-bold text-white`
- Trend: colored text with no background
- Remove the gradient icon backgrounds, replace with simple tinted squares

- [ ] **Step 2: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/components/StatCard.tsx && git commit -m "feat(dashboard): redesign StatCard with glass panel styling"
```

---

### Task 16: Redesign Remaining UI Primitives

**Files:**
- Modify: `dashboard/src/components/ui/PageHeader.tsx`
- Modify: `dashboard/src/components/ui/Skeleton.tsx`
- Modify: `dashboard/src/components/ui/Tooltip.tsx`
- Modify: `dashboard/src/components/ui/EmptyState.tsx`

- [ ] **Step 1: Update PageHeader**

Read current `PageHeader.tsx`. Remove the left-border accent pattern. Use: title in white font-bold, description in slate-500, actions right-aligned. Clean, no accent decoration.

- [ ] **Step 2: Update Skeleton**

Read current `Skeleton.tsx`. Update shimmer colors for dark glass: `bg-white/[0.04]` with shimmer gradient using `rgba(255,255,255,0.06)`.

- [ ] **Step 3: Update Tooltip**

Read current `Tooltip.tsx`. Update to glass styling: `glass-panel-strong rounded-lg text-xs text-slate-200 px-2.5 py-1.5`.

- [ ] **Step 4: Update EmptyState**

Read current `EmptyState.tsx`. Update colors for dark theme. Icon background: `bg-white/[0.05]`. Text: `text-slate-400`.

- [ ] **Step 5: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/components/ui/PageHeader.tsx dashboard/src/components/ui/Skeleton.tsx dashboard/src/components/ui/Tooltip.tsx dashboard/src/components/ui/EmptyState.tsx && git commit -m "feat(dashboard): redesign PageHeader, Skeleton, Tooltip, EmptyState for glass theme"
```

---

## Phase 3: Core Pages

### Task 17: Redesign Dashboard Page

**Files:**
- Modify: `dashboard/src/pages/DashboardPage.tsx`

- [ ] **Step 1: Read and understand current DashboardPage**

Read `dashboard/src/pages/DashboardPage.tsx`. Note: it uses StatCard (6 cards), AreaChart (daily stats), notification timeline, and quick action links.

- [ ] **Step 2: Update layout to dense 5-column stats + 2:1 chart/activity split**

Replace the 6-card grid with 5 dense StatCards in `grid-cols-5`. Replace the quick actions section with a Live Activity feed panel showing the most recent WebSocket notifications (from `useSocket().notifications`). Keep the chart area with 7D/30D/90D toggle. Add bottom row: Pending Approvals card (with inline approve/reject) + Recent Flags card.

- [ ] **Step 3: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/pages/DashboardPage.tsx && git commit -m "feat(dashboard): redesign DashboardPage with dense stats, live activity feed, and inline actions"
```

---

### Task 18: Redesign Users Page

**Files:**
- Modify: `dashboard/src/pages/UsersPage.tsx`
- Modify: `dashboard/src/pages/users/ActiveUsersTab.tsx`

- [ ] **Step 1: Update UsersPage**

Read `dashboard/src/pages/UsersPage.tsx`. The tab-based navigation (All/Inactive/Archived/Blocked) is now handled by the flyout panel, so the page itself should default to showing the active users content. Keep the global search bar. Remove the tab UI — each tab becomes its own flyout nav item.

- [ ] **Step 2: Update ActiveUsersTab with new DataTable features**

Read `dashboard/src/pages/users/ActiveUsersTab.tsx`. Update column definitions to include: avatar with initial, @username in muted text, rank emoji. Ensure the updated DataTable's filter chips and pagination are used. Row click still navigates to `/users/{id}`.

- [ ] **Step 3: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/pages/UsersPage.tsx dashboard/src/pages/users/ActiveUsersTab.tsx && git commit -m "feat(dashboard): redesign UsersPage with glass table and flyout-based navigation"
```

---

### Task 19: Redesign Moderation Page

**Files:**
- Modify: `dashboard/src/pages/ModerationPage.tsx`

- [ ] **Step 1: Update ModerationPage tab styling**

Read `dashboard/src/pages/ModerationPage.tsx`. Keep the 3-tab structure (Approvals/Flags/Actions) but restyle tabs as glass pills: `bg-white/[0.04] border border-white/[0.08]` for inactive, `bg-indigo-500/15 border border-indigo-500/25` for active. Update the approval/flag cards to use glass-panel styling. Keep all existing moderation actions and modals intact.

- [ ] **Step 2: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/pages/ModerationPage.tsx && git commit -m "feat(dashboard): redesign ModerationPage with glass tab styling"
```

---

### Task 20: Redesign User Detail Page

**Files:**
- Modify: `dashboard/src/pages/UserDetailPage.tsx`

- [ ] **Step 1: Update UserDetailPage styling**

Read `dashboard/src/pages/UserDetailPage.tsx`. Update all section cards to use `glass-panel`. Update the header section for dense layout. Restyle the action buttons (Ban/Warn/Mute) with glass danger/warning button variants. Keep the 2/3 + 1/3 column split and all existing data panels and mutations.

- [ ] **Step 2: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/pages/UserDetailPage.tsx && git commit -m "feat(dashboard): redesign UserDetailPage with glass panels and updated actions"
```

---

## Phase 4: Remaining Pages

### Task 21: Batch Update Remaining Pages

**Files:**
- Modify: All remaining page files in `dashboard/src/pages/`

Since the shell (Phase 1) and components (Phase 2) handle most of the visual update, the remaining pages mostly need:
1. Replace any direct `bg-white`/`border-gray` card styling with `glass-panel` class
2. Replace inline button styles with updated Button component usage
3. Update any hardcoded colors to use CSS variables or Tailwind dark-mode classes

- [ ] **Step 1: Update Settings, Stats, Roles pages**

Read and update: `SettingsPage.tsx`, `StatsPage.tsx`, `RolesPage.tsx`. Replace card wrappers with `<Card>` component using glass variant. Update any inline styles.

- [ ] **Step 2: Update Admin pages**

Read and update: `SystemPage.tsx`, `AdminPage.tsx`, `AuditLogsPage.tsx`, `ArchiveIntegrityPage.tsx`, `BotEnvironmentPage.tsx`, `BotsPage.tsx`, `AdminManagementPage.tsx`. Same pattern — glass cards, updated buttons and badges.

- [ ] **Step 3: Update Content pages**

Read and update: `RulesPage.tsx`, `RejectionReasonsPage.tsx`, `AnnouncementsPage.tsx`, `BulkAnnouncementsPage.tsx`, `BlockedMediaPage.tsx`, `VouchersPage.tsx`, `PurchasesPage.tsx`, `TopicsPage.tsx`.

- [ ] **Step 4: Update User sub-pages**

Read and update: `ArchivedUserDetailPage.tsx`, `ArchivedUsersPage.tsx`, `InactiveUsersPage.tsx`, `CheckBlockedPage.tsx`, `MultiBanPage.tsx`, `CrossBotStatsPage.tsx`, `CrossBotUsersPage.tsx`, `CasesPage.tsx`.

- [ ] **Step 5: Update Account/Security pages**

Read and update: `SessionsPage.tsx`, `MfaSetupPage.tsx`, `AccountSettingsPage.tsx`, `NotificationsPage.tsx`.

- [ ] **Step 6: Update LoginPage**

Read `LoginPage.tsx`. Update the login form styling (post-stealth-reveal) with glass panels. Keep the nginx decoy unchanged. Update form inputs, buttons, and cards to glass styling.

- [ ] **Step 7: Verify full build**

Run: `cd dashboard && npm run build`
Expected: Build succeeds with zero errors.

- [ ] **Step 8: Commit**

```bash
git add dashboard/src/pages/
git commit -m "feat(dashboard): update all remaining pages with glass-atmospheric styling"
```

---

## Phase 5: Polish

### Task 22: Add Animations and Transitions

**Files:**
- Modify: `dashboard/src/index.css`

- [ ] **Step 1: Add page transition and micro-interaction CSS**

Add to `index.css`:

```css
/* Page content fade-in */
.page-enter {
  animation: fadeSlideIn 200ms ease-out;
}

@keyframes fadeSlideIn {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}

/* Card hover lift */
.card-hover:hover {
  transform: translateY(-1px);
  transition: transform 150ms ease, box-shadow 150ms ease;
}

/* Flyout panel slide */
.flyout-enter {
  animation: slideInLeft 150ms ease-out;
}

@keyframes slideInLeft {
  from { opacity: 0; transform: translateX(-8px); }
  to { opacity: 1; transform: translateX(0); }
}
```

- [ ] **Step 2: Apply animations to components**

Update `FlyoutPanel.tsx` to add `flyout-enter` class. Update `Layout.tsx` outlet wrapper to add `page-enter` class on route changes (using `useLocation().key`). Update `Card.tsx` to add `card-hover` class when onClick is provided.

- [ ] **Step 3: Verify build and commit**

```bash
cd dashboard && npm run build && git add dashboard/src/index.css dashboard/src/components/FlyoutPanel.tsx dashboard/src/components/Layout.tsx dashboard/src/components/ui/Card.tsx && git commit -m "feat(dashboard): add page transitions, card hover lift, and flyout slide animations"
```

---

### Task 23: Final Integration Test

- [ ] **Step 1: Full build**

Run: `cd dashboard && npm run build`
Expected: Zero TypeScript errors, zero build errors.

- [ ] **Step 2: Manual smoke test checklist**

Run: `cd dashboard && npm run dev`

Verify:
- [ ] Icon rail renders with 6 section icons
- [ ] Clicking an icon opens the flyout panel with correct sub-navigation
- [ ] Bot pill in top bar shows current bot name with green status dot
- [ ] Bot pill dropdown allows switching bots
- [ ] Stats strip shows 5 metrics with live data
- [ ] System status bar shows bot health at bottom
- [ ] Cmd+K opens command palette
- [ ] Typing a username in command palette shows user results
- [ ] Typing a page name shows page results
- [ ] Arrow keys navigate command palette results
- [ ] Enter opens selected result
- [ ] All 35 pages are accessible via flyout navigation
- [ ] DataTable filters, sorts, and paginates correctly
- [ ] Hover over table rows reveals quick action buttons
- [ ] Dashboard page shows stat cards, chart, and live activity feed
- [ ] Moderation page approve/reject/flag actions work
- [ ] User detail page shows all sections
- [ ] Theme switching works (all 5 themes)
- [ ] Dark/light mode toggle works
- [ ] WebSocket connection indicator shows correct status
- [ ] Notification bell shows unread count

- [ ] **Step 3: Final commit**

```bash
git add -A && git commit -m "feat(dashboard): complete glass-atmospheric redesign — all phases implemented"
```
