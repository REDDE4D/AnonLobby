// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// Leaderboard type definitions
// Created: 2026-01-05

/**
 * Time period for leaderboard filtering
 * - daily: Rolling 24 hours from current time
 * - weekly: Rolling 7 days from current time
 * - monthly: Rolling 30 days from current time
 * - all_time: Lifetime reputation (no time filter)
 */
export type LeaderboardPeriod = 'daily' | 'weekly' | 'monthly' | 'all_time';

/**
 * Category for leaderboard filtering
 * - all_media: All media types combined (excludes text messages)
 * - reputation: All-time reputation points
 */
export type LeaderboardCategory = 'all_media' | 'reputation';

/**
 * Single entry in the leaderboard
 */
export interface LeaderboardEntry {
  userId: number;
  alias: string;
  rankEmoji: string;
  rankName: string;
  score: number; // Media count or reputation points
  role?: 'user' | 'mod' | 'admin';
  isWhitelisted?: boolean;
}

/**
 * Complete leaderboard result with metadata
 */
export interface LeaderboardResult {
  entries: LeaderboardEntry[];
  period: LeaderboardPeriod;
  category: LeaderboardCategory;
  totalUsers: number;
  generatedAt: number; // Unix timestamp in milliseconds
}

/**
 * Configuration for leaderboard query
 */
export interface LeaderboardConfig {
  period: LeaderboardPeriod;
  category: LeaderboardCategory;
  limit: number; // Maximum number of entries to return (default: 100)
}
