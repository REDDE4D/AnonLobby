// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryMany } from "../../db";
import { LobbyRule } from "../../types/database";

// Re-export LobbyRule as Rule for backwards compatibility
export type Rule = LobbyRule;

/**
 * Get all active rules ordered by rule number
 */
export async function getActiveRules(): Promise<Rule[]> {
  return queryMany<Rule>(
    `SELECT * FROM lobby_rules 
     WHERE is_active = true 
     ORDER BY rule_number ASC`
  );
}

/**
 * Get all rules (including inactive)
 */
export async function getAllRules(): Promise<Rule[]> {
  return queryMany<Rule>(
    `SELECT * FROM lobby_rules 
     ORDER BY rule_number ASC`
  );
}

/**
 * Get rule by ID
 */
export async function getRuleById(id: number): Promise<Rule | null> {
  return queryOne<Rule>("SELECT * FROM lobby_rules WHERE id = $1", [id]);
}

/**
 * Create a new rule
 */
export async function createRule(
  ruleNumber: number,
  icon: string,
  title: string,
  description: string
): Promise<Rule> {
  const rule = await queryOne<Rule>(
    `INSERT INTO lobby_rules (rule_number, icon, title, description)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [ruleNumber, icon, title, description]
  );

  if (!rule) {
    throw new Error(
      `Failed to create rule #${ruleNumber}: "${title}". ` +
        `Database returned null. Check constraints or duplicate rule number.`
    );
  }

  return rule;
}

/**
 * Update a rule
 */
export async function updateRule(
  id: number,
  icon: string,
  title: string,
  description: string
): Promise<Rule> {
  const rule = await queryOne<Rule>(
    `UPDATE lobby_rules 
     SET icon = $1, title = $2, description = $3, updated_at = NOW()
     WHERE id = $4
     RETURNING *`,
    [icon, title, description, id]
  );

  if (!rule) {
    throw new Error("Rule not found");
  }

  return rule;
}

/**
 * Toggle rule active status
 */
export async function toggleRuleStatus(id: number): Promise<Rule> {
  const rule = await queryOne<Rule>(
    `UPDATE lobby_rules 
     SET is_active = NOT is_active, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [id]
  );

  if (!rule) {
    throw new Error("Rule not found");
  }

  return rule;
}

/**
 * Delete a rule
 */
export async function deleteRule(id: number): Promise<boolean> {
  const result = await query("DELETE FROM lobby_rules WHERE id = $1", [id]);

  return (result.rowCount || 0) > 0;
}

/**
 * Reorder rules
 */
export async function reorderRule(
  id: number,
  newRuleNumber: number
): Promise<void> {
  await query(
    `UPDATE lobby_rules 
     SET rule_number = $1, updated_at = NOW()
     WHERE id = $2`,
    [newRuleNumber, id]
  );
}

/**
 * Format rules for display
 */
export function formatRulesMessage(rules: Rule[]): string {
  if (rules.length === 0) {
    return "📜 <b>No rules configured yet.</b>\n\nUse /editrules to add rules.";
  }

  let message = "📜 <b>Lobby Rules</b>\n\n";

  for (const rule of rules) {
    message += `${rule.icon} <b>${rule.title}</b>\n${rule.description}\n\n`;
  }

  message += "<i>Violations may result in warnings, kicks, or bans.</i>";

  return message;
}
