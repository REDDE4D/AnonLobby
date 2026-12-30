// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Notification Link Helper
 *
 * Maps event types and their data to dashboard navigation routes.
 * Used for click-to-navigate on toasts, bell dropdown, and notifications page.
 */

/**
 * Get the dashboard route link for a notification based on its event type and data.
 * Returns null if no meaningful navigation target exists.
 */
export function getNotificationLink(
  eventType: string,
  eventData: Record<string, unknown> | null | undefined
): string | null {
  const data = eventData || {};

  switch (eventType) {
    case "approval:created":
    case "approval:approved":
    case "approval:rejected":
    case "approval:blocked":
    case "approval:failed":
      return data.userId ? `/users/${data.userId}` : null;

    case "flag:created":
      return data.flaggedUserId
        ? `/users/${data.flaggedUserId}`
        : "/moderation";
    case "flag:resolved":
    case "flag:dismissed":
      return "/moderation";

    case "user:banned":
    case "user:warned":
    case "user:muted":
    case "user:kicked":
    case "user:unbanned":
    case "user:created":
    case "user:updated":
    case "user:deleted":
      return data.userId ? `/users/${data.userId}` : null;

    case "settings:changed":
      return "/settings";

    default:
      return null;
  }
}
