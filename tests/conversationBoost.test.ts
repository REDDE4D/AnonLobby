// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for reorderForConversation
 *
 * The function pulls "boosted" recipient IDs to the front of their own
 * role_id group while keeping the input's tier order intact.
 */

import { reorderForConversation } from '../src/bot/middleware/relay/conversationBoost';
import { User } from '../src/types/database';

function u(id: number, role_id: number): User {
  // Cast — only id and role_id matter for reorder logic.
  return { id, role_id } as unknown as User;
}

describe('reorderForConversation', () => {
  it('returns input unchanged when boostedIds is empty', () => {
    const input = [u(1, 1), u(2, 1), u(3, 2)];
    const result = reorderForConversation(input, new Set());
    expect(result).toBe(input);
  });

  it('returns input unchanged when no boosted ids match recipients', () => {
    const input = [u(1, 1), u(2, 2)];
    const result = reorderForConversation(input, new Set([99, 100]));
    expect(result.map((r: User) => r.id)).toEqual([1, 2]);
  });

  it('pulls a single boosted user to the front of its role tier', () => {
    // Tier role_id=1: [u1, u2, u3]; tier role_id=2: [u4, u5]
    const input = [u(1, 1), u(2, 1), u(3, 1), u(4, 2), u(5, 2)];
    const result = reorderForConversation(input, new Set([3]));
    expect(result.map((r: User) => r.id)).toEqual([3, 1, 2, 4, 5]);
  });

  it('preserves stable order among boosted within a tier', () => {
    const input = [u(1, 1), u(2, 1), u(3, 1), u(4, 1)];
    // Boost ids 2 and 4 — they should appear in input order at the front.
    const result = reorderForConversation(input, new Set([2, 4]));
    expect(result.map((r: User) => r.id)).toEqual([2, 4, 1, 3]);
  });

  it('preserves stable order among non-boosted within a tier', () => {
    const input = [u(1, 1), u(2, 1), u(3, 1), u(4, 1), u(5, 1)];
    const result = reorderForConversation(input, new Set([3]));
    expect(result.map((r: User) => r.id)).toEqual([3, 1, 2, 4, 5]);
  });

  it('reorders within multiple tiers independently and preserves tier order', () => {
    // Tier 1: [u1, u2]; Tier 2: [u3, u4]; Tier 3: [u5, u6]
    const input = [u(1, 1), u(2, 1), u(3, 2), u(4, 2), u(5, 3), u(6, 3)];
    const result = reorderForConversation(input, new Set([2, 4, 6]));
    expect(result.map((r: User) => r.id)).toEqual([2, 1, 4, 3, 6, 5]);
  });

  it('does not merge tiers even if they happen to be contiguous', () => {
    // Two distinct tiers — boosting an id from tier 2 must not pull it
    // ahead of any tier 1 recipient.
    const input = [u(1, 1), u(2, 2), u(3, 2)];
    const result = reorderForConversation(input, new Set([3]));
    expect(result.map((r: User) => r.id)).toEqual([1, 3, 2]);
  });

  it('returns input unchanged when every recipient in a tier is boosted', () => {
    const input = [u(1, 1), u(2, 1), u(3, 2)];
    const result = reorderForConversation(input, new Set([1, 2, 3]));
    expect(result.map((r: User) => r.id)).toEqual([1, 2, 3]);
  });
});
