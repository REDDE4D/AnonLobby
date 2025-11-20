import { query, queryMany } from "./queries";
import { logger } from "../utils/logger";

/**
 * Save a topic message ID for later cleanup
 */
export async function saveTopicMessage(
  messageId: number,
  chatId: number,
  topicId: number,
  topicType: "bot_log" | "approval" | "audit" | "flag"
): Promise<void> {
  try {
    await query(
      `INSERT INTO topic_messages (message_id, chat_id, topic_id, topic_type)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (message_id, chat_id, topic_id) DO NOTHING`,
      [messageId, chatId, topicId, topicType]
    );
  } catch (error) {
    logger.error("Failed to save topic message", {
      error,
      messageId,
      chatId,
      topicId,
      topicType,
    });
  }
}

/**
 * Get all topic message IDs that are less than 48 hours old
 * (Only these can be deleted by the bot)
 */
export async function getTopicMessages(
  chatId: number,
  topicId: number
): Promise<number[]> {
  try {
    const result = await queryMany<{ message_id: number }>(
      `SELECT message_id
       FROM topic_messages
       WHERE chat_id = $1
         AND topic_id = $2
         AND created_at > NOW() - INTERVAL '48 hours'
       ORDER BY message_id DESC`,
      [chatId, topicId]
    );
    return result.map((row) => row.message_id);
  } catch (error) {
    logger.error("Failed to get topic messages", {
      error,
      chatId,
      topicId,
    });
    return [];
  }
}

/**
 * Delete topic message records after they've been deleted from Telegram
 */
export async function deleteTopicMessages(
  chatId: number,
  topicId: number,
  messageIds: number[]
): Promise<void> {
  if (messageIds.length === 0) return;

  try {
    await query(
      `DELETE FROM topic_messages
       WHERE chat_id = $1
         AND topic_id = $2
         AND message_id = ANY($3)`,
      [chatId, topicId, messageIds]
    );
  } catch (error) {
    logger.error("Failed to delete topic message records", {
      error,
      chatId,
      topicId,
      count: messageIds.length,
    });
  }
}

/**
 * Clean up old topic messages from the database (older than 48 hours)
 * These can't be deleted anyway, so no point keeping them
 */
export async function cleanupOldTopicMessages(): Promise<number> {
  try {
    const result = await query(
      `DELETE FROM topic_messages
       WHERE created_at < NOW() - INTERVAL '48 hours'`
    );
    if (result.rowCount && result.rowCount > 0) {
      logger.info("Cleaned up old topic message records", {
        deletedCount: result.rowCount,
      });
    }
    return result.rowCount || 0;
  } catch (error) {
    logger.error("Failed to cleanup old topic messages", { error });
    return 0;
  }
}
