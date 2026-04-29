"use strict";
/**
 * Approval Requirement Service
 *
 * Core business logic for determining when approval requests should be triggered.
 * Supports 4 approval modes: media, text, instant, and hybrid.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkApprovalRequirements = checkApprovalRequirements;
exports.getApprovalProgressMessage = getApprovalProgressMessage;
exports.getModeBadge = getModeBadge;
exports.getModeName = getModeName;
exports.formatApprovalMode = formatApprovalMode;
const settingsManager_1 = require("../../utils/settingsManager");
const quotaService_1 = require("./quotaService");
const introductionService_1 = require("./introductionService");
const logger_1 = require("../../utils/logger");
/**
 * Check if user has met approval requirements based on current mode
 *
 * This is the central decision-making function for the approval system.
 * It checks the current approval configuration and determines whether
 * the user has satisfied the requirements to trigger an approval request.
 *
 * @param user - User record from database
 * @returns Approval requirement status with trigger decision
 */
async function checkApprovalRequirements(user) {
    const config = settingsManager_1.settingsManager.getApprovalConfiguration();
    // If approval is disabled, user has implicitly met all requirements
    if (!config.enabled) {
        return {
            mediaRequirementMet: true,
            textRequirementMet: true,
            shouldTriggerApproval: false,
            mode: config.mode,
        };
    }
    const mode = config.mode;
    // Check media requirement
    const mediaRequirementMet = (0, quotaService_1.hasMetInitialQuota)(user);
    // Check text requirement
    const intro = await (0, introductionService_1.getUserIntroduction)(user.id);
    const textRequirementMet = intro !== null &&
        intro.character_count >= config.textMinLength &&
        intro.character_count <= config.textMaxLength;
    let shouldTrigger = false;
    switch (mode) {
        case "media":
            // Media mode: trigger when user has submitted required media count
            shouldTrigger = mediaRequirementMet;
            break;
        case "text":
            // Text mode: trigger when user has submitted valid introduction
            shouldTrigger = textRequirementMet;
            break;
        case "instant":
            // Instant mode: trigger as soon as user completes /start (has alias)
            shouldTrigger = user.alias !== null && user.alias.length > 0;
            break;
        case "hybrid":
            // Hybrid mode: depends on AND/OR logic setting
            if (config.hybridRequireBoth) {
                // AND logic: require both media AND text
                shouldTrigger = mediaRequirementMet && textRequirementMet;
            }
            else {
                // OR logic: require either media OR text
                shouldTrigger = mediaRequirementMet || textRequirementMet;
            }
            break;
        default:
            // Unknown mode - fall back to media mode and log warning
            logger_1.logger.warn(`Unknown approval mode '${mode}', falling back to 'media'`, {
                userId: user.id,
                mode,
            });
            shouldTrigger = mediaRequirementMet;
            break;
    }
    logger_1.logger.debug("Checked approval requirements", {
        userId: user.id,
        mode,
        mediaRequirementMet,
        textRequirementMet,
        shouldTrigger,
    });
    return {
        mediaRequirementMet,
        textRequirementMet,
        shouldTriggerApproval: shouldTrigger,
        mode,
    };
}
/**
 * Get user-facing progress message for approval requirements
 *
 * Displays current progress towards meeting approval requirements
 * based on the active approval mode.
 *
 * @param user - User record from database
 * @returns HTML-formatted progress message
 */
async function getApprovalProgressMessage(user) {
    const config = settingsManager_1.settingsManager.getApprovalConfiguration();
    const status = await checkApprovalRequirements(user);
    if (!config.enabled) {
        return ("✅ Approval system is currently disabled.\n\n" +
            "You can start using the lobby right away!");
    }
    let message = `📋 <b>Approval Progress</b>\n\n`;
    switch (config.mode) {
        case "media":
            message += `📸 <b>Media Requirement:</b> ${user.initial_media_count}/${config.mediaRequirement}\n`;
            if (status.mediaRequirementMet) {
                message += `✅ Requirement met! Your submission is awaiting admin approval.\n`;
            }
            else {
                const remaining = config.mediaRequirement - user.initial_media_count;
                message += `⏳ Send ${remaining} more photo${remaining !== 1 ? "s" : ""} or video${remaining !== 1 ? "s" : ""}\n`;
            }
            break;
        case "text":
            const intro = await (0, introductionService_1.getUserIntroduction)(user.id);
            const currentLength = intro ? intro.character_count : 0;
            message += `✍️ <b>Text Introduction:</b> ${currentLength}/${config.textMinLength} characters\n`;
            if (status.textRequirementMet) {
                message += `✅ Introduction submitted! Awaiting admin approval.\n`;
            }
            else if (intro) {
                message += `⏳ Your introduction is too short. Add ${config.textMinLength - currentLength} more characters.\n`;
            }
            else {
                message += `⏳ Write an introduction (${config.textMinLength}-${config.textMaxLength} characters)\n`;
                message += `\nUse /intro to submit your introduction.`;
            }
            break;
        case "instant":
            message += `⚡ <b>Instant Mode</b>\n`;
            if (status.shouldTriggerApproval) {
                message += `✅ Approval request sent! Awaiting admin review.\n`;
            }
            else {
                message += `⏳ Complete your profile setup to trigger approval.\n`;
            }
            break;
        case "hybrid":
            const hybridIntro = await (0, introductionService_1.getUserIntroduction)(user.id);
            const hybridIntroLength = hybridIntro ? hybridIntro.character_count : 0;
            message += `🔀 <b>Hybrid Mode</b> - ${config.hybridRequireBoth ? "Both required" : "Either required"}\n\n`;
            message += `📸 Media: ${user.initial_media_count}/${config.mediaRequirement} ${status.mediaRequirementMet ? "✅" : "⏳"}\n`;
            message += `✍️ Introduction: ${hybridIntroLength}/${config.textMinLength} chars ${status.textRequirementMet ? "✅" : "⏳"}\n\n`;
            if (status.shouldTriggerApproval) {
                message += `✅ Requirements met! Awaiting admin approval.\n`;
            }
            else {
                if (config.hybridRequireBoth) {
                    // AND mode - show what's still needed
                    if (!status.mediaRequirementMet) {
                        message += `⏳ Still need: ${config.mediaRequirement - user.initial_media_count} more media\n`;
                    }
                    if (!status.textRequirementMet) {
                        if (hybridIntro) {
                            message += `⏳ Still need: ${config.textMinLength - hybridIntroLength} more characters in introduction\n`;
                        }
                        else {
                            message += `⏳ Still need: Introduction (use /intro)\n`;
                        }
                    }
                }
                else {
                    // OR mode - show either option
                    message += `⏳ Complete either requirement:\n`;
                    message += `  • ${config.mediaRequirement - user.initial_media_count} more media, OR\n`;
                    message += `  • Introduction with /intro\n`;
                }
            }
            break;
    }
    return message;
}
/**
 * Get mode-specific emoji badge for display
 *
 * @param mode - Approval mode
 * @returns Emoji representing the mode
 */
function getModeBadge(mode) {
    const badges = {
        media: "📸",
        text: "✍️",
        instant: "⚡",
        hybrid: "🔀",
    };
    return badges[mode];
}
/**
 * Get mode-specific human-readable name
 *
 * @param mode - Approval mode
 * @returns Human-readable mode name
 */
function getModeName(mode) {
    const names = {
        media: "Media Submission",
        text: "Text Introduction",
        instant: "Instant Approval",
        hybrid: "Hybrid (Media + Text)",
    };
    return names[mode];
}
/**
 * Format approval mode for display with badge and name
 *
 * @param mode - Approval mode
 * @returns Formatted string with badge and name
 */
function formatApprovalMode(mode) {
    return `${getModeBadge(mode)} ${getModeName(mode)}`;
}
