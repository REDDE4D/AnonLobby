import { Composer, InlineKeyboard } from "grammy";
import {
  Message,
  InputMediaPhoto,
  InputMediaVideo,
  InputMediaDocument,
} from "grammy/types";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { delay } from "../../../utils/time";
import {
  safeAnswerCallback,
  safeEditMessageText,
  memberSearchSessions,
} from "./shared/helpers";
import {
  getUserByAlias,
  getUserById,
  getAllUsers,
  getActiveMembersForList,
  getInactiveMembersForList,
  getBannedMembers,
  getTotalBannedCount,
} from "../../services/user";
import { getUserInfoForMod } from "../../services/statsService";
import { getPendingApproval } from "../../services/approvalService";
import { getFileDataForMessage } from "../../services/mediaService";
import {
  createUserInfoKeyboard,
  createMemberListKeyboard,
  escapeHtml,
} from "../../../utils/telegram";
import { LRUCache } from "../../../utils/lruCache";

// Timing constants for rate limiting
const MEDIA_GROUP_BATCH_DELAY_MS = 500; // Delay between media group batches
const INDIVIDUAL_MEDIA_DELAY_MS = 300; // Delay between individual media items

// Storage for approval media message IDs (for cleanup after decision)
// Key: approvalId -> array of message IDs sent to admin group
// Using LRU cache with 24-hour TTL
const approvalMediaMessages = new LRUCache<number, number[]>({
  maxSize: 5000,
  ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});

// Start automatic cleanup for all caches
approvalMediaMessages.startAutoCleanup();

export const memberListCallbacks = new Composer<BotContext>();

/**
 * Helper function to get letter range groups for callbacks
 */
function getLetterGroupsForCallbacks(
  users: Array<{ alias: string }>
): Array<{ label: string; page: number }> {
  // Define letter ranges
  const ranges = [
    { label: "A-E", start: "A", end: "E" },
    { label: "F-J", start: "F", end: "J" },
    { label: "K-O", start: "K", end: "O" },
    { label: "P-T", start: "P", end: "T" },
    { label: "U-Z", start: "U", end: "Z" },
  ];

  const rangeGroups: Array<{ label: string; page: number }> = [];

  ranges.forEach((range) => {
    // Find the first user whose alias starts with a letter in this range
    for (let i = 0; i < users.length; i++) {
      const firstLetter = users[i].alias[0].toUpperCase();
      if (firstLetter >= range.start && firstLetter <= range.end) {
        rangeGroups.push({
          label: range.label,
          page: Math.floor(i / 10),
        });
        break; // Only add the first occurrence of this range
      }
    }
  });

  return rangeGroups;
}

/**
 * Helper function to get member counts for all tabs
 */
async function getMemberCountsForCallbacks(): Promise<{
  active: number;
  inactive: number;
  banned: number;
}> {
  const [activeMembers, inactiveMembers, bannedCount] = await Promise.all([
    getActiveMembersForList(),
    getInactiveMembersForList(),
    getTotalBannedCount(),
  ]);

  return {
    active: activeMembers.length,
    inactive: inactiveMembers.length,
    banned: bannedCount,
  };
}

/**
 * Helper function to get members by tab type
 */
async function getMembersByTabForCallbacks(
  tab: "active" | "inactive" | "banned"
) {
  let members;
  switch (tab) {
    case "active":
      members = await getActiveMembersForList();
      break;
    case "inactive":
      members = await getInactiveMembersForList();
      break;
    case "banned":
      members = await getBannedMembers();
      break;
  }

  return members
    .filter((u) => u.alias !== null)
    .map((u) => ({
      id: u.id,
      alias: u.alias!,
      role: u.role,
      is_whitelisted: u.is_whitelisted,
    }))
    .sort((a, b) => a.alias.localeCompare(b.alias));
}

/**
 * Handle user info callback
 */
memberListCallbacks.callbackQuery(/^userinfo:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const userInfo = await getUserInfoForMod(targetUser.id);
  if (!userInfo) {
    await safeAnswerCallback(ctx, "Error retrieving user info");
    return;
  }

  try {
    await safeEditMessageText(ctx, userInfo, {
      parse_mode: "HTML",
      reply_markup: createUserInfoKeyboard(targetUser.id, false, false, undefined, "active", targetUser.alias || undefined),
    });
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error in userinfo callback", { error });
    await safeAnswerCallback(ctx, "Error displaying user info");
  }
});

/**
 * Handle user info callback from member list (with back button)
 */
memberListCallbacks.callbackQuery(
  /^userinfo_from_list:(\d+):(\d+):(.+)$/,
  async (ctx) => {
    const userId = parseInt(ctx.match[1]);
    const page = parseInt(ctx.match[2]);
    const currentTab = ctx.match[3] as "active" | "inactive" | "banned";

    const targetUser = await getUserById(userId);
    if (!targetUser) {
      await safeAnswerCallback(ctx, "User not found");
      return;
    }

    const userInfo = await getUserInfoForMod(targetUser.id);
    if (!userInfo) {
      await safeAnswerCallback(ctx, "Error retrieving user info");
      return;
    }

    try {
      await safeEditMessageText(ctx, userInfo, {
        parse_mode: "HTML",
        reply_markup: createUserInfoKeyboard(
          targetUser.id,
          false,
          true,
          page,
          currentTab,
          targetUser.alias || undefined
        ),
      });
      await safeAnswerCallback(ctx);
    } catch (error) {
      logger.error("Error in userinfo_from_list callback", { error });
      await safeAnswerCallback(ctx, "Error displaying user info");
    }
  }
);

/**
 * Handle back to members callback
 */
memberListCallbacks.callbackQuery(/^back_to_members:(.+):(\d+)$/, async (ctx) => {
  const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
  const page = parseInt(ctx.match[2]);

  try {
    // Get counts for all tabs
    const counts = await getMemberCountsForCallbacks();

    // Get members for current tab
    const users = await getMembersByTabForCallbacks(currentTab);

    const totalPages = Math.ceil(users.length / 10);

    const keyboard = createMemberListKeyboard(
      users,
      page,
      totalPages,
      currentTab
    );

    // Create tab buttons
    const tabButtons = [
      InlineKeyboard.text(
        `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
        `members_tab:active:0`
      ),
      InlineKeyboard.text(
        `${currentTab === "inactive" ? "●" : "○"} Inactive (${
          counts.inactive
        })`,
        `members_tab:inactive:0`
      ),
      InlineKeyboard.text(
        `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
        `members_tab:banned:0`
      ),
    ];

    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroupsForCallbacks(users);
    const letterButtons =
      letterGroups.length > 0
        ? [
            letterGroups.map((lg) =>
              InlineKeyboard.text(
                lg.label,
                `jump_to_letter:${currentTab}:${lg.page}`
              )
            ),
          ]
        : [];

    // Tab label for header
    const tabLabel = currentTab.charAt(0).toUpperCase() + currentTab.slice(1);

    // Add all buttons together
    const allButtons = [
      tabButtons,
      ...letterButtons,
      ...keyboard.inline_keyboard,
      [InlineKeyboard.text("🔍 Search Members", "search_members")],
    ];

    await safeEditMessageText(
      ctx,
      `👥 <b>Lobby Members - ${tabLabel}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `Total: <b>${users.length}</b> members (sorted A-Z)\n\n` +
        `Quick jump by letter or click an alias:`,
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: allButtons,
        },
      }
    );
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error in back_to_members callback", { error });
    await safeAnswerCallback(ctx, "Error returning to members list");
  }
});

/**
 * Handle member list pagination
 */
memberListCallbacks.callbackQuery(/^members:(.+):(\d+)$/, async (ctx) => {
  const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
  const page = parseInt(ctx.match[2]);

  try {
    // Get counts for all tabs
    const counts = await getMemberCountsForCallbacks();

    // Get members for current tab
    const users = await getMembersByTabForCallbacks(currentTab);
    const totalPages = Math.ceil(users.length / 10);

    const keyboard = createMemberListKeyboard(
      users,
      page,
      totalPages,
      currentTab
    );

    // Create tab buttons
    const tabButtons = [
      InlineKeyboard.text(
        `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
        `members_tab:active:0`
      ),
      InlineKeyboard.text(
        `${currentTab === "inactive" ? "●" : "○"} Inactive (${
          counts.inactive
        })`,
        `members_tab:inactive:0`
      ),
      InlineKeyboard.text(
        `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
        `members_tab:banned:0`
      ),
    ];

    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroupsForCallbacks(users);
    const letterButtons =
      letterGroups.length > 0
        ? [
            letterGroups.map((lg) =>
              InlineKeyboard.text(
                lg.label,
                `jump_to_letter:${currentTab}:${lg.page}`
              )
            ),
          ]
        : [];

    // Add all buttons together
    const allButtons = [
      tabButtons,
      ...letterButtons,
      ...keyboard.inline_keyboard,
      [InlineKeyboard.text("🔍 Search Members", "search_members")],
    ];

    await ctx.editMessageReplyMarkup({
      reply_markup: { inline_keyboard: allButtons },
    });
    await safeAnswerCallback(ctx, `Page ${page + 1}/${totalPages}`);
  } catch (error) {
    logger.error("Error in members pagination", { error });
    await safeAnswerCallback(ctx, "Error loading page");
  }
});

/**
 * Handle jump to letter callback
 */
memberListCallbacks.callbackQuery(/^jump_to_letter:(.+):(\d+)$/, async (ctx) => {
  const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
  const page = parseInt(ctx.match[2]);

  try {
    // Get counts for all tabs
    const counts = await getMemberCountsForCallbacks();

    // Get members for current tab
    const users = await getMembersByTabForCallbacks(currentTab);
    const totalPages = Math.ceil(users.length / 10);

    const keyboard = createMemberListKeyboard(
      users,
      page,
      totalPages,
      currentTab
    );

    // Create tab buttons
    const tabButtons = [
      InlineKeyboard.text(
        `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
        `members_tab:active:0`
      ),
      InlineKeyboard.text(
        `${currentTab === "inactive" ? "●" : "○"} Inactive (${
          counts.inactive
        })`,
        `members_tab:inactive:0`
      ),
      InlineKeyboard.text(
        `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
        `members_tab:banned:0`
      ),
    ];

    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroupsForCallbacks(users);
    const letterButtons =
      letterGroups.length > 0
        ? [
            letterGroups.map((lg) =>
              InlineKeyboard.text(
                lg.label,
                `jump_to_letter:${currentTab}:${lg.page}`
              )
            ),
          ]
        : [];

    // Add all buttons together
    const allButtons = [
      tabButtons,
      ...letterButtons,
      ...keyboard.inline_keyboard,
      [InlineKeyboard.text("🔍 Search Members", "search_members")],
    ];

    await ctx.editMessageReplyMarkup({
      reply_markup: { inline_keyboard: allButtons },
    });
    await safeAnswerCallback(ctx, `Jumped to page ${page + 1}`);
  } catch (error) {
    logger.error("Error in jump_to_letter callback", { error });
    await safeAnswerCallback(ctx, "Error jumping to letter");
  }
});

/**
 * Handle tab switching in members list
 */
memberListCallbacks.callbackQuery(
  /^members_tab:(active|inactive|banned):(\d+)$/,
  async (ctx) => {
    const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
    const page = parseInt(ctx.match[2]);

    try {
      // Get counts for all tabs
      const counts = await getMemberCountsForCallbacks();

      // Get members for current tab
      const users = await getMembersByTabForCallbacks(currentTab);

      const totalPages = Math.ceil(users.length / 10);

      if (users.length === 0) {
        await safeAnswerCallback(ctx, "No members in this category");
        return;
      }

      const keyboard = createMemberListKeyboard(
        users,
        page,
        totalPages,
        currentTab
      );

      // Create tab buttons
      const tabButtons = [
        InlineKeyboard.text(
          `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
          `members_tab:active:0`
        ),
        InlineKeyboard.text(
          `${currentTab === "inactive" ? "●" : "○"} Inactive (${
            counts.inactive
          })`,
          `members_tab:inactive:0`
        ),
        InlineKeyboard.text(
          `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
          `members_tab:banned:0`
        ),
      ];

      // Create letter range buttons (all in one row since we have at most 5)
      const letterGroups = getLetterGroupsForCallbacks(users);
      const letterButtons =
        letterGroups.length > 0
          ? [
              letterGroups.map((lg) =>
                InlineKeyboard.text(
                  lg.label,
                  `jump_to_letter:${currentTab}:${lg.page}`
                )
              ),
            ]
          : [];

      // Tab label for header
      const tabLabel = currentTab.charAt(0).toUpperCase() + currentTab.slice(1);

      // Add all buttons together
      const allButtons = [
        tabButtons,
        ...letterButtons,
        ...keyboard.inline_keyboard,
        [InlineKeyboard.text("🔍 Search Members", "search_members")],
      ];

      await safeEditMessageText(
        ctx,
        `👥 <b>Lobby Members - ${tabLabel}</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `Total: <b>${users.length}</b> members (sorted A-Z)\n\n` +
          `Quick jump by letter or click an alias:`,
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: allButtons,
          },
        }
      );
      await safeAnswerCallback(ctx, `Switched to ${tabLabel}`);
    } catch (error) {
      logger.error("Error in members_tab callback", { error });
      await safeAnswerCallback(ctx, "Error switching tabs");
    }
  }
);

/**
 * Handle search members button
 */
memberListCallbacks.callbackQuery("search_members", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Mod/Admin only");
    return;
  }

  const userId = ctx.from?.id;
  if (userId) {
    memberSearchSessions.set(userId, true);
  }

  await safeAnswerCallback(ctx, "🔍 Enter search term");
  await ctx.reply(
    `🔍 <b>Search Members</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `Send the alias, username, or Telegram ID to search.\n\n` +
      `Examples:\n` +
      `• <code>alice</code> (alias)\n` +
      `• <code>@johndoe</code> (username)\n` +
      `• <code>123456789</code> (Telegram ID)\n\n` +
      `Type /cancel to cancel.`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle view media callback
 */
memberListCallbacks.callbackQuery(/^viewmedia:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1]);
  const approvalId = parseInt(ctx.match[2]);

  logger.debug(
    `View media callback triggered: userId=${userId}, approvalId=${approvalId}`
  );

  try {
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    const messageIds = JSON.parse(approval.message_ids) as number[];
    logger.debug(`Fetching ${messageIds.length} messages for viewing`);

    await safeAnswerCallback(
      ctx,
      `📱 Viewing ${messageIds.length} media items from ${user.alias}`
    );

    // Get the actual messages from the database
    const { getMessagesByIds } = await import("../../services/mediaService");
    const messages = await getMessagesByIds(messageIds);

    if (messages.length === 0) {
      await ctx.api.sendMessage(
        ctx.chat!.id,
        `❌ <b>No Media Found</b>\n\n` +
          `Could not retrieve media for user ${user.alias}.\n` +
          `User ID: ${user.id}`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Send header message
    const sendOptions: { parse_mode: "HTML"; message_thread_id?: number } = {
      parse_mode: "HTML",
    };
    const message = ctx.callbackQuery?.message;
    const threadId =
      message && "message_thread_id" in message
        ? (message as Message.CommonMessage).message_thread_id
        : undefined;
    if (threadId) {
      sendOptions.message_thread_id = threadId;
    }

    const headerMsg = await ctx.api.sendMessage(
      ctx.chat!.id,
      `📱 <b>Initial Media from ${escapeHtml(user.alias!)}</b>\n\n` +
        `👤 User ID: ${user.id}\n` +
        `📊 Total items: ${messages.length}\n` +
        `📅 Submitted: ${new Date(
          messages[0].created_at
        ).toLocaleString()}\n\n` +
        `⬇️ <i>Media files below:</i>`,
      sendOptions
    );

    // Track message IDs for cleanup and failures
    const sentMessageIds: number[] = [headerMsg.message_id];
    let failedMediaCount = 0;
    const failedMediaTypes: string[] = [];

    // Group messages that can be sent as media groups
    const mediaGroupTypes = ["photo", "video", "document"];
    const groupableMessages = messages.filter((m) =>
      mediaGroupTypes.includes(m.type)
    );
    const otherMessages = messages.filter(
      (m) => !mediaGroupTypes.includes(m.type)
    );

    // Send groupable media in batches of 10 (Telegram's limit)
    for (let i = 0; i < groupableMessages.length; i += 10) {
      const batch = groupableMessages.slice(i, i + 10);

      if (batch.length === 0) continue;

      try {
        // Build media group
        const mediaGroup: (
          | InputMediaPhoto
          | InputMediaVideo
          | InputMediaDocument
        )[] = [];
        for (let j = 0; j < batch.length; j++) {
          const message = batch[j];

          const fileData = await getFileDataForMessage(message);
          if (!fileData) {
            logger.warn(`Message ${message.id} has no file data`);
            continue;
          }

          const fileId = fileData.file_id;
          if (!fileId) {
            logger.warn(`Message ${message.id} has no file_id in file_data`);
            continue;
          }

          // Add caption to first item only
          const caption =
            j === 0 && message.caption ? message.caption : undefined;

          if (message.type === "photo") {
            mediaGroup.push({
              type: "photo" as const,
              media: fileId,
              caption,
              parse_mode: "HTML" as const,
            });
          } else if (message.type === "video") {
            mediaGroup.push({
              type: "video" as const,
              media: fileId,
              caption,
              parse_mode: "HTML" as const,
            });
          } else if (message.type === "document") {
            mediaGroup.push({
              type: "document" as const,
              media: fileId,
              caption,
              parse_mode: "HTML" as const,
            });
          }
        }

        if (mediaGroup.length > 0) {
          const mediaOptions: { message_thread_id?: number } = {};
          if (threadId) {
            mediaOptions.message_thread_id = threadId;
          }

          const sentMessages = await ctx.api.sendMediaGroup(
            ctx.chat!.id,
            mediaGroup as any,
            mediaOptions
          );

          // Track all sent message IDs
          sentMessageIds.push(...sentMessages.map((m) => m.message_id));
          logger.debug(`Sent media group of ${mediaGroup.length} items`);

          // Add delay between batches to prevent rate limiting
          await delay(MEDIA_GROUP_BATCH_DELAY_MS);
        }
      } catch (error) {
        logger.error(`Failed to send media group batch`, {
          error: error instanceof Error ? error.message : error,
          batchSize: batch.length,
        });
        // Track failed media items
        failedMediaCount += batch.length;
        batch.forEach((m) => {
          if (!failedMediaTypes.includes(m.type)) {
            failedMediaTypes.push(m.type);
          }
        });
      }
    }

    // Send non-groupable media individually (audio, voice, animation, video_note)
    for (const message of otherMessages) {
      const fileData = await getFileDataForMessage(message);
      if (!fileData) {
        logger.warn(`Message ${message.id} has no file data`);
        continue;
      }

      const fileId = fileData.file_id;
      if (!fileId) {
        logger.warn(`Message ${message.id} has no file_id in file_data`);
        continue;
      }

      try {
        const caption = message.caption || undefined;
        const mediaOptions: { caption?: string; message_thread_id?: number } = {
          caption,
        };
        if (threadId) {
          mediaOptions.message_thread_id = threadId;
        }

        let sentMsg;
        switch (message.type) {
          case "audio":
            sentMsg = await ctx.api.sendAudio(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "voice":
            sentMsg = await ctx.api.sendVoice(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "animation":
            sentMsg = await ctx.api.sendAnimation(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "video_note":
            sentMsg = await ctx.api.sendVideoNote(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "sticker":
            sentMsg = await ctx.api.sendSticker(
              ctx.chat!.id,
              fileId,
              threadId ? { message_thread_id: threadId } : {}
            );
            break;
          default:
            logger.warn(`Unknown message type: ${message.type}`);
        }

        if (sentMsg) {
          sentMessageIds.push(sentMsg.message_id);
          logger.debug(`Sent ${message.type} file for message ${message.id}`);

          // Add delay between individual media items to prevent rate limiting
          await delay(INDIVIDUAL_MEDIA_DELAY_MS);
        }
      } catch (error) {
        logger.error(`Failed to send media file for message ${message.id}`, {
          error: error instanceof Error ? error.message : error,
          messageType: message.type,
        });
        // Track failed media items
        failedMediaCount++;
        if (!failedMediaTypes.includes(message.type)) {
          failedMediaTypes.push(message.type);
        }
      }
    }

    // Store message IDs for cleanup after decision (append to existing if viewed multiple times)
    const existingMessages = approvalMediaMessages.get(approvalId) || [];
    const allMessageIds = [...existingMessages, ...sentMessageIds];
    approvalMediaMessages.set(approvalId, allMessageIds);

    logger.info(
      `[VIEW MEDIA] Stored ${sentMessageIds.length} message IDs in cache for approval ${approvalId}. ` +
        `Total cached: ${allMessageIds.length} (${existingMessages.length} existing + ${sentMessageIds.length} new). ` +
        `Message IDs: [${sentMessageIds.join(", ")}]`
    );

    // Always save to topic_messages table for cleanup fallback
    const { config } = await import("../../../utils/config");
    // Use thread ID if available, otherwise use 0 (no topic)
    const topicId = config.approvalTopicId || (threadId ? threadId : 0);

    // Save to database even when topicId is 0 (no topic configured)
    // The approval_id is what matters for cleanup, not the topicId
    const { saveTopicMessage } = await import("../../../db/index");
    let savedCount = 0;
    let failedCount = 0;
    for (const messageId of sentMessageIds) {
      try {
        await saveTopicMessage(
          messageId,
          parseInt(config.adminGroupChatId),
          topicId,
          "approval",
          { approvalId }
        );
        savedCount++;
      } catch (error) {
        failedCount++;
        logger.error(`[VIEW MEDIA] Failed to save topic message ${messageId}`, {
          error,
          approvalId,
        });
      }
    }
    logger.info(
      `[VIEW MEDIA] Saved ${savedCount} preview messages to topic_messages table with approval_id=${approvalId}, topic_id=${topicId} (${failedCount} failed)`
    );

    logger.info(
      `[VIEW MEDIA] ✅ Displayed ${messages.length} media files for approval ${approvalId} (${sentMessageIds.length} messages sent, ${failedMediaCount} failed)`
    );

    // Send summary message if there were failures
    if (failedMediaCount > 0) {
      const summaryOptions: { parse_mode: "HTML"; message_thread_id?: number } =
        {
          parse_mode: "HTML",
        };
      if (threadId) {
        summaryOptions.message_thread_id = threadId;
      }

      await ctx.api.sendMessage(
        ctx.chat!.id,
        `⚠️ <b>Media Display Summary</b>\n\n` +
          `✅ Successfully sent: ${messages.length - failedMediaCount}/${
            messages.length
          } media items\n` +
          `❌ Failed to send: ${failedMediaCount} media items\n\n` +
          `Failed types: ${failedMediaTypes.join(", ")}\n\n` +
          `<i>Failed media may have been deleted or corrupted. Check logs for details.</i>`,
        summaryOptions
      );
    }
  } catch (error) {
    logger.error("Error in viewmedia callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
    });
    await safeAnswerCallback(ctx, "❌ Error viewing media");
  }
});

/**
 * Text handler for member search input
 */
memberListCallbacks.on("message:text", async (ctx, next) => {
  const userId = ctx.from?.id;

  // Check for member search session first
  if (userId && memberSearchSessions.has(userId)) {
    const text = ctx.message.text;

    // Check for cancel command
    if (text === "/cancel") {
      memberSearchSessions.delete(userId);
      await ctx.reply("❌ Search cancelled.");
      return;
    }

    const searchQuery = text.toLowerCase().trim();
    // Remove @ prefix if searching by username
    const searchQueryWithoutAt = searchQuery.startsWith("@")
      ? searchQuery.slice(1)
      : searchQuery;
    // Check if search query is a number (for Telegram ID search)
    const searchQueryAsNumber = parseInt(searchQuery, 10);
    const isNumericSearch = !isNaN(searchQueryAsNumber);

    try {
      const allUsers = await getAllUsers();
      const users = allUsers
        .filter((u) => {
          // Must have an alias to be shown in search results
          if (u.alias === null) return false;

          // Search by alias (partial match, case-insensitive)
          if (u.alias.toLowerCase().includes(searchQuery)) return true;

          // Search by username (partial match, case-insensitive)
          if (
            u.username &&
            u.username.toLowerCase().includes(searchQueryWithoutAt)
          )
            return true;

          // Search by Telegram ID (exact match)
          if (isNumericSearch && u.telegram_id === searchQueryAsNumber)
            return true;

          return false;
        })
        .map((u) => ({
          id: u.id,
          alias: u.alias!,
          role: u.role,
          is_whitelisted: u.is_whitelisted,
        }));

      if (users.length === 0) {
        await ctx.reply(
          `❌ <b>No Results</b>\n\n` +
            `No members found matching "<code>${text}</code>".\n\n` +
            `Try a different search term or use /members to see all.`,
          { parse_mode: "HTML" }
        );
        memberSearchSessions.delete(userId);
        return;
      }

      const totalPages = Math.ceil(users.length / 10);
      const keyboard = createMemberListKeyboard(users, 0, totalPages);

      // Add search button
      const buttonsWithSearch = [
        ...keyboard.inline_keyboard,
        [InlineKeyboard.text("🔍 Search Again", "search_members")],
      ];

      await ctx.reply(
        `🔍 <b>Search Results</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `Found <b>${users.length}</b> member${
            users.length !== 1 ? "s" : ""
          } matching "<code>${text}</code>"\n\n` +
          `Click on an alias to view details:`,
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: buttonsWithSearch,
          },
        }
      );

      memberSearchSessions.delete(userId);
    } catch (error) {
      logger.error("Error in member search", { error });
      await ctx.reply("❌ An error occurred during search.");
      memberSearchSessions.delete(userId);
    }

    return; // Don't pass to next handler
  }

  // Pass to next handler if not in search session
  await next();
});
