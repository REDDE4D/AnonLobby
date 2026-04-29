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
exports.ratingsControlCallbacks = void 0;
/**
 * Ratings Control Callbacks
 * Handles: Rating system panel and toggle
 * Callback prefixes: control:ratings*, control:toggle_ratings*
 */
const grammy = __importStar(require("grammy"));
const logger = __importStar(require("../../../../../utils/logger"));
const settingsManager = __importStar(require("../../../../../utils/settingsManager"));
const settingsService = __importStar(require("../../../../services/settingsService"));
const auditLog = __importStar(require("../../../../../utils/auditLog"));
const helpers = __importStar(require("../../shared/helpers"));
exports.ratingsControlCallbacks = new grammy.Composer();
/**
 * Media Ratings Settings Panel
 */
exports.ratingsControlCallbacks.callbackQuery("control:ratings", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { getSetting } = await Promise.resolve().then(() => __importStar(require("../../../../services/settingsService")));
        const ratingsEnabled = (await getSetting("media_ratings_enabled"))?.value === true;
        const likePoints = (await getSetting("rating_like_reputation_points"))?.value || 1;
        const dislikePoints = (await getSetting("rating_dislike_reputation_points"))?.value || -1;
        const message = `📊 <b>Media Rating System</b>\n\n` +
            `<b>Status:</b> ${ratingsEnabled ? "✅ Enabled" : "❌ Disabled"}\n\n` +
            (ratingsEnabled
                ? `Users can rate media with interactive buttons:\n` +
                    `• 👍 Like: +${likePoints} reputation to sender\n` +
                    `• 👎 Dislike: ${dislikePoints} reputation to sender\n` +
                    `• 🚩 Flag: Report to moderators\n\n` +
                    `<b>Features:</b>\n` +
                    `• Counts displayed on buttons (e.g. "👍 42")\n` +
                    `• Users can change their rating\n` +
                    `• Self-rating is prevented\n` +
                    `• All relayed copies update instantly\n\n`
                : `When enabled, rating buttons will appear on all media messages.\n\n`) +
            `<i>Buttons only appear on media (photos, videos, documents, audio, animations).\n` +
            `Text messages do not display rating buttons.</i>`;
        await helpers.safeEditMessageText(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text(`${ratingsEnabled ? "❌ Disable" : "✅ Enable"} Ratings`, "control:toggle_ratings")
                .row()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
        await helpers.safeAnswerCallback(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to load ratings settings", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Toggle media ratings feature
 */
exports.ratingsControlCallbacks.callbackQuery("control:toggle_ratings", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { getSetting } = await Promise.resolve().then(() => __importStar(require("../../../../services/settingsService")));
        const ratingsSetting = await getSetting("media_ratings_enabled");
        if (!ratingsSetting) {
            await helpers.safeAnswerCallback(ctx, "❌ Setting not found", true);
            return;
        }
        const currentValue = ratingsSetting.value === true;
        const newValue = !currentValue;
        await settingsService.updateSetting("media_ratings_enabled", newValue, user.telegram_id);
        await settingsManager.settingsManager.refresh();
        await auditLog.auditAdminAction(user.alias, `Media Ratings: ${newValue ? "Enabled" : "Disabled"}`, newValue
            ? "Users can rate media with 👍👎🚩 buttons"
            : "Rating buttons disabled on media");
        await helpers.safeAnswerCallback(ctx, `${newValue ? "✅" : "❌"} Media ratings ${newValue ? "enabled" : "disabled"}`, false);
        // Refresh the ratings panel to show new status
        const likePoints = (await getSetting("rating_like_reputation_points"))?.value || 1;
        const dislikePoints = (await getSetting("rating_dislike_reputation_points"))?.value || -1;
        const message = `📊 <b>Media Rating System</b>\n\n` +
            `<b>Status:</b> ${newValue ? "✅ Enabled" : "❌ Disabled"}\n\n` +
            (newValue
                ? `Users can rate media with interactive buttons:\n` +
                    `• 👍 Like: +${likePoints} reputation to sender\n` +
                    `• 👎 Dislike: ${dislikePoints} reputation to sender\n` +
                    `• 🚩 Flag: Report to moderators\n\n` +
                    `<b>Features:</b>\n` +
                    `• Counts displayed on buttons (e.g. "👍 42")\n` +
                    `• Users can change their rating\n` +
                    `• Self-rating is prevented\n` +
                    `• All relayed copies update instantly\n\n`
                : `When enabled, rating buttons will appear on all media messages.\n\n`) +
            `<i>Buttons only appear on media (photos, videos, documents, audio, animations).\n` +
            `Text messages do not display rating buttons.</i>`;
        await helpers.safeEditMessageText(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text(`${newValue ? "❌ Disable" : "✅ Enable"} Ratings`, "control:toggle_ratings")
                .row()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
    }
    catch (error) {
        logger.logger.error("Failed to toggle media ratings", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
