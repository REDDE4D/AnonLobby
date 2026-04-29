/**
 * Media Routes
 * Handles approval media, media proxy, file path retrieval, debug endpoints,
 * and blocked media management
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { queryOne } from "../../../db";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { getPendingApproval } from "../../../bot/services/approvalService";
import { getDashboardBot } from "../../index";
import { getMessagesByIds, getFileDataForMessage } from "../../../bot/services/mediaService";
import { config } from "../../../utils/config";
import {
  getBlockedMedia,
  blockMedia,
  unblockMedia,
} from "../../../bot/services/blockedMediaService";
import { LRUCache } from "lru-cache";
import https from "https";
import http from "http";

// Cache for Telegram file paths (10 min TTL)
// Shorter TTL reduces likelihood of serving stale paths that have expired at Telegram
const filePathCache = new LRUCache<string, string>({
  max: 500,
  ttl: 1000 * 60 * 10, // 10 minutes
});

/**
 * Helper to get file path from Telegram, with caching
 * Returns the file path or throws an error
 */
async function getFilePathFromTelegram(
  bot: ReturnType<typeof getDashboardBot>,
  fileId: string,
  thumbnail: boolean,
  skipCache: boolean = false
): Promise<string> {
  const cacheKey = `${fileId}:${thumbnail}`;

  // Check cache first (unless skipping)
  if (!skipCache) {
    const cachedPath = filePathCache.get(cacheKey);
    if (cachedPath) {
      return cachedPath;
    }
  }

  // Get file info from Telegram
  logger.debug("[API] Fetching file from Telegram", { fileId, skipCache });
  const file = await bot!.api.getFile(fileId);
  const filePath = file.file_path;

  if (filePath) {
    filePathCache.set(cacheKey, filePath);
    logger.debug("[API] File path cached", { fileId, filePath });
  }

  if (!filePath) {
    throw new Error("File path not found");
  }

  return filePath;
}

const router = Router({ mergeParams: true });

/**
 * GET /api/moderation/approvals/:id/media
 * Get media information for an approval's submission
 */
router.get("/approvals/:id/media", async (req: Request, res: Response) => {
  try {
    const approvalId = parseInt(req.params.id);

    if (isNaN(approvalId)) {
      res.status(400).json({ error: "Invalid approval ID" });
      return;
    }

    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      res.status(404).json({ error: "Approval not found" });
      return;
    }

    // Parse message_ids from JSON array
    let messageIds: number[] = [];
    try {
      messageIds = JSON.parse(approval.message_ids || "[]");
    } catch {
      messageIds = [];
    }

    // If no local messages but has transferred media from another bot, return that
    if (messageIds.length === 0) {
      const transferredMedia = (approval as any).transferred_media;
      if (transferredMedia && typeof transferredMedia === "object" && Array.isArray(transferredMedia.media)) {
        res.json({
          media: transferredMedia.media.map((item: any) => ({
            ...item,
            sourceBotId: transferredMedia.sourceBotId,
          })),
        });
        return;
      }
      res.json({ media: [] });
      return;
    }

    // Fetch messages
    const messages = await getMessagesByIds(messageIds);

    // Get file data for each message
    const mediaItems = await Promise.all(
      messages.map(async (message) => {
        const fileData = await getFileDataForMessage(message);

        if (!fileData || !fileData.file_id) {
          return null;
        }

        return {
          id: message.id,
          type: message.type,
          caption: message.caption,
          fileId: fileData.file_id,
          fileUniqueId: fileData.file_unique_id,
          width: fileData.width,
          height: fileData.height,
          duration: fileData.duration,
          fileSize: fileData.file_size,
          mimeType: fileData.mime_type,
          fileName: fileData.file_name,
          thumbnail: fileData.thumbnail || fileData.thumb,
          createdAt: message.created_at,
        };
      })
    );

    // Filter out null items (text messages)
    const validMedia = mediaItems.filter((item) => item !== null);

    res.json({ media: validMedia });
  } catch (error) {
    logger.error("[API] Error getting approval media", { error });
    res.status(500).json({ error: "Failed to get approval media" });
  }
});

/**
 * GET /api/moderation/media/:fileId
 * Proxy endpoint to fetch media from Telegram
 * Streams the file content to the client
 */
router.get("/media/:fileId", async (req: Request, res: Response) => {
  try {
    const { fileId } = req.params;
    const thumbnail = req.query.thumbnail === "true";

    // Log the incoming request for debugging
    logger.debug("[API] Media proxy request", { fileId, thumbnail });

    if (!fileId) {
      logger.warn("[API] Media request missing fileId");
      res.status(400).json({ error: "File ID required" });
      return;
    }

    const bot = getDashboardBot();
    if (!bot) {
      logger.error("[API] Bot service unavailable for media request");
      res.status(503).json({ error: "Bot service unavailable" });
      return;
    }

    const cacheKey = `${fileId}:${thumbnail}`;
    let filePath: string;

    try {
      filePath = await getFilePathFromTelegram(bot, fileId, thumbnail, false);
    } catch (telegramError: any) {
      logger.error("[API] Telegram getFile error", {
        fileId,
        errorCode: telegramError.response?.error_code,
        description: telegramError.response?.description,
        error: telegramError.message,
      });
      // Handle expired/invalid file IDs
      if (telegramError.response?.error_code === 400) {
        // Clear cache for this file
        filePathCache.delete(cacheKey);
        res.status(410).json({ error: "File no longer available" });
        return;
      }
      throw telegramError;
    }

    // Construct file URL based on configuration
    const telegramApiRoot = config.telegramApiRoot || "https://api.telegram.org";
    const isOfficialApi = telegramApiRoot === "https://api.telegram.org";

    // Self-hosted Bot API with TELEGRAM_LOCAL=1 returns absolute file paths
    // (e.g., /var/lib/telegram-bot-api/...) but disables the /file/ HTTP endpoint.
    // In this case, use telegramFilesRoot (nginx) to serve the files.
    let telegramFileUrl: string;
    if (isOfficialApi) {
      // Official API: https://api.telegram.org/file/bot<token>/<file_path>
      telegramFileUrl = `${telegramApiRoot}/file/bot${config.botToken}/${filePath}`;
    } else if (config.telegramFilesRoot && filePath.startsWith('/')) {
      // Self-hosted local mode with nginx: files served from telegramFilesRoot
      // nginx expects the full path including /var/lib/telegram-bot-api prefix
      telegramFileUrl = `${config.telegramFilesRoot}${filePath}`;
    } else if (filePath.startsWith('/')) {
      // Self-hosted API with absolute path (non-local mode): http://host:port/<absolute_path>
      telegramFileUrl = `${telegramApiRoot}${filePath}`;
    } else {
      // Self-hosted API with relative path (fallback)
      telegramFileUrl = `${telegramApiRoot}/file/bot${config.botToken}/${filePath}`;
    }

    // Set cache headers
    res.setHeader("Cache-Control", "public, max-age=3600"); // 1 hour

    // Determine content type from file extension
    const ext = filePath.split(".").pop()?.toLowerCase();
    const contentTypeMap: Record<string, string> = {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      webp: "image/webp",
      mp4: "video/mp4",
      webm: "video/webm",
      ogg: "audio/ogg",
      oga: "audio/ogg",
      mp3: "audio/mpeg",
      m4a: "audio/mp4",
      pdf: "application/pdf",
    };

    if (ext && contentTypeMap[ext]) {
      res.setHeader("Content-Type", contentTypeMap[ext]);
    }

    // Stream file from Telegram to client
    const protocol = telegramFileUrl.startsWith("https") ? https : http;
    logger.debug("[API] Proxying media file", { fileId, url: telegramFileUrl.replace(config.botToken, "***") });

    const proxyReq = protocol.get(telegramFileUrl, (proxyRes) => {
      // Check for non-200 status from Telegram
      if (proxyRes.statusCode && proxyRes.statusCode >= 400) {
        logger.warn("[API] Telegram file fetch failed", {
          fileId,
          statusCode: proxyRes.statusCode,
        });

        // Clear cache on 404/410 - the file path may have expired
        // This ensures the next request will fetch a fresh path from Telegram
        if (proxyRes.statusCode === 404 || proxyRes.statusCode === 410) {
          filePathCache.delete(cacheKey);
          logger.debug("[API] Cleared stale file path from cache", { fileId, cacheKey });
        }

        if (!res.headersSent) {
          // Convert 404/410 from Telegram to 410 Gone (file expired/unavailable)
          if (proxyRes.statusCode === 404 || proxyRes.statusCode === 410) {
            res.status(410).json({ error: "File expired or no longer available" });
          } else {
            res.status(proxyRes.statusCode).json({ error: "Failed to fetch file from Telegram" });
          }
        }
        return;
      }

      // Forward relevant headers
      if (proxyRes.headers["content-length"]) {
        res.setHeader("Content-Length", proxyRes.headers["content-length"]);
      }
      if (proxyRes.headers["content-type"] && !res.getHeader("Content-Type")) {
        res.setHeader("Content-Type", proxyRes.headers["content-type"]);
      }

      res.status(proxyRes.statusCode || 200);
      proxyRes.pipe(res);
    });

    proxyReq.on("error", (proxyError) => {
      logger.error("[API] Error proxying media file", { proxyError, fileId });
      if (!res.headersSent) {
        res.status(502).json({ error: "Failed to fetch media" });
      }
    });

    // Handle client disconnect
    req.on("close", () => {
      proxyReq.destroy();
    });
  } catch (error) {
    logger.error("[API] Error getting media file", {
      error,
      fileId: req.params.fileId,
      message: (error as Error).message,
      stack: (error as Error).stack,
    });
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to get media file" });
    }
  }
});

/**
 * GET /api/moderation/media/:fileId/debug
 * Debug endpoint to check media file info without streaming
 */
router.get("/media/:fileId/debug", async (req: Request, res: Response) => {
  try {
    const { fileId } = req.params;

    const bot = getDashboardBot();
    if (!bot) {
      res.json({
        error: "Bot service unavailable",
        botAvailable: false,
      });
      return;
    }

    try {
      const file = await bot.api.getFile(fileId);
      const telegramApiRoot = config.telegramApiRoot || "https://api.telegram.org";
      const isOfficialApi = telegramApiRoot === "https://api.telegram.org";
      const filePath = file.file_path || "";

      // Construct URL same way as the actual endpoint
      let telegramFileUrl: string;
      if (isOfficialApi) {
        telegramFileUrl = `${telegramApiRoot}/file/bot***/${filePath}`;
      } else if (config.telegramFilesRoot && filePath.startsWith('/')) {
        telegramFileUrl = `${config.telegramFilesRoot}${filePath}`;
      } else if (filePath.startsWith('/')) {
        telegramFileUrl = `${telegramApiRoot}${filePath}`;
      } else {
        telegramFileUrl = `${telegramApiRoot}/file/bot***/${filePath}`;
      }

      res.json({
        botAvailable: true,
        fileId,
        filePath: file.file_path,
        fileSize: file.file_size,
        telegramApiRoot,
        telegramFilesRoot: config.telegramFilesRoot,
        isOfficialApi,
        constructedUrl: telegramFileUrl,
        success: true,
      });
    } catch (telegramError: any) {
      res.json({
        botAvailable: true,
        fileId,
        error: telegramError.message,
        errorCode: telegramError.response?.error_code,
        errorDescription: telegramError.response?.description,
        success: false,
      });
    }
  } catch (error) {
    res.status(500).json({
      error: "Debug endpoint error",
      message: (error as Error).message,
    });
  }
});

/**
 * GET /api/moderation/blocked-media
 * Get all currently blocked media
 */
router.get(
  "/blocked-media",
  requireAdmin,
  async (_req: Request, res: Response) => {
    try {
      const blocked = await getBlockedMedia();
      res.json({
        media: blocked.map((m) => ({
          id: m.id,
          fileUniqueId: m.file_unique_id,
          blockedByUserId: m.blocked_by_user_id,
          blockedAt: m.blocked_at,
          reason: m.reason,
        })),
      });
    } catch (error) {
      logger.error("[API] Error getting blocked media", { error });
      res.status(500).json({ error: "Failed to get blocked media" });
    }
  }
);

/**
 * POST /api/moderation/blocked-media
 * Block a media file globally
 */
router.post(
  "/blocked-media",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { fileUniqueId, reason } = req.body;

      if (!fileUniqueId) {
        res.status(400).json({ error: "fileUniqueId is required" });
        return;
      }

      const adminId = req.user?.id ?? 0;
      const blocked = await blockMedia(fileUniqueId, adminId, reason);

      res.json({
        id: blocked.id,
        fileUniqueId: blocked.file_unique_id,
        blockedByUserId: blocked.blocked_by_user_id,
        blockedAt: blocked.blocked_at,
        reason: blocked.reason,
      });
    } catch (error) {
      logger.error("[API] Error blocking media", { error });
      res.status(500).json({ error: "Failed to block media" });
    }
  }
);

/**
 * DELETE /api/moderation/blocked-media/:id
 * Unblock a media file
 */
router.delete(
  "/blocked-media/:id",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;

      // Get the blocked media record to find the file_unique_id
      const record = await queryOne<{
        file_unique_id: string;
      }>(
        "SELECT file_unique_id FROM blocked_media WHERE id = $1 AND unblocked_at IS NULL",
        [Number(id)]
      );

      if (!record) {
        res.status(404).json({ error: "Blocked media record not found" });
        return;
      }

      const adminId = req.user?.id ?? 0;
      const unblocked = await unblockMedia(record.file_unique_id, adminId);

      if (!unblocked) {
        res.status(400).json({ error: "Media was not blocked" });
        return;
      }

      res.json({ success: true });
    } catch (error) {
      logger.error("[API] Error unblocking media", { error });
      res.status(500).json({ error: "Failed to unblock media" });
    }
  }
);

export default router;
