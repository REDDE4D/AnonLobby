// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { api } from './apiBase';

export type PreviewSide = 'previous' | 'new';
export type PreviewMediaType = 'photo' | 'video' | 'document';

export interface MaterializeManifest {
  sides: { side: PreviewSide; contentType: string }[];
}

export async function materializeDisputePreview(
  disputeId: number,
  botId: string,
  sides: { side: PreviewSide; fileId: string; mediaType: PreviewMediaType }[],
): Promise<MaterializeManifest> {
  const { data } = await api.post(
    `/dispute-preview/${disputeId}/materialize`,
    { sides },
    { headers: { 'X-Bot-Id': botId } },
  );
  return data;
}

export function disputePreviewMediaUrl(disputeId: number, side: PreviewSide, botId: string): string {
  return `/api/dispute-preview/${disputeId}/media/${side}?botId=${encodeURIComponent(botId)}`;
}

export async function cleanupDisputePreview(disputeId: number, botId: string): Promise<void> {
  await api.post(`/dispute-preview/${disputeId}/cleanup`, {}, { headers: { 'X-Bot-Id': botId } });
}

/** Normalize a mime type to the send/preview media category. */
export function mediaTypeFromMime(mime: string | null): PreviewMediaType {
  if (mime && mime.startsWith('video/')) return 'video';
  if (!mime || mime.startsWith('image/')) return 'photo';
  return 'document';
}
