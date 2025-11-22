import { Composer, Markup } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";

export const rulesCallbacks = new Composer<BotContext>();

/**
 * Safely answer a callback query, handling timeout errors gracefully
 * Telegram callback queries expire after a certain time, and attempting to answer
 * an expired query will throw a "query is too old" error
 */
async function safeAnswerCallback(
  ctx: BotContext,
  text?: string,
  showAlert = false
): Promise<void> {
  try {
    await ctx.answerCbQuery(text, { show_alert: showAlert });
  } catch (error) {
    // Check if this is a "query is too old" error
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (
      errorMessage.includes("query is too old") ||
      errorMessage.includes("query ID is invalid")
    ) {
      logger.debug("Callback query expired, skipping answer", {
        text,
        userId: ctx.from?.id,
      });
      return; // Silently ignore expired queries
    }
    // Re-throw other errors
    throw error;
  }
}

// Session storage for rule editing (icon selection + text input)
// Using LRU cache with 15-minute TTL to prevent memory leaks
interface RuleEditSession {
  icon: string;
  ruleId?: number; // undefined for new rules
}
const ruleEditSessions = new LRUCache<number, RuleEditSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Start automatic cleanup for the session cache
ruleEditSessions.startAutoCleanup();

/**
 * Handle edit rule callback
 */
rulesCallbacks.action(/^edit_rule:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getRuleById } = await import("../../services/rulesService");

  const rule = await getRuleById(ruleId);
  if (!rule) {
    await safeAnswerCallback(ctx, "❌ Rule not found");
    return;
  }

  const message =
    `<b>Edit Rule</b>\n\n` +
    `<b>Current:</b>\n` +
    `${rule.icon} <b>${rule.title}</b>\n` +
    `${rule.description}\n\n` +
    `Status: ${rule.is_active ? "✅ Active" : "❌ Inactive"}\n\n` +
    `What would you like to do?`;

  await ctx.editMessageText(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [
        Markup.button.callback("🎨 Change Icon", `rule_icon:${ruleId}`),
        Markup.button.callback("✏️ Edit Text", `rule_text:${ruleId}`),
      ],
      [
        Markup.button.callback(
          rule.is_active ? "❌ Disable" : "✅ Enable",
          `rule_toggle:${ruleId}`
        ),
        Markup.button.callback("🗑️ Delete", `rule_delete:${ruleId}`),
      ],
      [Markup.button.callback("⬅️ Back", "back_to_rules")],
    ]).reply_markup,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Handle add new rule callback
 */
rulesCallbacks.action("add_rule", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await ctx.editMessageText(
    `<b>Add New Rule</b>\n\n` + `First, choose an icon for the rule:`,
    {
      parse_mode: "HTML",
      reply_markup: await createIconSelector(),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Handle rule icon selection
 */
rulesCallbacks.action(/^rule_icon:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);

  await ctx.editMessageText(
    `<b>Choose New Icon</b>\n\nSelect an icon for the rule:`,
    {
      parse_mode: "HTML",
      reply_markup: await createIconSelector(ruleId),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Handle rule text edit
 */
rulesCallbacks.action(/^rule_text:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getRuleById } = await import("../../services/rulesService");
  const rule = await getRuleById(ruleId);

  if (!rule) {
    await safeAnswerCallback(ctx, "❌ Rule not found");
    return;
  }

  // Set up session with existing icon
  const userId = ctx.from?.id;
  if (userId) {
    ruleEditSessions.set(userId, {
      icon: rule.icon,
      ruleId: ruleId,
    });
  }

  await ctx.editMessageText(
    `<b>Edit Rule Text</b>\n\n` +
      `Current:\n${rule.icon} <b>${rule.title}</b>\n${rule.description}\n\n` +
      `Send the new title and description in the format:\n\n` +
      `<code>Title | Description</code>\n\n` +
      `Example:\n<code>Be Respectful | No harassment or hate speech</code>`,
    { parse_mode: "HTML" }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Handle icon choice
 */
rulesCallbacks.action(/^icon:(.+):(\d+)$/, async (ctx) => {
  const icon = ctx.match[1];
  const ruleId = parseInt(ctx.match[2]);

  // Store in session
  const userId = ctx.from?.id;
  if (userId) {
    ruleEditSessions.set(userId, {
      icon,
      ruleId: ruleId === 0 ? undefined : ruleId,
    });
  }

  await safeAnswerCallback(ctx, `Icon selected: ${icon}`);

  await ctx.editMessageText(
    `<b>Icon Selected: ${icon}</b>\n\n` +
      `Now send the rule title and description in the format:\n\n` +
      `<code>Title | Description</code>\n\n` +
      `Example:\n<code>Be Respectful | No harassment or hate speech</code>`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle rule toggle (enable/disable)
 */
rulesCallbacks.action(/^rule_toggle:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);

  const { toggleRuleStatus, getRuleById } = await import(
    "../../services/rulesService"
  );

  try {
    await toggleRuleStatus(ruleId);
    const rule = await getRuleById(ruleId);

    if (!rule) {
      await safeAnswerCallback(ctx, "❌ Rule not found");
      return;
    }

    const message =
      `<b>Edit Rule</b>\n\n` +
      `<b>Current:</b>\n` +
      `${rule.icon} <b>${rule.title}</b>\n` +
      `${rule.description}\n\n` +
      `Status: ${rule.is_active ? "✅ Active" : "❌ Inactive"}\n\n` +
      `What would you like to do?`;

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("🎨 Change Icon", `rule_icon:${ruleId}`),
          Markup.button.callback("✏️ Edit Text", `rule_text:${ruleId}`),
        ],
        [
          Markup.button.callback(
            rule.is_active ? "❌ Disable" : "✅ Enable",
            `rule_toggle:${ruleId}`
          ),
          Markup.button.callback("🗑️ Delete", `rule_delete:${ruleId}`),
        ],
        [Markup.button.callback("⬅️ Back", "back_to_rules")],
      ]).reply_markup,
    });

    await safeAnswerCallback(
      ctx,
      `✅ Rule ${rule.is_active ? "enabled" : "disabled"}`
    );
  } catch (error) {
    logger.error("Error toggling rule", { error });
    await safeAnswerCallback(ctx, "❌ Error updating rule");
  }
});

/**
 * Handle rule delete
 */
rulesCallbacks.action(/^rule_delete:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);

  await ctx.editMessageText(
    `<b>⚠️ Confirm Delete</b>\n\n` +
      `Are you sure you want to delete this rule?\n` +
      `This action cannot be undone.`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Delete",
            `confirm_delete_rule:${ruleId}`
          ),
          Markup.button.callback("❌ Cancel", `edit_rule:${ruleId}`),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Handle confirmed rule delete
 */
rulesCallbacks.action(/^confirm_delete_rule:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);

  const { deleteRule } = await import("../../services/rulesService");

  try {
    await deleteRule(ruleId);
    await safeAnswerCallback(ctx, "✅ Rule deleted");

    // Go back to rules list
    await handleBackToRules(ctx);
  } catch (error) {
    logger.error("Error deleting rule", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting rule");
  }
});

/**
 * Handle back to rules list
 */
rulesCallbacks.action("back_to_rules", async (ctx) => {
  await handleBackToRules(ctx);
  await safeAnswerCallback(ctx);
});

/**
 * Helper to show rules list
 */
async function handleBackToRules(ctx: BotContext): Promise<void> {
  const { getAllRules } = await import("../../services/rulesService");

  const rules = await getAllRules();

  let message = "📜 <b>Edit Lobby Rules</b>\n\n";
  message += "Click on a rule to edit it, or add a new rule:\n\n";

  const buttons = [];

  for (const rule of rules) {
    const status = rule.is_active ? "✅" : "❌";
    buttons.push([
      Markup.button.callback(
        `${status} ${rule.icon} ${rule.title}`,
        `edit_rule:${rule.id}`
      ),
    ]);
  }

  buttons.push([Markup.button.callback("➕ Add New Rule", "add_rule")]);

  await ctx.editMessageText(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
}

/**
 * Helper to create icon selector keyboard
 */
async function createIconSelector(ruleId?: number): Promise<ReturnType<typeof Markup.inlineKeyboard>["reply_markup"]> {
  const icons = [
    "🤝",
    "🚫",
    "📊",
    "✅",
    "🔒",
    "⚠️",
    "📌",
    "💬",
    "🎯",
    "⭐",
    "🔔",
    "📢",
  ];
  const buttons = [];

  // Create rows of 4 icons each
  for (let i = 0; i < icons.length; i += 4) {
    const row = icons
      .slice(i, i + 4)
      .map((icon) =>
        Markup.button.callback(icon, `icon:${icon}:${ruleId || 0}`)
      );
    buttons.push(row);
  }

  buttons.push([
    Markup.button.callback(
      "⬅️ Back",
      ruleId ? `edit_rule:${ruleId}` : "back_to_rules"
    ),
  ]);

  return Markup.inlineKeyboard(buttons).reply_markup;
}

/**
 * Handle text input for rule editing
 */
rulesCallbacks.on("text", async (ctx, next) => {
  const userId = ctx.from?.id;
  const user = ctx.dbUser!;

  // Check if user has a rule editing session
  if (!userId || !ruleEditSessions.has(userId)) {
    return next(); // Not editing a rule, pass to next handler
  }

  // Admin-only for rule editing
  if (user.role !== "admin") {
    await ctx.reply("❌ Only admins can edit rules.");
    ruleEditSessions.delete(userId);
    return;
  }

  const session = ruleEditSessions.get(userId)!;
  const text = ctx.message.text;

  // Parse format: "Title | Description"
  const parts = text.split("|").map((s) => s.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    await ctx.reply(
      `❌ <b>Invalid Format</b>\n\n` +
        `Please use the format: <code>Title | Description</code>\n\n` +
        `Example:\n<code>Be Respectful | No harassment or hate speech</code>`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const [title, description] = parts;

  try {
    const { createRule, updateRule, getAllRules } = await import(
      "../../services/rulesService"
    );

    if (session.ruleId) {
      // Update existing rule
      await updateRule(session.ruleId, session.icon, title, description);
      await ctx.reply(
        `✅ <b>Rule Updated</b>\n\n` +
          `${session.icon} <b>${title}</b>\n${description}`,
        { parse_mode: "HTML" }
      );
    } else {
      // Create new rule
      const existingRules = await getAllRules();
      const nextRuleNumber = existingRules.length + 1;
      await createRule(nextRuleNumber, session.icon, title, description);
      await ctx.reply(
        `✅ <b>Rule Created</b>\n\n` +
          `${session.icon} <b>${title}</b>\n${description}\n\n` +
          `Rule #${nextRuleNumber}`,
        { parse_mode: "HTML" }
      );
    }

    // Clean up session
    ruleEditSessions.delete(userId);
  } catch (error) {
    logger.error("Error saving rule", { error, userId });
    await ctx.reply("❌ Error saving rule. Please try again.");
  }
});
