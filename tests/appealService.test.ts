// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// All tests below are DB-bound; skipped because the local sandbox has no Postgres.
// TODO: re-enable in CI when DB-backed test infra lands. Pattern matches tests/hubGroupService.test.ts.

import * as appealService from "../src/bot/services/appealService";
import { query, queryOne } from "../src/db";

describe.skip("appealService", () => {
  let permBannedUserId: number;
  let tempBannedUserId: number;
  let unbannedUserId: number;

  beforeAll(async () => {
    const u1 = await queryOne<{ id: number }>(
      "INSERT INTO users (telegram_id, first_name, alias, role, is_banned, ban_reason) VALUES (888001, 'Perm', 'perm1', 'user', true, 'rule break') RETURNING id"
    );
    permBannedUserId = u1!.id;

    const u2 = await queryOne<{ id: number }>(
      "INSERT INTO users (telegram_id, first_name, alias, role, is_banned, banned_until, ban_reason) VALUES (888002, 'Temp', 'temp1', 'user', true, NOW() + INTERVAL '7 days', 'spam') RETURNING id"
    );
    tempBannedUserId = u2!.id;

    const u3 = await queryOne<{ id: number }>(
      "INSERT INTO users (telegram_id, first_name, alias, role) VALUES (888003, 'Free', 'free1', 'user') RETURNING id"
    );
    unbannedUserId = u3!.id;
  });

  afterAll(async () => {
    await query(
      "DELETE FROM ban_appeals WHERE user_id IN ($1, $2, $3)",
      [permBannedUserId, tempBannedUserId, unbannedUserId]
    );
    await query("DELETE FROM users WHERE id IN ($1, $2, $3)", [
      permBannedUserId,
      tempBannedUserId,
      unbannedUserId,
    ]);
  });

  beforeEach(async () => {
    await query(
      "DELETE FROM ban_appeals WHERE user_id IN ($1, $2, $3)",
      [permBannedUserId, tempBannedUserId, unbannedUserId]
    );
  });

  describe("getEligibility", () => {
    it("rejects when user is not permanently banned", async () => {
      expect(await appealService.getEligibility(unbannedUserId)).toMatchObject({
        allowed: false,
        reason: "not_perm_banned",
      });
      expect(await appealService.getEligibility(tempBannedUserId)).toMatchObject({
        allowed: false,
        reason: "not_perm_banned",
      });
    });

    it("allows perm-banned user with no prior appeal", async () => {
      expect(await appealService.getEligibility(permBannedUserId)).toMatchObject({
        allowed: true,
      });
    });

    it("rejects when a pending appeal already exists", async () => {
      await appealService.createAppeal(permBannedUserId, "first try");
      expect(await appealService.getEligibility(permBannedUserId)).toMatchObject({
        allowed: false,
        reason: "already_pending",
      });
    });

    it("rejects within cooldown after rejection", async () => {
      const a = await appealService.createAppeal(permBannedUserId, "first try");
      await appealService.reject(a.id, 999, "no");
      const eligibility = await appealService.getEligibility(permBannedUserId, 24);
      expect(eligibility).toMatchObject({ allowed: false, reason: "cooldown" });
      expect((eligibility as any).cooldownRemainingHours).toBeGreaterThan(0);
    });

    it("allows after cooldown expires", async () => {
      const a = await appealService.createAppeal(permBannedUserId, "first try");
      await appealService.reject(a.id, 999, "no");
      await query(
        "UPDATE ban_appeals SET decided_at = NOW() - INTERVAL '48 hours' WHERE id = $1",
        [a.id]
      );
      expect(
        await appealService.getEligibility(permBannedUserId, 24)
      ).toMatchObject({ allowed: true });
    });
  });

  describe("approve", () => {
    it("marks appeal approved and unbans the user", async () => {
      const a = await appealService.createAppeal(permBannedUserId, "please");
      await appealService.approve(a.id, 999);
      const row = await queryOne<{ status: string; is_banned: boolean }>(
        "SELECT a.status, u.is_banned FROM ban_appeals a JOIN users u ON u.id = a.user_id WHERE a.id = $1",
        [a.id]
      );
      expect(row?.status).toBe("approved");
      expect(row?.is_banned).toBe(false);
    });
  });

  describe("reject", () => {
    it("marks rejected with reason and decided metadata", async () => {
      const a = await appealService.createAppeal(permBannedUserId, "please");
      await appealService.reject(a.id, 999, "insufficient justification");
      const row = await queryOne<any>(
        "SELECT * FROM ban_appeals WHERE id = $1",
        [a.id]
      );
      expect(row.status).toBe("rejected");
      expect(row.decision_reason).toBe("insufficient justification");
      expect(row.decided_by).toBe(999);
      expect(row.decided_at).toBeInstanceOf(Date);
    });
  });

  describe("listPending and listDecided", () => {
    it("returns pending and decided in expected order", async () => {
      const a1 = await appealService.createAppeal(permBannedUserId, "first");
      await appealService.reject(a1.id, 999, "no");
      await query(
        "UPDATE ban_appeals SET decided_at = NOW() - INTERVAL '48 hours' WHERE id = $1",
        [a1.id]
      );
      const a2 = await appealService.createAppeal(permBannedUserId, "second");

      const pending = await appealService.listPending();
      expect(pending.find((p) => p.id === a2.id)).toBeDefined();

      const decided = await appealService.listDecided({ limit: 10 });
      expect(decided.find((d) => d.id === a1.id)).toBeDefined();
    });
  });
});
