// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { Api } from "grammy";
import { query, queryOne } from "../src/db";
import { notifyGitHubUpdate } from "../src/bot/jobs/githubUpdates";

jest.mock("../src/db", () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

const installed = "1".repeat(40);
const latest = "2".repeat(40);
const sendMessage = jest.fn();
const api = { sendMessage } as unknown as Api;

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe("GitHub update notice", () => {
  it("posts in the main admin chat and records the notice after delivery", async () => {
    const fetchGitHub = jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ sha: latest }))
      .mockResolvedValueOnce(Response.json({ status: "ahead", ahead_by: 2 }));
    (queryOne as jest.Mock).mockResolvedValue(null);
    sendMessage.mockResolvedValue({ message_id: 1 });

    await notifyGitHubUpdate(api, "-100123", installed);

    expect(fetchGitHub.mock.calls[1][0]).toContain(`compare/${installed}...${latest}`);
    expect(sendMessage).toHaveBeenCalledWith(
      "-100123",
      expect.stringContaining("2 commit(s) ahead"),
      { parse_mode: "HTML", link_preview_options: { is_disabled: true } }
    );
    expect(query).toHaveBeenCalledWith(expect.stringContaining("INSERT INTO github_update_notices"), [latest]);
    expect(sendMessage.mock.invocationCallOrder[0]).toBeLessThan((query as jest.Mock).mock.invocationCallOrder[0]);
  });

  it("does not post a revision that has already been announced", async () => {
    const fetchGitHub = jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ sha: latest }));
    (queryOne as jest.Mock).mockResolvedValue({ revision: latest });

    await notifyGitHubUpdate(api, "-100123", installed);

    expect(fetchGitHub).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("does not advertise a diverged revision as an update", async () => {
    jest.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ sha: latest }))
      .mockResolvedValueOnce(Response.json({ status: "diverged", ahead_by: 2 }));
    (queryOne as jest.Mock).mockResolvedValue(null);

    await notifyGitHubUpdate(api, "-100123", installed);

    expect(sendMessage).not.toHaveBeenCalled();
  });
});
