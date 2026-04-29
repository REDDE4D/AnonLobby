"use strict";
/**
 * Event Bus Module
 *
 * Redis pub/sub event bus for cross-process event broadcasting.
 * Enables real-time communication between bot processes, worker processes,
 * and the dashboard API server.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initializeEventBus = initializeEventBus;
exports.subscribeToBotChannel = subscribeToBotChannel;
exports.unsubscribeFromBotChannel = unsubscribeFromBotChannel;
exports.publishEvent = publishEvent;
exports.onEvent = onEvent;
exports.offEvent = offEvent;
exports.isEventBusInitialized = isEventBusInitialized;
exports.shutdownEventBus = shutdownEventBus;
const ioredis_1 = __importDefault(require("ioredis"));
const queueConfig_1 = require("../queue/queueConfig");
const logger_1 = require("../utils/logger");
const eventTypes_1 = require("./eventTypes");
// Separate Redis connections for pub/sub (Redis requirement)
let publisher = null;
let subscriber = null;
// Event handlers registry
const eventHandlers = new Map();
// Initialization state
let initialized = false;
/**
 * Initialize the event bus
 * Creates separate Redis connections for publishing and subscribing
 */
async function initializeEventBus() {
    if (initialized) {
        logger_1.logger.warn("[EventBus] Already initialized");
        return;
    }
    try {
        // Create publisher connection
        publisher = new ioredis_1.default(queueConfig_1.redisConnection);
        publisher.on("connect", () => {
            logger_1.logger.info("[EventBus] Publisher connected to Redis");
        });
        publisher.on("error", (error) => {
            logger_1.logger.error("[EventBus] Publisher error:", { error: error.message });
        });
        // Create subscriber connection
        subscriber = new ioredis_1.default(queueConfig_1.redisConnection);
        subscriber.on("connect", () => {
            logger_1.logger.info("[EventBus] Subscriber connected to Redis");
        });
        subscriber.on("error", (error) => {
            logger_1.logger.error("[EventBus] Subscriber error:", { error: error.message });
        });
        // Set up message handler
        subscriber.on("message", (channel, message) => {
            try {
                const event = JSON.parse(message);
                handleEvent(channel, event);
            }
            catch (error) {
                logger_1.logger.error("[EventBus] Failed to parse event message:", {
                    channel,
                    error: error instanceof Error ? error.message : error,
                });
            }
        });
        // Subscribe to global channel
        await subscriber.subscribe(eventTypes_1.REDIS_CHANNELS.GLOBAL);
        logger_1.logger.info("[EventBus] Subscribed to global channel");
        initialized = true;
        logger_1.logger.info("[EventBus] Event bus initialized successfully");
    }
    catch (error) {
        logger_1.logger.error("[EventBus] Failed to initialize event bus:", {
            error: error instanceof Error ? error.message : error,
        });
        throw error;
    }
}
/**
 * Subscribe to a bot-specific channel
 */
async function subscribeToBotChannel(botId) {
    if (!subscriber) {
        logger_1.logger.warn("[EventBus] Subscriber not initialized");
        return;
    }
    const channel = `${eventTypes_1.REDIS_CHANNELS.BOT_PREFIX}${botId}`;
    await subscriber.subscribe(channel);
    logger_1.logger.info(`[EventBus] Subscribed to bot channel: ${channel}`);
}
/**
 * Unsubscribe from a bot-specific channel
 */
async function unsubscribeFromBotChannel(botId) {
    if (!subscriber) {
        return;
    }
    const channel = `${eventTypes_1.REDIS_CHANNELS.BOT_PREFIX}${botId}`;
    await subscriber.unsubscribe(channel);
    logger_1.logger.info(`[EventBus] Unsubscribed from bot channel: ${channel}`);
}
/**
 * Publish an event to the event bus
 */
async function publishEvent(event) {
    if (!publisher) {
        logger_1.logger.warn("[EventBus] Publisher not initialized, event not sent:", {
            eventType: event.type,
        });
        return;
    }
    try {
        const message = JSON.stringify(event);
        // Always publish to global channel
        await publisher.publish(eventTypes_1.REDIS_CHANNELS.GLOBAL, message);
        // If bot-specific, also publish to bot channel
        if (event.botId) {
            const botChannel = `${eventTypes_1.REDIS_CHANNELS.BOT_PREFIX}${event.botId}`;
            await publisher.publish(botChannel, message);
        }
        logger_1.logger.debug("[EventBus] Event published:", {
            eventId: event.id,
            eventType: event.type,
            source: event.source,
        });
    }
    catch (error) {
        logger_1.logger.error("[EventBus] Failed to publish event:", {
            eventType: event.type,
            error: error instanceof Error ? error.message : error,
        });
    }
}
/**
 * Handle incoming event from Redis
 */
function handleEvent(channel, event) {
    // Call handlers for all events
    const allHandlers = eventHandlers.get("*");
    if (allHandlers) {
        for (const handler of allHandlers) {
            try {
                handler(event);
            }
            catch (error) {
                logger_1.logger.error("[EventBus] Handler error for all events:", {
                    error: error instanceof Error ? error.message : error,
                });
            }
        }
    }
    // Call handlers for specific event type
    const typeHandlers = eventHandlers.get(event.type);
    if (typeHandlers) {
        for (const handler of typeHandlers) {
            try {
                handler(event);
            }
            catch (error) {
                logger_1.logger.error("[EventBus] Handler error:", {
                    eventType: event.type,
                    error: error instanceof Error ? error.message : error,
                });
            }
        }
    }
    // Call handlers for channel
    const channelHandlers = eventHandlers.get(channel);
    if (channelHandlers) {
        for (const handler of channelHandlers) {
            try {
                handler(event);
            }
            catch (error) {
                logger_1.logger.error("[EventBus] Channel handler error:", {
                    channel,
                    error: error instanceof Error ? error.message : error,
                });
            }
        }
    }
}
/**
 * Register an event handler
 * @param eventTypeOrChannel - Event type, channel name, or "*" for all events
 * @param handler - Handler function
 */
function onEvent(eventTypeOrChannel, handler) {
    if (!eventHandlers.has(eventTypeOrChannel)) {
        eventHandlers.set(eventTypeOrChannel, new Set());
    }
    eventHandlers.get(eventTypeOrChannel).add(handler);
}
/**
 * Remove an event handler
 */
function offEvent(eventTypeOrChannel, handler) {
    const handlers = eventHandlers.get(eventTypeOrChannel);
    if (handlers) {
        handlers.delete(handler);
        if (handlers.size === 0) {
            eventHandlers.delete(eventTypeOrChannel);
        }
    }
}
/**
 * Check if event bus is initialized
 */
function isEventBusInitialized() {
    return initialized;
}
/**
 * Shutdown the event bus
 */
async function shutdownEventBus() {
    if (subscriber) {
        await subscriber.quit();
        subscriber = null;
    }
    if (publisher) {
        await publisher.quit();
        publisher = null;
    }
    eventHandlers.clear();
    initialized = false;
    logger_1.logger.info("[EventBus] Event bus shut down");
}
