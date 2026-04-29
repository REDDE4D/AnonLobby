"use strict";
/**
 * Dashboard Service
 * Handles communication with the multi-bot dashboard server
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setDashboardBotInstance = setDashboardBotInstance;
exports.validateInviteKey = validateInviteKey;
exports.registerWithDashboard = registerWithDashboard;
exports.disconnectFromDashboard = disconnectFromDashboard;
exports.getDashboardStatus = getDashboardStatus;
exports.getBotVersion = getBotVersion;
const config_1 = require("../../utils/config");
const logger_1 = require("../../utils/logger");
const settingsManager_1 = require("../../utils/settingsManager");
const settingsService_1 = require("./settingsService");
// Read version from package.json
let botVersion;
try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const packageJson = require("../../../package.json");
    botVersion = packageJson.version || "unknown";
}
catch {
    botVersion = "unknown";
}
// Bot instance for getting bot info
let botInstance = null;
/**
 * Set the bot instance for dashboard service
 */
function setDashboardBotInstance(bot) {
    botInstance = bot;
}
/**
 * Validate an invite key with the dashboard without using it
 */
async function validateInviteKey(inviteKey, dashboardUrl) {
    try {
        const url = new URL("/api/bots/validate-key", dashboardUrl);
        const response = await fetch(url.toString(), {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ inviteKey }),
        });
        const data = await response.json();
        return {
            valid: data.valid,
            error: data.error,
            expiresAt: data.expiresAt,
        };
    }
    catch (error) {
        logger_1.logger.error("[DashboardService] Failed to validate invite key", { error });
        return {
            valid: false,
            error: error instanceof Error ? error.message : "Failed to connect to dashboard",
        };
    }
}
/**
 * Register the bot with the dashboard using an invite key
 */
async function registerWithDashboard(inviteKey, dashboardUrl, adminTelegramId) {
    try {
        // Normalize dashboard URL
        const normalizedUrl = dashboardUrl.endsWith("/")
            ? dashboardUrl.slice(0, -1)
            : dashboardUrl;
        // Validate URL format
        try {
            new URL(normalizedUrl);
        }
        catch {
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
            lobbyName: config_1.config.lobbyName,
            botUsername: undefined, // Will be filled if we can get it
            version: botVersion,
            dashboardApiKey: config_1.config.dashboardApiKey, // Send our API key so dashboard can call us back
        };
        // Try to get bot username (this requires the bot to be started)
        // We'll skip this if it's not available
        try {
            if (botInstance) {
                const botInfo = await botInstance.api.getMe();
                registrationData.botUsername = botInfo.username;
            }
        }
        catch {
            // Bot may not be fully initialized yet, continue without username
            logger_1.logger.debug("[DashboardService] Could not get bot username, continuing without it");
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
            const errorData = await response.json().catch(() => ({}));
            return {
                success: false,
                error: errorData.error || `Registration failed with status ${response.status}`,
            };
        }
        const data = await response.json();
        if (!data.success || !data.botId || !data.apiKey) {
            return {
                success: false,
                error: data.error || "Invalid response from dashboard",
            };
        }
        // Store the dashboard connection settings
        await (0, settingsService_1.updateSetting)("dashboard_url", normalizedUrl, adminTelegramId);
        await (0, settingsService_1.updateSetting)("dashboard_api_key", data.apiKey, adminTelegramId);
        await (0, settingsService_1.updateSetting)("dashboard_bot_id", data.botId, adminTelegramId);
        // Refresh settings cache
        await settingsManager_1.settingsManager.refresh();
        logger_1.logger.info("[DashboardService] Successfully registered with dashboard", {
            dashboardUrl: normalizedUrl,
            botId: data.botId,
        });
        return {
            success: true,
            botId: data.botId,
            apiKey: data.apiKey,
        };
    }
    catch (error) {
        logger_1.logger.error("[DashboardService] Failed to register with dashboard", { error });
        return {
            success: false,
            error: error instanceof Error ? error.message : "Registration failed",
        };
    }
}
/**
 * Disconnect from the dashboard
 */
async function disconnectFromDashboard(adminTelegramId) {
    try {
        // Clear the dashboard connection settings
        await (0, settingsService_1.updateSetting)("dashboard_url", "null", adminTelegramId);
        await (0, settingsService_1.updateSetting)("dashboard_api_key", "null", adminTelegramId);
        await (0, settingsService_1.updateSetting)("dashboard_bot_id", "null", adminTelegramId);
        // Refresh settings cache
        await settingsManager_1.settingsManager.refresh();
        logger_1.logger.info("[DashboardService] Disconnected from dashboard");
        return { success: true };
    }
    catch (error) {
        logger_1.logger.error("[DashboardService] Failed to disconnect from dashboard", { error });
        return {
            success: false,
            error: error instanceof Error ? error.message : "Disconnect failed",
        };
    }
}
/**
 * Get the current dashboard connection status
 */
async function getDashboardStatus() {
    const dashboardUrl = settingsManager_1.settingsManager.getDashboardUrl();
    const dashboardApiKey = settingsManager_1.settingsManager.getDashboardApiKey();
    const botId = settingsManager_1.settingsManager.getDashboardBotId();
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
    }
    catch (error) {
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
function getBotApiUrl() {
    // Check if there's a configured health check port
    const port = config_1.config.healthCheckPort || 3000;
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
function getBotVersion() {
    return botVersion;
}
