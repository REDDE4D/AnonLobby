// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import * as db from "../src/db";
import { addApprovalNote, getApprovalNotes } from "../src/bot/services/approvalNoteService";

jest.mock("../src/db");

describe("approvalNoteService", () => {
  beforeEach(() => jest.clearAllMocks());

  it("inserts a note and returns it", async () => {
    (db.queryOne as jest.Mock).mockResolvedValue({ id: 1, approval_id: 9, admin_id: 7, note: "looks right", created_at: new Date() });
    const note = await addApprovalNote(9, 7, "looks right");
    expect(note.id).toBe(1);
    const [sql, args] = (db.queryOne as jest.Mock).mock.calls[0];
    expect(sql).toContain("INSERT INTO approval_review_notes");
    expect(args).toEqual([9, 7, "looks right"]);
  });

  it("lists notes for an approval newest-first with admin alias", async () => {
    (db.queryMany as jest.Mock).mockResolvedValue([{ id: 2, note: "b", admin_alias: "mod1" }]);
    const notes = await getApprovalNotes(9);
    expect(notes).toHaveLength(1);
    const [sql, args] = (db.queryMany as jest.Mock).mock.calls[0];
    expect(sql).toContain("FROM approval_review_notes");
    expect(args).toEqual([9]);
  });
});
