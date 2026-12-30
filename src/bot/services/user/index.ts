// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// Re-export types for backward compatibility
export type { User, UserRole } from "../../../types/database";

// Re-export all functions from submodules
export {
  getUserByTelegramId,
  getUserByTelegramIdIncludeArchived,
  getUserByTelegramIdForAuth,
  getUserById,
  getUserByIdForRelay,
  getUsersByIdsForRelay,
  getUserByAlias,
  getUserByUsername,
  createUser,
  updateLastActive,
  updateTelegramInfo,
  updateLastMediaAt,
  deleteUser,
  deleteUserWithReason,
  replaceTelegramId,
  getActiveUsers,
  getActiveUserCount,
  getActiveUsersForList,
  getAllUsers,
  getAllUsersForList,
  getAllAdmins,
  getAllMods,
  getAllWhitelistedUsers,
  getInactiveUsersWithMissedQuota,
} from "./userCrud";

export type {
  UserRelayFields,
  UserAuthFields,
  UserListFields,
} from "./userCrud";

export {
  setUserAlias,
  isAliasTaken,
  validateAlias,
  canChangeAlias,
  findSimilarAliases,
} from "./aliasManagement";

export { setUserRole, setUserRoleById, setWhitelist } from "./roleManagement";

export {
  banUser,
  tempBanUser,
  unbanUser,
  checkAndUnbanExpiredBans,
} from "./banManagement";

export {
  getRecipientsForRelay,
  invalidateRecipientCache,
  invalidateRecipientCacheForSender,
  invalidateRecipientCacheForBlockedUser,
  invalidateRecipientCacheForSenders,
} from "./recipientFilter";

export {
  getActiveMembersForList,
  getActiveMembersPage,
  getActiveMembersCount,
  getInactiveMembersForList,
  getBannedMembers,
  getTotalBannedCount,
} from "./memberListing";
