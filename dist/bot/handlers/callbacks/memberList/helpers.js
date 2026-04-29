"use strict";
/**
 * Member List Helpers
 * Shared helper functions for member list callbacks
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.INDIVIDUAL_MEDIA_DELAY_MS = exports.MEDIA_GROUP_BATCH_DELAY_MS = void 0;
exports.getLetterGroupsForCallbacks = getLetterGroupsForCallbacks;
exports.getMemberCountsForCallbacks = getMemberCountsForCallbacks;
exports.getMembersByTabForCallbacks = getMembersByTabForCallbacks;
const user_1 = require("../../../services/user");
// Timing constants for rate limiting
exports.MEDIA_GROUP_BATCH_DELAY_MS = 500; // Delay between media group batches
exports.INDIVIDUAL_MEDIA_DELAY_MS = 300; // Delay between individual media items
/**
 * Helper function to get letter range groups for callbacks
 */
function getLetterGroupsForCallbacks(users) {
    // Define letter ranges
    const ranges = [
        { label: "A-E", start: "A", end: "E" },
        { label: "F-J", start: "F", end: "J" },
        { label: "K-O", start: "K", end: "O" },
        { label: "P-T", start: "P", end: "T" },
        { label: "U-Z", start: "U", end: "Z" },
    ];
    const rangeGroups = [];
    ranges.forEach((range) => {
        // Find the first user whose alias starts with a letter in this range
        for (let i = 0; i < users.length; i++) {
            const firstLetter = users[i].alias[0].toUpperCase();
            if (firstLetter >= range.start && firstLetter <= range.end) {
                rangeGroups.push({
                    label: range.label,
                    page: Math.floor(i / 10),
                });
                break; // Only add the first occurrence of this range
            }
        }
    });
    return rangeGroups;
}
/**
 * Helper function to get member counts for all tabs
 */
async function getMemberCountsForCallbacks() {
    const [activeMembers, inactiveMembers, bannedCount] = await Promise.all([
        (0, user_1.getActiveMembersForList)(),
        (0, user_1.getInactiveMembersForList)(),
        (0, user_1.getTotalBannedCount)(),
    ]);
    return {
        active: activeMembers.length,
        inactive: inactiveMembers.length,
        banned: bannedCount,
    };
}
/**
 * Helper function to get members by tab type
 */
async function getMembersByTabForCallbacks(tab) {
    let members;
    switch (tab) {
        case "active":
            members = await (0, user_1.getActiveMembersForList)();
            break;
        case "inactive":
            members = await (0, user_1.getInactiveMembersForList)();
            break;
        case "banned":
            members = await (0, user_1.getBannedMembers)();
            break;
    }
    return members
        .filter((u) => u.alias !== null)
        .map((u) => ({
        id: u.id,
        alias: u.alias,
        role: u.role,
        is_whitelisted: u.is_whitelisted,
    }))
        .sort((a, b) => a.alias.localeCompare(b.alias));
}
