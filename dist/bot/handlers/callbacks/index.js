"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.callbacksHandler = void 0;
const grammy_1 = require("grammy");
// Import all callback modules
const userCallbacks_1 = require("./userCallbacks");
const moderation_1 = require("./moderation");
const approval_1 = require("./approval");
const memberList_1 = require("./memberList");
const leaderboardCallbacks_1 = require("./leaderboardCallbacks");
const flag_1 = require("./flag");
const rulesCallbacks_1 = require("./rulesCallbacks");
const welcomeCallbacks_1 = require("./welcomeCallbacks");
const topicCleanupCallbacks_1 = require("./topicCleanupCallbacks");
const adminMenuCallbacks_1 = require("./adminMenuCallbacks");
const checkBlockedCallbacks_1 = require("./checkBlockedCallbacks");
const didYouMeanCallbacks_1 = require("./didYouMeanCallbacks");
const pollCreationMenu_1 = require("./admin/pollCreationMenu");
const pollVoteCallbacks_1 = require("./pollVoteCallbacks");
const quickModeration_1 = require("./admin/quickModeration");
const systemControl_1 = require("./admin/systemControl");
const systemPanel_1 = require("./admin/systemPanel");
const pollManagement_1 = require("./admin/pollManagement");
const userManagement_1 = require("./admin/userManagement");
const warningManagement_1 = require("./admin/warningManagement");
const inactiveCallbacks_1 = require("./admin/inactiveCallbacks");
const purgeCallbacks_1 = require("./admin/purgeCallbacks");
const purgeUserCallbacks_1 = require("./admin/purgeUserCallbacks");
const archiveCallbacks_1 = require("./archiveCallbacks");
const paymentCallbacks_1 = require("./paymentCallbacks");
const voucherCallbacks_1 = require("./voucherCallbacks");
const ratingCallbacks_1 = require("./ratingCallbacks");
const warningCallbacks_1 = require("./warningCallbacks");
const quotaWarningCallbacks_1 = require("./quotaWarningCallbacks");
const help_1 = require("./help");
const inviteCallbacks_1 = require("./admin/inviteCallbacks");
const topicManagement_1 = require("./admin/topicManagement");
/**
 * Main callbacks handler that combines all callback modules
 *
 * This composer aggregates all callback handlers from individual modules:
 * - User callbacks (leave, cancel, admin help)
 * - Moderation callbacks (warn, kick, ban, mute, unmute, block, delete actions)
 * - Approval callbacks (approve, reject new users)
 * - Member list callbacks (view members, search, pagination, user info)
 * - Flag callbacks (view, dismiss, warn/ban from flags)
 * - Rules callbacks (edit, add, toggle, delete rules)
 * - Welcome callbacks (edit, add welcome messages)
 * - Topic cleanup callbacks (clear various topics in admin group)
 * - Admin menu callbacks (settings management, system control, warnings view)
 * - Check blocked callbacks (delete blocked/deleted/deactivated users)
 * - Did you mean callbacks (interactive command suggestions)
 * - Poll creation menu callbacks (interactive poll builder)
 * - Poll vote callbacks (vote, view results, admin poll management)
 * - Quick moderation callbacks (interactive moderation flows with user picker)
 * - System control callbacks (reload, restart, maintenance mode, content restrictions)
 * - Poll management callbacks (view poll history, results, close polls)
 * - User management callbacks (promote, whitelist, unwhitelist with interactive flows)
 * - Warning management callbacks (view warnings, clear warnings with breadcrumbs)
 * - Rating callbacks (like, dislike, flag buttons on media messages)
 * - Warning callbacks (accept, reject interactive warnings)
 */
exports.callbacksHandler = new grammy_1.Composer();
// Register all callback modules
exports.callbacksHandler.use(userCallbacks_1.userCallbacks);
exports.callbacksHandler.use(moderation_1.moderationCallbacks);
exports.callbacksHandler.use(approval_1.approvalCallbacks);
exports.callbacksHandler.use(memberList_1.memberListCallbacks);
exports.callbacksHandler.use(leaderboardCallbacks_1.leaderboardCallbacks);
exports.callbacksHandler.use(flag_1.flagCallbacks);
exports.callbacksHandler.use(rulesCallbacks_1.rulesCallbacks);
exports.callbacksHandler.use(welcomeCallbacks_1.welcomeCallbacks);
exports.callbacksHandler.use(topicCleanupCallbacks_1.topicCleanupCallbacks);
exports.callbacksHandler.use(adminMenuCallbacks_1.adminMenuCallbacks);
exports.callbacksHandler.use(checkBlockedCallbacks_1.checkBlockedCallbacks);
exports.callbacksHandler.use(didYouMeanCallbacks_1.didYouMeanCallbacks);
exports.callbacksHandler.use(pollCreationMenu_1.pollCreationMenuCallbacks);
exports.callbacksHandler.use(pollVoteCallbacks_1.pollVoteCallbacks);
exports.callbacksHandler.use(quickModeration_1.quickModerationCallbacks);
exports.callbacksHandler.use(systemControl_1.systemControlCallbacks);
exports.callbacksHandler.use(systemPanel_1.systemPanelCallbacks);
exports.callbacksHandler.use(pollManagement_1.pollManagementCallbacks);
exports.callbacksHandler.use(userManagement_1.userManagementCallbacks);
exports.callbacksHandler.use(warningManagement_1.warningManagementCallbacks);
exports.callbacksHandler.use(inactiveCallbacks_1.inactiveCallbacks);
exports.callbacksHandler.use(purgeCallbacks_1.purgeCallbacks);
exports.callbacksHandler.use(purgeUserCallbacks_1.purgeUserCallbacks);
exports.callbacksHandler.use(archiveCallbacks_1.archiveCallbacks);
exports.callbacksHandler.use(paymentCallbacks_1.paymentCallbacks);
exports.callbacksHandler.use(voucherCallbacks_1.voucherCallbacks);
exports.callbacksHandler.use(ratingCallbacks_1.ratingCallbacks);
exports.callbacksHandler.use(warningCallbacks_1.warningCallbacks);
exports.callbacksHandler.use(quotaWarningCallbacks_1.quotaWarningCallbacks);
exports.callbacksHandler.use(help_1.helpCallbacks);
exports.callbacksHandler.use(inviteCallbacks_1.inviteCallbacks);
exports.callbacksHandler.use(topicManagement_1.topicManagementCallbacks);
