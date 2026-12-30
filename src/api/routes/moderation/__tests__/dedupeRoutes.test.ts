// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { handleClearDedupe } from "../dedupeRoutes";
import * as dedupeAdminService from "../../../../bot/services/dedupeAdminService";
import * as auditLog from "../../../../utils/auditLog";

jest.mock("../../../../bot/services/dedupeAdminService");
jest.mock("../../../../utils/auditLog");

function mockRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe("handleClearDedupe", () => {
  beforeEach(() => jest.clearAllMocks());

  it("clears data, audit-logs, and returns counts on success", async () => {
    const cleared = { files: 12, disputes: 3, candidates: 1, whitelist: 2 };
    (dedupeAdminService.clearDedupeData as jest.Mock).mockResolvedValue(cleared);
    (auditLog.auditAdminAction as jest.Mock).mockResolvedValue(undefined);

    const req: any = { user: { id: 7, alias: "rootadmin" } };
    const res = mockRes();

    await handleClearDedupe(req, res);

    expect(dedupeAdminService.clearDedupeData).toHaveBeenCalledTimes(1);
    expect(auditLog.auditAdminAction).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith({ cleared });
    expect(res.status).not.toHaveBeenCalledWith(500);
  });

  it("returns 500 when the service throws", async () => {
    (dedupeAdminService.clearDedupeData as jest.Mock).mockRejectedValue(new Error("db down"));

    const req: any = { user: { id: 7, alias: "rootadmin" } };
    const res = mockRes();

    await handleClearDedupe(req, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Failed to clear dedupe data" });
  });
});
