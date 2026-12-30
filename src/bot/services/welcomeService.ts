// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryMany } from "../../db";
import { WelcomeMessage } from "../../types/database";

/**
 * Get the active welcome message
 */
export async function getActiveWelcomeMessage(): Promise<WelcomeMessage | null> {
  return queryOne<WelcomeMessage>(
    `SELECT * FROM welcome_message 
     WHERE is_active = true 
     LIMIT 1`
  );
}

/**
 * Get all welcome messages (including inactive)
 */
export async function getAllWelcomeMessages(): Promise<WelcomeMessage[]> {
  return queryMany<WelcomeMessage>(
    `SELECT * FROM welcome_message 
     ORDER BY created_at DESC`
  );
}

/**
 * Update the welcome message
 */
export async function updateWelcomeMessage(
  id: number,
  message: string
): Promise<WelcomeMessage> {
  const welcomeMessage = await queryOne<WelcomeMessage>(
    `UPDATE welcome_message 
     SET message = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING *`,
    [message, id]
  );

  if (!welcomeMessage) {
    throw new Error("Welcome message not found");
  }

  return welcomeMessage;
}

/**
 * Create a new welcome message
 */
export async function createWelcomeMessage(
  message: string
): Promise<WelcomeMessage> {
  // First, deactivate all existing welcome messages
  await query("UPDATE welcome_message SET is_active = false");

  const welcomeMessage = await queryOne<WelcomeMessage>(
    `INSERT INTO welcome_message (message)
     VALUES ($1)
     RETURNING *`,
    [message]
  );

  if (!welcomeMessage) {
    throw new Error(
      `Failed to create welcome message (length=${message.length}). ` +
        `Database returned null. Check constraints.`
    );
  }

  return welcomeMessage;
}

/**
 * Toggle welcome message active status
 */
export async function toggleWelcomeMessageStatus(
  id: number
): Promise<WelcomeMessage> {
  const welcomeMessage = await queryOne<WelcomeMessage>(
    `UPDATE welcome_message 
     SET is_active = NOT is_active, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [id]
  );

  if (!welcomeMessage) {
    throw new Error("Welcome message not found");
  }

  return welcomeMessage;
}

/**
 * Format welcome message for display
 */
export function formatWelcomeMessage(
  welcomeMessage: WelcomeMessage | null
): string {
  if (!welcomeMessage) {
    return "👋 <b>Welcome!</b>\n\nNo custom welcome message configured yet.\n\nUse /editwelcome to add a welcome message.";
  }

  return `👋 <b>Welcome Message</b>\n\n${welcomeMessage.message}`;
}
