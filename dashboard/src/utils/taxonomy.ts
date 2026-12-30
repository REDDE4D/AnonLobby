// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

export type Grouping = 'lobby' | 'operator';

export interface CategoryEntry {
  id: string;          // matches bot_settings.category enum value
  label: string;
  icon: string;        // icon name (e.g., 'shield', 'database') for the rail
  description: string; // shown when category is empty
}

export interface TaxonomyEntry {
  grouping: Grouping;
  groupingLabel: string;
  categories: readonly CategoryEntry[];
}

export const TAXONOMY: readonly TaxonomyEntry[] = [
  {
    grouping: 'lobby',
    groupingLabel: 'Lobby behavior',
    categories: [
      { id: 'quotas',       label: 'Quotas',           icon: 'gauge',    description: 'Weekly and initial media requirements.' },
      { id: 'moderation',   label: 'Moderation',       icon: 'shield',   description: 'Spam thresholds, warnings, ban automation.' },
      { id: 'relay',        label: 'Relay',            icon: 'send',     description: 'Batching, throttling, deduplication.' },
      { id: 'aliases',      label: 'Aliases',          icon: 'tag',      description: 'Alias length, validation, banned words.' },
      { id: 'rate_limits',  label: 'Rate limits',      icon: 'timer',        description: 'Per-user and global rate limits.' },
      { id: 'approval',     label: 'Approval',         icon: 'check-circle', description: 'New-user onboarding, registration, lobby size limits.' },
      { id: 'appeals',      label: 'Ban appeals',      icon: 'gavel',        description: 'Appeal command behavior and cooldowns.' },
      { id: 'hub',          label: 'Hub group',        icon: 'door',     description: 'Required-membership gating settings.' },
    ],
  },
  {
    grouping: 'operator',
    groupingLabel: 'Operator / Infra',
    categories: [
      { id: 'groups',       label: 'Groups',           icon: 'users',    description: 'Admin and backup group chat IDs.' },
      { id: 'topics',       label: 'Topics',           icon: 'hash',     description: 'Forum topic IDs in the admin group.' },
      { id: 'cache',        label: 'Cache',            icon: 'box',      description: 'In-memory cache sizing.' },
      { id: 'queue',        label: 'Queue',            icon: 'layers',   description: 'BullMQ worker tuning.' },
      { id: 'lifecycle',    label: 'Lifecycle',        icon: 'refresh',  description: 'Retention and restart behavior.' },
      { id: 'archive',      label: 'Archive',          icon: 'archive',  description: 'User-archive retention and processing settings.' },
      { id: 'dashboard',    label: 'Dashboard',        icon: 'monitor',  description: 'Dashboard-related toggles.' },
      { id: 'system',       label: 'System',           icon: 'cpu',      description: 'Lobby name, Telegram API roots, miscellany.' },
    ],
  },
];

export function getCategoriesForGrouping(grouping: Grouping): readonly CategoryEntry[] {
  return TAXONOMY.find((t) => t.grouping === grouping)?.categories ?? [];
}

export function findCategoryById(id: string): { grouping: Grouping; entry: CategoryEntry } | undefined {
  for (const t of TAXONOMY) {
    const entry = t.categories.find((c) => c.id === id);
    if (entry) return { grouping: t.grouping, entry };
  }
  return undefined;
}
