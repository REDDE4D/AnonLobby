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
exports.queueControlCallbacks = void 0;
/**
 * Queue Control Callbacks
 * Handles: Queue stats display and refresh
 * Callback prefixes: control:queuestats*
 */
const grammy = __importStar(require("grammy"));
const logger = __importStar(require("../../../../../utils/logger"));
const helpers = __importStar(require("../../shared/helpers"));
exports.queueControlCallbacks = new grammy.Composer();
/**
 * Show queue stats
 */
exports.queueControlCallbacks.callbackQuery("control:queuestats", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const { getAggregatedBullMQStats } = await Promise.resolve().then(() => __importStar(require("../../../../services/bullmqStatsAggregator")));
    const { formatBullMQStatsMessage } = await Promise.resolve().then(() => __importStar(require("../../shared/utilities")));
    try {
        const stats = await getAggregatedBullMQStats();
        const message = formatBullMQStatsMessage(stats);
        await helpers.safeEditMessageText(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("🔄 Refresh", "control:queuestats:refresh")
                .row()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
        await helpers.safeAnswerCallback(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to get queue stats", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Refresh queue stats
 */
exports.queueControlCallbacks.callbackQuery("control:queuestats:refresh", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const { getAggregatedBullMQStats } = await Promise.resolve().then(() => __importStar(require("../../../../services/bullmqStatsAggregator")));
    const { formatBullMQStatsMessage } = await Promise.resolve().then(() => __importStar(require("../../shared/utilities")));
    try {
        const stats = await getAggregatedBullMQStats();
        const message = formatBullMQStatsMessage(stats);
        await helpers.safeEditMessageText(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("🔄 Refresh", "control:queuestats:refresh")
                .row()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
        await helpers.safeAnswerCallback(ctx, "🔄 Refreshed", false);
    }
    catch (error) {
        logger.logger.error("Failed to refresh queue stats", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
