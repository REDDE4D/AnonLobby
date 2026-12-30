// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
import { getNotificationLink } from "../utils/notificationLinks";

interface Notification {
 id: string;
 type: EventType;
 title: string;
 message: string;
 timestamp: number;
 source: "telegram" | "dashboard" | "system";
 link: string | null;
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
 "approval:created": ["approvals", "stats-overview"],
 "approval:approved": ["approvals", "users", "stats", "stats-overview"],
 "approval:rejected": ["approvals", "stats-overview"],
 "approval:blocked": ["approvals", "users", "stats-overview"],
 "approval:failed": ["approvals", "stats", "stats-overview"],
 "flag:created": ["flags", "stats-overview"],
 "flag:resolved": ["flags", "stats-overview"],
 "flag:dismissed": ["flags", "stats-overview"],
 "user:banned": ["users", "moderation-actions", "stats-overview"],
 "user:warned": ["users", "moderation-actions"],
 "user:muted": ["users", "moderation-actions"],
 "user:kicked": ["users", "moderation-actions"],
 "user:unbanned": ["users", "stats-overview"],
 "settings:changed": ["settings"],
 "user:created": ["users", "stats", "stats-overview"],
 "user:updated": ["users"],
 "user:deleted": ["users", "stats", "stats-overview"],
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
 const user = (data.userAlias || "User") as string;
 const mod = (data.moderatorAlias || "moderator") as string;
 const reason = data.reason as string | undefined;

 const withReason = (base: string) => reason ? `${base} — ${reason}` : base;

 switch (event.type) {
 case "approval:created":
 return `${user} submitted for approval`;

 case "approval:approved":
 return `${user} approved by ${mod}`;

 case "approval:rejected":
 return withReason(`${user} rejected by ${mod}`);

 case "approval:blocked":
 return withReason(`${user} blocked by ${mod}`);

 case "approval:failed":
 return withReason(`${user} approval failed`);

 case "flag:created":
 return withReason(
 `${data.flaggedAlias || "User"} flagged by ${data.reporterAlias || "someone"}`
 );

 case "flag:resolved":
 return data.resolution
 ? `Flag #${data.flagId} resolved by ${mod} — ${data.resolution}`
 : `Flag #${data.flagId} resolved by ${mod}`;

 case "flag:dismissed":
 return `Flag #${data.flagId} dismissed by ${mod}`;

 case "user:banned":
 return withReason(`${user} banned by ${mod}`);

 case "user:warned": {
 const count = data.warningCount ? ` (#${data.warningCount})` : "";
 return withReason(`${user} warned by ${mod}${count}`);
 }

 case "user:muted": {
 const duration = data.duration ? ` for ${data.duration}` : "";
 return withReason(`${user} muted${duration} by ${mod}`);
 }

 case "user:kicked":
 return withReason(`${user} kicked by ${mod}`);

 case "user:unbanned":
 return `${user} unbanned by ${mod}`;

 case "settings:changed": {
 const oldVal = data.oldValue !== undefined ? String(data.oldValue) : undefined;
 const newVal = String(data.newValue ?? "");
 const change = oldVal !== undefined ? `${oldVal} → ${newVal}` : newVal;
 return `${data.setting}: ${change}${data.changedBy ? ` (by ${data.changedBy})` : ""}`;
 }

 case "user:created":
 return `${user} joined`;

 case "user:updated":
 return `${user} updated`;

 case "user:deleted":
 return data.userId ? `${user} (ID: ${data.userId}) deleted` : `${user} deleted`;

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
 const link = getNotificationLink(
 event.type,
 event.data as Record<string, unknown>
 );

 // Create in-memory notification for toast display
 const notification: Notification = {
 id: event.id,
 type: event.type,
 title,
 message,
 timestamp: event.timestamp,
 source: event.source,
 link,
 };

 // Add to toast notifications (keeping only the most recent)
 setNotifications((prev) => {
 const updated = [notification, ...prev];
 return updated.slice(0, MAX_NOTIFICATIONS);
 });

 // Optimistically increment bell badge count immediately
 queryClient.setQueryData(
 ["notification-unread-count", currentBot?.id],
 (old: number | undefined) => (old ?? 0) + 1
 );

 // Persist to backend for offline access
 storeNotification({
 botId: currentBot?.id,
 eventType: event.type,
 title,
 message,
 source: event.source,
 eventData: event.data,
 link,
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
 let cancelled = false;
 let eventCleanup: (() => void) | null = null;

 if (isAuthenticated && currentBot?.apiUrl) {
 // Ensure CSRF token is available before socket events try to POST notifications
 axios.get('/api/csrf-token', { withCredentials: true }).catch(() => {
 // Non-critical - CSRF will be fetched on demand by the retry interceptor
 });

 // Check if bot API is reachable directly (LAN) or needs proxy (internet)
 // If the browser origin differs from the bot API host, use dashboard WS proxy
 const botUrl = new URL(currentBot.apiUrl);
 const browserHost = window.location.hostname;
 const isDirectlyReachable = botUrl.hostname === browserHost
   || botUrl.hostname === 'localhost'
   || botUrl.hostname === '127.0.0.1'
   || browserHost === 'localhost'
   || browserHost === '127.0.0.1'
   || botUrl.hostname === browserHost.replace(/:\d+$/, '');

 // Connect to bot directly if on LAN, otherwise use dashboard WebSocket
 const socketTarget = isDirectlyReachable ? currentBot.apiUrl : undefined;
 connectSocket(socketTarget).then((socket) => {
 if (cancelled || !socket) return;

 setIsConnected(isSocketConnected());

 // Set up connection state listeners
 socket.on("connect", () => setIsConnected(true));
 socket.on("disconnect", () => setIsConnected(false));
 socket.on("connect_error", (err) => {
 console.error("[Socket] Connection error:", err.message);
 setIsConnected(false);
 });

 // Set up event listener
 eventCleanup = onDashboardEvent(handleEvent);
 });

 return () => {
 cancelled = true;
 eventCleanup?.();
 disconnectSocket();
 setIsConnected(false);
 };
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
