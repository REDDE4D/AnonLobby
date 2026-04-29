/**
 * Job Schema Definitions
 *
 * TypeScript interfaces for job data passed through BullMQ queues.
 * These schemas define the structure of data for relay jobs.
 */

import { MessageType, FileData } from "../types/database";
import { ApprovalMode, TelegramAccountInfo } from "../types/approvalConfig";

/**
 * Data for a single message relay job
 *
 * Contains all information needed to relay a message to all active recipients:
 * - Sender information (user ID, alias, role, reputation)
 * - Message content (type, caption, file data)
 * - Reply chain tracking (replyToMessageId, repliedToAlias, quotedMessagePrefix)
 * - Database reference (dbMessageId)
 */
export interface RelayJobData {
  /** Sender's database user ID */
  userId: number;

  /** Sender's Telegram chat ID */
  chatId: number;

  /** Database message ID (messages table) */
  dbMessageId: number;

  /** Message type (text, photo, video, etc.) */
  messageType: MessageType;

  /** Message caption or text content */
  caption?: string;

  /** File metadata (file_id, dimensions, etc.) - only for media messages */
  fileData?: FileData;

  /** Database message ID being replied to (for reply chains) */
  replyToMessageId?: number;

  /** Alias of the user being replied to */
  repliedToAlias?: string;

  /** Quoted message prefix (fallback if reply mapping not found) */
  quotedMessagePrefix?: string;

  /** Sender's alias (snapshot at time of sending) */
  senderAlias: string;

  /** Sender's role_id (FK to roles table) */
  senderRoleId: number;

  /** Sender's whitelisted status */
  senderIsWhitelisted: boolean;

  /** Sender's reputation points (for rank calculation) */
  senderReputation: number;

  /** Telegram message effect ID (Bot API 7.4+ visual effects like confetti, fire) */
  effectId?: string;

  /** Whether to show caption above media (Bot API 7.4+) */
  showCaptionAboveMedia?: boolean;

  /** Lobby topic ID for topic-scoped relay (null/undefined = General/broadcast) */
  topicId?: number | null;

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;

  /**
   * Deduplication key for this relay job
   *
   * Used for:
   * - BullMQ job ID (prevents duplicate jobs)
   * - Redis distributed lock (prevents duplicate processing by workers)
   *
   * Format:
   * - Media: file_unique_id:user_id (file-level dedup)
   * - Text: message_id:user_id (message-level dedup)
   */
  dedupKey: string;
}

/**
 * Data for a media group (album) relay job
 *
 * Media groups are multiple photos/videos sent together as an album.
 * Telegram delivers them separately but they share a media_group_id.
 * The bot buffers them and creates a single job for the entire group.
 */
export interface MediaGroupRelayJobData {
  /** Sender's database user ID */
  userId: number;

  /** Sender's Telegram chat ID */
  chatId: number;

  /** Telegram media_group_id (shared by all items in the album) */
  mediaGroupId: string;

  /** Array of database message IDs for all items in the group */
  messageIds: number[];

  /** Sender's alias (snapshot at time of sending) */
  senderAlias: string;

  /** Sender's role_id (FK to roles table) */
  senderRoleId: number;

  /** Sender's whitelisted status */
  senderIsWhitelisted: boolean;

  /** Sender's reputation points (for rank calculation) */
  senderReputation: number;

  /** Lobby topic ID for topic-scoped relay (null/undefined = General/broadcast) */
  topicId?: number | null;

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;

  /**
   * Deduplication key for this media group relay job
   *
   * Used for:
   * - BullMQ job ID (prevents duplicate jobs)
   * - Redis distributed lock (prevents duplicate processing by workers)
   *
   * Format: media_group_id:user_id (media group-level dedup)
   */
  dedupKey: string;
}

/**
 * Data for admin operation jobs
 *
 * Supports various admin operations that may take a long time:
 * - checkBlocked: Check for blocked/deleted users
 * - announce: Send announcement to all active users
 * - recreateApprovals: Recreate approval notifications for pending approvals
 * - clearTopic: Clear all messages from a topic
 * - lobbyNotification: Send moderation notification to all active users
 * - deleteMessage: Delete a message from all recipients
 */
export interface AdminOpsJobData {
  /** Admin user's database ID */
  adminUserId: number;

  /** Admin user's Telegram chat ID (to send results back) */
  adminChatId: number;

  /** Admin user's alias (for audit logging) */
  adminAlias: string;

  /** Message ID to edit with operation results (optional, for status updates) */
  statusMessageId?: number;

  /** Type of admin operation */
  operation: "checkBlocked" | "announce" | "recreateApprovals" | "clearTopic" | "lobbyNotification" | "deleteMessage" | "sendPoll" | "repostPoll" | "syncTopics" | "syncTopicForUser" | "closeTopicInChats" | "reopenTopicInChats" | "renewTopicLinkages";

  /** Operation-specific data */
  data?: {
    /** For multi-instance deployments: override admin group chat ID */
    adminGroupChatId?: string;

    /** For announce operation: the announcement message */
    announcement?: string;

    /** For clearTopic operation: the topic ID to clear */
    topicId?: number;

    /** For clearTopic operation: the topic name/type */
    topicType?: "botlog" | "approvals" | "audit" | "flag";

    /** For lobbyNotification operation: the message to send to all users */
    lobbyMessage?: string;

    /** For deleteMessage operation: the database message ID to delete (single message) */
    messageDbId?: number;

    /** For deleteMessage operation: array of message IDs to delete (for media groups) */
    messageDbIds?: number[];

    /** For deleteMessage operation: the sender's Telegram ID */
    senderTelegramId?: number;

    /** For deleteMessage operation: the sender's alias (for display in completion message) */
    senderAlias?: string;

    /** For deleteMessage operation: optional deletion reason */
    reason?: string;

    /** For sendPoll operation: the poll question */
    pollQuestion?: string;

    /** For sendPoll operation: poll options array */
    pollOptions?: string[];

    /** For sendPoll operation: whether votes are anonymous */
    isAnonymous?: boolean;

    /** For sendPoll operation: whether multiple answers are allowed */
    allowsMultipleAnswers?: boolean;

    /** For sendPoll operation: poll type (regular or quiz) */
    type?: "regular" | "quiz";

    /** For sendPoll operation: correct option ID for quiz mode (0-based) */
    correctOptionId?: number;

    /** For sendPoll operation: explanation shown after quiz answer */
    explanation?: string;

    /** For sendPoll operation: Unix timestamp when poll should close */
    closeDate?: number;

    /** For repostPoll operation: the poll ID to repost */
    pollId?: number;

    /** For repostPoll operation: whether this is a manual repost (vs automatic) */
    isManualRepost?: boolean;

    /** For syncTopics: specific topic IDs to sync (all if undefined) */
    topicIds?: number[];

    /** For syncTopicForUser: target user's database ID */
    targetUserId?: number;

    /** For syncTopicForUser: target user's Telegram ID */
    targetUserTelegramId?: number;

    /** For syncTopicForUser: whether user has admin permissions */
    targetUserIsAdmin?: boolean;
  };

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;
}

/**
 * Data for approval operation jobs
 *
 * Processes approval-related tasks asynchronously:
 * - sendApprovalNotification: Create approval record and send notification to admin group
 * - fetchTelegramInfo: Fetch Telegram account information for enhanced approval context
 */
export interface ApprovalOpsJobData {
  /** User's database ID */
  userId: number;

  /** User's Telegram ID */
  userTelegramId: number;

  /** User's alias */
  userAlias: string;

  /** User's account creation date (for age calculation) */
  userCreatedAt: number; // Timestamp in ms

  /** Type of approval operation */
  operation: "sendApprovalNotification";

  /** Approval mode that triggered this request */
  approvalMode: ApprovalMode;

  /** Message IDs for media-based approvals */
  messageIds?: number[];

  /** Introduction text for text-based approvals */
  introductionText?: string;

  /** Telegram account information (fetched asynchronously) */
  telegramInfo?: TelegramAccountInfo;

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;
}

/**
 * Data for rating update jobs
 *
 * When a user rates a message, all relayed copies need to have their
 * keyboards updated with the new counts. This job handles the batch update.
 */
export interface RatingUpdateJobData {
  /** Original message database ID */
  messageId: number;

  /** User who triggered the rating (for logging) */
  raterUserId: number;

  /** Rating type that triggered update (like/dislike) */
  ratingType: "like" | "dislike";

  /** Current rating counts */
  counts: {
    likes: number;
    dislikes: number;
    netRating: number;
  };

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;
}

/**
 * Data for backup invite jobs
 *
 * Sends one-time backup group invite to users reaching configured reputation threshold.
 * Includes invite link generation, message sending, and pinning.
 */
export interface BackupInviteJobData {
  /** User's database ID */
  userId: number;

  /** User's alias */
  userAlias: string;

  /** User's current reputation points */
  userReputation: number;

  /** User's Telegram chat ID */
  userTelegramId: number;

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;
}

/**
 * Data for message mapping persistence jobs
 *
 * Handles write-behind persistence of message mappings from Redis to PostgreSQL.
 * When messages are relayed, mappings are first written to Redis for immediate
 * cross-process availability, then this job persists them to PostgreSQL for
 * long-term storage.
 */
export interface MessageMappingPersistJobData {
  /** Array of mappings to persist */
  mappings: Array<{
    /** Original message database ID */
    messageId: number;
    /** Recipient's database user ID */
    recipientUserId: number;
    /** Telegram message ID of the relayed message in recipient's chat */
    telegramMessageId: number;
  }>;

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;
}

/**
 * Data for archive delivery jobs
 *
 * Handles downloading files from the Bot API, bundling them into a ZIP archive,
 * and sending the ZIP to the user. Runs in a background worker to avoid blocking
 * the main bot process.
 */
export interface ArchiveDeliveryJobData {
  /** Archive purchase record ID */
  purchaseId: number;

  /** User's database ID */
  userId: number;

  /** User's Telegram chat ID (to send the archive) */
  userTelegramId: number;

  /** User's alias (for logging and messages) */
  userAlias: string;

  /** Purchase type */
  purchaseType: "full" | "incremental" | "category";

  /** Human-readable label for the purchase type */
  purchaseTypeLabel: string;

  /** Cutoff timestamp (epoch ms) for incremental purchases */
  timestampFilter?: number;

  /** Category filter for category purchases */
  categoryFilter?: string;

  /** Telegram payment charge ID (for paid purchases) */
  telegramChargeId?: string;

  /** Voucher code (for voucher purchases) */
  voucherCode?: string;

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;
}

/**
 * Union type of all job data types
 */
export type JobData =
  | RelayJobData
  | MediaGroupRelayJobData
  | AdminOpsJobData
  | ApprovalOpsJobData
  | RatingUpdateJobData
  | BackupInviteJobData
  | MessageMappingPersistJobData
  | ArchiveDeliveryJobData;
