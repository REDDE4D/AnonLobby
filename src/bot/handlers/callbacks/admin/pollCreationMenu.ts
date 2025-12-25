/**
 * Poll Creation Menu Callbacks
 * Handles interactive poll creation with inline keyboard buttons
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { LRUCache } from "../../../../utils/lruCache";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../shared/helpers";
import { auditAdminAction } from "../../../../utils/auditLog";

export const pollCreationMenuCallbacks = new Composer<BotContext>();

// Session storage for poll creation
export interface PollCreationSession {
  question?: string;
  options: string[];
  isAnonymous: boolean;
  allowsMultipleAnswers: boolean;
  isQuizMode: boolean;
  correctOptionId?: number; // 0-based index
  explanation?: string;
  deadlineMinutes?: number;
  // Reposting settings
  repostIntervalMinutes?: number;
  autoRepostEnabled: boolean;
  awaitingInput?: "question" | "option" | "explanation" | "deadline" | "repostInterval";
  editingOptionIndex?: number; // For editing existing options
}

const pollCreationSessions = new LRUCache<number, PollCreationSession>({
  maxSize: 1000,
  ttlMs: 30 * 60 * 1000, // 30 minutes
});

pollCreationSessions.startAutoCleanup();

/**
 * Export session accessors for external use
 */
export function getPollCreationSession(
  telegramId: number
): PollCreationSession | undefined {
  return pollCreationSessions.get(telegramId);
}

export function clearPollCreationSession(telegramId: number): void {
  pollCreationSessions.delete(telegramId);
}

export function setPollCreationSession(
  telegramId: number,
  session: PollCreationSession
): void {
  pollCreationSessions.set(telegramId, session);
}

/**
 * Helper to format poll preview message
 */
function formatPollPreview(session: PollCreationSession): string {
  let message = "📊 <b>Poll Builder</b>\n\n";

  // Question
  if (session.question) {
    message += `<b>Question:</b>\n${escapeHtml(session.question)}\n\n`;
  } else {
    message += `<b>Question:</b> <i>Not set</i>\n\n`;
  }

  // Options
  message += `<b>Options:</b>\n`;
  if (session.options.length === 0) {
    message += `<i>No options added</i>\n\n`;
  } else {
    session.options.forEach((opt, idx) => {
      const marker = session.isQuizMode && session.correctOptionId === idx ? "✅ " : "";
      message += `${idx + 1}. ${marker}${escapeHtml(opt)}\n`;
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
    } else {
      message += `• Correct answer: <i>Not set</i>\n`;
    }
    if (session.explanation) {
      message += `• Explanation: ${escapeHtml(session.explanation)}\n`;
    }
  }

  if (session.deadlineMinutes) {
    message += `• Deadline: ${session.deadlineMinutes} minutes\n`;
  }

  // Repost settings
  if (session.autoRepostEnabled && session.repostIntervalMinutes) {
    const interval = formatRepostInterval(session.repostIntervalMinutes);
    message += `• Auto-repost: Every ${interval}\n`;
  } else if (session.autoRepostEnabled) {
    message += `• Auto-repost: Enabled (interval not set)\n`;
  }

  return message;
}

/**
 * Helper to create main menu keyboard
 */
function createPollMenuKeyboard(session: PollCreationSession) {
  const buttons: any[][] = [];

  // Question button
  buttons.push([
    Markup.button.callback(
      session.question ? "✏️ Edit Question" : "➕ Set Question",
      "poll:set_question"
    ),
  ]);

  // Add option button
  if (session.options.length < 10) {
    buttons.push([
      Markup.button.callback("➕ Add Option", "poll:add_option"),
    ]);
  }

  // Edit/remove options (show only if options exist)
  if (session.options.length > 0) {
    const optionButtons = [];
    for (let i = 0; i < Math.min(session.options.length, 5); i++) {
      const label = `${i + 1}. ${session.options[i].substring(0, 15)}${session.options[i].length > 15 ? "..." : ""}`;
      optionButtons.push(
        Markup.button.callback(label, `poll:edit_option:${i}`)
      );
    }

    // Show in rows of 2
    for (let i = 0; i < optionButtons.length; i += 2) {
      buttons.push(optionButtons.slice(i, i + 2));
    }
  }

  // Settings row 1: Voting type
  buttons.push([
    Markup.button.callback(
      session.isAnonymous ? "🔒 Anonymous" : "🔓 Public",
      "poll:toggle_anonymous"
    ),
    Markup.button.callback(
      session.allowsMultipleAnswers ? "☑️ Multiple" : "◻️ Single",
      "poll:toggle_multiple"
    ),
  ]);

  // Settings row 2: Quiz mode
  buttons.push([
    Markup.button.callback(
      session.isQuizMode ? "🎓 Quiz Mode ON" : "📊 Regular Poll",
      "poll:toggle_quiz"
    ),
  ]);

  // Quiz settings (only if quiz mode is on)
  if (session.isQuizMode) {
    buttons.push([
      Markup.button.callback(
        session.correctOptionId !== undefined
          ? `✅ Correct: #${session.correctOptionId + 1}`
          : "⚠️ Set Correct Answer",
        "poll:set_correct"
      ),
    ]);
    buttons.push([
      Markup.button.callback(
        session.explanation ? "✏️ Edit Explanation" : "➕ Add Explanation",
        "poll:set_explanation"
      ),
    ]);
  }

  // Deadline
  buttons.push([
    Markup.button.callback(
      session.deadlineMinutes
        ? `⏰ Deadline: ${session.deadlineMinutes}m`
        : "⏰ Set Deadline",
      "poll:set_deadline"
    ),
  ]);

  // Auto-repost
  buttons.push([
    Markup.button.callback(
      session.autoRepostEnabled && session.repostIntervalMinutes
        ? `🔄 Auto-repost: ${formatRepostInterval(session.repostIntervalMinutes)}`
        : session.autoRepostEnabled
        ? "🔄 Auto-repost: Set interval"
        : "🔄 Enable Auto-repost",
      "poll:configure_repost"
    ),
  ]);

  // Action buttons
  const canSend = session.question && session.options.length >= 2 &&
                  (!session.isQuizMode || session.correctOptionId !== undefined);

  if (canSend) {
    buttons.push([
      Markup.button.callback("✅ Send Poll", "poll:send"),
    ]);
  }

  buttons.push([
    Markup.button.callback("❌ Cancel", "poll:cancel"),
  ]);

  return Markup.inlineKeyboard(buttons);
}

/**
 * Show or refresh the poll creation menu
 */
async function showPollMenu(ctx: any, session: PollCreationSession) {
  const message = formatPollPreview(session);
  const keyboard = createPollMenuKeyboard(session);

  if (ctx.callbackQuery) {
    await safeEditMessageText(
      ctx,
      message,
      {
        parse_mode: "HTML",
        reply_markup: keyboard.reply_markup,
      }
    );
  } else {
    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: keyboard.reply_markup,
    });
  }
}

/**
 * Set question - prompt for text input
 */
pollCreationMenuCallbacks.action("poll:set_question", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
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

  await safeAnswerCallback(ctx, "Send poll question");
  await ctx.reply(
    "📝 <b>Enter Poll Question</b>\n\n" +
      "Send the question for your poll (max 300 characters).\n\n" +
      "Send /cancel to abort.",
    { parse_mode: "HTML" }
  );
});

/**
 * Add option - prompt for text input
 */
pollCreationMenuCallbacks.action("poll:add_option", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  if (session.options.length >= 10) {
    await safeAnswerCallback(ctx, "❌ Max 10 options");
    return;
  }

  session.awaitingInput = "option";
  session.editingOptionIndex = undefined;
  setPollCreationSession(user.telegram_id, session);

  await safeAnswerCallback(ctx, "Send option text");
  await ctx.reply(
    `📝 <b>Add Option #${session.options.length + 1}</b>\n\n` +
      "Send the option text (max 100 characters).\n\n" +
      "Send /cancel to abort.",
    { parse_mode: "HTML" }
  );
});

/**
 * Edit option - show edit/delete menu
 */
pollCreationMenuCallbacks.action(/^poll:edit_option:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  const optionIndex = parseInt(ctx.match[1]);
  if (optionIndex < 0 || optionIndex >= session.options.length) {
    await safeAnswerCallback(ctx, "❌ Invalid option");
    return;
  }

  const option = session.options[optionIndex];
  const isCorrectAnswer = session.isQuizMode && session.correctOptionId === optionIndex;

  await safeEditMessageText(
    ctx,
    `<b>Option #${optionIndex + 1}</b>\n\n` +
      `${escapeHtml(option)}\n\n` +
      (isCorrectAnswer ? "✅ <i>This is the correct answer</i>\n\n" : "") +
      "What would you like to do?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("✏️ Edit Text", `poll:edit_option_text:${optionIndex}`)],
        [Markup.button.callback("🗑️ Delete", `poll:delete_option:${optionIndex}`)],
        session.isQuizMode && !isCorrectAnswer
          ? [Markup.button.callback("✅ Mark Correct", `poll:mark_correct:${optionIndex}`)]
          : [],
        [Markup.button.callback("« Back", "poll:back_to_menu")],
      ].filter(row => row.length > 0)).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Edit option text
 */
pollCreationMenuCallbacks.action(/^poll:edit_option_text:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  const optionIndex = parseInt(ctx.match[1]);
  session.awaitingInput = "option";
  session.editingOptionIndex = optionIndex;
  setPollCreationSession(user.telegram_id, session);

  await safeAnswerCallback(ctx, "Send new text");
  await ctx.reply(
    `📝 <b>Edit Option #${optionIndex + 1}</b>\n\n` +
      `Current: ${escapeHtml(session.options[optionIndex])}\n\n` +
      "Send the new option text (max 100 characters).\n\n" +
      "Send /cancel to abort.",
    { parse_mode: "HTML" }
  );
});

/**
 * Delete option
 */
pollCreationMenuCallbacks.action(/^poll:delete_option:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  const optionIndex = parseInt(ctx.match[1]);
  session.options.splice(optionIndex, 1);

  // Adjust correct answer index if needed
  if (session.correctOptionId !== undefined) {
    if (session.correctOptionId === optionIndex) {
      session.correctOptionId = undefined;
    } else if (session.correctOptionId > optionIndex) {
      session.correctOptionId--;
    }
  }

  setPollCreationSession(user.telegram_id, session);

  await safeAnswerCallback(ctx, "Option deleted");
  await showPollMenu(ctx, session);
});

/**
 * Mark option as correct answer
 */
pollCreationMenuCallbacks.action(/^poll:mark_correct:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session || !session.isQuizMode) {
    await safeAnswerCallback(ctx, "❌ Invalid state");
    return;
  }

  const optionIndex = parseInt(ctx.match[1]);
  session.correctOptionId = optionIndex;
  setPollCreationSession(user.telegram_id, session);

  await safeAnswerCallback(ctx, "Correct answer set");
  await showPollMenu(ctx, session);
});

/**
 * Back to main menu
 */
pollCreationMenuCallbacks.action("poll:back_to_menu", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  await safeAnswerCallback(ctx);
  await showPollMenu(ctx, session);
});

/**
 * Toggle anonymous voting
 */
pollCreationMenuCallbacks.action("poll:toggle_anonymous", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  session.isAnonymous = !session.isAnonymous;
  setPollCreationSession(user.telegram_id, session);

  await safeAnswerCallback(ctx, session.isAnonymous ? "Anonymous" : "Public");
  await showPollMenu(ctx, session);
});

/**
 * Toggle multiple choice
 */
pollCreationMenuCallbacks.action("poll:toggle_multiple", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  session.allowsMultipleAnswers = !session.allowsMultipleAnswers;
  setPollCreationSession(user.telegram_id, session);

  await safeAnswerCallback(ctx, session.allowsMultipleAnswers ? "Multiple choice" : "Single choice");
  await showPollMenu(ctx, session);
});

/**
 * Toggle quiz mode
 */
pollCreationMenuCallbacks.action("poll:toggle_quiz", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  session.isQuizMode = !session.isQuizMode;

  // Clear quiz-specific settings when disabling quiz mode
  if (!session.isQuizMode) {
    session.correctOptionId = undefined;
    session.explanation = undefined;
  }

  setPollCreationSession(user.telegram_id, session);

  await safeAnswerCallback(ctx, session.isQuizMode ? "Quiz mode ON" : "Regular poll");
  await showPollMenu(ctx, session);
});

/**
 * Set correct answer - show option picker
 */
pollCreationMenuCallbacks.action("poll:set_correct", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session || !session.isQuizMode) {
    await safeAnswerCallback(ctx, "❌ Invalid state");
    return;
  }

  if (session.options.length === 0) {
    await safeAnswerCallback(ctx, "❌ Add options first");
    return;
  }

  const buttons = session.options.map((opt, idx) => [
    Markup.button.callback(
      `${idx + 1}. ${opt.substring(0, 30)}${opt.length > 30 ? "..." : ""}`,
      `poll:mark_correct:${idx}`
    ),
  ]);

  buttons.push([Markup.button.callback("« Back", "poll:back_to_menu")]);

  await safeEditMessageText(
    ctx,
    "<b>Select Correct Answer</b>\n\nChoose which option is the correct answer:",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Set explanation - prompt for text input
 */
pollCreationMenuCallbacks.action("poll:set_explanation", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session || !session.isQuizMode) {
    await safeAnswerCallback(ctx, "❌ Invalid state");
    return;
  }

  session.awaitingInput = "explanation";
  setPollCreationSession(user.telegram_id, session);

  await safeAnswerCallback(ctx, "Send explanation");
  await ctx.reply(
    "📝 <b>Quiz Explanation</b>\n\n" +
      "Send the explanation that will be shown after answering (max 200 characters).\n\n" +
      "Send /cancel to abort or /clear to remove existing explanation.",
    { parse_mode: "HTML" }
  );
});

/**
 * Set deadline - prompt for number input
 */
pollCreationMenuCallbacks.action("poll:set_deadline", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  session.awaitingInput = "deadline";
  setPollCreationSession(user.telegram_id, session);

  await safeAnswerCallback(ctx, "Send deadline");
  await ctx.reply(
    "⏰ <b>Poll Deadline</b>\n\n" +
      "Send the number of minutes before the poll auto-closes (1-10080 = 7 days).\n\n" +
      "Examples:\n• 60 = 1 hour\n• 1440 = 1 day\n• 10080 = 7 days\n\n" +
      "Send /cancel to abort or /clear to remove deadline.",
    { parse_mode: "HTML" }
  );
});

/**
 * Send poll - validate and enqueue
 */
pollCreationMenuCallbacks.action("poll:send", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  // Validate
  if (!session.question || session.question.length === 0) {
    await safeAnswerCallback(ctx, "❌ Question required");
    return;
  }

  if (session.options.length < 2) {
    await safeAnswerCallback(ctx, "❌ Need at least 2 options");
    return;
  }

  if (session.isQuizMode && session.correctOptionId === undefined) {
    await safeAnswerCallback(ctx, "❌ Set correct answer for quiz");
    return;
  }

  try {
    // Prepare poll data
    const pollData = {
      pollQuestion: session.question,
      pollOptions: session.options,
      isAnonymous: session.isAnonymous,
      allowsMultipleAnswers: session.allowsMultipleAnswers,
      type: session.isQuizMode ? ("quiz" as const) : ("regular" as const),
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
    const { enqueueAdminOpsJob } = await import("../../../../queue");
    const result = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      operation: "sendPoll",
      data: pollData,
      createdAt: Date.now(),
    });

    if (result.success) {
      clearPollCreationSession(user.telegram_id);

      const pollTypeDesc = pollData.type === "quiz" ? "Quiz" : "Poll";
      const message =
        `✅ <b>${pollTypeDesc} - Job Queued</b>\n\n` +
        `Your poll has been queued for delivery.\n\n` +
        `<b>Question:</b> ${escapeHtml(session.question)}\n` +
        `<b>Options:</b> ${session.options.length}\n\n` +
        `Job ID: <code>${result.jobId}</code>\n\n` +
        `The poll will be sent to all active users shortly.`;

      await safeEditMessageText(
        ctx,
        message,
        { parse_mode: "HTML" }
      );

      await safeAnswerCallback(ctx, "Poll queued!");

      logger.info(`Admin ${user.alias} queued poll via interactive menu`, {
        jobId: result.jobId,
        question: session.question.substring(0, 50),
        optionCount: session.options.length,
        type: pollData.type,
      });

      await auditAdminAction(
        user.alias!,
        "Poll Queued (Interactive)",
        `"${session.question.substring(0, 50)}${session.question.length > 50 ? "..." : ""}" with ${session.options.length} options`
      );
    } else {
      throw new Error(result.error || "Failed to enqueue job");
    }
  } catch (error) {
    logger.error("Error sending poll from interactive menu", { error });
    await safeAnswerCallback(ctx, "❌ Error occurred");
    await ctx.reply("❌ An error occurred while queueing the poll. Please try again.");
  }
});

/**
 * Cancel poll creation
 */
pollCreationMenuCallbacks.action("poll:cancel", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  clearPollCreationSession(user.telegram_id);

  await safeAnswerCallback(ctx, "Cancelled");

  try {
    await ctx.deleteMessage();
  } catch (error) {
    logger.debug("Failed to delete menu message", { error });
  }

  await ctx.reply("❌ Poll creation cancelled.");
});

/**
 * Helper to start or resume poll creation session
 */
export async function startPollCreation(ctx: BotContext) {
  const user = ctx.dbUser!;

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
pollCreationMenuCallbacks.action("poll:configure_repost", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  await safeEditMessageText(
    ctx,
    "<b>Auto-Repost Configuration</b>\n\n" +
      "Choose repost interval:\n\n" +
      "<i>The poll will be reposted to all active users automatically.</i>\n" +
      "<i>Maximum 10 reposts per poll.</i>",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("⏱️ Hourly", "poll:repost_interval:60")],
        [Markup.button.callback("⏱️ Every 3 hours", "poll:repost_interval:180")],
        [Markup.button.callback("⏱️ Every 6 hours", "poll:repost_interval:360")],
        [Markup.button.callback("⏱️ Daily (24h)", "poll:repost_interval:1440")],
        [Markup.button.callback("✏️ Custom interval", "poll:repost_interval:custom")],
        [Markup.button.callback("❌ Disable Auto-repost", "poll:repost_interval:disable")],
        [Markup.button.callback("« Back", "poll:back_to_menu")],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Set repost interval
 */
pollCreationMenuCallbacks.action(/^poll:repost_interval:(60|180|360|1440|custom|disable)$/, async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  const choice = ctx.match[1];

  if (choice === "disable") {
    session.autoRepostEnabled = false;
    session.repostIntervalMinutes = undefined;
    setPollCreationSession(user.telegram_id, session);
    await safeAnswerCallback(ctx, "Auto-repost disabled");
    await showPollMenu(ctx, session);
  } else if (choice === "custom") {
    session.awaitingInput = "repostInterval";
    setPollCreationSession(user.telegram_id, session);

    await safeAnswerCallback(ctx, "Send custom interval");
    await ctx.reply(
      "⏱️ <b>Custom Repost Interval</b>\n\n" +
        "Send the interval in minutes (minimum 60 = 1 hour).\n\n" +
        "Examples:\n• 60 = hourly\n• 180 = every 3 hours\n• 720 = every 12 hours\n\n" +
        "Send /cancel to abort.",
      { parse_mode: "HTML" }
    );
  } else {
    const minutes = parseInt(choice, 10);
    session.autoRepostEnabled = true;
    session.repostIntervalMinutes = minutes;
    setPollCreationSession(user.telegram_id, session);

    await safeAnswerCallback(ctx, `Auto-repost: Every ${formatRepostInterval(minutes)}`);
    await showPollMenu(ctx, session);
  }
});

/**
 * Back to main menu
 */
pollCreationMenuCallbacks.action("poll:back_to_menu", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPollCreationSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  await showPollMenu(ctx, session);
  await safeAnswerCallback(ctx);
});

/**
 * Helper: Format repost interval for display
 */
function formatRepostInterval(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  if (minutes === 60) return "1h";
  if (minutes < 1440) {
    const hours = minutes / 60;
    return hours % 1 === 0 ? `${hours}h` : `${minutes}m`;
  }
  const days = minutes / 1440;
  return days % 1 === 0 ? `${days}d` : `${Math.floor(days)}d ${(minutes % 1440) / 60}h`;
}

/**
 * Escape HTML special characters
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
