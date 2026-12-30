// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Health Monitor Service
 * Background health checks for registered bots
 */

import axios from 'axios';
import { getAllBots, updateBotHealth, Bot } from './botRegistry.js';
import { config } from '../config.js';

let healthCheckInterval: NodeJS.Timeout | null = null;

// Cache for bot dashboard stats
const botStatsCache = new Map<string, BotDashboardStats>();

interface BotHealthResponse {
  status: 'healthy' | 'unhealthy';
  version?: string;
  uptime?: number;
  database?: 'ok' | 'error';
  telegram?: 'ok' | 'error' | 'unknown';
}

interface BotInfoResponse {
  botUsername?: string;
  lobbyName?: string;
  version?: string;
  features?: {
    queueEnabled?: boolean;
    dashboardEnabled?: boolean;
  };
}

/**
 * Dashboard stats response from bot API
 */
export interface BotDashboardStats {
  memory: {
    heapUsed: number;
    heapTotal: number;
    rss: number;
    external: number;
  };
  bans: {
    total: number;
    byReason: Array<{
      reason: string;
      count: number;
      percentage: number;
    }>;
  };
  rejections: {
    total: number;
    byReason: Array<{
      reasonText: string;
      count: number;
      percentage: number;
      isCustom: boolean;
    }>;
  };
  telegramAccounts: {
    latestCheck?: {
      checkDate: string;
      blockedCount: number;
      deactivatedCount: number;
      totalChecked: number;
      totalActiveUsers: number;
    };
    last7Days: {
      blockedCount: number;
      deactivatedCount: number;
    };
  };
  collectedAt: string;
}

/**
 * Check health of a single bot
 */
export async function checkBotHealth(bot: Bot): Promise<{
  status: Bot['status'];
  info?: BotInfoResponse;
}> {
  try {
    // First try the health endpoint
    const healthUrl = new URL('/health', bot.apiUrl).toString();
    const healthResponse = await axios.get<BotHealthResponse>(healthUrl, {
      headers: {
        'X-Dashboard-API-Key': bot.apiKey,
      },
      timeout: 10000,
    });

    const isHealthy = healthResponse.data.status === 'healthy';

    // If healthy, also try to get bot info
    let botInfo: BotInfoResponse | undefined;
    try {
      const infoUrl = new URL('/api/register/info', bot.apiUrl).toString();
      const infoResponse = await axios.get<BotInfoResponse>(infoUrl, {
        headers: {
          'X-Dashboard-API-Key': bot.apiKey,
        },
        timeout: 5000,
      });
      botInfo = infoResponse.data;
    } catch {
      // Info endpoint may not exist yet, that's okay
    }

    // If healthy, also fetch dashboard stats
    if (isHealthy) {
      fetchBotDashboardStats(bot).catch(() => {
        // Non-critical, don't fail health check if stats fetch fails
      });
    }

    return {
      status: isHealthy ? 'connected' : 'error',
      info: {
        version: healthResponse.data.version || botInfo?.version,
        botUsername: botInfo?.botUsername,
        lobbyName: botInfo?.lobbyName,
      },
    };
  } catch (error: any) {
    // Determine error type
    if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
      return { status: 'disconnected' };
    }
    if (error.response?.status === 401 || error.response?.status === 403) {
      return { status: 'error' }; // Invalid API key
    }
    return { status: 'error' };
  }
}

/**
 * Fetch dashboard stats for a single bot
 */
export async function fetchBotDashboardStats(bot: Bot): Promise<BotDashboardStats | null> {
  try {
    const statsUrl = new URL('/api/dashboard/stats', bot.apiUrl).toString();
    const response = await axios.get<BotDashboardStats>(statsUrl, {
      headers: {
        'X-Dashboard-API-Key': bot.apiKey,
      },
      timeout: 15000,
    });

    // Cache the stats
    botStatsCache.set(bot.id, response.data);
    return response.data;
  } catch (error: any) {
    console.log(`[Health Monitor] Failed to fetch stats for bot ${bot.id}:`, error.message);
    return null;
  }
}

/**
 * Get cached dashboard stats for a bot
 */
export function getBotStats(botId: string): BotDashboardStats | null {
  return botStatsCache.get(botId) || null;
}

/**
 * Clear stats cache for a bot (e.g., when bot is deleted)
 */
export function clearBotStats(botId: string): void {
  botStatsCache.delete(botId);
}

/**
 * Run health checks for all registered bots
 */
export async function runHealthChecks(): Promise<void> {
  const bots = await getAllBots();

  await Promise.all(
    bots
      .filter((bot) => !bot.deactivated)
      .map(async (bot) => {
        const result = await checkBotHealth(bot);
        updateBotHealth(bot.id, result.status, {
          version: result.info?.version,
          telegramBotUsername: result.info?.botUsername,
          lobbyName: result.info?.lobbyName,
        });
      })
  );
}

/**
 * Start background health monitoring
 */
export function startHealthMonitor(): void {
  if (healthCheckInterval) {
    console.log('[Health Monitor] Already running');
    return;
  }

  console.log(`[Health Monitor] Starting with ${config.healthCheckIntervalMs}ms interval`);

  // Run initial check
  runHealthChecks().catch(console.error);

  // Schedule periodic checks
  healthCheckInterval = setInterval(() => {
    runHealthChecks().catch(console.error);
  }, config.healthCheckIntervalMs);
}

/**
 * Stop background health monitoring
 */
export function stopHealthMonitor(): void {
  if (healthCheckInterval) {
    clearInterval(healthCheckInterval);
    healthCheckInterval = null;
    console.log('[Health Monitor] Stopped');
  }
}

/**
 * Test connection to a bot (used when adding new bots)
 */
export async function testBotConnection(apiUrl: string, apiKey: string): Promise<{
  success: boolean;
  status?: Bot['status'];
  info?: BotInfoResponse;
  error?: string;
}> {
  try {
    // Test health endpoint
    const healthUrl = new URL('/health', apiUrl).toString();
    const healthResponse = await axios.get<BotHealthResponse>(healthUrl, {
      headers: {
        'X-Dashboard-API-Key': apiKey,
      },
      timeout: 10000,
    });

    // Try to get bot info
    let botInfo: BotInfoResponse | undefined;
    try {
      const infoUrl = new URL('/api/register/info', apiUrl).toString();
      const infoResponse = await axios.get<BotInfoResponse>(infoUrl, {
        headers: {
          'X-Dashboard-API-Key': apiKey,
        },
        timeout: 5000,
      });
      botInfo = infoResponse.data;
    } catch {
      // Info endpoint optional
    }

    return {
      success: healthResponse.data.status === 'healthy',
      status: healthResponse.data.status === 'healthy' ? 'connected' : 'error',
      info: {
        version: healthResponse.data.version || botInfo?.version,
        botUsername: botInfo?.botUsername,
        lobbyName: botInfo?.lobbyName,
      },
    };
  } catch (error: any) {
    let errorMessage = 'Connection failed';
    if (error.code === 'ECONNREFUSED') {
      errorMessage = 'Connection refused - is the bot running?';
    } else if (error.code === 'ENOTFOUND') {
      errorMessage = 'Host not found - check the URL';
    } else if (error.response?.status === 401 || error.response?.status === 403) {
      errorMessage = 'Authentication failed - check the API key';
    } else if (error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED') {
      errorMessage = 'Connection timed out';
    }

    return {
      success: false,
      error: errorMessage,
    };
  }
}
