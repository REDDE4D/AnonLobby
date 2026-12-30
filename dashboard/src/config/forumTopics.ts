// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Forum Topics Configuration
 * Defines the standard forum topics for Telegram groups with topics enabled
 */

export interface TopicConfig {
  name: string;
  envVar: string;
  description: string;
  color: number;
  icon?: string;
}

export const TOPIC_CONFIG: Record<string, TopicConfig> = {
  approval: {
    name: 'Approvals',
    envVar: 'APPROVAL_TOPIC_ID',
    description: 'User approval requests and moderation decisions',
    color: 0x3498db, // Blue
    icon: '✅',
  },
  auditLog: {
    name: 'Audit Log',
    envVar: 'AUDIT_LOG_TOPIC_ID',
    description: 'System audit events and administrative actions',
    color: 0x95a5a6, // Gray
    icon: '📋',
  },
  botLog: {
    name: 'Bot Log',
    envVar: 'BOT_LOG_TOPIC_ID',
    description: 'Bot operational logs and system messages',
    color: 0x2ecc71, // Green
    icon: '🤖',
  },
  flag: {
    name: 'Flags',
    envVar: 'FLAG_TOPIC_ID',
    description: 'Content flagging notifications and user reports',
    color: 0xe74c3c, // Red
    icon: '🚩',
  },
  purchase: {
    name: 'Purchase Log',
    envVar: 'PURCHASE_TOPIC_ID',
    description: 'In-app purchase notifications and transaction logs',
    color: 0xf39c12, // Yellow
    icon: '💰',
  },
};

/**
 * Get topic config by key
 */
export function getTopicConfig(key: string): TopicConfig | undefined {
  return TOPIC_CONFIG[key];
}

/**
 * Get all topic keys
 */
export function getAllTopicKeys(): string[] {
  return Object.keys(TOPIC_CONFIG);
}

/**
 * Get topic name by key
 */
export function getTopicName(key: string): string {
  return TOPIC_CONFIG[key]?.name || key;
}

/**
 * Get topic environment variable name by key
 */
export function getTopicEnvVar(key: string): string {
  return TOPIC_CONFIG[key]?.envVar || '';
}
