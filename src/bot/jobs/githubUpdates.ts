// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { Api } from "grammy";
import cron from "node-cron";
import { query, queryOne } from "../../db";
import { getAdminGroupChatId } from "../../utils/dynamicSettings";
import { logger } from "../../utils/logger";
import { isGitRevision, PROJECT_REPOSITORY, projectRevision } from "../../utils/projectInfo";

const apiRoot = "https://api.github.com/repos/REDDE4D/AnonLobby";

async function githubJson<T>(endpoint: string): Promise<T> {
  const response = await fetch(`${apiRoot}/${endpoint}`, {
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
  return await response.json() as T;
}

export async function notifyGitHubUpdate(api: Api, adminChatId: string, installedRevision: string) {
  if (!isGitRevision(installedRevision)) return;

  const { sha } = await githubJson<{ sha?: string }>("commits/main");
  if (!isGitRevision(sha) || sha === installedRevision) return;

  const prior = await queryOne<{ revision: string }>(
    "SELECT revision FROM github_update_notices WHERE revision = $1",
    [sha],
  );
  if (prior) return;

  const revisions = `${installedRevision}...${sha}`;
  const comparison = await githubJson<{ status: string; ahead_by: number }>(`compare/${revisions}?per_page=1`);
  if (comparison.status !== "ahead" || !Number.isSafeInteger(comparison.ahead_by) || comparison.ahead_by < 1) return;

  await api.sendMessage(
    adminChatId,
    `<b>AnonLobby update available</b>\nGitHub main is ${comparison.ahead_by} commit(s) ahead.\n` +
      `<a href="${PROJECT_REPOSITORY}/compare/${revisions}">View changes on GitHub</a>`,
    { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
  );
  await query("INSERT INTO github_update_notices (revision) VALUES ($1) ON CONFLICT DO NOTHING", [sha]);
}

export function setupGitHubUpdateCheck(getBotApi: () => Api | undefined): void {
  if (!projectRevision) {
    logger.info("GitHub update checks require an installed source revision");
    return;
  }
  const revision = projectRevision;
  cron.schedule("0 9 * * *", async () => {
    const chatId = getAdminGroupChatId();
    const api = getBotApi();
    if (!chatId || !api) return;

    try {
      await notifyGitHubUpdate(api, chatId, revision);
    } catch (error) {
      logger.warn("GitHub update check did not complete", { error });
    }
  }, { timezone: "UTC", noOverlap: true });
}
