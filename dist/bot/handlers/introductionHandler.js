"use strict";
/**
 * Introduction Handler
 *
 * Handles user text introductions for text and hybrid approval modes.
 * Provides /intro command and captures text message submissions.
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
exports.introductionHandler = void 0;
exports.clearIntroductionSessions = clearIntroductionSessions;
const grammy_1 = require("grammy");
const settingsManager_1 = require("../../utils/settingsManager");
const introductionService_1 = require("../services/introductionService");
const approvalRequirementService_1 = require("../services/approvalRequirementService");
const logger_1 = require("../../utils/logger");
exports.introductionHandler = new grammy_1.Composer();
// Session state for tracking if user is submitting intro
const introductionSessions = new Map();
/**
 * /intro command - Prompts user to submit introduction
 */
exports.introductionHandler.command("intro", async (ctx) => {
    const user = ctx.dbUser;
    const config = settingsManager_1.settingsManager.getApprovalConfiguration();
    // Check if approval system uses text introductions
    if (!config.enabled) {
        await ctx.reply("ℹ️ <b>Approval system is currently disabled.</b>\n\n" +
            "No introduction is needed - you can use the lobby right away!", { parse_mode: "HTML" });
        return;
    }
    if (config.mode !== "text" && config.mode !== "hybrid") {
        await ctx.reply(`ℹ️ <b>Text introductions are not required</b>\n\n` +
            `The current approval mode is <b>${config.mode}</b>, which doesn't use text introductions.`, { parse_mode: "HTML" });
        return;
    }
    // Set session flag to indicate user is submitting intro
    introductionSessions.set(user.telegram_id, true);
    const message = `✍️ <b>Submit Your Introduction</b>\n\n` +
        `Please write a brief introduction about yourself.\n\n` +
        `<b>Requirements:</b>\n` +
        `• Minimum: ${config.textMinLength} characters\n` +
        `• Maximum: ${config.textMaxLength} characters\n\n` +
        `<i>Send your introduction as your next message.</i>`;
    await ctx.reply(message, { parse_mode: "HTML" });
    logger_1.logger.info(`User ${user.id} (${user.alias}) initiated /intro command`);
});
/**
 * Text message handler - Captures introduction submissions
 */
exports.introductionHandler.on("message:text", async (ctx, next) => {
    const user = ctx.dbUser;
    const text = ctx.message.text;
    // Skip if this is a command (starts with /)
    if (text.startsWith("/")) {
        return next();
    }
    const config = settingsManager_1.settingsManager.getApprovalConfiguration();
    // Only process if approval is enabled and mode requires text
    if (!config.enabled || (config.mode !== "text" && config.mode !== "hybrid")) {
        return next();
    }
    // Check if user is in an introduction session or already has intro
    const inSession = introductionSessions.has(user.telegram_id);
    const hasIntro = user.has_submitted_intro;
    // If user has already submitted intro and not in a new session, pass through
    if (hasIntro && !inSession) {
        return next();
    }
    // If not in session and doesn't have intro, they might not know about /intro
    if (!inSession && !hasIntro) {
        // Give them a hint but don't consume the message
        await ctx.reply(`💡 <b>Tip:</b> You need to submit a text introduction.\n\n` +
            `Use /intro to get started.`, { parse_mode: "HTML" });
        return next();
    }
    // User is in session - validate and save introduction
    const validation = (0, introductionService_1.validateIntroductionText)(text, config.textMinLength, config.textMaxLength);
    if (!validation.valid) {
        await ctx.reply(`❌ <b>Invalid Introduction</b>\n\n` +
            `${validation.error}\n\n` +
            `Please try again with a valid introduction.`, { parse_mode: "HTML" });
        return; // Don't call next - message consumed
    }
    try {
        // Save the introduction
        const intro = await (0, introductionService_1.saveUserIntroduction)(user.id, text);
        // Clear session
        introductionSessions.delete(user.telegram_id);
        // Update user object
        user.has_submitted_intro = true;
        user.intro_submitted_at = intro.submitted_at;
        await ctx.reply(`✅ <b>Introduction Saved!</b>\n\n` +
            `Your introduction has been saved (${intro.character_count} characters).\n\n` +
            `${config.mode === "hybrid"
                ? `Now complete your media requirement to trigger approval.`
                : `Your submission will be reviewed by admins.`}`, { parse_mode: "HTML" });
        logger_1.logger.info(`User ${user.id} (${user.alias}) submitted introduction: ${intro.character_count} chars`);
        // Check if this triggers approval
        const requirements = await (0, approvalRequirementService_1.checkApprovalRequirements)(user);
        if (requirements.shouldTriggerApproval) {
            logger_1.logger.info(`User ${user.id} (${user.alias}) met approval requirements in ${config.mode} mode`);
            // Import and trigger approval flow
            const { sendApprovalRequest } = await Promise.resolve().then(() => __importStar(require("../middleware/relay/approvalFlow")));
            // For text mode, no media IDs
            await sendApprovalRequest(ctx, user, []);
        }
        // Don't call next - message was consumed as introduction
    }
    catch (error) {
        logger_1.logger.error("Error saving introduction", {
            userId: user.id,
            error,
        });
        await ctx.reply(`❌ <b>Error</b>\n\n` +
            `Failed to save your introduction. Please try again later.`, { parse_mode: "HTML" });
    }
});
/**
 * Clear stale introduction sessions on bot restart
 * Called during bot initialization
 */
function clearIntroductionSessions() {
    introductionSessions.clear();
    logger_1.logger.info("Cleared introduction sessions");
}
