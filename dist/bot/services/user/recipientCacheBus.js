"use strict";
/**
 * Recipient Cache Invalidation Bus
 *
 * The recipient cache in recipientFilter.ts is in-process only. With multiple
 * processes sharing a single Redis/database (main bot, N relay workers, API
 * server), a local invalidation does not reach the other processes. A blocked
 * user's messages could continue to be relayed for up to 60s (the cache TTL)
 * from other workers that still hold a stale entry.
 *
 * This module broadcasts invalidation events over Redis pub/sub so every
 * process applies them immediately. Each process initializes this bus on
 * startup, passing the local apply function, and every call to the public
 * `invalidateRecipientCache*` functions in recipientFilter.ts will both apply
 * locally and publish to the bus.
 *
 * A suppressBroadcast guard prevents infinite loops: when a message is
 * received from the bus, we apply it locally without re-publishing.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initializeRecipientCacheBus = initializeRecipientCacheBus;
exports.publishInvalidateRecipientCache = publishInvalidateRecipientCache;
exports.shutdownRecipientCacheBus = shutdownRecipientCacheBus;
const ioredis_1 = __importDefault(require("ioredis"));
const queueConfig_1 = require("../../../queue/queueConfig");
const logger_1 = require("../../../utils/logger");
const CHANNEL = "anonlobby:recipient-cache:invalidate";
let publisher = null;
let subscriber = null;
let localHandler = null;
let initialized = false;
/**
 * When true, publishInvalidateRecipientCache becomes a no-op. This prevents
 * the subscriber from re-publishing messages it just received.
 */
let suppressBroadcast = false;
/**
 * Initialize the pub/sub bus. Must be called once per process on startup.
 * Passing a handler lets the caller (recipientFilter.ts) decide how to apply
 * the invalidation locally.
 */
async function initializeRecipientCacheBus(handler) {
    if (initialized) {
        logger_1.logger.warn("[RecipientCacheBus] Already initialized");
        return;
    }
    localHandler = handler;
    try {
        publisher = new ioredis_1.default(queueConfig_1.redisConnection);
        publisher.on("error", (err) => logger_1.logger.error("[RecipientCacheBus] publisher error", { error: err.message }));
        subscriber = new ioredis_1.default(queueConfig_1.redisConnection);
        subscriber.on("error", (err) => logger_1.logger.error("[RecipientCacheBus] subscriber error", { error: err.message }));
        subscriber.on("message", (channel, raw) => {
            if (channel !== CHANNEL)
                return;
            try {
                const msg = JSON.parse(raw);
                suppressBroadcast = true;
                try {
                    localHandler?.(msg);
                }
                finally {
                    suppressBroadcast = false;
                }
            }
            catch (err) {
                logger_1.logger.warn("[RecipientCacheBus] failed to parse message", {
                    error: err instanceof Error ? err.message : err,
                });
            }
        });
        await subscriber.subscribe(CHANNEL);
        initialized = true;
        logger_1.logger.info("[RecipientCacheBus] Subscribed to invalidation channel");
    }
    catch (err) {
        logger_1.logger.error("[RecipientCacheBus] Failed to initialize", {
            error: err instanceof Error ? err.message : err,
        });
        publisher = null;
        subscriber = null;
        localHandler = null;
    }
}
/**
 * Publish an invalidation message to all subscribed processes.
 *
 * Safe to call even if the bus has not been initialized (becomes a no-op),
 * so existing call sites can invoke it without init checks. If called while
 * the subscriber is processing an incoming message (suppressBroadcast is set),
 * this is also a no-op to prevent rebroadcast loops.
 */
function publishInvalidateRecipientCache(msg) {
    if (suppressBroadcast)
        return;
    if (!publisher)
        return;
    const client = publisher;
    client
        .publish(CHANNEL, JSON.stringify(msg))
        .catch((err) => logger_1.logger.warn("[RecipientCacheBus] publish failed", {
        error: err instanceof Error ? err.message : err,
    }));
}
/**
 * Shutdown the bus and release Redis connections.
 */
async function shutdownRecipientCacheBus() {
    if (subscriber) {
        try {
            await subscriber.quit();
        }
        catch {
            /* ignore */
        }
        subscriber = null;
    }
    if (publisher) {
        try {
            await publisher.quit();
        }
        catch {
            /* ignore */
        }
        publisher = null;
    }
    localHandler = null;
    initialized = false;
}
