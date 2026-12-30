// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Event Bus Module
 *
 * Redis pub/sub event bus for cross-process event broadcasting.
 * Enables real-time communication between bot processes, worker processes,
 * and the dashboard API server.
 */

import Redis from "ioredis";
import { redisConnection } from "../queue/queueConfig";
import { logger } from "../utils/logger";
import {
  DashboardEvent,
  REDIS_CHANNELS,
  EventType,
} from "./eventTypes";

type EventHandler = (event: DashboardEvent) => void;

// Separate Redis connections for pub/sub (Redis requirement)
let publisher: Redis | null = null;
let subscriber: Redis | null = null;

// Event handlers registry
const eventHandlers: Map<string, Set<EventHandler>> = new Map();

// Initialization state
let initialized = false;

/**
 * Initialize the event bus
 * Creates separate Redis connections for publishing and subscribing
 */
export async function initializeEventBus(): Promise<void> {
  if (initialized) {
    logger.warn("[EventBus] Already initialized");
    return;
  }

  try {
    // Create publisher connection
    publisher = new Redis(redisConnection);

    publisher.on("connect", () => {
      logger.info("[EventBus] Publisher connected to Redis");
    });

    publisher.on("error", (error) => {
      logger.error("[EventBus] Publisher error:", { error: error.message });
    });

    // Create subscriber connection
    subscriber = new Redis(redisConnection);

    subscriber.on("connect", () => {
      logger.info("[EventBus] Subscriber connected to Redis");
    });

    subscriber.on("error", (error) => {
      logger.error("[EventBus] Subscriber error:", { error: error.message });
    });

    // Set up message handler
    subscriber.on("message", (channel: string, message: string) => {
      try {
        const event = JSON.parse(message) as DashboardEvent;
        handleEvent(channel, event);
      } catch (error) {
        logger.error("[EventBus] Failed to parse event message:", {
          channel,
          error: error instanceof Error ? error.message : error,
        });
      }
    });

    // Subscribe to global channel
    await subscriber.subscribe(REDIS_CHANNELS.GLOBAL);
    logger.info("[EventBus] Subscribed to global channel");

    initialized = true;
    logger.info("[EventBus] Event bus initialized successfully");
  } catch (error) {
    logger.error("[EventBus] Failed to initialize event bus:", {
      error: error instanceof Error ? error.message : error,
    });
    throw error;
  }
}

/**
 * Subscribe to a bot-specific channel
 */
export async function subscribeToBotChannel(botId: string): Promise<void> {
  if (!subscriber) {
    logger.warn("[EventBus] Subscriber not initialized");
    return;
  }

  const channel = `${REDIS_CHANNELS.BOT_PREFIX}${botId}`;
  await subscriber.subscribe(channel);
  logger.info(`[EventBus] Subscribed to bot channel: ${channel}`);
}

/**
 * Unsubscribe from a bot-specific channel
 */
export async function unsubscribeFromBotChannel(botId: string): Promise<void> {
  if (!subscriber) {
    return;
  }

  const channel = `${REDIS_CHANNELS.BOT_PREFIX}${botId}`;
  await subscriber.unsubscribe(channel);
  logger.info(`[EventBus] Unsubscribed from bot channel: ${channel}`);
}

/**
 * Publish an event to the event bus
 */
export async function publishEvent(event: DashboardEvent): Promise<void> {
  if (!publisher) {
    logger.warn("[EventBus] Publisher not initialized, event not sent:", {
      eventType: event.type,
    });
    return;
  }

  try {
    const message = JSON.stringify(event);

    // Always publish to global channel
    await publisher.publish(REDIS_CHANNELS.GLOBAL, message);

    // If bot-specific, also publish to bot channel
    if (event.botId) {
      const botChannel = `${REDIS_CHANNELS.BOT_PREFIX}${event.botId}`;
      await publisher.publish(botChannel, message);
    }

    logger.debug("[EventBus] Event published:", {
      eventId: event.id,
      eventType: event.type,
      source: event.source,
    });
  } catch (error) {
    logger.error("[EventBus] Failed to publish event:", {
      eventType: event.type,
      error: error instanceof Error ? error.message : error,
    });
  }
}

/**
 * Handle incoming event from Redis
 */
function handleEvent(channel: string, event: DashboardEvent): void {
  // Call handlers for all events
  const allHandlers = eventHandlers.get("*");
  if (allHandlers) {
    for (const handler of allHandlers) {
      try {
        handler(event);
      } catch (error) {
        logger.error("[EventBus] Handler error for all events:", {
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
      } catch (error) {
        logger.error("[EventBus] Handler error:", {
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
      } catch (error) {
        logger.error("[EventBus] Channel handler error:", {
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
export function onEvent(
  eventTypeOrChannel: EventType | string,
  handler: EventHandler
): void {
  if (!eventHandlers.has(eventTypeOrChannel)) {
    eventHandlers.set(eventTypeOrChannel, new Set());
  }
  eventHandlers.get(eventTypeOrChannel)!.add(handler);
}

/**
 * Remove an event handler
 */
export function offEvent(
  eventTypeOrChannel: EventType | string,
  handler: EventHandler
): void {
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
export function isEventBusInitialized(): boolean {
  return initialized;
}

/**
 * Shutdown the event bus
 */
export async function shutdownEventBus(): Promise<void> {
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
  logger.info("[EventBus] Event bus shut down");
}
