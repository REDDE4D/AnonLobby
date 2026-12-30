// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { modGate } from "../src/bot/handlers/callbacks/dedupeCallbacks";
import * as helpers from "../src/bot/handlers/callbacks/shared/helpers";

jest.mock("../src/bot/handlers/callbacks/shared/helpers", () => ({
  hasModerationPermission: jest.fn(),
  safeAnswerCallback: jest.fn(),
}));

const mockedHelpers = helpers as jest.Mocked<typeof helpers>;

function makeCtx(dbUser: any) {
  return { dbUser } as any;
}

describe("modGate", () => {
  beforeEach(() => jest.clearAllMocks());

  it("rejects when there is no user", async () => {
    const ok = await modGate(makeCtx(undefined));
    expect(ok).toBe(false);
    expect(mockedHelpers.safeAnswerCallback).toHaveBeenCalledWith(
      expect.anything(),
      "Unauthorized."
    );
  });

  it("rejects a plain user (no moderation permission)", async () => {
    mockedHelpers.hasModerationPermission.mockReturnValue(false);
    const ok = await modGate(makeCtx({ id: 1, role_id: 1 }));
    expect(ok).toBe(false);
    expect(mockedHelpers.safeAnswerCallback).toHaveBeenCalledWith(
      expect.anything(),
      "Moderators only."
    );
  });

  it("allows a mod", async () => {
    mockedHelpers.hasModerationPermission.mockReturnValue(true);
    const ok = await modGate(makeCtx({ id: 2, role_id: 2 }));
    expect(ok).toBe(true);
  });

  it("allows an admin", async () => {
    mockedHelpers.hasModerationPermission.mockReturnValue(true);
    const ok = await modGate(makeCtx({ id: 3, role_id: 3 }));
    expect(ok).toBe(true);
  });
});
