// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import * as db from "../src/db";
import { getApprovalHistory, setApprovalRejectionReason, reverseRejection } from "../src/bot/services/approvalService";
import * as userSvc from "../src/bot/services/user";
import * as archiveSvc from "../src/bot/services/userArchiveService";

jest.mock("../src/db");
jest.mock("../src/bot/services/user");
jest.mock("../src/bot/services/userArchiveService");

describe("getApprovalHistory", () => {
  beforeEach(() => jest.clearAllMocks());

  it("queries resolved approvals with status filter and returns rows + total", async () => {
    (db.queryMany as jest.Mock).mockResolvedValue([
      { id: 5, user_id: 9, status: "rejected", alias: "bob", telegram_id: 123,
        message_ids: "[1,2,3]", rejection_reason_text: "spam", reviewer_alias: "mod1",
        note_count: "0", created_at: new Date(), updated_at: new Date(), is_archived: true },
    ]);
    (db.queryOne as jest.Mock).mockResolvedValue({ count: "1" });

    const result = await getApprovalHistory({ status: "all", limit: 25, offset: 0 });

    expect(result.total).toBe(1);
    expect(result.rows[0].mediaCount).toBe(3);
    expect(result.rows[0].alias).toBe("bob");
    // status='all' must restrict to resolved statuses, never 'pending'
    const sqlArgs = (db.queryMany as jest.Mock).mock.calls[0];
    expect(sqlArgs[1][0]).toEqual(["approved", "rejected"]);
  });

  it("filters to a single status when given", async () => {
    (db.queryMany as jest.Mock).mockResolvedValue([]);
    (db.queryOne as jest.Mock).mockResolvedValue({ count: "0" });

    await getApprovalHistory({ status: "rejected", limit: 25, offset: 0 });

    const sqlArgs = (db.queryMany as jest.Mock).mock.calls[0];
    expect(sqlArgs[1][0]).toEqual(["rejected"]);
  });
});

describe("setApprovalRejectionReason", () => {
  beforeEach(() => jest.clearAllMocks());

  it("updates both reason columns for the approval", async () => {
    (db.query as jest.Mock).mockResolvedValue({ rowCount: 1 });
    await setApprovalRejectionReason(42, 3, "Spam content");
    const [sql, args] = (db.query as jest.Mock).mock.calls[0];
    expect(sql).toContain("UPDATE pending_approvals");
    expect(sql).toContain("rejection_reason_id");
    expect(sql).toContain("rejection_reason_text");
    expect(args).toEqual([42, 3, "Spam content"]);
  });
});

describe("reverseRejection", () => {
  beforeEach(() => jest.clearAllMocks());

  it("refuses if approval is not rejected", async () => {
    (db.queryOne as jest.Mock).mockResolvedValueOnce({ id: 1, user_id: 9, status: "approved", created_at: new Date() });
    const res = await reverseRejection(1, 7);
    expect(res).toEqual({ ok: false, error: "not_rejected" });
  });

  it("refuses if the user already came back (not archived)", async () => {
    (db.queryOne as jest.Mock).mockResolvedValueOnce({ id: 1, user_id: 9, status: "rejected", created_at: new Date() });
    (userSvc.getUserById as jest.Mock).mockResolvedValue({ id: 9, telegram_id: 123, is_archived: false });
    const res = await reverseRejection(1, 7);
    expect(res).toEqual({ ok: false, error: "already_active" });
  });

  it("restores an archived rejected user", async () => {
    (db.queryOne as jest.Mock)
      .mockResolvedValueOnce({ id: 1, user_id: 9, status: "rejected", created_at: new Date() }) // load approval
      .mockResolvedValueOnce(null); // no newer application
    (userSvc.getUserById as jest.Mock).mockResolvedValue({ id: 9, telegram_id: 123, is_archived: true });
    (archiveSvc.unarchiveUser as jest.Mock).mockResolvedValue({ id: 9, alias: "bob", is_approved: true });
    (db.query as jest.Mock).mockResolvedValue({ rowCount: 1 });

    const res = await reverseRejection(1, 7);
    expect(res.ok).toBe(true);
    expect(archiveSvc.unarchiveUser).toHaveBeenCalledWith(9);
  });
});
