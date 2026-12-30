// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Stats & Analytics API Client
 * Overview stats, leaderboards, media stats, daily stats, and analytics endpoints.
 */

import { getBotApi } from './apiBase';
import type { StatsOverview, LeaderboardEntry } from '../types';

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export async function getStatsOverview(): Promise<StatsOverview> {
  const { data } = await getBotApi().get('/stats/overview');
  return data;
}

export async function getLeaderboard(
  type: 'reputation' | 'daily' | 'weekly' | 'monthly',
  limit?: number
): Promise<{ entries: LeaderboardEntry[] }> {
  const { data } = await getBotApi().get('/stats/leaderboard', { params: { type, limit } });
  return data;
}

export async function getMediaStats(): Promise<{ breakdown: { type: string; count: number }[] }> {
  const { data } = await getBotApi().get('/stats/media');
  return data;
}

export async function getDailyStats(days?: number): Promise<{
  daily: { date: string; messages: number; media: number; newUsers: number }[];
}> {
  const { data } = await getBotApi().get('/stats/daily', { params: { days } });
  return data;
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export interface RetentionAnalytics {
  daily: {
    date: string;
    activeUsers: number;
    blocked: number;
    deactivated: number;
    archived: number;
    dayOverDayChange: number;
    weeklyChurnRate: number;
    monthlyChurnRate: number;
  }[];
  newUsersDaily: { date: string; count: number }[];
  totals: {
    activeUsers: number;
    bannedUsers: number;
    totalUsers: number;
  };
  churnByReason: { reason: string; count: number }[];
}

export interface ModerationAnalytics {
  counts: {
    hour24: { bans: number; warnings: number; kicks: number; mutes: number };
    days7: { bans: number; warnings: number; kicks: number; mutes: number };
    allTime: { bans: number; warnings: number; kicks: number; mutes: number };
  };
  bansByReason: { reason: string; count: number }[];
  actionsByModerator: {
    moderator: string;
    bans: number;
    warnings: number;
    kicks: number;
    mutes: number;
    total: number;
  }[];
  dailyTrend: {
    date: string;
    bans: number;
    warnings: number;
    kicks: number;
    mutes: number;
  }[];
}

export interface ApprovalAnalytics {
  funnel: {
    pending: number;
    approved: number;
    rejected: number;
    total: number;
    conversionRate: number;
  };
  rejectionReasons: { reason: string; count: number }[];
  dailyTrend: {
    date: string;
    approved: number;
    rejected: number;
    pending: number;
  }[];
}

export interface MessageAnalytics {
  dailyTrend: {
    date: string;
    messages: number;
    media: number;
  }[];
  ratings: {
    likes: number;
    dislikes: number;
    total: number;
    likeRatio: number;
  };
  peakHours: { hour: number; count: number }[];
  topRated: {
    id: number;
    type: string;
    caption: string;
    senderAlias: string;
    likes: number;
    dislikes: number;
    totalRatings: number;
  }[];
}

export interface BlockAnalytics {
  totals: {
    totalBlocks: number;
    usersWhoBlock: number;
    usersBlocked: number;
  };
  mostBlocked: { alias: string; blockCount: number }[];
  mostBlocking: { alias: string; blockCount: number }[];
  dailyTrend: { date: string; count: number }[];
}

export async function getRetentionAnalytics(days?: number): Promise<RetentionAnalytics> {
  const { data } = await getBotApi().get('/analytics/retention', { params: { days } });
  return data;
}

export async function getModerationAnalytics(): Promise<ModerationAnalytics> {
  const { data } = await getBotApi().get('/analytics/moderation');
  return data;
}

export async function getApprovalAnalytics(days?: number): Promise<ApprovalAnalytics> {
  const { data } = await getBotApi().get('/analytics/approvals', { params: { days } });
  return data;
}

export async function getMessageAnalytics(days?: number): Promise<MessageAnalytics> {
  const { data } = await getBotApi().get('/analytics/messages', { params: { days } });
  return data;
}

export async function getBlockAnalytics(): Promise<BlockAnalytics> {
  const { data } = await getBotApi().get('/analytics/blocks');
  return data;
}

// ---------------------------------------------------------------------------
// Phase 3: Perceptual hash coverage
// ---------------------------------------------------------------------------

export interface PhashStatusDistribution {
  computed: number;
  pending: number;
  failed: number;
  skipped: number;
  null: number;
  total: number;
}

export async function getPhashStatusDistribution(): Promise<PhashStatusDistribution> {
  const { data } = await getBotApi().get('/stats/phash');
  return data;
}
