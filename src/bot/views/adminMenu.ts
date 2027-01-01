// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { InlineKeyboard } from "grammy";
import { queryOne } from "../../db";
import { logger } from "../../utils/logger";

const sections = {
  review: {
    title: "Review",
    rows: [
      [["Join requests", "admin_action:pendingapprovals"], ["Appeals", "admin_menu:appeals"]],
      [["Incomplete applications", "admin_action:incompleteusers"], ["Flags", "admin_action:flags"]],
      [["Invites to review", "admin_menu:invites"]],
    ],
  },
  members: {
    title: "Members",
    rows: [
      [["Member list and roles", "admin_action:users"], ["Moderation actions", "admin:moderation"]],
    ],
  },
  joining: {
    title: "Joining",
    rows: [
      [["How members qualify", "edit_setting:approval_mode"], ["Require approval", "edit_setting:approval_enabled"]],
      [["Registration", "settings_sub:approval:registration"], ["Introduction requirements", "settings_sub:approval:textmode"]],
      [["New-member media", "settings_sub:quotas:onboarding"], ["Invite only", "edit_setting:invite_only_enabled"]],
      [["Rejection messages", "settings_menu:rejection_reasons"], ["Guided setup", "lobby_setup:open"]],
      [["Required group", "settings_menu:hub"], ["Appeal settings", "settings_menu:appeals"]],
    ],
  },
  chat: {
    title: "Chat & media",
    rows: [
      [["Relay and media", "settings_menu:relay"], ["Aliases", "settings_menu:aliases"]],
      [["Media requirements", "settings_menu:quotas"], ["Moderation settings", "settings_menu:moderation"]],
      [["Message and command limits", "settings_menu:rate_limits"]],
      [["Temporarily blocked members", "admin_action:ratelimits"]],
    ],
  },
  lobby: {
    title: "Lobby",
    rows: [
      [["Lobby name", "edit_setting:lobby_name"], ["Send announcement", "admin_action:announce"]],
      [["Edit rules", "admin_action:editrules"], ["Edit welcome", "admin_action:editwelcome"]],
      [["Polls", "admin:polls:0"], ["Vouchers", "admin_menu:vouchers"]],
    ],
  },
  system: {
    title: "System",
    rows: [
      [["Health", "admin_menu:health"], ["Queue stats", "admin_action:queuestats"]],
      [["Maintenance", "control:maintenance"], ["Admin group setup", "adminchat:open"]],
      [["Restart bot and worker", "control:restart"], ["Clear logs and queues", "admin_action:cleanup"]],
      [["System controls", "settings_menu:control"], ["Advanced settings", "settings_grouping:operator"]],
    ],
  },
} as const;

export type AdminSection = keyof typeof sections;

export function adminSectionView(section: AdminSection) {
  const { title, rows } = sections[section];
  const keyboard = new InlineKeyboard();
  for (const row of rows) {
    for (const [label, action] of row) keyboard.text(label, action);
    keyboard.row();
  }
  keyboard.text("Back", "admin_action:back").text("Close", "admin_action:close");
  return { text: `<b>${title}</b>`, keyboard };
}

export async function adminHomeView() {
  let summary = "";
  try {
    const counts = await queryOne<{ joins: number; appeals: number }>(`
      SELECT
        (SELECT COUNT(*)::int FROM pending_approvals WHERE status = 'pending') AS joins,
        (SELECT COUNT(*)::int FROM ban_appeals WHERE status = 'pending') AS appeals
    `);
    if (counts) {
      const items = [];
      if (counts.joins) items.push(`${counts.joins} join request${counts.joins === 1 ? "" : "s"}`);
      if (counts.appeals) items.push(`${counts.appeals} appeal${counts.appeals === 1 ? "" : "s"}`);
      if (items.length) summary = `\n\n${items.join(" and ")} to review`;
    }
  } catch (error) {
    logger.warn("Could not load admin review counts", { error });
  }

  return {
    text: `<b>Admin tools</b>${summary}`,
    keyboard: new InlineKeyboard()
      .text("Review", "admin_menu:review").style("primary").text("Members", "admin_menu:members").row()
      .text("Joining", "admin_menu:joining").text("Chat & media", "admin_menu:chat").row()
      .text("Lobby", "admin_menu:lobby").text("System", "admin_menu:system").row()
      .text("Close", "admin_action:close"),
  };
}
