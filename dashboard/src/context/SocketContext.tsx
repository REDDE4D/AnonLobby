/**
 * Socket Context Provider
 *
 * Provides WebSocket connection management and real-time event handling
 * for the dashboard. Automatically connects when authenticated and
 * subscribes to the current bot's events.
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./AuthContext";
import { useBot } from "./BotContext";
import {
  connectSocket,
  disconnectSocket,
  isSocketConnected,
  onDashboardEvent,
  subscribeToBotEvents,
  unsubscribeFromBotEvents,
  type DashboardEvent,
  type EventType,
} from "../utils/socket";
import axios from "axios";
import { storeNotification } from "../api/notificationClient";

interface Notification {
  id: string;
  type: EventType;
  title: string;
  message: string;
  timestamp: number;
  source: "telegram" | "dashboard" | "system";
}

interface SocketContextValue {
  isConnected: boolean;
  notifications: Notification[];
  clearNotification: (id: string) => void;
  clearAllNotifications: () => void;
}

const SocketContext = createContext<SocketContextValue | null>(null);

// Event type to notification title mapping
const EVENT_TITLES: Record<EventType, string> = {
  "approval:created": "New Approval Request",
  "approval:approved": "User Approved",
  "approval:rejected": "User Rejected",
  "approval:blocked": "User Blocked",
  "approval:failed": "Approval Failed",
  "flag:created": "New Flag Report",
  "flag:resolved": "Flag Resolved",
  "flag:dismissed": "Flag Dismissed",
  "user:banned": "User Banned",
  "user:warned": "User Warned",
  "user:muted": "User Muted",
  "user:kicked": "User Kicked",
  "user:unbanned": "User Unbanned",
  "settings:changed": "Settings Changed",
  "user:created": "New User",
  "user:updated": "User Updated",
  "user:deleted": "User Deleted",
};

// Events that should trigger query invalidation
const QUERY_INVALIDATION_MAP: Record<EventType, string[]> = {
  "approval:created": ["approvals"],
  "approval:approved": ["approvals", "users", "stats"],
  "approval:rejected": ["approvals"],
  "approval:blocked": ["approvals", "users"],
  "approval:failed": ["approvals", "stats"],
  "flag:created": ["flags"],
  "flag:resolved": ["flags"],
  "flag:dismissed": ["flags"],
  "user:banned": ["users", "moderation-actions"],
  "user:warned": ["users", "moderation-actions"],
  "user:muted": ["users", "moderation-actions"],
  "user:kicked": ["users", "moderation-actions"],
  "user:unbanned": ["users"],
  "settings:changed": ["settings"],
  "user:created": ["users", "stats"],
  "user:updated": ["users"],
  "user:deleted": ["users", "stats"],
};

// Maximum number of notifications to keep
const MAX_NOTIFICATIONS = 10;

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuth();
  const { currentBot } = useBot();
  const queryClient = useQueryClient();
  const [isConnected, setIsConnected] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const previousBotIdRef = useRef<string | null>(null);

  // Generate notification message from event
  const createNotificationMessage = useCallback((event: DashboardEvent): string => {
    const data = event.data as Record<string, unknown>;

    switch (event.type) {
      case "approval:approved":
      case "approval:rejected":
      case "approval:blocked":
        return `${data.userAlias || "User"} by ${data.moderatorAlias || "moderator"}`;

      case "approval:created":
        return `${data.userAlias || "User"} submitted for approval`;

      case "flag:created":
        return `${data.flaggedAlias || "User"} flagged by ${data.reporterAlias || "someone"}`;

      case "flag:resolved":
      case "flag:dismissed":
        return `Flag #${data.flagId} by ${data.moderatorAlias || "moderator"}`;

      case "user:banned":
      case "user:warned":
      case "user:muted":
      case "user:kicked":
      case "user:unbanned":
        return `${data.userAlias || "User"} by ${data.moderatorAlias || "moderator"}`;

      case "settings:changed":
        return `${data.setting} changed by ${data.changedBy || "admin"}`;

      case "user:created":
      case "user:updated":
      case "user:deleted":
        return data.userAlias as string || "User";

      default:
        return "Event occurred";
    }
  }, []);

  // Handle incoming events
  const handleEvent = useCallback(
    (event: DashboardEvent) => {
      console.log("[Socket] Received event:", event.type, event);

      const title = EVENT_TITLES[event.type] || event.type;
      const message = createNotificationMessage(event);

      // Create in-memory notification for toast display
      const notification: Notification = {
        id: event.id,
        type: event.type,
        title,
        message,
        timestamp: event.timestamp,
        source: event.source,
      };

      // Add to toast notifications (keeping only the most recent)
      setNotifications((prev) => {
        const updated = [notification, ...prev];
        return updated.slice(0, MAX_NOTIFICATIONS);
      });

      // Persist to backend for offline access
      storeNotification({
        botId: currentBot?.id,
        eventType: event.type,
        title,
        message,
        source: event.source,
        eventData: event.data,
      }).then(() => {
        // Invalidate notification queries so bell updates
        queryClient.invalidateQueries({ queryKey: ["notification-unread-count"] });
        queryClient.invalidateQueries({ queryKey: ["notifications-recent"] });
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
      }).catch((err) => {
        const status = err?.response?.status;
        const errorCode = err?.response?.data?.code;
        console.error("[Socket] Failed to persist notification:", {
          status,
          errorCode,
          message: err?.message,
          hasCsrfCookie: document.cookie.includes('csrf_token'),
        });
      });

      // Invalidate relevant data queries
      const queriesToInvalidate = QUERY_INVALIDATION_MAP[event.type] || [];
      for (const queryKey of queriesToInvalidate) {
        queryClient.invalidateQueries({ queryKey: [queryKey] });
      }
    },
    [queryClient, createNotificationMessage, currentBot?.id]
  );

  // Connect/disconnect based on authentication and current bot
  useEffect(() => {
    if (isAuthenticated && currentBot?.apiUrl) {
      // Ensure CSRF token is available before socket events try to POST notifications
      axios.get('/api/csrf-token', { withCredentials: true }).catch(() => {
        // Non-critical - CSRF will be fetched on demand by the retry interceptor
      });

      // Connect to the bot's WebSocket endpoint directly
      const socket = connectSocket(currentBot.apiUrl);
      if (socket) {
        setIsConnected(isSocketConnected());

        // Set up connection state listeners
        socket.on("connect", () => setIsConnected(true));
        socket.on("disconnect", () => setIsConnected(false));
        socket.on("connect_error", (err) => {
          console.error("[Socket] Connection error:", err.message);
          setIsConnected(false);
        });

        // Set up event listener
        const cleanup = onDashboardEvent(handleEvent);

        return () => {
          cleanup();
          disconnectSocket();
          setIsConnected(false);
        };
      }
    } else {
      disconnectSocket();
      setIsConnected(false);
      setNotifications([]);
    }
  }, [isAuthenticated, currentBot?.apiUrl, handleEvent]);

  // Subscribe to bot events when bot changes
  useEffect(() => {
    if (!isConnected) return;

    const newBotId = currentBot?.id || null;

    // Unsubscribe from previous bot
    if (previousBotIdRef.current && previousBotIdRef.current !== newBotId) {
      unsubscribeFromBotEvents(previousBotIdRef.current);
    }

    // Subscribe to new bot
    if (newBotId) {
      subscribeToBotEvents(newBotId);
    }

    previousBotIdRef.current = newBotId;
  }, [isConnected, currentBot]);

  const clearNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearAllNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  const value: SocketContextValue = {
    isConnected,
    notifications,
    clearNotification,
    clearAllNotifications,
  };

  return (
    <SocketContext.Provider value={value}>{children}</SocketContext.Provider>
  );
}

export function useSocket() {
  const context = useContext(SocketContext);
  if (!context) {
    throw new Error("useSocket must be used within a SocketProvider");
  }
  return context;
}
