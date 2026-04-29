"use strict";
/**
 * Poll Creation Menu Callbacks
 * Handles interactive poll creation with inline keyboard buttons
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.pollCreationMenuCallbacks = void 0;
exports.getPollCreationSession = getPollCreationSession;
exports.clearPollCreationSession = clearPollCreationSession;
exports.setPollCreationSession = setPollCreationSession;
exports.startPollCreation = startPollCreation;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const lruCache_1 = require("../../../../utils/lruCache");
const helpers_1 = require("../shared/helpers");
const auditLog_1 = require("../../../../utils/auditLog");
const telegram_1 = require("../../../../utils/telegram");
exports.pollCreationMenuCallbacks = new grammy_1.Composer();
const pollCreationSessions = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 30 * 60 * 1000, // 30 minutes
});
pollCreationSessions.startAutoCleanup();
/**
 * Export session accessors for external use
 */
function getPollCreationSession(telegramId) {
    return pollCreationSessions.get(telegramId);
}
function clearPollCreationSession(telegramId) {
    pollCreationSessions.delete(telegramId);
}
function setPollCreationSession(telegramId, session) {
    pollCreationSessions.set(telegramId, session);
}
/**
 * Helper to format poll preview message
 */
function formatPollPreview(session) {
    let message = "📊 <b>Poll Builder</b>\n\n";
    // Question
    if (session.question) {
        message += `<b>Question:</b>\n${(0, telegram_1.escapeHtml)(session.question)}\n\n`;
    }
    else {
        message += `<b>Question:</b> <i>Not set</i>\n\n`;
    }
    // Options
    message += `<b>Options:</b>\n`;
    if (session.options.length === 0) {
        message += `<i>No options added</i>\n\n`;
    }
    else {
        session.options.forEach((opt, idx) => {
            const marker = session.isQuizMode && session.correctOptionId === idx ? "✅ " : "";
            message += `${idx + 1}. ${marker}${(0, telegram_1.escapeHtml)(opt)}\n`;
        });
        message += "\n";
    }
    // Settings
    message += `<b>Settings:</b>\n`;
    message += `• Voting: ${session.isAnonymous ? "Anonymous" : "Public"}\n`;
    message += `• Mode: ${session.allowsMultipleAnswers ? "Multiple choice" : "Single choice"}\n`;
    message += `• Type: ${session.isQuizMode ? "Quiz" : "Regular poll"}\n`;
    if (session.isQuizMode) {
        if (session.correctOptionId !== undefined) {
            message += `• Correct answer: Option ${session.correctOptionId + 1}\n`;
        }
        else {
            message += `• Correct answer: <i>Not set</i>\n`;
        }
        if (session.explanation) {
            message += `• Explanation: ${(0, telegram_1.escapeHtml)(session.explanation)}\n`;
        }
    }
    if (session.deadlineMinutes) {
        message += `• Deadline: ${session.deadlineMinutes} minutes\n`;
    }
    // Repost settings
    if (session.autoRepostEnabled && session.repostIntervalMinutes) {
        const interval = formatRepostInterval(session.repostIntervalMinutes);
        message += `• Auto-repost: Every ${interval}\n`;
    }
    else if (session.autoRepostEnabled) {
        message += `• Auto-repost: Enabled (interval not set)\n`;
    }
    return message;
}
/**
 * Helper to create main menu keyboard
 */
function createPollMenuKeyboard(session) {
    const keyboard = new grammy_1.InlineKeyboard();
    // Question button
    keyboard.text(session.question ? "✏️ Edit Question" : "➕ Set Question", "poll:set_question").row();
    // Add option button
    if (session.options.length < 12) {
        keyboard.text("➕ Add Option", "poll:add_option").row();
    }
    // Edit/remove options (show only if options exist)
    if (session.options.length > 0) {
        const optionCount = Math.min(session.options.length, 5);
        for (let i = 0; i < optionCount; i++) {
            const label = `${i + 1}. ${session.options[i].substring(0, 15)}${session.options[i].length > 15 ? "..." : ""}`;
            keyboard.text(label, `poll:edit_option:${i}`);
            // Start a new row after every 2 buttons, or at the end
            if (i % 2 === 1 || i === optionCount - 1) {
                keyboard.row();
            }
        }
    }
    // Settings row 1: Voting type
    keyboard.text(session.isAnonymous ? "🔒 Anonymous" : "🔓 Public", "poll:toggle_anonymous").text(session.allowsMultipleAnswers ? "☑️ Multiple" : "◻️ Single", "poll:toggle_multiple").row();
    // Settings row 2: Quiz mode
    keyboard.text(session.isQuizMode ? "🎓 Quiz Mode ON" : "📊 Regular Poll", "poll:toggle_quiz").row();
    // Quiz settings (only if quiz mode is on)
    if (session.isQuizMode) {
        keyboard.text(session.correctOptionId !== undefined
            ? `✅ Correct: #${session.correctOptionId + 1}`
            : "⚠️ Set Correct Answer", "poll:set_correct").row();
        keyboard.text(session.explanation ? "✏️ Edit Explanation" : "➕ Add Explanation", "poll:set_explanation").row();
    }
    // Deadline
    keyboard.text(session.deadlineMinutes
        ? `⏰ Deadline: ${session.deadlineMinutes}m`
        : "⏰ Set Deadline", "poll:set_deadline").row();
    // Auto-repost
    keyboard.text(session.autoRepostEnabled && session.repostIntervalMinutes
        ? `🔄 Auto-repost: ${formatRepostInterval(session.repostIntervalMinutes)}`
        : session.autoRepostEnabled
            ? "🔄 Auto-repost: Set interval"
            : "🔄 Enable Auto-repost", "poll:configure_repost").row();
    // Action buttons
    const canSend = session.question && session.options.length >= 2 &&
        (!session.isQuizMode || session.correctOptionId !== undefined);
    if (canSend) {
        keyboard.text("✅ Send Poll", "poll:send").row();
    }
    keyboard.text("❌ Cancel", "poll:cancel");
    return keyboard;
}
/**
 * Show or refresh the poll creation menu
 */
async function showPollMenu(ctx, session) {
    const message = formatPollPreview(session);
    const keyboard = createPollMenuKeyboard(session);
    if (ctx.callbackQuery) {
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    else {
        await ctx.reply(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
}
/**
 * Set question - prompt for text input
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:set_question", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id) || {
        options: [],
        isAnonymous: true,
        allowsMultipleAnswers: false,
        isQuizMode: false,
        autoRepostEnabled: false,
    };
    session.awaitingInput = "question";
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Send poll question");
    await ctx.reply("📝 <b>Enter Poll Question</b>\n\n" +
        "Send the question for your poll (max 300 characters).\n\n" +
        "Send /cancel to abort.", { parse_mode: "HTML" });
});
/**
 * Add option - prompt for text input
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:add_option", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    if (session.options.length >= 12) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Max 12 options");
        return;
    }
    session.awaitingInput = "option";
    session.editingOptionIndex = undefined;
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Send option text");
    await ctx.reply(`📝 <b>Add Option #${session.options.length + 1}</b>\n\n` +
        "Send the option text (max 100 characters).\n\n" +
        "Send /cancel to abort.", { parse_mode: "HTML" });
});
/**
 * Edit option - show edit/delete menu
 */
exports.pollCreationMenuCallbacks.callbackQuery(/^poll:edit_option:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    const optionIndex = parseInt(ctx.match[1]);
    if (optionIndex < 0 || optionIndex >= session.options.length) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Invalid option");
        return;
    }
    const option = session.options[optionIndex];
    const isCorrectAnswer = session.isQuizMode && session.correctOptionId === optionIndex;
    await (0, helpers_1.safeEditMessageText)(ctx, `<b>Option #${optionIndex + 1}</b>\n\n` +
        `${(0, telegram_1.escapeHtml)(option)}\n\n` +
        (isCorrectAnswer ? "✅ <i>This is the correct answer</i>\n\n" : "") +
        "What would you like to do?", {
        parse_mode: "HTML",
        reply_markup: (() => {
            const kb = new grammy_1.InlineKeyboard()
                .text("✏️ Edit Text", `poll:edit_option_text:${optionIndex}`)
                .row()
                .text("🗑️ Delete", `poll:delete_option:${optionIndex}`)
                .row();
            if (session.isQuizMode && !isCorrectAnswer) {
                kb.text("✅ Mark Correct", `poll:mark_correct:${optionIndex}`).row();
            }
            kb.text("« Back", "poll:back_to_menu");
            return kb;
        })(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Edit option text
 */
exports.pollCreationMenuCallbacks.callbackQuery(/^poll:edit_option_text:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    const optionIndex = parseInt(ctx.match[1]);
    session.awaitingInput = "option";
    session.editingOptionIndex = optionIndex;
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Send new text");
    await ctx.reply(`📝 <b>Edit Option #${optionIndex + 1}</b>\n\n` +
        `Current: ${(0, telegram_1.escapeHtml)(session.options[optionIndex])}\n\n` +
        "Send the new option text (max 100 characters).\n\n" +
        "Send /cancel to abort.", { parse_mode: "HTML" });
});
/**
 * Delete option
 */
exports.pollCreationMenuCallbacks.callbackQuery(/^poll:delete_option:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    const optionIndex = parseInt(ctx.match[1]);
    session.options.splice(optionIndex, 1);
    // Adjust correct answer index if needed
    if (session.correctOptionId !== undefined) {
        if (session.correctOptionId === optionIndex) {
            session.correctOptionId = undefined;
        }
        else if (session.correctOptionId > optionIndex) {
            session.correctOptionId--;
        }
    }
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Option deleted");
    await showPollMenu(ctx, session);
});
/**
 * Mark option as correct answer
 */
exports.pollCreationMenuCallbacks.callbackQuery(/^poll:mark_correct:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session || !session.isQuizMode) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Invalid state");
        return;
    }
    const optionIndex = parseInt(ctx.match[1]);
    session.correctOptionId = optionIndex;
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Correct answer set");
    await showPollMenu(ctx, session);
});
/**
 * Back to main menu
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:back_to_menu", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    await (0, helpers_1.safeAnswerCallback)(ctx);
    await showPollMenu(ctx, session);
});
/**
 * Toggle anonymous voting
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:toggle_anonymous", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    session.isAnonymous = !session.isAnonymous;
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, session.isAnonymous ? "Anonymous" : "Public");
    await showPollMenu(ctx, session);
});
/**
 * Toggle multiple choice
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:toggle_multiple", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    session.allowsMultipleAnswers = !session.allowsMultipleAnswers;
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, session.allowsMultipleAnswers ? "Multiple choice" : "Single choice");
    await showPollMenu(ctx, session);
});
/**
 * Toggle quiz mode
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:toggle_quiz", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    session.isQuizMode = !session.isQuizMode;
    // Clear quiz-specific settings when disabling quiz mode
    if (!session.isQuizMode) {
        session.correctOptionId = undefined;
        session.explanation = undefined;
    }
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, session.isQuizMode ? "Quiz mode ON" : "Regular poll");
    await showPollMenu(ctx, session);
});
/**
 * Set correct answer - show option picker
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:set_correct", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session || !session.isQuizMode) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Invalid state");
        return;
    }
    if (session.options.length === 0) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Add options first");
        return;
    }
    const kb = new grammy_1.InlineKeyboard();
    session.options.forEach((opt, idx) => {
        kb.text(`${idx + 1}. ${opt.substring(0, 30)}${opt.length > 30 ? "..." : ""}`, `poll:mark_correct:${idx}`).row();
    });
    kb.text("« Back", "poll:back_to_menu");
    await (0, helpers_1.safeEditMessageText)(ctx, "<b>Select Correct Answer</b>\n\nChoose which option is the correct answer:", {
        parse_mode: "HTML",
        reply_markup: kb,
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Set explanation - prompt for text input
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:set_explanation", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session || !session.isQuizMode) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Invalid state");
        return;
    }
    session.awaitingInput = "explanation";
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Send explanation");
    await ctx.reply("📝 <b>Quiz Explanation</b>\n\n" +
        "Send the explanation that will be shown after answering (max 200 characters).\n\n" +
        "Send /cancel to abort or /clear to remove existing explanation.", { parse_mode: "HTML" });
});
/**
 * Set deadline - prompt for number input
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:set_deadline", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    session.awaitingInput = "deadline";
    setPollCreationSession(user.telegram_id, session);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Send deadline");
    await ctx.reply("⏰ <b>Poll Deadline</b>\n\n" +
        "Send the number of minutes before the poll auto-closes (1-10080 = 7 days).\n\n" +
        "Examples:\n• 60 = 1 hour\n• 1440 = 1 day\n• 10080 = 7 days\n\n" +
        "Send /cancel to abort or /clear to remove deadline.", { parse_mode: "HTML" });
});
/**
 * Send poll - validate and enqueue
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:send", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    // Validate
    if (!session.question || session.question.length === 0) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Question required");
        return;
    }
    if (session.options.length < 2) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Need at least 2 options");
        return;
    }
    if (session.isQuizMode && session.correctOptionId === undefined) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Set correct answer for quiz");
        return;
    }
    try {
        // Prepare poll data
        const pollData = {
            pollQuestion: session.question,
            pollOptions: session.options,
            isAnonymous: session.isAnonymous,
            allowsMultipleAnswers: session.allowsMultipleAnswers,
            type: session.isQuizMode ? "quiz" : "regular",
            correctOptionId: session.correctOptionId,
            explanation: session.explanation,
            closeDate: session.deadlineMinutes
                ? Math.floor(Date.now() / 1000) + session.deadlineMinutes * 60
                : undefined,
            // Repost settings
            repostIntervalMinutes: session.repostIntervalMinutes,
            autoRepostEnabled: session.autoRepostEnabled,
        };
        // Enqueue job
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "sendPoll",
            data: pollData,
            createdAt: Date.now(),
        });
        if (result.success) {
            clearPollCreationSession(user.telegram_id);
            const pollTypeDesc = pollData.type === "quiz" ? "Quiz" : "Poll";
            const message = `✅ <b>${pollTypeDesc} - Job Queued</b>\n\n` +
                `Your poll has been queued for delivery.\n\n` +
                `<b>Question:</b> ${(0, telegram_1.escapeHtml)(session.question)}\n` +
                `<b>Options:</b> ${session.options.length}\n\n` +
                `Job ID: <code>${result.jobId}</code>\n\n` +
                `The poll will be sent to all active users shortly.`;
            await (0, helpers_1.safeEditMessageText)(ctx, message, { parse_mode: "HTML" });
            await (0, helpers_1.safeAnswerCallback)(ctx, "Poll queued!");
            logger_1.logger.info(`Admin ${user.alias} queued poll via interactive menu`, {
                jobId: result.jobId,
                question: session.question.substring(0, 50),
                optionCount: session.options.length,
                type: pollData.type,
            });
            await (0, auditLog_1.auditAdminAction)(user.alias, "Poll Queued (Interactive)", `"${session.question.substring(0, 50)}${session.question.length > 50 ? "..." : ""}" with ${session.options.length} options`);
        }
        else {
            throw new Error(result.error || "Failed to enqueue job");
        }
    }
    catch (error) {
        logger_1.logger.error("Error sending poll from interactive menu", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error occurred");
        await ctx.reply("❌ An error occurred while queueing the poll. Please try again.");
    }
});
/**
 * Cancel poll creation
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:cancel", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    clearPollCreationSession(user.telegram_id);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Cancelled");
    try {
        await ctx.deleteMessage();
    }
    catch (error) {
        logger_1.logger.debug("Failed to delete menu message", { error });
    }
    await ctx.reply("❌ Poll creation cancelled.");
});
/**
 * Helper to start or resume poll creation session
 */
async function startPollCreation(ctx) {
    const user = ctx.dbUser;
    // Check for existing session first
    let session = getPollCreationSession(user.telegram_id);
    // Create new session if none exists
    if (!session) {
        session = {
            options: [],
            isAnonymous: true,
            allowsMultipleAnswers: false,
            isQuizMode: false,
            autoRepostEnabled: false,
        };
        setPollCreationSession(user.telegram_id, session);
    }
    await showPollMenu(ctx, session);
}
/**
 * Configure repost settings - show interval picker
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:configure_repost", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "<b>Auto-Repost Configuration</b>\n\n" +
        "Choose repost interval:\n\n" +
        "<i>The poll will be reposted to all active users automatically.</i>\n" +
        "<i>Maximum 10 reposts per poll.</i>", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("⏱️ Hourly", "poll:repost_interval:60")
            .row()
            .text("⏱️ Every 3 hours", "poll:repost_interval:180")
            .row()
            .text("⏱️ Every 6 hours", "poll:repost_interval:360")
            .row()
            .text("⏱️ Daily (24h)", "poll:repost_interval:1440")
            .row()
            .text("✏️ Custom interval", "poll:repost_interval:custom")
            .row()
            .text("❌ Disable Auto-repost", "poll:repost_interval:disable")
            .row()
            .text("« Back", "poll:back_to_menu"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Set repost interval
 */
exports.pollCreationMenuCallbacks.callbackQuery(/^poll:repost_interval:(60|180|360|1440|custom|disable)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    const choice = ctx.match[1];
    if (choice === "disable") {
        session.autoRepostEnabled = false;
        session.repostIntervalMinutes = undefined;
        setPollCreationSession(user.telegram_id, session);
        await (0, helpers_1.safeAnswerCallback)(ctx, "Auto-repost disabled");
        await showPollMenu(ctx, session);
    }
    else if (choice === "custom") {
        session.awaitingInput = "repostInterval";
        setPollCreationSession(user.telegram_id, session);
        await (0, helpers_1.safeAnswerCallback)(ctx, "Send custom interval");
        await ctx.reply("⏱️ <b>Custom Repost Interval</b>\n\n" +
            "Send the interval in minutes (minimum 60 = 1 hour).\n\n" +
            "Examples:\n• 60 = hourly\n• 180 = every 3 hours\n• 720 = every 12 hours\n\n" +
            "Send /cancel to abort.", { parse_mode: "HTML" });
    }
    else {
        const minutes = parseInt(choice, 10);
        session.autoRepostEnabled = true;
        session.repostIntervalMinutes = minutes;
        setPollCreationSession(user.telegram_id, session);
        await (0, helpers_1.safeAnswerCallback)(ctx, `Auto-repost: Every ${formatRepostInterval(minutes)}`);
        await showPollMenu(ctx, session);
    }
});
/**
 * Back to main menu
 */
exports.pollCreationMenuCallbacks.callbackQuery("poll:back_to_menu", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = getPollCreationSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    await showPollMenu(ctx, session);
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Helper: Format repost interval for display
 */
function formatRepostInterval(minutes) {
    if (minutes < 60)
        return `${minutes}m`;
    if (minutes === 60)
        return "1h";
    if (minutes < 1440) {
        const hours = minutes / 60;
        return hours % 1 === 0 ? `${hours}h` : `${minutes}m`;
    }
    const days = minutes / 1440;
    return days % 1 === 0 ? `${days}d` : `${Math.floor(days)}d ${(minutes % 1440) / 60}h`;
}
