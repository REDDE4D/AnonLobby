/**
 * Queue Names Constants
 *
 * Centralized definition of all queue names used in the system.
 * Using constants ensures consistency and prevents typos.
 */

/**
 * Queue names
 */
export const QueueNames = {
  /**
   * Queue for single message relay jobs
   * Processes individual text messages and single media items
   */
  RELAY: "relay",

  /**
   * Queue for media group relay jobs
   * Processes albums (multiple photos/videos sent together)
   */
  MEDIA_GROUP_RELAY: "media-group-relay",

  /**
   * Queue for admin operations
   * Processes long-running admin tasks like checking blocked users
   */
  ADMIN_OPS: "admin-ops",

  /**
   * Queue for approval operations
   * Processes approval notifications with Telegram info fetching
   */
  APPROVAL_OPS: "approval-ops",
} as const;

/**
 * Type-safe queue name type
 */
export type QueueName = (typeof QueueNames)[keyof typeof QueueNames];
