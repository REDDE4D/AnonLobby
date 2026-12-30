// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Routes - assembled from focused sub-routers.
 *
 * Middleware ordering (preserved from the original monolithic file):
 *
 *   1. Public routes — no auth, no CSRF (bot self-registration, validate-key)
 *   2. requireAuth
 *   3. ws-key route — auth only, no CSRF (GET for WebSocket auth)
 *   4. csrfProtection
 *   5. All other routes — auth + CSRF (invite keys, CRUD, lifecycle, migrations)
 */

import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { csrfProtection } from '../../middleware/csrf.js';

import publicRoutes from './publicRoutes.js';
import wsKeyRoutes from './wsKeyRoutes.js';
import inviteKeyRoutes from './inviteKeyRoutes.js';
import crudRoutes from './crudRoutes.js';
import lifecycleRoutes from './lifecycleRoutes.js';
import migrationRoutes from './migrationRoutes.js';
import invitationRoutes from './invitationRoutes.js';

const router = Router();

// ==================== Public (no auth) ====================
router.use('/', publicRoutes);

// ==================== Auth required ====================
router.use(requireAuth);

// ws-key is auth-gated but not CSRF-gated (GET endpoint for WebSocket auth)
router.use('/', wsKeyRoutes);

// ==================== Auth + CSRF ====================
router.use(csrfProtection);

router.use('/', inviteKeyRoutes);
router.use('/', crudRoutes);
router.use('/', lifecycleRoutes);
router.use('/', migrationRoutes);
router.use('/', invitationRoutes);

export default router;
