// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import type { BotContext } from "../../../middleware/auth";
import { getLastSuccessfulPoll, getRelayHealth } from "../../../services/botHealthService";
import { logger } from "../../../../utils/logger";
import { isAdmin } from "../shared";

export const healthCommandHandler = new Composer<BotContext>();

function age(timestamp: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  return seconds < 60 ? `${seconds}s ago` : `${Math.floor(seconds / 60)}m ago`;
}

function formatQueue(label: string, queue: Awaited<ReturnType<typeof getRelayHealth>>["single"], now: number): string {
  const workers = queue.workerCount === undefined
    ? "unavailable"
    : queue.workerCount === 0 ? "none connected" : String(queue.workerCount);
  const backlog = queue.oldestQueuedAt === undefined
    ? ""
    : `\n${queue.ageIsSampled ? "Oldest sampled job" : "Oldest queued job"}: ${age(queue.oldestQueuedAt, now)}`;
  const lastFailure = queue.latestFailure === undefined ? "" : ` · last ${age(queue.latestFailure, now)}`;
  return [
    `<b>${label}</b>`,
    `Workers: ${workers} · queued: ${queue.pending} · active: ${queue.active} · delayed: ${queue.delayed}${backlog}`,
    `Retained failed jobs: ${queue.retainedFailures}${lastFailure}`,
  ].join("\n");
}

healthCommandHandler.command("health", showHealth);
healthCommandHandler.callbackQuery("admin_menu:health", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showHealth(ctx);
});

async function showHealth(ctx: BotContext) {
  if (ctx.chat.type !== "private" || !isAdmin(ctx)) {
    await ctx.reply("Use /health in a private chat as a lobby admin.");
    return;
  }

  const poll = getLastSuccessfulPoll();
  let queues: Awaited<ReturnType<typeof getRelayHealth>> | undefined;
  try {
    queues = await getRelayHealth();
  } catch (error) {
    logger.warn("Could not read relay health", { error });
  }

  const now = Date.now();
  const lines = [
    "<b>Bot health</b>",
    poll === undefined ? "Telegram polling: no successful poll recorded" : `Telegram polling: last successful poll ${age(poll, now)}`,
    queues
      ? [formatQueue("Messages and single media", queues.single, now), formatQueue("Albums", queues.mediaGroup, now)].join("\n\n")
      : "Redis relay status unavailable",
  ];
  await ctx.reply(lines.join("\n\n"), { parse_mode: "HTML" });
}
