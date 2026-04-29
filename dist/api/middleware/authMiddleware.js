"use strict";
/**
 * Authentication Middleware
 * Handles Telegram Login Widget verification and JWT session management
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyTelegramAuth = verifyTelegramAuth;
exports.createToken = createToken;
exports.verifyToken = verifyToken;
exports.setSessionCookie = setSessionCookie;
exports.clearSessionCookie = clearSessionCookie;
exports.requireAuth = requireAuth;
exports.optionalAuth = optionalAuth;
exports.verifyDashboardApiKey = verifyDashboardApiKey;
exports.requireAuthOrApiKey = requireAuthOrApiKey;
const crypto_1 = __importDefault(require("crypto"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const config_1 = require("../../utils/config");
const logger_1 = require("../../utils/logger");
const user_1 = require("../../bot/services/user");
const settingsManager_1 = require("../../utils/settingsManager");
// JWT configuration
const JWT_SECRET = config_1.config.dashboardJwtSecret;
const JWT_EXPIRY = "24h";
const COOKIE_NAME = "dashboard_session";
/**
 * Verify Telegram Login Widget authentication data
 * https://core.telegram.org/widgets/login#checking-authorization
 */
function verifyTelegramAuth(authData) {
    try {
        const { hash, ...data } = authData;
        // Check if auth_date is not too old (allow 24 hours)
        const authDate = data.auth_date;
        const now = Math.floor(Date.now() / 1000);
        if (now - authDate > 86400) {
            logger_1.logger.warn("[Auth] Telegram auth data expired", { authDate, now });
            return false;
        }
        // Create data-check-string
        const dataCheckArr = Object.entries(data)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, value]) => `${key}=${value}`);
        const dataCheckString = dataCheckArr.join("\n");
        // Calculate secret key: SHA256(bot_token)
        const secretKey = crypto_1.default
            .createHash("sha256")
            .update(config_1.config.botToken)
            .digest();
        // Calculate hash: HMAC-SHA256(data-check-string, secret_key)
        const hmac = crypto_1.default
            .createHmac("sha256", secretKey)
            .update(dataCheckString)
            .digest("hex");
        return hmac === hash;
    }
    catch (error) {
        logger_1.logger.error("[Auth] Error verifying Telegram auth", { error });
        return false;
    }
}
/**
 * Create a JWT token for authenticated user
 */
function createToken(payload) {
    return jsonwebtoken_1.default.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRY });
}
/**
 * Verify and decode a JWT token
 */
function verifyToken(token) {
    try {
        return jsonwebtoken_1.default.verify(token, JWT_SECRET);
    }
    catch (error) {
        return null;
    }
}
/**
 * Set the session cookie
 * Note: secure is disabled for local network HTTP access
 */
function setSessionCookie(res, token) {
    // Use secure cookies only if explicitly enabled or if not on local network
    const useSecure = config_1.config.dashboardSecureCookies ?? false;
    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        secure: useSecure,
        sameSite: useSecure ? "lax" : "lax",
        maxAge: 24 * 60 * 60 * 1000, // 24 hours
    });
}
/**
 * Clear the session cookie
 */
function clearSessionCookie(res) {
    const useSecure = config_1.config.dashboardSecureCookies ?? false;
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        secure: useSecure,
        sameSite: "lax",
    });
}
/**
 * Authentication middleware
 * Verifies JWT token from cookie and loads user from database
 */
async function requireAuth(req, res, next) {
    try {
        // Get token from cookie
        const token = req.cookies[COOKIE_NAME];
        if (!token) {
            res.status(401).json({ error: "Authentication required" });
            return;
        }
        // Verify token
        const payload = verifyToken(token);
        if (!payload) {
            clearSessionCookie(res);
            res.status(401).json({ error: "Invalid or expired session" });
            return;
        }
        // Load user from database
        const user = await (0, user_1.getUserByTelegramId)(payload.telegramId);
        if (!user) {
            clearSessionCookie(res);
            res.status(401).json({ error: "User not found" });
            return;
        }
        // Check if user still has mod/admin role
        if (user.role !== "mod" && user.role !== "admin") {
            clearSessionCookie(res);
            res.status(403).json({ error: "Access denied - insufficient permissions" });
            return;
        }
        // Check if user is banned
        if (user.is_banned) {
            clearSessionCookie(res);
            res.status(403).json({ error: "Access denied - user is banned" });
            return;
        }
        // Attach user and payload to request
        req.user = user;
        req.jwtPayload = payload;
        next();
    }
    catch (error) {
        logger_1.logger.error("[Auth] Authentication middleware error", { error });
        res.status(500).json({ error: "Authentication error" });
    }
}
/**
 * Optional authentication middleware
 * Attaches user if authenticated, but doesn't require it
 */
async function optionalAuth(req, _res, next) {
    try {
        const token = req.cookies[COOKIE_NAME];
        if (token) {
            const payload = verifyToken(token);
            if (payload) {
                const user = await (0, user_1.getUserByTelegramId)(payload.telegramId);
                if (user && !user.is_banned) {
                    req.user = user;
                    req.jwtPayload = payload;
                }
            }
        }
        next();
    }
    catch (error) {
        // Don't fail on optional auth errors
        next();
    }
}
/**
 * Verify Dashboard API key for multi-bot dashboard access
 * Checks the X-Dashboard-API-Key header against configured key
 * Prioritizes database-stored key (from /connectdashboard) over .env key
 */
function verifyDashboardApiKey(req, res, next) {
    const apiKey = req.headers["x-dashboard-api-key"];
    // Get valid API key from database (dashboard registration) or env
    const dbApiKey = settingsManager_1.settingsManager.getDashboardApiKey();
    const validApiKey = dbApiKey || config_1.config.dashboardApiKey;
    // Log key info for debugging (show first 8 chars only for security)
    const keyPreview = (key) => key ? `${key.substring(0, 8)}...` : 'null';
    logger_1.logger.info("[Auth] Dashboard API key check", {
        providedKeyPreview: keyPreview(apiKey),
        dbKeyPreview: keyPreview(dbApiKey),
        envKeyPreview: keyPreview(config_1.config.dashboardApiKey),
        usingSource: dbApiKey ? 'database' : (config_1.config.dashboardApiKey ? 'env' : 'none'),
        keysMatch: apiKey === validApiKey,
    });
    if (!validApiKey) {
        logger_1.logger.warn("[Auth] No dashboard API key configured (neither DB nor env)");
        res.status(503).json({ error: "Dashboard API key not configured on this bot" });
        return;
    }
    if (!apiKey) {
        logger_1.logger.warn("[Auth] Dashboard API key not provided in request header");
        res.status(401).json({ error: "Dashboard API key required" });
        return;
    }
    if (apiKey !== validApiKey) {
        logger_1.logger.warn("[Auth] Dashboard API key mismatch", {
            providedKeyPreview: keyPreview(apiKey),
            expectedKeyPreview: keyPreview(validApiKey),
        });
        res.status(403).json({ error: "Invalid dashboard API key" });
        return;
    }
    next();
}
/**
 * Allow either session auth OR dashboard API key
 * Used for endpoints that should be accessible from both the local dashboard and multi-bot dashboard
 * When API key auth is used, sets req.dashboardApiKeyAuth = true to bypass role checks
 * Also attempts to load the user from X-Dashboard-User-Id header for audit purposes
 */
async function requireAuthOrApiKey(req, res, next) {
    // First check for API key
    const apiKey = req.headers["x-dashboard-api-key"];
    // Get valid API key from database (dashboard registration) or env
    const dbApiKey = settingsManager_1.settingsManager.getDashboardApiKey();
    const validApiKey = dbApiKey || config_1.config.dashboardApiKey;
    if (apiKey && validApiKey && apiKey === validApiKey) {
        // API key is valid, set flag to bypass role checks
        req.dashboardApiKeyAuth = true;
        // Try to load user from X-Dashboard-User-Id header for audit purposes
        const dashboardUserId = req.headers["x-dashboard-user-id"];
        if (dashboardUserId) {
            const telegramId = parseInt(dashboardUserId, 10);
            if (!isNaN(telegramId)) {
                try {
                    const user = await (0, user_1.getUserByTelegramId)(telegramId);
                    if (user) {
                        req.user = user;
                    }
                }
                catch (error) {
                    // Non-fatal: just log and continue without user context
                    logger_1.logger.warn("[Auth] Failed to load user from dashboard user ID", {
                        dashboardUserId,
                        error,
                    });
                }
            }
        }
        next();
        return;
    }
    // Fall back to session auth
    await requireAuth(req, res, next);
}
