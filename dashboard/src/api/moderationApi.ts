/**
 * Moderation API Client
 * Approvals, flags, rejection reasons, moderation actions, blocked media, media proxy.
 */

import { getBotApi, getBotId } from './apiBase';
import type { Approval, Flag, ModerationAction, MediaItem } from '../types';

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------

export async function getApprovals(): Promise<{ approvals: Approval[] }> {
  const { data } = await getBotApi().get('/moderation/approvals');
  return data;
}

export async function approveUser(approvalId: number): Promise<void> {
  await getBotApi().post(`/moderation/approvals/${approvalId}/approve`);
}

export async function rejectUser(approvalId: number, reason?: string, reasonId?: number): Promise<void> {
  await getBotApi().post(`/moderation/approvals/${approvalId}/reject`, { reason, reasonId });
}

export async function getApprovalMedia(approvalId: number): Promise<{ media: MediaItem[] }> {
  const { data } = await getBotApi().get(`/moderation/approvals/${approvalId}/media`);
  return data;
}

// ---------------------------------------------------------------------------
// Rejection Reasons
// ---------------------------------------------------------------------------

export interface RejectionReason {
  id: number;
  text: string;
  isActive?: boolean;
  displayOrder: number;
  createdAt?: string;
  updatedAt?: string;
}

export async function getRejectionReasons(all?: boolean): Promise<{ reasons: RejectionReason[] }> {
  const { data } = await getBotApi().get('/moderation/rejection-reasons', { params: all ? { all: 'true' } : {} });
  return data;
}

export async function createRejectionReason(text: string): Promise<RejectionReason> {
  const { data } = await getBotApi().post('/moderation/rejection-reasons', { text });
  return data;
}

export async function updateRejectionReason(id: number, text: string): Promise<RejectionReason> {
  const { data } = await getBotApi().put(`/moderation/rejection-reasons/${id}`, { text });
  return data;
}

export async function toggleRejectionReason(id: number): Promise<RejectionReason> {
  const { data } = await getBotApi().patch(`/moderation/rejection-reasons/${id}/toggle`);
  return data;
}

export async function deleteRejectionReason(id: number): Promise<void> {
  await getBotApi().delete(`/moderation/rejection-reasons/${id}`);
}

export interface RejectionReasonStat {
  id: number | null;
  reason_text: string;
  usage_count: number;
  percentage: number;
  is_custom: boolean;
}

export async function getRejectionReasonStats(): Promise<{ stats: RejectionReasonStat[] }> {
  const { data } = await getBotApi().get('/moderation/rejection-reasons/stats');
  return data;
}

// ---------------------------------------------------------------------------
// Custom reason mapping
// ---------------------------------------------------------------------------

export interface SimilaritySuggestion {
  presetId: number;
  presetText: string;
  score: number;
}

export interface UnmappedCustomReason {
  reasonText: string;
  usageCount: number;
  firstUsedAt: string;
  lastUsedAt: string;
  suggestions: SimilaritySuggestion[];
}

export async function getUnmappedCustomReasons(): Promise<{ unmappedReasons: UnmappedCustomReason[] }> {
  const { data } = await getBotApi().get('/moderation/rejection-reasons/unmapped-custom');
  return data;
}

export async function mapCustomReasonToPreset(
  customText: string,
  presetReasonId: number
): Promise<{ success: boolean; updatedCount: number }> {
  const { data } = await getBotApi().post('/moderation/rejection-reasons/map-custom', {
    customText,
    presetReasonId,
  });
  return data;
}

// ---------------------------------------------------------------------------
// Flags
// ---------------------------------------------------------------------------

export async function getFlags(status?: string): Promise<{ flags: Flag[] }> {
  const { data } = await getBotApi().get('/moderation/flags', { params: { status } });
  return data;
}

export async function resolveFlag(flagId: number, resolution?: string): Promise<void> {
  await getBotApi().post(`/moderation/flags/${flagId}/resolve`, { resolution });
}

export async function dismissFlag(flagId: number): Promise<void> {
  await getBotApi().post(`/moderation/flags/${flagId}/dismiss`);
}

export async function warnFlagUser(flagId: number, reason: string): Promise<{
  success: boolean;
  warningId: number;
  warningCount: number;
  autoBanned: boolean;
}> {
  const { data } = await getBotApi().post(`/moderation/flags/${flagId}/warn`, { reason });
  return data;
}

export async function banFlagUser(flagId: number, reason: string): Promise<{ success: boolean }> {
  const { data } = await getBotApi().post(`/moderation/flags/${flagId}/ban`, { reason });
  return data;
}

// ---------------------------------------------------------------------------
// Moderation actions & moderators
// ---------------------------------------------------------------------------

export async function getModerationActions(params?: {
  limit?: number;
  offset?: number;
  actionType?: string;
  moderatorId?: number;
  dateFrom?: string;
  dateTo?: string;
  userSearch?: string;
  sortField?: string;
  sortDirection?: 'asc' | 'desc';
}): Promise<{ actions: ModerationAction[]; total: number; hasMore: boolean }> {
  const { data } = await getBotApi().get('/moderation/actions', { params });
  return data;
}

export async function getModerators(): Promise<{ moderators: { id: number; alias: string }[] }> {
  const { data } = await getBotApi().get('/moderation/moderators');
  return data;
}

// ---------------------------------------------------------------------------
// Ban by identifier / preban
// ---------------------------------------------------------------------------

export async function banByIdentifier(identifier: string, reason?: string, durationHours?: number): Promise<{ success: boolean; user?: { id: number; alias: string; telegramId: number; username?: string } }> {
  const { data } = await getBotApi().post('/moderation/ban-by-identifier', { identifier, reason, durationHours });
  return data;
}

export async function prebanUser(telegramId: number, reason: string): Promise<{ success: boolean; archiveId?: number; alias?: string }> {
  const { data } = await getBotApi().post('/moderation/preban', { telegramId, reason });
  return data;
}

// ---------------------------------------------------------------------------
// Media proxy
// ---------------------------------------------------------------------------

/**
 * Get the proxy URL for a media file.
 * Bot ID is passed as query param since img/video tags don't send custom headers.
 */
export function getMediaProxyUrl(fileId: string, thumbnail: boolean = false): string {
  const currentBotId = getBotId();
  const baseUrl = currentBotId ? '/api/proxy' : '/api';
  const params = new URLSearchParams();

  if (currentBotId) {
    params.set('botId', currentBotId);
  }
  if (thumbnail) {
    params.set('thumbnail', 'true');
  }

  const queryString = params.toString();
  return `${baseUrl}/moderation/media/${encodeURIComponent(fileId)}${queryString ? '?' + queryString : ''}`;
}

// ---------------------------------------------------------------------------
// Blocked Media
// ---------------------------------------------------------------------------

export interface BlockedMediaEntry {
  id: number;
  fileUniqueId: string;
  blockedByUserId: number | null;
  blockedAt: string;
  reason: string | null;
}

export async function getBlockedMedia(): Promise<{ media: BlockedMediaEntry[] }> {
  const { data } = await getBotApi().get('/moderation/blocked-media');
  return data;
}

export async function blockMediaApi(fileUniqueId: string, reason?: string): Promise<BlockedMediaEntry> {
  const { data } = await getBotApi().post('/moderation/blocked-media', { fileUniqueId, reason });
  return data;
}

export async function unblockMedia(id: number): Promise<void> {
  await getBotApi().delete(`/moderation/blocked-media/${id}`);
}
