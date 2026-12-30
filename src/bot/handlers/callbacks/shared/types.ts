// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// Session storage interfaces

export interface RuleEditSession {
  icon: string;
  ruleId?: number; // undefined for new rules
}

export interface FlagWarningSession {
  alias: string;
  userId: number;
  flagId: number;
  previewMessageId?: number;
  notificationMessageId?: number;
}

export interface FlagBanSession {
  alias: string;
  userId: number;
  flagId: number;
  notificationMessageId?: number;
}

export interface FlagReasonSession {
  messageId: number;
}

export interface BlockReasonSession {
  approvalId: number;
}

export interface WelcomeEditSession {
  id?: number;
}
