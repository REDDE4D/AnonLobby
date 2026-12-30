// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Permission Definitions
 * Granular permissions for per-bot access control
 */

export interface PermissionDefinition {
  key: string;
  label: string;
  description: string;
  category: string;
}

// Permission categories for UI grouping
export const PERMISSION_CATEGORIES = {
  view: 'View Access',
  users: 'User Management',
  content: 'Content Management',
  admin: 'Administration',
  super: 'Super Admin',
} as const;

// All available permission flags
export const PERMISSIONS: PermissionDefinition[] = [
  // View permissions
  { key: 'dashboard.view', label: 'Dashboard', description: 'View dashboard overview and stats', category: 'view' },
  { key: 'users.view', label: 'Users', description: 'View user list and profiles', category: 'view' },
  { key: 'moderation.view', label: 'Moderation', description: 'View moderation history', category: 'view' },
  { key: 'stats.view', label: 'Statistics', description: 'View analytics and statistics', category: 'view' },
  { key: 'audit_logs.view', label: 'Audit Logs', description: 'View audit log entries', category: 'view' },

  // User management
  { key: 'users.edit', label: 'Edit Users', description: 'Modify user roles, bans, and profiles', category: 'users' },
  { key: 'moderation.actions', label: 'Moderation Actions', description: 'Warn, kick, ban, mute users', category: 'users' },

  // Content management
  { key: 'rules.manage', label: 'Rules', description: 'Create and edit lobby rules', category: 'content' },
  { key: 'announcements.manage', label: 'Announcements', description: 'Send and manage announcements', category: 'content' },
  { key: 'blocked_media.manage', label: 'Blocked Media', description: 'Manage blocked media entries', category: 'content' },
  { key: 'vouchers.manage', label: 'Vouchers', description: 'Generate and manage vouchers', category: 'content' },
  { key: 'topics.manage', label: 'Topics', description: 'Manage forum topics', category: 'content' },
  { key: 'rejection_reasons.manage', label: 'Rejection Reasons', description: 'Manage rejection reason templates', category: 'content' },

  // Administration
  { key: 'settings.manage', label: 'Settings', description: 'Manage bot settings', category: 'admin' },
  { key: 'roles.manage', label: 'Roles', description: 'Manage custom roles and permissions', category: 'admin' },
  { key: 'environment.manage', label: 'Environment', description: 'Manage environment variables', category: 'admin' },
  { key: 'system.manage', label: 'System', description: 'System operations and monitoring', category: 'admin' },
  { key: 'bots.manage', label: 'Bot Management', description: 'Register, configure, and delete bots', category: 'admin' },

  // Super-admin only
  { key: 'admins.manage', label: 'Manage Admins', description: 'Add and remove dashboard administrators', category: 'super' },
  { key: 'permissions.manage', label: 'Manage Permissions', description: 'Assign bot permissions to admins', category: 'super' },
  { key: 'federation.manage', label: 'Federation', description: 'Create and manage lobby federations', category: 'super' },
];

// Quick lookup set of all valid permission keys
export const PERMISSION_KEYS = new Set(PERMISSIONS.map(p => p.key));

// All permission keys as an array (for granting full access)
export const ALL_PERMISSIONS = PERMISSIONS.filter(p => p.category !== 'super').map(p => p.key);

// Super-admin-only permissions
export const SUPER_ADMIN_PERMISSIONS = PERMISSIONS.filter(p => p.category === 'super').map(p => p.key);

/**
 * Check if a permission key is valid
 */
export function isValidPermission(key: string): boolean {
  return PERMISSION_KEYS.has(key);
}

/**
 * Get permissions grouped by category (for UI rendering)
 */
export function getPermissionsByCategory(): Record<string, PermissionDefinition[]> {
  const grouped: Record<string, PermissionDefinition[]> = {};
  for (const perm of PERMISSIONS) {
    if (!grouped[perm.category]) grouped[perm.category] = [];
    grouped[perm.category].push(perm);
  }
  return grouped;
}
