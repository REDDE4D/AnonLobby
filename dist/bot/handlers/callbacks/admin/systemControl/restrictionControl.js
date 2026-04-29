"use strict";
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
exports.restrictionControlCallbacks = void 0;
/**
 * Restriction Control Callbacks
 * Handles: Content restriction toggles (messages, media master, and per-type)
 * Callback prefixes: control:restrictions*, control:toggle_*
 */
const grammy = __importStar(require("grammy"));
const logger = __importStar(require("../../../../../utils/logger"));
const settingsManager = __importStar(require("../../../../../utils/settingsManager"));
const settingsService = __importStar(require("../../../../services/settingsService"));
const auditLog = __importStar(require("../../../../../utils/auditLog"));
const helpers = __importStar(require("../../shared/helpers"));
exports.restrictionControlCallbacks = new grammy.Composer();
/** Individual media type toggle definitions */
const MEDIA_TYPE_TOGGLES = [
    { key: "photos_restricted", label: "Photos", emoji: "📷", callback: "control:toggle_photos" },
    { key: "videos_restricted", label: "Videos", emoji: "🎬", callback: "control:toggle_videos" },
    { key: "audio_restricted", label: "Audio", emoji: "🎵", callback: "control:toggle_audio" },
    { key: "voice_restricted", label: "Voice", emoji: "🎤", callback: "control:toggle_voice" },
    { key: "video_notes_restricted", label: "V.Notes", emoji: "📹", callback: "control:toggle_vnotes" },
    { key: "documents_restricted", label: "Docs", emoji: "📎", callback: "control:toggle_docs" },
    { key: "stickers_restricted", label: "Stickers", emoji: "🎭", callback: "control:toggle_stickers" },
    { key: "gifs_restricted", label: "GIFs", emoji: "🎞️", callback: "control:toggle_gifs" },
];
/**
 * Build the restrictions panel message and keyboard
 */
async function buildRestrictionsPanel() {
    const messagesRestricted = (await settingsService.getSetting("messages_restricted"))?.value === true;
    const mediaRestricted = (await settingsService.getSetting("media_restricted"))?.value === true;
    // Load all individual toggle states
    const toggleStates = {};
    for (const toggle of MEDIA_TYPE_TOGGLES) {
        toggleStates[toggle.key] = (await settingsService.getSetting(toggle.key))?.value === true;
    }
    // Build status text
    let statusLines = "";
    for (const toggle of MEDIA_TYPE_TOGGLES) {
        const isRestricted = toggleStates[toggle.key];
        let status;
        if (mediaRestricted) {
            status = "🔒 (master)";
        }
        else {
            status = isRestricted ? "🔒" : "✅";
        }
        statusLines += `${toggle.emoji} ${toggle.label}: ${status}  `;
        // Line break every 2 items
        const idx = MEDIA_TYPE_TOGGLES.indexOf(toggle);
        if (idx % 2 === 1)
            statusLines += "\n";
    }
    const message = `🚫 <b>Content Restrictions</b>\n\n` +
        `<b>💬 Messages:</b> ${messagesRestricted ? "🔒 Restricted" : "✅ Open"}\n` +
        `<b>📦 Media (Master):</b> ${mediaRestricted ? "🔒 Restricted — overrides all below" : "✅ Off — individual toggles active"}\n\n` +
        `<b>── Individual Media Types ──</b>\n` +
        `${statusLines}\n` +
        `<i>Mods, admins, and whitelisted users are always exempt.\n` +
        `Use for temporary lockdowns or special events.</i>`;
    // Build keyboard
    const keyboard = new grammy.InlineKeyboard();
    // Row 1: Messages + Media master
    keyboard
        .text(`${messagesRestricted ? "✅ Enable" : "🔒 Disable"} Messages`, "control:toggle_messages")
        .row()
        .text(`${mediaRestricted ? "✅ Enable" : "🔒 Disable"} Media (Master)`, "control:toggle_media")
        .row();
    // Individual toggles in pairs
    for (let i = 0; i < MEDIA_TYPE_TOGGLES.length; i += 2) {
        const left = MEDIA_TYPE_TOGGLES[i];
        const right = MEDIA_TYPE_TOGGLES[i + 1];
        const leftRestricted = toggleStates[left.key];
        const rightRestricted = right ? toggleStates[right.key] : false;
        keyboard.text(`${leftRestricted ? "✅" : "🔒"} ${left.emoji} ${left.label}`, left.callback);
        if (right) {
            keyboard.text(`${rightRestricted ? "✅" : "🔒"} ${right.emoji} ${right.label}`, right.callback);
        }
        keyboard.row();
    }
    keyboard.text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close");
    return { message, keyboard };
}
/**
 * Generic toggle handler for any restriction setting
 */
async function handleToggle(ctx, settingKey, displayName) {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const setting = await settingsService.getSetting(settingKey);
        if (!setting) {
            await helpers.safeAnswerCallback(ctx, "❌ Setting not found", true);
            return;
        }
        const currentValue = setting.value === true;
        const newValue = !currentValue;
        await settingsService.updateSetting(settingKey, newValue, user.telegram_id);
        await settingsManager.settingsManager.refresh();
        await auditLog.auditAdminAction(user.alias, `${displayName} Restriction: ${newValue ? "Enabled" : "Disabled"}`, newValue
            ? `Only privileged users can send ${displayName.toLowerCase()}`
            : `All users can send ${displayName.toLowerCase()}`);
        await helpers.safeAnswerCallback(ctx, `${newValue ? "🔒" : "✅"} ${displayName} ${newValue ? "restricted" : "unrestricted"}`, false);
        // Refresh the panel
        const { message, keyboard } = await buildRestrictionsPanel();
        await helpers.safeEditMessageText(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger.logger.error(`Failed to toggle ${settingKey}`, { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
}
/**
 * Content Restrictions Panel
 */
exports.restrictionControlCallbacks.callbackQuery("control:restrictions", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { message, keyboard } = await buildRestrictionsPanel();
        await helpers.safeEditMessageText(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await helpers.safeAnswerCallback(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to load content restrictions", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
// Register toggle handlers
exports.restrictionControlCallbacks.callbackQuery("control:toggle_messages", async (ctx) => {
    await handleToggle(ctx, "messages_restricted", "Messages");
});
exports.restrictionControlCallbacks.callbackQuery("control:toggle_media", async (ctx) => {
    await handleToggle(ctx, "media_restricted", "Media (Master)");
});
exports.restrictionControlCallbacks.callbackQuery("control:toggle_photos", async (ctx) => {
    await handleToggle(ctx, "photos_restricted", "Photos");
});
exports.restrictionControlCallbacks.callbackQuery("control:toggle_videos", async (ctx) => {
    await handleToggle(ctx, "videos_restricted", "Videos");
});
exports.restrictionControlCallbacks.callbackQuery("control:toggle_audio", async (ctx) => {
    await handleToggle(ctx, "audio_restricted", "Audio/Music");
});
exports.restrictionControlCallbacks.callbackQuery("control:toggle_voice", async (ctx) => {
    await handleToggle(ctx, "voice_restricted", "Voice Messages");
});
exports.restrictionControlCallbacks.callbackQuery("control:toggle_vnotes", async (ctx) => {
    await handleToggle(ctx, "video_notes_restricted", "Video Notes");
});
exports.restrictionControlCallbacks.callbackQuery("control:toggle_docs", async (ctx) => {
    await handleToggle(ctx, "documents_restricted", "Documents");
});
exports.restrictionControlCallbacks.callbackQuery("control:toggle_stickers", async (ctx) => {
    await handleToggle(ctx, "stickers_restricted", "Stickers");
});
exports.restrictionControlCallbacks.callbackQuery("control:toggle_gifs", async (ctx) => {
    await handleToggle(ctx, "gifs_restricted", "GIFs");
});
