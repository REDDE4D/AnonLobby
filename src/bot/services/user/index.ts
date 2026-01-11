// Re-export types for backward compatibility
export type { User, UserRole } from "../../../types/database";

// Re-export all functions from submodules
export {
  getUserByTelegramId,
  getUserById,
  getUserByAlias,
  createUser,
  updateLastActive,
  updateTelegramInfo,
  updateLastMediaAt,
  deleteUser,
  deleteUserWithReason,
  getActiveUsers,
  getAllUsers,
  getAllAdmins,
  getAllMods,
  getAllWhitelistedUsers,
} from "./userCrud";

export {
  setUserAlias,
  isAliasTaken,
  validateAlias,
  canChangeAlias,
  findSimilarAliases,
} from "./aliasManagement";

export { setUserRole, setWhitelist } from "./roleManagement";

export {
  banUser,
  tempBanUser,
  unbanUser,
  checkAndUnbanExpiredBans,
} from "./banManagement";

export {
  getRecipientsForRelay,
  invalidateRecipientCache,
} from "./recipientFilter";

export {
  getActiveMembersForList,
  getInactiveMembersForList,
  getBannedMembers,
} from "./memberListing";
