// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import {
  handleApprovalHistory,
  handleReverseRejection,
  handleReverseApproval,
  handleAddNote,
  handleGetNotes,
  handleBanFromHistory,
} from "../approvalHistoryRoutes";
import * as approvalService from "../../../../bot/services/approvalService";

jest.mock("../../../../bot/services/approvalService");
jest.mock("../../../../bot/services/approvalNoteService");

function mockRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe("handleApprovalHistory", () => {
  beforeEach(() => jest.clearAllMocks());

  it("returns rows + pagination from the service", async () => {
    (approvalService.getApprovalHistory as jest.Mock).mockResolvedValue({
      rows: [{ id: 1, alias: "bob", status: "rejected" }],
      total: 1,
    });
    const req: any = { query: { status: "rejected", q: "bob", limit: "25", offset: "0" } };
    const res = mockRes();

    await handleApprovalHistory(req, res);

    expect(approvalService.getApprovalHistory).toHaveBeenCalledWith({
      status: "rejected",
      search: "bob",
      limit: 25,
      offset: 0,
    });
    expect(res.json).toHaveBeenCalledWith({
      approvals: [{ id: 1, alias: "bob", status: "rejected" }],
      total: 1,
      limit: 25,
      offset: 0,
    });
  });

  it("clamps limit to 100 and defaults bad params", async () => {
    (approvalService.getApprovalHistory as jest.Mock).mockResolvedValue({ rows: [], total: 0 });
    const req: any = { query: { limit: "9999", offset: "-5" } };
    const res = mockRes();

    await handleApprovalHistory(req, res);

    const callArg = (approvalService.getApprovalHistory as jest.Mock).mock.calls[0][0];
    expect(callArg.limit).toBe(100);
    expect(callArg.offset).toBe(0);
    expect(callArg.status).toBe("all");
  });

  it("returns 500 when the service throws", async () => {
    (approvalService.getApprovalHistory as jest.Mock).mockRejectedValue(new Error("db down"));
    const req: any = { query: {} };
    const res = mockRes();

    await handleApprovalHistory(req, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Failed to get approval history" });
  });
});

describe("history actions", () => {
  beforeEach(() => jest.clearAllMocks());

  it("reverse-rejection returns 200 on success", async () => {
    (approvalService.reverseRejection as jest.Mock).mockResolvedValue({ ok: true, alias: "bob" });
    const req: any = { params: { id: "5" }, user: { id: 7 } };
    const res = mockRes();
    await handleReverseRejection(req, res);
    expect(approvalService.reverseRejection).toHaveBeenCalledWith(5, 7);
    expect(res.json).toHaveBeenCalledWith({ success: true, alias: "bob" });
  });

  it("reverse-rejection maps a guard failure to 409", async () => {
    (approvalService.reverseRejection as jest.Mock).mockResolvedValue({ ok: false, error: "already_active" });
    const req: any = { params: { id: "5" }, user: { id: 7 } };
    const res = mockRes();
    await handleReverseRejection(req, res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it("add-note rejects empty note with 400", async () => {
    const req: any = { params: { id: "5" }, user: { id: 7 }, body: { note: "  " } };
    const res = mockRes();
    await handleAddNote(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});
