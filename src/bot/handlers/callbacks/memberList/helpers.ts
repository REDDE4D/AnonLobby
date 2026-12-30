// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Member List Helpers
 * Shared helper functions for member list callbacks
 */

import {
  getActiveMembersForList,
  getInactiveMembersForList,
  getBannedMembers,
  getTotalBannedCount,
} from "../../../services/user";

// Timing constants for rate limiting
export const MEDIA_GROUP_BATCH_DELAY_MS = 500; // Delay between media group batches
export const INDIVIDUAL_MEDIA_DELAY_MS = 300; // Delay between individual media items

/**
 * Helper function to get letter range groups for callbacks
 */
export function getLetterGroupsForCallbacks(
  users: Array<{ alias: string }>
): Array<{ label: string; page: number }> {
  // Define letter ranges
  const ranges = [
    { label: "A-E", start: "A", end: "E" },
    { label: "F-J", start: "F", end: "J" },
    { label: "K-O", start: "K", end: "O" },
    { label: "P-T", start: "P", end: "T" },
    { label: "U-Z", start: "U", end: "Z" },
  ];

  const rangeGroups: Array<{ label: string; page: number }> = [];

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
export async function getMemberCountsForCallbacks(): Promise<{
  active: number;
  inactive: number;
  banned: number;
}> {
  const [activeMembers, inactiveMembers, bannedCount] = await Promise.all([
    getActiveMembersForList(),
    getInactiveMembersForList(),
    getTotalBannedCount(),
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
export async function getMembersByTabForCallbacks(
  tab: "active" | "inactive" | "banned"
) {
  let members;
  switch (tab) {
    case "active":
      members = await getActiveMembersForList();
      break;
    case "inactive":
      members = await getInactiveMembersForList();
      break;
    case "banned":
      members = await getBannedMembers();
      break;
  }

  return members
    .filter((u) => u.alias !== null)
    .map((u) => ({
      id: u.id,
      alias: u.alias!,
      role: u.role,
      is_whitelisted: u.is_whitelisted,
    }))
    .sort((a, b) => a.alias.localeCompare(b.alias));
}
