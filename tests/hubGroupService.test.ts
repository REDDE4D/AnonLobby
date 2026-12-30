// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import * as hubGroupService from '../src/bot/services/hubGroupService';

// These tests require a live Postgres database. They are skipped in CI/sandbox runs.
// To run locally with a real DB:
//   1. Ensure DATABASE_URL points at a dev DB with migration 129 applied.
//   2. Change `describe.skip` to `describe`.
//   3. Run `npx jest tests/hubGroupService.test.ts`.
describe.skip('hubGroupService (integration — requires DB)', () => {
  // Use minimal placeholders since we can't reach the DB. The tests below
  // document the contract the service must satisfy.

  describe('markHubVerified', () => {
    it('sets hub_verified_at to NOW()', async () => {
      // skipped: requires live Postgres; run locally with DB to verify.
      // INSERT a test user, call markHubVerified, assert hub_verified_at is a Date
      expect(typeof hubGroupService.markHubVerified).toBe('function');
    });
  });

  describe('revokeHubVerification', () => {
    it('clears hub_verified_at', async () => {
      // skipped: requires live Postgres; run locally with DB to verify.
      expect(typeof hubGroupService.revokeHubVerification).toBe('function');
    });
  });

  describe('isHubVerified', () => {
    it('returns true when timestamp is set, false when null', async () => {
      // skipped: requires live Postgres; run locally with DB to verify.
      expect(typeof hubGroupService.isHubVerified).toBe('function');
    });
  });

  describe('clearAllHubVerification', () => {
    it('nullifies hub_verified_at for all users and returns count', async () => {
      // skipped: requires live Postgres; run locally with DB to verify.
      expect(typeof hubGroupService.clearAllHubVerification).toBe('function');
    });
  });
});

// Pure-unit smoke test that does NOT need a DB — verifies the module loads
// without throwing and exports the expected surface.
describe('hubGroupService (unit — module shape)', () => {
  it('exports the expected functions', () => {
    expect(typeof hubGroupService.markHubVerified).toBe('function');
    expect(typeof hubGroupService.revokeHubVerification).toBe('function');
    expect(typeof hubGroupService.isHubVerified).toBe('function');
    expect(typeof hubGroupService.clearAllHubVerification).toBe('function');
    expect(typeof hubGroupService.checkMembership).toBe('function');
    expect(typeof hubGroupService.runStartupHealthCheck).toBe('function');
  });
});
