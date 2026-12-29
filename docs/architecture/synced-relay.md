# Synced-Relay Federation

**Disabled by default.** A federation operator must explicitly enable it via Dashboard → Federation → Synced Relay. Until enabled, the bot runs exactly as it did before this feature was added.

Optional opt-in federation mode that mirrors conversations across all peer bots in a federation.

## When to enable

- All peer bots are operated by the same operator.
- Lobby identity is meant to be unified across peers (users on BotA and BotB feel like one community, even though their bot assignments are different).
- Operators want real-time cross-bot relay of text, media, reactions, and replies.

## When NOT to enable

- Independent operators / federations of trust — synced relay assumes mutual trust via shared HMAC.
- Federations that intentionally partition lobbies (e.g. region-specific moderation).
- Operators unwilling to complete the @BotFather mutual opt-in step required by Bot API 10.0.

## Operator setup

1. **Dashboard** → Federation → Synced Relay → toggle **Enabled**.
2. Dashboard issues a `peerSecret` automatically; the value is shown once — copy it for backup.
3. **Telegram**: each bot owner must add every peer bot to the bot's "allowed bot senders" list via @BotFather (Bot API 10.0 mutual opt-in requirement). Both sides must opt in.
4. **Verify**: send a test message on BotA — it should appear on every peer bot within ~1 second.

> Re-run steps 3–4 any time a new bot joins the federation.

## Observability

- **Bull-Board**: monitor the `federation-fanout` queue depth, per-peer retry counts, and TTL-drop rate. Unexpected growth signals a peer outage.
- **Logs**: grep `[metric] federation.` for counter increments (fanout enqueued, delivered, retried, dropped, degraded).
- **Audit group**: peer degradation events (403 / repeated timeouts) appear automatically in the configured admin group chat.

## Kill switch

Dashboard → Federation → Synced Relay → toggle **off**. The running bots will:

1. Stop enqueuing new fanout jobs immediately (gate in `singleMessageProcessor`).
2. Drain any in-flight jobs from the `federation-fanout` queue within seconds.
3. Revert to partitioned-only mode with no further cross-bot relay.

No restart is required. The toggle propagates on the next federation-settings cache refresh (≤ 60 s).

## Known limits (v1)

- **Mutes, approvals, and flag thresholds** remain per-bot; they do not federate.
- **Live Photos and paid media** (Bot API 10.0 new types) are not relayed; the message falls back to local-only delivery and an audit warning is logged.
- **Media groups (albums)** may split into individual messages on receiving peers due to Telegram's async album delivery — each message arrives as a separate bot-to-bot send.
- **Reactions and replies** only work while the originating message's mapping exists in `relayed_messages`. After `MESSAGE_MAPPING_RETENTION_DAYS` (default 30), federated reactions and cross-bot replies fall back to local-only.
- **Retention** applies uniformly: all bots use the same `MESSAGE_MAPPING_RETENTION_DAYS` setting; configure consistently across the federation.

## Failure modes

| Scenario | Behaviour |
|---|---|
| Peer bot is down | Jobs retry with exponential backoff (2 s → 8 s → 32 s). After the `syncedRelayRetryTtlMs` window (default 5 min), jobs drop silently. No user-visible error. |
| Peer revokes opt-in (403) | Peer is marked degraded; subsequent jobs for that peer are dropped immediately and an audit event is emitted. State clears on the next federation refresh. |
| HMAC secret rotation | Both current and previous `peerSecret` are accepted for a 5-minute grace window, allowing zero-downtime rotation. |
| Sentinel parse failure | Message is dropped (not forwarded to relay). Counted as `federation.sentinel_invalid` in metrics. |

## Architecture summary

```
BotA (origin)
  └─ singleMessageProcessor
       ├─ local relay (all BotA members)
       └─ enqueue federation-fanout jobs (one per peer)
            │
            ▼
     BullMQ: federation-fanout queue
            │
            ▼
     federationFanoutWorker
       └─ peerSender.send() → bot-to-bot message to BotB
                                     │
                                     ▼
                              BotB federationGate middleware
                                ├─ verify HMAC sentinel
                                ├─ mark ctx.state.federated
                                └─ local relay (all BotB members)
                                     skipping: spam / throttle / dedup / crosspost / re-fanout
```

DB additions:
- `relayed_messages.origin_bot_id` / `origin_message_id` — tracks cross-bot message lineage.
- `federation_inbox_dedup (origin_bot_id, origin_message_id)` — idempotency table preventing duplicate deliveries.
- `messages.federated_reactions JSONB` — stores reaction state from peers for convergence.
