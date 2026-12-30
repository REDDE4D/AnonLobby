// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for the invitation slot lifecycle:
 *   reserveInviteSlot → confirmInviteReservation → releaseInviteReservation
 *
 * Mocks the pg pool's `transaction` wrapper so each test drives client.query
 * responses sequentially.
 */

jest.mock("../src/db", () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
  queryCount: jest.fn(),
}));

jest.mock("../src/db/transactions", () => ({
  transaction: jest.fn(),
}));

jest.mock("../src/utils/settingsManager", () => ({
  settingsManager: {
    getInviteLinkExpiryHours: () => 168,
    getMaxPendingInvites: () => 3,
    getInviteStrikeThreshold: () => 3,
  },
}));

import {
  reserveInviteSlot,
  confirmInviteReservation,
  releaseInviteReservation,
} from "../src/bot/services/invitationService";
import { transaction } from "../src/db/transactions";
import { query } from "../src/db";

const mockedTransaction = transaction as jest.MockedFunction<typeof transaction>;
const mockedQuery = query as jest.MockedFunction<typeof query>;

function makeClient(responses: any[]) {
  const fn = jest.fn();
  responses.forEach((r) => fn.mockResolvedValueOnce(r));
  return { query: fn };
}

const FUTURE = new Date(Date.now() + 3600_000);

describe("reserveInviteSlot", () => {
  beforeEach(() => jest.clearAllMocks());

  it("first reservation on a max_uses=3 link succeeds without bumping uses_count", async () => {
    const inv = {
      id: 1, recommender_user_id: 10, status: "approved",
      max_uses: 3, uses_count: 0, expires_at: FUTURE, invite_code: "abc",
    };
    const client = makeClient([
      { rows: [inv] },           // SELECT FOR UPDATE
      { rows: [{ active: "0" }] }, // capacity check: 0 active
      { rows: [] },              // dup check
      { rows: [{ id: 1 }] },     // INSERT invitation_uses (reserved)
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await reserveInviteSlot("abc", 99);
    expect(result.success).toBe(true);
    // uses_count is NOT incremented at reservation time
    expect(result.invitation?.uses_count).toBe(0);
  });

  it("rejects when active reservations + confirmations have hit max_uses", async () => {
    const inv = {
      id: 1, recommender_user_id: 10, status: "approved",
      max_uses: 3, uses_count: 1, expires_at: FUTURE, invite_code: "abc",
    };
    // 2 confirmed + 1 still-reserved = 3 active = max_uses → full
    const client = makeClient([
      { rows: [inv] },
      { rows: [{ active: "3" }] },
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await reserveInviteSlot("abc", 99);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/usage limit/i);
  });

  it("idempotent: same user re-reserving an existing reservation succeeds", async () => {
    const inv = {
      id: 1, recommender_user_id: 10, status: "approved",
      max_uses: 3, uses_count: 0, expires_at: FUTURE, invite_code: "abc",
    };
    const client = makeClient([
      { rows: [inv] },
      { rows: [{ active: "1" }] },
      { rows: [{ id: 7, confirmed_at: null, released_at: null }] }, // existing reservation
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await reserveInviteSlot("abc", 99);
    expect(result.success).toBe(true);
  });

  it("rejects re-use after a previous release on the same code", async () => {
    const inv = {
      id: 1, recommender_user_id: 10, status: "approved",
      max_uses: 3, uses_count: 0, expires_at: FUTURE, invite_code: "abc",
    };
    const client = makeClient([
      { rows: [inv] },
      { rows: [{ active: "0" }] },
      { rows: [{ id: 7, confirmed_at: null, released_at: new Date() }] },
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await reserveInviteSlot("abc", 99);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/released and cannot be re-used/i);
  });

  it("rejects expired invite", async () => {
    const inv = {
      id: 1, recommender_user_id: 10, status: "approved",
      max_uses: 3, uses_count: 0,
      expires_at: new Date(Date.now() - 1000),
      invite_code: "abc",
    };
    const client = makeClient([{ rows: [inv] }]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await reserveInviteSlot("abc", 99);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/expired/i);
  });
});

describe("confirmInviteReservation", () => {
  beforeEach(() => jest.clearAllMocks());

  it("confirms the user's pending reservation and increments uses_count", async () => {
    const updated = {
      id: 1, recommender_user_id: 10, status: "approved",
      max_uses: 3, uses_count: 1, expires_at: FUTURE, invite_code: "abc",
    };
    const client = makeClient([
      { rows: [{ id: 5, invitation_id: 1 }] }, // SELECT pending reservation
      { rows: [] },                            // UPDATE invitation_uses confirmed_at
      { rows: [updated] },                     // UPDATE invitations RETURNING *
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));
    mockedQuery.mockResolvedValueOnce({} as any); // users UPDATE invited_by

    const result = await confirmInviteReservation(99);
    expect(result.confirmed).toBe(true);
    expect(result.invitation?.uses_count).toBe(1);
  });

  it("flips invitation status='used' when the final slot is confirmed", async () => {
    const updated = {
      id: 1, recommender_user_id: 10, status: "used",
      max_uses: 3, uses_count: 3, expires_at: FUTURE, invite_code: "abc",
    };
    const client = makeClient([
      { rows: [{ id: 5, invitation_id: 1 }] },
      { rows: [] },
      { rows: [updated] },
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));
    mockedQuery.mockResolvedValueOnce({} as any);

    const result = await confirmInviteReservation(99);
    expect(result.confirmed).toBe(true);
    expect(result.invitation?.status).toBe("used");
  });

  it("no-op when user has no pending reservation (e.g. didn't arrive via invite)", async () => {
    const client = makeClient([{ rows: [] }]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await confirmInviteReservation(99);
    expect(result.confirmed).toBe(false);
    expect(result.invitation).toBeUndefined();
  });
});

describe("releaseInviteReservation", () => {
  beforeEach(() => jest.clearAllMocks());

  it("releases a reserved (unconfirmed) row without touching uses_count", async () => {
    const client = makeClient([
      // SELECT FOR UPDATE
      { rows: [{ id: 5, invitation_id: 1, confirmed_at: null }] },
      { rows: [] }, // UPDATE invitation_uses released_at
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await releaseInviteReservation(99);
    expect(result.released).toBe(true);
    // 2 calls: SELECT + UPDATE invitation_uses. NO invitations decrement.
    expect(client.query).toHaveBeenCalledTimes(2);
  });

  it("releasing a confirmed row decrements uses_count and may reopen status", async () => {
    const client = makeClient([
      { rows: [{ id: 5, invitation_id: 1, confirmed_at: new Date() }] },
      { rows: [] }, // UPDATE invitation_uses released_at
      { rows: [] }, // UPDATE invitations decrement
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await releaseInviteReservation(99);
    expect(result.released).toBe(true);
    expect(client.query).toHaveBeenCalledTimes(3);
    // The decrement query string contains GREATEST(uses_count - $2, 0)
    const decCall = (client.query as jest.Mock).mock.calls[2][0];
    expect(decCall).toMatch(/uses_count - \$2/);
  });

  it("no-op when user has no active reservation", async () => {
    const client = makeClient([{ rows: [] }]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await releaseInviteReservation(99);
    expect(result.released).toBe(false);
  });
});
