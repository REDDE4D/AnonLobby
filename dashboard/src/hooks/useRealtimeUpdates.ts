/**
 * useRealtimeUpdates Hook
 *
 * Fine-grained event subscription hook for components that need to
 * react to specific real-time events.
 */

import { useEffect, useRef } from "react";
import {
  onEventType,
  type DashboardEvent,
  type EventType,
} from "../utils/socket";
import { useSocket } from "../context/SocketContext";

type EventHandler = (event: DashboardEvent) => void;

/**
 * Subscribe to specific event types and handle them
 *
 * @param eventTypes - Event type(s) to listen for
 * @param handler - Callback function to handle events
 * @param enabled - Whether the subscription is active (default: true)
 */
export function useRealtimeUpdates(
  eventTypes: EventType | EventType[],
  handler: EventHandler,
  enabled: boolean = true
): void {
  const { isConnected } = useSocket();
  const handlerRef = useRef<EventHandler>(handler);

  // Keep handler reference up to date
  useEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useEffect(() => {
    if (!isConnected || !enabled) {
      return;
    }

    // Subscribe to events
    const cleanup = onEventType(eventTypes, (event) => {
      handlerRef.current(event);
    });

    return cleanup;
  }, [eventTypes, isConnected, enabled]);
}

/**
 * Subscribe to approval-related events
 */
export function useApprovalUpdates(
  handler: EventHandler,
  enabled: boolean = true
): void {
  useRealtimeUpdates(
    ["approval:created", "approval:approved", "approval:rejected", "approval:blocked"],
    handler,
    enabled
  );
}

/**
 * Subscribe to flag-related events
 */
export function useFlagUpdates(
  handler: EventHandler,
  enabled: boolean = true
): void {
  useRealtimeUpdates(
    ["flag:created", "flag:resolved", "flag:dismissed"],
    handler,
    enabled
  );
}

/**
 * Subscribe to user moderation events
 */
export function useModerationUpdates(
  handler: EventHandler,
  enabled: boolean = true
): void {
  useRealtimeUpdates(
    ["user:banned", "user:warned", "user:muted", "user:kicked", "user:unbanned"],
    handler,
    enabled
  );
}

/**
 * Subscribe to settings change events
 */
export function useSettingsUpdates(
  handler: EventHandler,
  enabled: boolean = true
): void {
  useRealtimeUpdates("settings:changed", handler, enabled);
}

/**
 * Subscribe to user lifecycle events
 */
export function useUserUpdates(
  handler: EventHandler,
  enabled: boolean = true
): void {
  useRealtimeUpdates(
    ["user:created", "user:updated", "user:deleted"],
    handler,
    enabled
  );
}

/**
 * Hook to get connection status
 */
export function useConnectionStatus(): boolean {
  const { isConnected } = useSocket();
  return isConnected;
}
