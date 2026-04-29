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
exports.banUser = banUser;
exports.tempBanUser = tempBanUser;
exports.unbanUser = unbanUser;
exports.checkAndUnbanExpiredBans = checkAndUnbanExpiredBans;
const db_1 = require("../../../db");
/**
 * Ban a user
 */
async function banUser(userId, reason) {
    const user = await (0, db_1.queryOne)(`UPDATE users
     SET is_banned = TRUE, ban_reason = $1
     WHERE id = $2
     RETURNING *`, [reason, userId]);
    if (!user) {
        throw new Error("User not found");
    }
    return user;
}
/**
 * Temporarily ban a user for a specified duration
 * @param userId - User ID to ban
 * @param durationHours - How many hours the ban should last
 * @param reason - Reason for the ban
 */
async function tempBanUser(userId, durationHours, reason) {
    const bannedUntil = new Date();
    bannedUntil.setHours(bannedUntil.getHours() + durationHours);
    const user = await (0, db_1.queryOne)(`UPDATE users
     SET is_banned = TRUE, ban_reason = $1, banned_until = $2
     WHERE id = $3
     RETURNING *`, [reason, bannedUntil, userId]);
    if (!user) {
        throw new Error("User not found");
    }
    return user;
}
/**
 * Unban a user
 */
async function unbanUser(userId) {
    const user = await (0, db_1.queryOne)(`UPDATE users
     SET is_banned = FALSE, ban_reason = NULL, banned_until = NULL
     WHERE id = $1
     RETURNING *`, [userId]);
    if (!user) {
        throw new Error("User not found");
    }
    // Notify the user they've been unbanned
    try {
        const { getDashboardBot } = await Promise.resolve().then(() => __importStar(require("../../../api/index")));
        const bot = getDashboardBot();
        if (bot) {
            const { config } = await Promise.resolve().then(() => __importStar(require("../../../utils/config")));
            await bot.api.sendMessage(user.telegram_id, `✅ <b>Unbanned</b>\n\n` +
                `You have been unbanned from <b>${config.lobbyName}</b>.\n\n` +
                `Send /start to rejoin the lobby.`, { parse_mode: "HTML" });
        }
    }
    catch {
        // User may have blocked the bot — not critical
    }
    return user;
}
/**
 * Check and auto-unban users whose temporary bans have expired
 * Returns array of user IDs that were unbanned
 */
async function checkAndUnbanExpiredBans() {
    const expiredBans = await (0, db_1.queryMany)(`UPDATE users
     SET is_banned = FALSE, ban_reason = NULL, banned_until = NULL
     WHERE banned_until IS NOT NULL
       AND banned_until < NOW()
       AND is_banned = TRUE
     RETURNING id`, []);
    return expiredBans.map((user) => user.id);
}
