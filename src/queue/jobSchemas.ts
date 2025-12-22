/**
 * Job Schema Definitions
 *
 * TypeScript interfaces for job data passed through BullMQ queues.
 * These schemas define the structure of data for relay jobs.
 */

import { MessageType, UserRole, FileData } from "../types/database";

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

  /** Sender's role (user, mod, admin) */
  senderRole: UserRole;

  /** Sender's reputation points (for rank calculation) */
  senderReputation: number;

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;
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

  /** Sender's role (user, mod, admin) */
  senderRole: UserRole;

  /** Sender's reputation points (for rank calculation) */
  senderReputation: number;

  /** Job creation timestamp (ms since epoch) */
  createdAt: number;
}

/**
 * Union type of all job data types
 */
export type JobData = RelayJobData | MediaGroupRelayJobData;
