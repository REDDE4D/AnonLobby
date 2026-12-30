// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const PROJECT_REPOSITORY = "https://github.com/REDDE4D/AnonLobby";
export const PROJECT_CREDITS = `Created by REDDE4D and <a href="${PROJECT_REPOSITORY}/graphs/contributors">contributors</a>.`;

const root = path.resolve(__dirname, "../..");

export function isGitRevision(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);
}

function getSourceRevision(): string | undefined {
  const builtRevision = process.env.ANONLOBBY_REVISION;
  if (isGitRevision(builtRevision)) return builtRevision.toLowerCase();
  if (!existsSync(path.join(root, ".git"))) return;

  try {
    const revision = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8",
      timeout: 2000,
    }).trim();
    if (isGitRevision(revision)) return revision.toLowerCase();
  } catch {
    // Packaged installations may not have Git.
  }
}

export const projectRevision = getSourceRevision();

export function getProjectVersion(): string {
  const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  return typeof version === "string" ? version : "unknown";
}
