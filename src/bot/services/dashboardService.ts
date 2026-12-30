// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Service
 * Handles communication with the multi-bot dashboard server
 */

import { Bot } from "grammy";
import { config } from "../../utils/config";
import * as dynamicSettings from "../../utils/dynamicSettings";
import { logger } from "../../utils/logger";
import { settingsManager } from "../../utils/settingsManager";
import { updateSetting } from "./settingsService";

// Read version from package.json
let botVersion: string;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const packageJson = require("../../../package.json");
  botVersion = packageJson.version || "unknown";
} catch {
  botVersion = "unknown";
}

// Bot instance for getting bot info
let botInstance: Bot | null = null;

/**
 * Set the bot instance for dashboard service
 */
export function setDashboardBotInstance(bot: Bot): void {
  botInstance = bot;
}

export interface DashboardRegistrationResult {
  success: boolean;
  botId?: string;
  apiKey?: string;
  error?: string;
}

export interface DashboardStatus {
  connected: boolean;
  dashboardUrl?: string;
  botId?: string;
  lastCheck?: Date;
  error?: string;
}

interface ValidateKeyResponse {
  valid: boolean;
  error?: string;
  expiresAt?: number;
}

interface RegisterResponse {
  success: boolean;
  botId?: string;
  apiKey?: string;
  error?: string;
}

/**
 * Validate an invite key with the dashboard without using it
 */
export async function validateInviteKey(
  inviteKey: string,
  dashboardUrl: string
): Promise<{ valid: boolean; error?: string; expiresAt?: number }> {
  try {
    const url = new URL("/api/bots/validate-key", dashboardUrl);

    const response = await fetch(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ inviteKey }),
    });

    const data = await response.json() as ValidateKeyResponse;

    return {
      valid: data.valid,
      error: data.error,
      expiresAt: data.expiresAt,
    };
  } catch (error) {
    logger.error("[DashboardService] Failed to validate invite key", { error });
    return {
      valid: false,
      error: error instanceof Error ? error.message : "Failed to connect to dashboard",
    };
  }
}

/**
 * Register the bot with the dashboard using an invite key
 */
export async function registerWithDashboard(
  inviteKey: string,
  dashboardUrl: string,
  adminTelegramId: number
): Promise<DashboardRegistrationResult> {
  try {
    // Normalize dashboard URL
    const normalizedUrl = dashboardUrl.endsWith("/")
      ? dashboardUrl.slice(0, -1)
      : dashboardUrl;

    // Validate URL format
    try {
      new URL(normalizedUrl);
    } catch {
      return { success: false, error: "Invalid dashboard URL format" };
    }

    // First validate the invite key
    const validation = await validateInviteKey(inviteKey, normalizedUrl);
    if (!validation.valid) {
      return { success: false, error: validation.error || "Invalid invite key" };
    }

    // Determine the bot's API URL
    // This is the URL that the dashboard will use to communicate with this bot
    const botApiUrl = getBotApiUrl();

    // Prepare registration data
    const registrationData = {
      inviteKey,
      apiUrl: botApiUrl,
      lobbyName: dynamicSettings.getLobbyName(),
      botUsername: undefined as string | undefined, // Will be filled if we can get it
      version: botVersion,
      dashboardApiKey: config.dashboardApiKey, // Send our API key so dashboard can call us back
    };

    // Try to get bot username (this requires the bot to be started)
    // We'll skip this if it's not available
    try {
      if (botInstance) {
        const botInfo = await botInstance.api.getMe();
        registrationData.botUsername = botInfo.username;
      }
    } catch {
      // Bot may not be fully initialized yet, continue without username
      logger.debug("[DashboardService] Could not get bot username, continuing without it");
    }

    // Register with the dashboard
    const registerUrl = new URL("/api/bots/register", normalizedUrl);

    const response = await fetch(registerUrl.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(registrationData),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({})) as { error?: string };
      return {
        success: false,
        error: errorData.error || `Registration failed with status ${response.status}`,
      };
    }

    const data = await response.json() as RegisterResponse;

    if (!data.success || !data.botId || !data.apiKey) {
      return {
        success: false,
        error: data.error || "Invalid response from dashboard",
      };
    }

    // Store the dashboard connection settings
    await updateSetting("dashboard_url", normalizedUrl, adminTelegramId);
    await updateSetting("dashboard_api_key", data.apiKey, adminTelegramId);
    await updateSetting("dashboard_bot_id", data.botId, adminTelegramId);

    // Refresh settings cache
    await settingsManager.refresh();

    logger.info("[DashboardService] Successfully registered with dashboard", {
      dashboardUrl: normalizedUrl,
      botId: data.botId,
    });

    return {
      success: true,
      botId: data.botId,
      apiKey: data.apiKey,
    };
  } catch (error) {
    logger.error("[DashboardService] Failed to register with dashboard", { error });
    return {
      success: false,
      error: error instanceof Error ? error.message : "Registration failed",
    };
  }
}

/**
 * Disconnect from the dashboard
 */
export async function disconnectFromDashboard(
  adminTelegramId: number
): Promise<{ success: boolean; error?: string }> {
  try {
    // Clear the dashboard connection settings
    await updateSetting("dashboard_url", "null", adminTelegramId);
    await updateSetting("dashboard_api_key", "null", adminTelegramId);
    await updateSetting("dashboard_bot_id", "null", adminTelegramId);

    // Refresh settings cache
    await settingsManager.refresh();

    logger.info("[DashboardService] Disconnected from dashboard");

    return { success: true };
  } catch (error) {
    logger.error("[DashboardService] Failed to disconnect from dashboard", { error });
    return {
      success: false,
      error: error instanceof Error ? error.message : "Disconnect failed",
    };
  }
}

/**
 * Get the current dashboard connection status
 */
export async function getDashboardStatus(): Promise<DashboardStatus> {
  const dashboardUrl = settingsManager.getDashboardUrl();
  const dashboardApiKey = settingsManager.getDashboardApiKey();
  const botId = settingsManager.getDashboardBotId();

  if (!dashboardUrl || !dashboardApiKey) {
    return {
      connected: false,
    };
  }

  // Try to ping the dashboard to verify connectivity
  try {
    // We could add a health check endpoint on the dashboard
    // For now, just return the stored status
    return {
      connected: true,
      dashboardUrl,
      botId: botId || undefined,
      lastCheck: new Date(),
    };
  } catch (error) {
    return {
      connected: false,
      dashboardUrl,
      botId: botId || undefined,
      error: error instanceof Error ? error.message : "Connection check failed",
    };
  }
}

/**
 * Get the bot's API URL for dashboard communication
 * This needs to be accessible from the dashboard server
 */
function getBotApiUrl(): string {
  // Check if there's a configured health check port
  const port = config.healthCheckPort || 3000;

  // For production, this should be configured via environment variable
  // For now, we'll use the health check endpoint as the API URL
  // The dashboard can call the /health endpoint to verify connectivity

  // Check for explicit API URL configuration (future enhancement)
  const configuredUrl = process.env.BOT_API_URL;
  if (configuredUrl) {
    return configuredUrl;
  }

  // Default to localhost with health check port
  // In production, BOT_API_URL should be set to the publicly accessible URL
  return `http://localhost:${port}`;
}

/**
 * Get bot version
 */
export function getBotVersion(): string {
  return botVersion;
}
