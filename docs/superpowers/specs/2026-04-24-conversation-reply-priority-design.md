# Conversation/Reply Priority Design

**Date:** 2026-04-24
**Status:** Design approved, awaiting implementation plan

## Goal

Make ongoing reply chains feel snappier: when a user replies inside a conversation, the other recent participants in that chain receive the relayed message before unrelated lobby members.

This complements (does not replace) the existing role-based relay priority. Admins and mods still relay first; the conversation boost only reorders recipients *within* their role tier.

## Non-Goals

- Changing role-based priority semantics. Admin/mod tiers continue to be delivered first.
- Time-based decay. A chain participant counts based on their position in the most recent N messages of the chain, not based on wall-clock time.
- Sticky "in conversation" state across non-reply messages. Only messages with a `reply_to_message_id` trigger the boost.
- Backfill of historical messages.

## Background

### Current relay ordering

Recipients are produced by [`getRecipientsForRelay()`](../../src/bot/services/user/recipientFilter.ts#L42), which executes one SQL query ordered by:

```sql
ORDER BY
  r.relay_priority ASC,      -- admin=10, mod=20, user=100
  u.is_whitelisted DESC,
  u.last_active_at DESC
```

Results are cached in an LRU keyed by `senderUserId` (or `senderUserId * 100000 + topicId` for topic-scoped relays) with a 60-second TTL. The cache is invalidated explicitly when user state changes (see [`recipientFilter.ts`](../../src/bot/services/user/recipientFilter.ts) and [`recipientCacheBus.ts`](../../src/bot/services/user/recipientCacheBus.ts)).

The cache materially reduces DB load during high-volume periods and must be preserved.

### Reply tracking

The `messages` table already stores `reply_to_message_id` (added in migration 001) with an index. [`replyResolver.ts`](../../src/bot/middleware/relay/replyResolver.ts) resolves the reply chain at relay time and passes the parent's database ID to downstream code.

There is currently no notion of a "chain root" — the only way to walk a chain today is by following `reply_to_message_id` recursively, which is awkward for finding sibling branches (other replies to the same parent).

## Design

### Concept

Each message that participates in a reply chain carries a `chain_root_id` pointing at the first message of the chain. A "chain participant" is one of the up to 6 most recently active senders in that chain (deduped by `sender_user_id`, ordered by their latest message ID in the chain).

When the current incoming message is a reply, we:

1. Look up the chain root for the message it is replying to.
2. Look up the (cached) participant set for that chain.
3. Reorder the (cached) recipient list by stable-partitioning each role tier so that participants come before non-participants.

Role tiers themselves are not reordered — admins still relay first.

### Schema change

New migration `db/migrations/124_add_chain_root_id.sql`:

```sql
ALTER TABLE messages
  ADD COLUMN chain_root_id INTEGER REFERENCES messages(id) ON DELETE SET NULL;

CREATE INDEX idx_messages_chain_root_recent
  ON messages(chain_root_id, id DESC)
  WHERE chain_root_id IS NOT NULL;
```

No backfill. Replies to messages from before the migration will treat the parent as the chain root (because the parent has `chain_root_id IS NULL`, and the child stores `parent.id`). This is acceptable because the boost is a "live conversation" feature, not a historical analysis.

### Chain root population

In [`createMessage()`](../../src/bot/services/mediaService.ts#L29) (the single insert site for the `messages` table), when `replyToMessageId` is provided:

```ts
let chainRootId: number | null = null;
if (replyToMessageId) {
  const parent = await queryOne<{ id: number; chain_root_id: number | null }>(
    `SELECT id, chain_root_id FROM messages WHERE id = $1`,
    [replyToMessageId]
  );
  chainRootId = parent?.chain_root_id ?? parent?.id ?? null;
}
```

The new column is included in the existing `INSERT INTO messages` statement.

### New service: `chainParticipantsService.ts`

Located at `src/bot/services/chainParticipantsService.ts`. Two exports:

```ts
export async function getChainRootForMessage(messageId: number): Promise<number | null>;
export async function getChainParticipants(chainRootId: number, excludeUserId: number): Promise<Set<number>>;
```

**`getChainRootForMessage`** — returns `chain_root_id` from the parent message; falls back to `messageId` itself if the parent has none. Backed by a small LRU (max 1000 entries, 60s TTL) keyed by message ID.

**`getChainParticipants`** — returns up to 6 distinct user IDs who have sent the most recent messages in the chain, excluding the current sender:

```sql
SELECT sender_user_id
FROM (
  SELECT DISTINCT ON (sender_user_id) sender_user_id, id
  FROM messages
  WHERE chain_root_id = $1 OR id = $1
  ORDER BY sender_user_id, id DESC
) t
ORDER BY id DESC
LIMIT 6
```

Backed by an LRU (max 500 entries, 30s TTL) keyed by `chain_root_id`. The short TTL is the implicit invalidation strategy — chains evolve fast enough that explicit invalidation on every relay would be more expensive than just re-querying.

### New helper: `conversationBoost.ts`

Located at `src/bot/middleware/relay/conversationBoost.ts`. Pure, no I/O, fully unit-testable:

```ts
export function reorderForConversation(
  recipients: User[],
  boostedIds: Set<number>
): User[] {
  if (boostedIds.size === 0) return recipients;
  // Group recipients by role_id while preserving original order.
  // Within each group, partition: boosted first, non-boosted second, both stable.
  // Concatenate groups in original tier order.
}
```

The recipient `User` rows from `getRecipientsForRelay()` already include `role_id`. The function relies on the input being pre-sorted by `relay_priority ASC` (which it is), so adjacent recipients sharing the same `role_id` form a contiguous group. The reorder partitions *within each `role_id` group*. This is intentionally conservative: if two distinct roles happen to share the same `relay_priority`, they remain in their own groups rather than being merged, so boost can never pull a user from one role ahead of a user from another role.

### Integration points

Two call sites need to change:

1. [`singleMessageProcessor.ts`](../../src/bot/middleware/relay/singleMessageProcessor.ts#L459) — single-message relays.
2. [`mediaGroup/relay.ts`](../../src/bot/middleware/relay/mediaGroup/relay.ts#L58) — album relays.

Both follow the same pattern, executed only when the current message is a reply (`replyToMessageId` is truthy):

```ts
let recipients = await getRecipientsForRelay(user.id, lobbyTopicId ?? undefined);
if (replyToMessageId) {
  const chainRootId = await getChainRootForMessage(replyToMessageId);
  if (chainRootId) {
    const participants = await getChainParticipants(chainRootId, user.id);
    recipients = reorderForConversation(recipients, participants);
  }
}
```

Workers receive the pre-sorted recipient list via the existing relay job payload. No worker-side change needed.

### Cache strategy

- The 60-second `getRecipientsForRelay` cache is **untouched** — boost runs on the returned list, not as a SQL `ORDER BY` modifier. This was the deciding factor for choosing post-cache reorder over a SQL approach.
- The new participant cache (30s TTL, 500 entries) and chain-root cache (60s TTL, 1000 entries) live in `chainParticipantsService.ts` and are in-process only. Cross-process invalidation is unnecessary because the data is append-only: a chain only gains participants, never loses them, and a 30s staleness window is acceptable for "snappier conversations."

## Edge Cases

| Case | Behavior |
|---|---|
| Reply to a message with no `chain_root_id` (pre-migration parent) | Child stores `parent.id` as `chain_root_id`. Chain forms normally going forward. |
| Sender replies to their own message | `excludeUserId` filter returns an empty set; no reorder happens. |
| Reply to a deleted message | `getChainRootForMessage` returns `null`; reorder is skipped. |
| Topic-scoped relay | The recipient list is already filtered by topic; reorder operates on whatever recipients survived. Boost still applies. |
| All chain participants have blocked the sender | They are absent from `recipients`; reorder is a no-op. |
| Chain participants in admin tier | Boost works the same — admin participants are pulled to the front of the admin tier. Non-admin tiers are unaffected. |
| Bot restart | In-memory caches reset; first reply in any chain after restart pays one DB query each for chain root and participant lookup. No correctness impact. |

## Testing

**Unit tests (`reorderForConversation`):**

- Empty `boostedIds` → input returned unchanged.
- All recipients boosted → input returned unchanged (stable).
- Mixed tiers, one boosted user per tier → each tier's boosted user moves to front of its tier; tier order preserved.
- Boosted ID not present in recipients → no-op.
- Multiple boosted in same tier → relative order among boosted preserved (stable partition).

**Integration tests (`chainParticipantsService`):**

- Seed a 5-message chain with 3 distinct senders → `getChainParticipants` returns 3 IDs ordered by recency, excluding the current sender.
- Seed a chain with > 6 distinct senders → capped at 6 most recent.
- Reply to a message with `chain_root_id IS NULL` → `getChainRootForMessage` returns the parent ID itself.

**Manual verification:**

- Two users having a back-and-forth in a busy lobby — confirm via logs (or timing instrumentation) that each reply reaches the other user before unrelated members.

## Files Touched

**New:**

- `db/migrations/124_add_chain_root_id.sql`
- `src/bot/services/chainParticipantsService.ts`
- `src/bot/middleware/relay/conversationBoost.ts`
- Test files mirroring the above

**Modified:**

- `src/bot/services/mediaService.ts` — populate `chain_root_id` in `createMessage`
- `src/bot/middleware/relay/singleMessageProcessor.ts` — invoke reorder for reply messages
- `src/bot/middleware/relay/mediaGroup/relay.ts` — invoke reorder for reply albums
- `package.json` — version bump (per repo convention)

## Open Questions

None — all design decisions confirmed during brainstorming.
