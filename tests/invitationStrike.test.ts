// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock("../src/db", () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
  queryCount: jest.fn(),
}));

jest.mock("../src/utils/settingsManager", () => ({
  settingsManager: {
    getInviteLinkExpiryHours: () => 168,
    getMaxPendingInvites: () => 3,
    getInviteStrikeThreshold: () => 3,
  },
}));

import { checkAndIssueStrike } from "../src/bot/services/invitationService";
import { queryOne, queryCount, query } from "../src/db";

const mockedQueryOne = queryOne as jest.MockedFunction<typeof queryOne>;
const mockedQueryCount = queryCount as jest.MockedFunction<typeof queryCount>;
const mockedQuery = query as jest.MockedFunction<typeof query>;

describe("checkAndIssueStrike (multi-use)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("issues a strike for joiner #2 of a multi-use link", async () => {
    // 1) Look up invited user's inviter
    mockedQueryOne.mockResolvedValueOnce({ invited_by_user_id: 10 } as any);
    // 2) Find invitation joining inviter+invited via invitation_uses
    mockedQueryOne.mockResolvedValueOnce({
      id: 7, recommender_user_id: 10, max_uses: 5, uses_count: 2, status: "approved",
    } as any);
    // 3) Insert strike
    mockedQueryOne.mockResolvedValueOnce({
      id: 1, inviter_user_id: 10, invited_user_id: 99, warning_id: 50, invitation_id: 7,
    } as any);
    // 4) Strike count
    mockedQueryCount.mockResolvedValueOnce(1);

    const result = await checkAndIssueStrike(99, 50, 2);
    expect(result.strikeIssued).toBe(true);
    expect(result.inviterUserId).toBe(10);

    // The 2nd queryOne is the one we changed — it must reference invitation_uses
    const sql = mockedQueryOne.mock.calls[1][0] as string;
    expect(sql).toMatch(/invitation_uses/);
  });
});
