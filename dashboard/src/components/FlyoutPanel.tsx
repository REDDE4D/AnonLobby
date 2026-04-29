import React from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';

interface FlyoutNavItem {
  to: string;
  label: string;
  adminOnly?: boolean;
  superAdminOnly?: boolean;
  permission?: string;
  featureFlag?: 'topics' | 'multiBot';
}

interface FlyoutSection {
  id: string;
  label: string;
  items: FlyoutNavItem[];
}

const flyoutSections: FlyoutSection[] = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      { to: '/dashboard', label: 'Dashboard', permission: 'dashboard.view' },
    ],
  },
  {
    id: 'users',
    label: 'User Management',
    items: [
      { to: '/users', label: 'All Users', permission: 'users.view' },
      { to: '/inactive', label: 'Inactive', adminOnly: true, permission: 'users.view' },
      { to: '/archived', label: 'Archived', adminOnly: true, permission: 'users.view' },
      { to: '/check-blocked', label: 'Check Blocked', adminOnly: true, permission: 'users.view' },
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
      { to: '/blocked-media', label: 'Blocked Media', adminOnly: true, permission: 'blocked_media.manage' },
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
      { to: '/telegram-accounts', label: 'Telegram Accounts', superAdminOnly: true, permission: 'bots.manage' },
      { to: '/bot-profiles', label: 'Bot Profiles', superAdminOnly: true, permission: 'bots.manage' },
      { to: '/sessions', label: 'Sessions' },
      { to: '/mfa-setup', label: 'MFA Setup' },
      { to: '/account-settings', label: 'Account Settings' },
      { to: '/notifications', label: 'Notifications' },
    ],
  },
];

interface FlyoutPanelProps {
  sectionId: string | null;
  onNavigate: () => void;
}

const FlyoutPanel = React.memo(function FlyoutPanel({ sectionId, onNavigate }: FlyoutPanelProps) {
  const { isSuperAdmin, hasPermission } = useAuth();
  const { currentBot, botFeatures } = useBot();

  if (!sectionId) return null;

  const section = flyoutSections.find((s) => s.id === sectionId);
  if (!section) return null;

  const canSee = (item: FlyoutNavItem): boolean => {
    // Super-admin sees everything
    if (isSuperAdmin) {
      // Still gate on feature flags
      if (item.featureFlag === 'topics' && !botFeatures?.topicsEnabled) return false;
      return true;
    }

    // Super-admin-only items hidden for regular admins
    if (item.superAdminOnly) return false;

    // Permission check against current bot
    if (item.permission) {
      if (!currentBot?.id) return false;
      if (!hasPermission(currentBot.id, item.permission)) return false;
    }

    // Feature flag gates
    if (item.featureFlag === 'topics' && !botFeatures?.topicsEnabled) return false;
    if (item.featureFlag === 'multiBot') return false; // multi-bot handled by isMultiBot; hide if not relevant

    return true;
  };

  const visibleItems = section.items.filter(canSee);

  if (visibleItems.length === 0) return null;

  return (
    <div
      className="flex flex-col py-4 px-3 flyout-enter"
      style={{
        width: '200px',
        background: 'rgba(255,255,255,0.03)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        borderRight: '1px solid rgba(255,255,255,0.06)',
        minHeight: '100%',
      }}
    >
      {/* Section header */}
      <p
        className="text-[10px] uppercase tracking-widest font-semibold mb-3 px-2"
        style={{ color: 'var(--color-accent, #8b5cf6)', opacity: 0.75 }}
      >
        {section.label}
      </p>

      {/* Nav items */}
      <nav className="flex flex-col gap-0.5">
        {visibleItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={onNavigate}
            className={({ isActive }) =>
              [
                'flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm transition-colors duration-150',
                isActive
                  ? 'bg-violet-500/15 text-white font-medium'
                  : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-white/[0.04]',
              ].join(' ')
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
});

export default FlyoutPanel;
