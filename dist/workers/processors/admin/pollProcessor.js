"use strict";
/**
 * Poll Processor
 * Handles sending new polls and reposting existing polls
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.processSendPollOperation = processSendPollOperation;
exports.processRepostPollOperation = processRepostPollOperation;
const botClient_1 = require("../../shared/botClient");
const user_1 = require("../../../bot/services/user");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const progressBar_1 = require("../../../utils/progressBar");
const telegram_1 = require("../../../utils/telegram");
const rateLimit_1 = require("../../../bot/services/rateLimit");
const pollService_1 = require("../../../bot/services/pollService");
const voteService_1 = require("../../../bot/services/voteService");
const pollFormatter_1 = require("../../../bot/services/pollFormatter");
/**
 * Process sendPoll operation
 * Sends a poll to all active users
 */
async function processSendPollOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    // Validate required fields
    if (!data.data?.pollQuestion ||
        !data.data?.pollOptions ||
        data.data.pollOptions.length < 2) {
        throw new Error("Poll question and at least 2 options are required");
    }
    const { pollQuestion, pollOptions, isAnonymous = true, allowsMultipleAnswers = false, type = "regular", correctOptionId, explanation, closeDate, } = data.data;
    try {
        // Create poll record in database
        const pollRecord = await (0, pollService_1.createPoll)({
            createdByUserId: data.adminUserId,
            createdByAlias: data.adminAlias,
            question: pollQuestion,
            options: pollOptions,
            isAnonymous,
            allowsMultipleAnswers,
            pollType: type,
            correctOptionId,
            explanation,
            closeDate,
            jobId: job.id?.toString(),
        });
        logger_1.logger.info(`Created poll record ${pollRecord.id} for job ${job.id}`);
        // Get all active users
        const users = await (0, user_1.getAllUsers)();
        const activeUsers = users.filter((u) => u.alias && !u.is_banned);
        let sentCount = 0;
        let failCount = 0;
        // Send initial status message
        const statusMsg = await telegram.sendMessage(data.adminChatId, `📊 <b>Sending Poll...</b>\n\n` +
            `Question: ${(0, telegram_1.escapeHtml)(pollQuestion)}\n` +
            `Options: ${pollOptions.length}\n\n` +
            `This may take a moment. Please wait...`, { parse_mode: "HTML" });
        let lastUpdate = 0;
        const startTime = Date.now();
        // Format poll message (initial state with no votes)
        const pollMessage = (0, pollFormatter_1.formatPollMessage)(pollRecord);
        const pollKeyboard = (0, pollFormatter_1.createPollKeyboard)(pollRecord.id, pollRecord);
        // Send poll to each active user
        for (const u of activeUsers) {
            try {
                await (0, rateLimit_1.sendMessageRateLimited)(telegram, u.telegram_id, pollMessage, {
                    parse_mode: "HTML",
                    reply_markup: pollKeyboard,
                });
                sentCount++;
                // Update progress
                if ((0, progressBar_1.shouldUpdateProgress)(sentCount, activeUsers.length, lastUpdate)) {
                    lastUpdate = sentCount;
                    try {
                        const progressBar = (0, progressBar_1.createProgressBar)(sentCount, activeUsers.length, 20, true, startTime);
                        await telegram.editMessageText(data.adminChatId, statusMsg.message_id, `📊 <b>Sending Poll...</b>\n\n` +
                            `${progressBar}\n\n` +
                            `📊 <b>Statistics:</b>\n` +
                            `  ✓ Sent: ${sentCount}\n` +
                            `  ✗ Failed: ${failCount}`, { parse_mode: "HTML" });
                    }
                    catch (error) {
                        // Ignore edit errors
                    }
                }
            }
            catch (error) {
                failCount++;
                logger_1.logger.debug(`Failed to send poll to user ${u.id}`, { error });
            }
        }
        // Update poll record with delivery statistics
        await (0, pollService_1.updatePollDeliveryStats)(pollRecord.id, sentCount, failCount);
        // Update status with final results
        await telegram.editMessageText(data.adminChatId, statusMsg.message_id, `✅ <b>Poll Delivered!</b>\n\n` +
            `📊 <b>Statistics:</b>\n` +
            `  • Total active users: ${activeUsers.length}\n` +
            `  • Successfully sent: ${sentCount}\n` +
            `  • Failed: ${failCount}\n\n` +
            `Poll ID: <code>${pollRecord.id}</code>`, { parse_mode: "HTML" });
        await (0, auditLog_1.auditAdminAction)(data.adminAlias, "Poll Sent", `"${pollQuestion.substring(0, 50)}${pollQuestion.length > 50 ? "..." : ""}" with ${pollOptions.length} options (Poll ID: ${pollRecord.id})`);
        logger_1.logger.info(`Poll sent by admin ${data.adminAlias}`, {
            pollId: pollRecord.id,
            sentCount,
            failCount,
            activeUsers: activeUsers.length,
            question: pollQuestion.substring(0, 100),
        });
    }
    catch (error) {
        logger_1.logger.error("Error sending poll", { error });
        // Send error message to admin
        try {
            await telegram.sendMessage(data.adminChatId, "❌ An error occurred while sending the poll.", { parse_mode: "HTML" });
        }
        catch (sendError) {
            logger_1.logger.error("Failed to send error message to admin", { sendError });
        }
        throw error;
    }
}
/**
 * Process repostPoll operation
 * Reposts an existing poll to all active users with current vote counts
 */
async function processRepostPollOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    if (!data.data?.pollId) {
        throw new Error("Poll ID is required for repost operation");
    }
    const pollId = data.data.pollId;
    const isManualRepost = data.data.isManualRepost ?? false;
    try {
        const poll = await (0, pollService_1.getPollById)(pollId);
        if (!poll) {
            throw new Error(`Poll ${pollId} not found`);
        }
        // Validate poll can be reposted
        const validation = await (0, pollService_1.canRepostPoll)(pollId);
        if (!validation.allowed) {
            if (data.adminChatId) {
                await telegram.sendMessage(data.adminChatId, `❌ Cannot repost poll #${pollId}: ${validation.reason}`, { parse_mode: "HTML" });
            }
            return;
        }
        // Get all active users
        const users = await (0, user_1.getAllUsers)();
        const activeUsers = users.filter((u) => u.alias && !u.is_banned);
        let sentCount = 0;
        let failCount = 0;
        // Send status message if manual repost
        let statusMsg;
        if (isManualRepost && data.adminChatId) {
            statusMsg = await telegram.sendMessage(data.adminChatId, `🔄 <b>Reposting Poll #${pollId}...</b>\n\n` +
                `Question: ${(0, telegram_1.escapeHtml)(poll.question)}\n\n` +
                `This may take a moment. Please wait...`, { parse_mode: "HTML" });
        }
        // Get current results
        const results = await (0, voteService_1.getPollResults)(pollId);
        let lastUpdate = 0;
        const startTime = Date.now();
        // Format poll message with current votes + repost timestamp
        const repostTimestamp = new Date().toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
        const pollMessage = (0, pollFormatter_1.formatPollMessage)(poll, results || undefined) +
            `\n\n🔄 <i>Reposted at ${repostTimestamp}</i>`;
        const pollKeyboard = (0, pollFormatter_1.createPollKeyboard)(pollId, poll);
        // Send poll to each active user
        for (const u of activeUsers) {
            try {
                await (0, rateLimit_1.sendMessageRateLimited)(telegram, u.telegram_id, pollMessage, {
                    parse_mode: "HTML",
                    reply_markup: pollKeyboard,
                });
                sentCount++;
                // Update progress (manual repost only)
                if (isManualRepost &&
                    statusMsg &&
                    (0, progressBar_1.shouldUpdateProgress)(sentCount, activeUsers.length, lastUpdate)) {
                    lastUpdate = sentCount;
                    try {
                        const progressBar = (0, progressBar_1.createProgressBar)(sentCount, activeUsers.length, 20, true, startTime);
                        await telegram.editMessageText(data.adminChatId, statusMsg.message_id, `🔄 <b>Reposting Poll #${pollId}...</b>\n\n` +
                            `${progressBar}\n\n` +
                            `📊 <b>Statistics:</b>\n` +
                            `  ✓ Sent: ${sentCount}\n` +
                            `  ✗ Failed: ${failCount}`, { parse_mode: "HTML" });
                    }
                    catch (error) {
                        // Ignore edit errors
                    }
                }
            }
            catch (error) {
                failCount++;
                logger_1.logger.debug(`Failed to repost poll to user ${u.id}`, { error });
            }
        }
        // Record repost in database
        await (0, pollService_1.recordPollRepost)(pollId);
        // Update status with final results (manual repost only)
        if (isManualRepost && statusMsg && data.adminChatId) {
            await telegram.editMessageText(data.adminChatId, statusMsg.message_id, `✅ <b>Poll #${pollId} Reposted!</b>\n\n` +
                `📊 <b>Statistics:</b>\n` +
                `  • Total active users: ${activeUsers.length}\n` +
                `  • Successfully sent: ${sentCount}\n` +
                `  • Failed: ${failCount}\n\n` +
                `Repost count: ${poll.repost_count + 1}/${poll.max_reposts}`, { parse_mode: "HTML" });
        }
        const repostType = isManualRepost ? "Manual" : "Auto";
        await (0, auditLog_1.auditAdminAction)(data.adminAlias, `${repostType} Poll Repost`, `Poll #${pollId} - "${poll.question.substring(0, 50)}${poll.question.length > 50 ? "..." : ""}" (${poll.repost_count + 1}/${poll.max_reposts})`);
        logger_1.logger.info(`${repostType} repost of poll ${pollId} by ${data.adminAlias}`, {
            pollId,
            sentCount,
            failCount,
            activeUsers: activeUsers.length,
            repostCount: poll.repost_count + 1,
        });
    }
    catch (error) {
        logger_1.logger.error("Error reposting poll", { error, pollId });
        // Send error message to admin
        if (data.adminChatId) {
            try {
                await telegram.sendMessage(data.adminChatId, `❌ An error occurred while reposting poll #${pollId}.`, { parse_mode: "HTML" });
            }
            catch (sendError) {
                logger_1.logger.error("Failed to send error message to admin", { sendError });
            }
        }
        throw error;
    }
}
