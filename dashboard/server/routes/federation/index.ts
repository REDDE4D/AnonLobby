// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Federation Routes - assembled from focused sub-routers.
 *
 * Middleware ordering:
 *
 *   1. Bot-facing routes — authenticated via X-Bot-Api-Key headers, no
 *      session auth. MUST be mounted FIRST so they're not gated by the
 *      dashboard session auth middleware below.
 *   2. csrfProtection + requireAuth + requireSuperAdmin middleware.
 *   3. Transfer + admin routes — all require dashboard super-admin.
 *
 * Note: transferRoutes used to be mounted in the bot-facing section with
 * a hybrid-auth pattern that was silently broken (bot auth was checked but
 * not enforced, and session auth was never applied). No bot code ever called
 * it; only the dashboard UI does. It now lives in the admin-gated section.
 */

import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { requireSuperAdmin } from '../../middleware/permissions.js';
import { csrfProtection } from '../../middleware/csrf.js';

import botFacingRoutes from './botFacingRoutes.js';
import transferRoutes from './transferRoutes.js';
import adminRoutes from './adminRoutes.js';

const router = Router();

// ==================== Bot-facing (API key auth) ====================
router.use('/', botFacingRoutes);

// ==================== Admin-facing (session auth + super-admin) ====================
router.use(csrfProtection);
router.use(requireAuth);
router.use(requireSuperAdmin);

router.use('/', transferRoutes);
router.use('/', adminRoutes);

export default router;
