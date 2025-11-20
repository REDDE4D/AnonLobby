import { queryOne } from "../../../db";
import { User, UserRole } from "../../../types/database";

/**
 * Set user role
 */
export async function setUserRole(
  userId: number,
  role: UserRole
): Promise<User> {
  const user = await queryOne<User>(
    `UPDATE users SET role = $1 WHERE id = $2 RETURNING *`,
    [role, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}

/**
 * Set whitelist status
 */
export async function setWhitelist(
  userId: number,
  isWhitelisted: boolean
): Promise<User> {
  const user = await queryOne<User>(
    `UPDATE users SET is_whitelisted = $1 WHERE id = $2 RETURNING *`,
    [isWhitelisted, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}
