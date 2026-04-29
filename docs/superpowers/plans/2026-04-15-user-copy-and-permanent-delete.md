# User Copy & Permanent Delete Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add dashboard features to copy user profiles between bots and permanently delete users with all their data.

**Architecture:** Bot API gets two new route files (import-profile, permanent-delete). Dashboard backend gets one new cross-bot orchestration route file. Dashboard frontend adds modals to both UserDetailPage and CrossBotUsersPage. Follows existing cross-bot moderation pattern throughout.

**Tech Stack:** Express (bot API + dashboard backend), React + React Query + Tailwind (dashboard frontend), PostgreSQL (bot databases), MongoDB (dashboard audit logs)

---

### Task 1: Bot API — User Transfer Routes

**Files:**
- Create: `src/api/routes/users/userTransferRoutes.ts`

This file adds two endpoints: `GET /by-telegram-id/:telegramId` (fetch user profile for copy) and `POST /import-profile` (create/overwrite a user from imported data).

- [ ] **Step 1: Create userTransferRoutes.ts**

```typescript
// src/api/routes/users/userTransferRoutes.ts
/**
 * User Transfer Routes
 * Endpoints for cross-bot user profile transfer
 */

import { Router, Request, Response } from "express";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { logger } from "../../../utils/logger";
import { getUserByTelegramId, getUserById } from "../../../bot/services/user";
import { roleCache } from "../../../bot/services/roleService";
import { invalidateRecipientCache } from "../../../bot/services/user/recipientFilter";
import { query, queryOne } from "../../../db/queries";

const router = Router();

// GET /api/users/by-telegram-id/:telegramId - Fetch user profile by Telegram ID
router.get("/by-telegram-id/:telegramId", requireAdmin, async (req: Request, res: Response) => {
  try {
    const telegramId = parseInt(req.params.telegramId);
    if (isNaN(telegramId)) {
      res.status(400).json({ error: "Invalid Telegram ID" });
      return;
    }

    const user = await getUserByTelegramId(telegramId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const role = roleCache.getById(user.role_id);

    res.json({
      telegramId: user.telegram_id,
      alias: user.alias,
      role: role?.name || "user",
      reputation: user.reputation,
      isWhitelisted: user.is_whitelisted,
      firstName: user.first_name || null,
      lastName: user.last_name || null,
      username: user.username || null,
      weeklyMediaCount: user.weekly_media_count,
      initialMediaCount: user.initial_media_count,
    });
  } catch (error) {
    logger.error("[API] Error fetching user by Telegram ID", { error });
    res.status(500).json({ error: "Failed to fetch user" });
  }
});

// POST /api/users/import-profile - Create or overwrite user from imported profile
router.post("/import-profile", requireAdmin, async (req: Request, res: Response) => {
  try {
    const {
      telegramId,
      alias,
      role: roleName,
      reputation,
      isWhitelisted,
      overwrite,
      firstName,
      lastName,
      username,
      weeklyMediaCount,
      initialMediaCount,
    } = req.body;

    if (!telegramId || !alias) {
      res.status(400).json({ error: "telegramId and alias are required" });
      return;
    }

    // Check if user exists by telegram_id
    const existingUser = await queryOne<any>(
      `SELECT id, alias, reputation FROM users WHERE telegram_id = $1 AND is_archived = FALSE`,
      [telegramId]
    );

    if (existingUser && !overwrite) {
      res.json({
        success: false,
        error: "user_exists",
        existingUser: {
          id: existingUser.id,
          alias: existingUser.alias,
          reputation: existingUser.reputation,
        },
      });
      return;
    }

    // Check alias uniqueness (not taken by a different telegram_id)
    const aliasOwner = await queryOne<any>(
      `SELECT id, telegram_id FROM users WHERE alias = $1 AND is_archived = FALSE`,
      [alias]
    );
    if (aliasOwner && aliasOwner.telegram_id !== telegramId) {
      res.json({
        success: false,
        error: "alias_taken",
        takenBy: { id: aliasOwner.id, telegramId: aliasOwner.telegram_id },
      });
      return;
    }

    // Resolve role_id from role name
    const roleObj = roleCache.getByName(roleName || "user");
    const roleId = roleObj?.id ?? roleCache.getByName("user")!.id;

    if (existingUser) {
      // Overwrite existing user
      await query(
        `UPDATE users SET
          alias = $1, role_id = $2, role = $3, reputation = $4, is_whitelisted = $5,
          first_name = $6, last_name = $7, username = $8,
          weekly_media_count = COALESCE($9, weekly_media_count),
          initial_media_count = COALESCE($10, initial_media_count)
        WHERE id = $11`,
        [
          alias, roleId, roleName || "user", reputation ?? 0, isWhitelisted ?? false,
          firstName || null, lastName || null, username || null,
          weeklyMediaCount, initialMediaCount,
          existingUser.id,
        ]
      );
      invalidateRecipientCache();
      logger.info("[API] User profile overwritten via import", { userId: existingUser.id, telegramId });
      res.json({ success: true, userId: existingUser.id, created: false });
    } else {
      // Insert new user
      const result = await queryOne<any>(
        `INSERT INTO users (
          telegram_id, alias, role_id, role, reputation, is_whitelisted,
          first_name, last_name, username,
          weekly_media_count, initial_media_count,
          is_approved, needs_reapproval
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE, FALSE)
        RETURNING id`,
        [
          telegramId, alias, roleId, roleName || "user", reputation ?? 0, isWhitelisted ?? false,
          firstName || null, lastName || null, username || null,
          weeklyMediaCount ?? 0, initialMediaCount ?? 0,
        ]
      );
      invalidateRecipientCache();
      logger.info("[API] User profile imported", { userId: result!.id, telegramId });
      res.json({ success: true, userId: result!.id, created: true });
    }
  } catch (error) {
    logger.error("[API] Error importing user profile", { error });
    res.status(500).json({ error: "Failed to import user profile" });
  }
});

export default router;
```

- [ ] **Step 2: Commit**

```bash
git add src/api/routes/users/userTransferRoutes.ts
git commit -m "feat: add user transfer API routes (by-telegram-id + import-profile)"
```

---

### Task 2: Bot API — Permanent Delete Route

**Files:**
- Create: `src/api/routes/users/userPermanentDeleteRoutes.ts`

This file adds `DELETE /:id/permanent-delete` which hard-deletes a user and all their data from the database in a transaction.

- [ ] **Step 1: Create userPermanentDeleteRoutes.ts**

```typescript
// src/api/routes/users/userPermanentDeleteRoutes.ts
/**
 * User Permanent Delete Routes
 * Hard-deletes a user and all associated data with no recovery
 */

import { Router, Request, Response } from "express";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { logger } from "../../../utils/logger";
import { getUserById } from "../../../bot/services/user";
import { getUserRole } from "../../../bot/services/roleService";
import { invalidateRecipientCache } from "../../../bot/services/user/recipientFilter";
import { transaction } from "../../../db/transactions";

const router = Router();

// DELETE /api/users/:id/permanent-delete - Hard-delete user and all data
router.delete("/:id/permanent-delete", requireAdmin, async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // Prevent deleting admins/mods
    const targetRole = getUserRole(user);
    if (targetRole && targetRole.hierarchy_level > 0) {
      res.status(403).json({ error: "Cannot permanently delete admins or moderators" });
      return;
    }

    const telegramId = user.telegram_id;

    const deletedTables = await transaction(async (client) => {
      const counts: Record<string, number> = {};

      // Delete archived_users by telegram_id (not FK-cascaded)
      const archiveResult = await client.query(
        `DELETE FROM archived_users WHERE telegram_id = $1`,
        [telegramId]
      );
      counts.archived_users = archiveResult.rowCount ?? 0;

      // Delete user_removals by telegram_id (not FK-cascaded)
      const removalResult = await client.query(
        `DELETE FROM user_removals WHERE telegram_id = $1`,
        [telegramId]
      );
      counts.user_removals = removalResult.rowCount ?? 0;

      // Count FK-cascaded records before deletion
      const tables = [
        { name: "blocks", col: "blocker_user_id", col2: "blocked_user_id" },
        { name: "warnings", col: "user_id" },
        { name: "bans", col: "user_id" },
        { name: "kicks", col: "user_id" },
        { name: "messages", col: "sender_user_id" },
        { name: "mutes", col: "user_id" },
        { name: "moderation_actions", col: "user_id" },
        { name: "pending_approvals", col: "user_id" },
        { name: "flags", col: "flagged_by_user_id" },
        { name: "user_notes", col: "user_id" },
      ];

      for (const t of tables) {
        let countQuery: string;
        if (t.col2) {
          countQuery = `SELECT COUNT(*)::int AS cnt FROM ${t.name} WHERE ${t.col} = $1 OR ${t.col2} = $1`;
        } else {
          countQuery = `SELECT COUNT(*)::int AS cnt FROM ${t.name} WHERE ${t.col} = $1`;
        }
        const result = await client.query(countQuery, [userId]);
        counts[t.name] = result.rows[0]?.cnt ?? 0;
      }

      // Count relayed_messages via messages
      const relayedResult = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM relayed_messages WHERE message_id IN (SELECT id FROM messages WHERE sender_user_id = $1)`,
        [userId]
      );
      counts.relayed_messages = relayedResult.rows[0]?.cnt ?? 0;

      // Delete user (FK cascades handle the rest)
      const deleteResult = await client.query(
        `DELETE FROM users WHERE id = $1`,
        [userId]
      );
      counts.users = deleteResult.rowCount ?? 0;

      return counts;
    });

    invalidateRecipientCache();

    logger.info("[API] User permanently deleted", {
      userId,
      telegramId,
      alias: user.alias,
      deletedBy: req.user?.telegram_id,
      deletedTables,
    });

    res.json({ success: true, deletedTables });
  } catch (error) {
    logger.error("[API] Error permanently deleting user", { error });
    res.status(500).json({ error: "Failed to permanently delete user" });
  }
});

export default router;
```

- [ ] **Step 2: Commit**

```bash
git add src/api/routes/users/userPermanentDeleteRoutes.ts
git commit -m "feat: add permanent user delete API route"
```

---

### Task 3: Bot API — Register New Routes

**Files:**
- Modify: `src/api/routes/users/index.ts`

Mount the two new route files in the user router. Transfer routes with static paths (`/by-telegram-id/`, `/import-profile`) must go BEFORE dynamic `/:id` routes.

- [ ] **Step 1: Add imports and mount routes**

Add to the imports section after the existing imports:

```typescript
import userTransferRoutes from "./userTransferRoutes";
import userPermanentDeleteRoutes from "./userPermanentDeleteRoutes";
```

Mount transfer routes BEFORE userDetailRoutes (to prevent `/by-telegram-id` from matching as `/:id`), and permanent delete routes after moderation routes:

```typescript
// User transfer routes: GET /by-telegram-id/:telegramId, POST /import-profile
router.use("/", userTransferRoutes);
```

Add after `router.use("/", userModerationRoutes);`:

```typescript
// User permanent delete routes: DELETE /:id/permanent-delete
router.use("/", userPermanentDeleteRoutes);
```

The final mount order should be:
1. userListRoutes
2. archiveRoutes
3. **userTransferRoutes** (new - static paths)
4. userDetailRoutes
5. userModerationRoutes
6. **userPermanentDeleteRoutes** (new - extends /:id)
7. userRelationsRoutes
8. userActionsRoutes

- [ ] **Step 2: Commit**

```bash
git add src/api/routes/users/index.ts
git commit -m "feat: register user transfer and permanent delete routes"
```

---

### Task 4: Dashboard Backend — Cross-Bot User Management Routes

**Files:**
- Create: `dashboard/server/routes/crossBotUserManagementRoutes.ts`

This file orchestrates copy and permanent-delete across bots, following the exact pattern from `crossBotModerationRoutes.ts`.

- [ ] **Step 1: Create crossBotUserManagementRoutes.ts**

```typescript
// dashboard/server/routes/crossBotUserManagementRoutes.ts
/**
 * Cross-Bot User Management Routes
 * Copy users between bots and permanently delete users across bots
 */

import { Router, Request, Response } from 'express';
import axios from 'axios';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { getAllBots, getDecryptedApiKey } from '../services/botRegistry.js';
import { DashboardAdminModel } from '../db/models.js';
import { logAuditEvent } from '../services/auditLogService.js';

const router = Router();

router.use(requireAuth);
router.use(requirePermission('users.management'));

function extractErrorMessage(err: any): string {
  if (err?.response?.data?.error) return err.response.data.error;
  if (err?.response?.data?.message) return err.response.data.message;
  if (err?.response?.status) return `HTTP ${err.response.status}: ${err.response.statusText || 'Unknown error'}`;
  if (err?.code === 'ECONNABORTED') return 'Request timed out';
  if (err?.code === 'ECONNREFUSED') return 'Connection refused';
  if (err?.message) return err.message;
  return 'Unknown error';
}

// POST /api/cross-bot-users/copy - Copy user profile between bots
router.post('/copy', async (req: Request, res: Response) => {
  try {
    const { telegramId, sourceBotId, targetBotId, overwrite } = req.body;

    if (!telegramId || !sourceBotId || !targetBotId) {
      res.status(400).json({ error: 'telegramId, sourceBotId, and targetBotId are required' });
      return;
    }

    if (sourceBotId === targetBotId) {
      res.status(400).json({ error: 'Source and target bot must be different' });
      return;
    }

    const allBots = await getAllBots();
    const sourceBot = allBots.find((b: any) => b.id === sourceBotId && b.status === 'connected');
    const targetBot = allBots.find((b: any) => b.id === targetBotId && b.status === 'connected');

    if (!sourceBot) {
      res.status(404).json({ error: 'Source bot not found or not connected' });
      return;
    }
    if (!targetBot) {
      res.status(404).json({ error: 'Target bot not found or not connected' });
      return;
    }

    // Permission check for non-superadmins
    if (!req.dashboardUser?.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(req.dashboardUser!.telegramId);
      const perms = admin?.botPermissions || [];
      const hasSourceAccess = perms.some((p: any) => p.botId === sourceBotId && p.permissions.includes('users.management'));
      const hasTargetAccess = perms.some((p: any) => p.botId === targetBotId && p.permissions.includes('users.management'));
      if (!hasSourceAccess || !hasTargetAccess) {
        res.status(403).json({ error: 'You need users.management permission on both source and target bots' });
        return;
      }
    }

    // Step 1: Fetch user from source bot
    const sourceApiKey = await getDecryptedApiKey(sourceBotId);
    const headers = {
      'X-Dashboard-API-Key': sourceApiKey,
      'X-Dashboard-User-Id': String(req.dashboardUser?.telegramId || ''),
    };

    let userProfile: any;
    try {
      const fetchUrl = new URL(`/api/users/by-telegram-id/${telegramId}`, sourceBot.apiUrl).toString();
      const response = await axios.get(fetchUrl, { headers, timeout: 10000 });
      userProfile = response.data;
    } catch (err) {
      res.status(404).json({ error: `User not found in source bot: ${extractErrorMessage(err)}` });
      return;
    }

    // Step 2: Import to target bot
    const targetApiKey = await getDecryptedApiKey(targetBotId);
    const targetHeaders = {
      'X-Dashboard-API-Key': targetApiKey,
      'X-Dashboard-User-Id': String(req.dashboardUser?.telegramId || ''),
    };

    const importUrl = new URL('/api/users/import-profile', targetBot.apiUrl).toString();
    const importPayload = {
      ...userProfile,
      overwrite: overwrite ?? false,
    };

    const importResponse = await axios.post(importUrl, importPayload, {
      headers: targetHeaders,
      timeout: 10000,
    });

    const result = importResponse.data;

    if (!result.success && result.error === 'user_exists') {
      res.json({
        success: false,
        error: 'user_exists',
        conflict: { existingUser: result.existingUser },
      });
      return;
    }

    if (!result.success && result.error === 'alias_taken') {
      res.json({
        success: false,
        error: 'alias_taken',
        takenBy: result.takenBy,
      });
      return;
    }

    await logAuditEvent({
      event: 'user.copied_between_bots',
      data: {
        telegramId,
        alias: userProfile.alias,
        sourceBotId,
        sourceBotName: sourceBot.name,
        targetBotId,
        targetBotName: targetBot.name,
        overwritten: !result.created,
      },
      userTelegramId: req.dashboardUser?.telegramId,
      resourceType: 'user',
      resourceId: String(telegramId),
      severity: 'info',
    });

    res.json({
      success: true,
      created: result.created,
      userId: result.userId,
    });
  } catch (error) {
    res.status(500).json({ error: `Failed to copy user: ${extractErrorMessage(error)}` });
  }
});

// DELETE /api/cross-bot-users/permanent-delete - Delete user from specific bots
router.delete('/permanent-delete', async (req: Request, res: Response) => {
  try {
    const { telegramId, botIds } = req.body;

    if (!telegramId || !botIds || !Array.isArray(botIds) || botIds.length === 0) {
      res.status(400).json({ error: 'telegramId and botIds array are required' });
      return;
    }

    const allBots = await getAllBots();
    const connectedBots = allBots.filter((b: any) => b.status === 'connected' && botIds.includes(b.id));

    // Permission check for non-superadmins
    let targetBots = connectedBots;
    if (!req.dashboardUser?.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(req.dashboardUser!.telegramId);
      const perms = admin?.botPermissions || [];
      const allowedBotIds = new Set(perms.filter((p: any) => p.permissions.includes('users.management')).map((p: any) => p.botId));
      targetBots = connectedBots.filter((b: any) => allowedBotIds.has(b.id));
    }

    const results = await Promise.all(
      targetBots.map(async (bot: any) => {
        try {
          const apiKey = await getDecryptedApiKey(bot.id);
          const headers = {
            'X-Dashboard-API-Key': apiKey,
            'X-Dashboard-User-Id': String(req.dashboardUser?.telegramId || ''),
          };

          // First find user by telegram_id to get internal ID
          const searchUrl = new URL(`/api/users/by-telegram-id/${telegramId}`, bot.apiUrl).toString();
          let userId: number;
          try {
            const searchResponse = await axios.get(searchUrl, { headers, timeout: 10000 });
            // The by-telegram-id endpoint returns profile data but not the internal ID
            // We need to search for the user to get their ID
            const usersUrl = new URL('/api/users/search-all', bot.apiUrl).toString();
            const usersResponse = await axios.get(usersUrl, {
              headers,
              params: { search: String(telegramId), limit: 1 },
              timeout: 10000,
            });
            const found = usersResponse.data?.active?.find((u: any) => u.telegramId === telegramId || u.telegram_id === telegramId);
            if (!found) {
              return { botId: bot.id, botName: bot.name, success: false, error: 'User not found' };
            }
            userId = found.id;
          } catch {
            return { botId: bot.id, botName: bot.name, success: false, error: 'User not found' };
          }

          // Call permanent delete endpoint
          const deleteUrl = new URL(`/api/users/${userId}/permanent-delete`, bot.apiUrl).toString();
          const deleteResponse = await axios.delete(deleteUrl, { headers, timeout: 15000 });

          return {
            botId: bot.id,
            botName: bot.name,
            success: true,
            deletedTables: deleteResponse.data.deletedTables,
          };
        } catch (err) {
          return {
            botId: bot.id,
            botName: bot.name,
            success: false,
            error: extractErrorMessage(err),
          };
        }
      })
    );

    await logAuditEvent({
      event: 'user.permanently_deleted_cross_bot',
      data: {
        telegramId,
        results: results.map((r: any) => ({ botId: r.botId, botName: r.botName, success: r.success, error: r.error })),
      },
      userTelegramId: req.dashboardUser?.telegramId,
      resourceType: 'user',
      resourceId: String(telegramId),
      severity: 'critical',
    });

    res.json({ results });
  } catch (error) {
    res.status(500).json({ error: `Failed to delete user: ${extractErrorMessage(error)}` });
  }
});

export default router;
```

- [ ] **Step 2: Commit**

```bash
git add dashboard/server/routes/crossBotUserManagementRoutes.ts
git commit -m "feat: add cross-bot user copy and permanent delete dashboard routes"
```

---

### Task 5: Dashboard Backend — Register Routes

**Files:**
- Modify: `dashboard/server/index.ts`

- [ ] **Step 1: Add import and mount**

Add to the imports section (after the `crossBotUserSearchRoutes` import):

```typescript
import crossBotUserManagementRoutes from './routes/crossBotUserManagementRoutes.js';
```

Add the mount after the `cross-bot-users` search route (after line 169 `app.use('/api/cross-bot-users', apiRateLimiter, crossBotUserSearchRoutes);`):

```typescript
  // Cross-bot user management (copy between bots, permanent delete)
  app.use('/api/cross-bot-users', csrfProtection, apiRateLimiter, crossBotUserManagementRoutes);
```

Note: The search routes and management routes both mount on `/api/cross-bot-users` but use different HTTP methods/paths, so they won't conflict. The search route handles `GET /search`, while management handles `POST /copy` and `DELETE /permanent-delete`.

- [ ] **Step 2: Commit**

```bash
git add dashboard/server/index.ts
git commit -m "feat: register cross-bot user management routes"
```

---

### Task 6: Dashboard Frontend — API Functions

**Files:**
- Modify: `dashboard/src/api/crossBotApi.ts`
- Modify: `dashboard/src/api/userApi.ts`
- Modify: `dashboard/src/api/client.ts`

- [ ] **Step 1: Add cross-bot copy and delete functions to crossBotApi.ts**

Append to the end of `dashboard/src/api/crossBotApi.ts`:

```typescript
// ---------------------------------------------------------------------------
// Cross-Bot User Management
// ---------------------------------------------------------------------------

export interface CopyUserRequest {
  telegramId: number;
  sourceBotId: string;
  targetBotId: string;
  overwrite: boolean;
}

export interface CopyUserResponse {
  success: boolean;
  created?: boolean;
  userId?: number;
  error?: string;
  conflict?: { existingUser: { id: number; alias: string; reputation: number } };
  takenBy?: { id: number; telegramId: number };
}

export async function copyUserToBot(req: CopyUserRequest): Promise<CopyUserResponse> {
  const { data } = await api.post('/cross-bot-users/copy', req);
  return data;
}

export interface PermanentDeleteRequest {
  telegramId: number;
  botIds: string[];
}

export interface PermanentDeleteResult {
  botId: string;
  botName: string;
  success: boolean;
  error?: string;
  deletedTables?: Record<string, number>;
}

export interface PermanentDeleteResponse {
  results: PermanentDeleteResult[];
}

export async function permanentDeleteUserCrossBot(req: PermanentDeleteRequest): Promise<PermanentDeleteResponse> {
  const { data } = await api.delete('/cross-bot-users/permanent-delete', { data: req });
  return data;
}
```

- [ ] **Step 2: Add single-bot permanent delete to userApi.ts**

Append after the existing `deleteUser` function (around line 246) in `dashboard/src/api/userApi.ts`:

```typescript
export async function permanentDeleteUser(id: number): Promise<{ success: boolean; deletedTables: Record<string, number> }> {
  const { data } = await getBotApi().delete(`/users/${id}/permanent-delete`);
  return data;
}
```

- [ ] **Step 3: Re-export new functions from client.ts**

Add to the re-exports in `dashboard/src/api/client.ts`. Check the existing exports from crossBotApi and add:

```typescript
export { copyUserToBot, permanentDeleteUserCrossBot } from './crossBotApi';
export type { CopyUserRequest, CopyUserResponse, PermanentDeleteRequest, PermanentDeleteResult, PermanentDeleteResponse } from './crossBotApi';
```

And check that `permanentDeleteUser` is accessible via client.ts (it's likely already re-exported from userApi).

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/api/crossBotApi.ts dashboard/src/api/userApi.ts dashboard/src/api/client.ts
git commit -m "feat: add API client functions for user copy and permanent delete"
```

---

### Task 7: Dashboard Frontend — CopyToBotModal Component

**Files:**
- Create: `dashboard/src/components/userDetail/CopyToBotModal.tsx`

A modal for copying the current user to another bot. Shows a target bot dropdown, handles conflict flow with overwrite confirmation.

- [ ] **Step 1: Create CopyToBotModal.tsx**

```tsx
// dashboard/src/components/userDetail/CopyToBotModal.tsx
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useBot } from '../../context/BotContext';
import { copyUserToBot } from '../../api/client';
import type { CopyUserResponse } from '../../api/client';

interface CopyToBotModalProps {
  telegramId: number;
  alias: string;
  onClose: () => void;
}

export default function CopyToBotModal({ telegramId, alias, onClose }: CopyToBotModalProps) {
  const { bots, currentBot } = useBot();
  const [targetBotId, setTargetBotId] = useState('');
  const [conflict, setConflict] = useState<CopyUserResponse['conflict'] | null>(null);
  const [successMessage, setSuccessMessage] = useState('');

  const availableBots = bots.filter(b => b.id !== currentBot?.id && b.status === 'connected');

  const copyMutation = useMutation({
    mutationFn: (overwrite: boolean) => copyUserToBot({
      telegramId,
      sourceBotId: currentBot!.id,
      targetBotId,
      overwrite,
    }),
    onSuccess: (data) => {
      if (!data.success && data.error === 'user_exists' && data.conflict) {
        setConflict(data.conflict);
        return;
      }
      if (!data.success && data.error === 'alias_taken') {
        return; // error shown via mutation state
      }
      const targetBot = bots.find(b => b.id === targetBotId);
      setSuccessMessage(`User copied to ${targetBot?.lobbyName || targetBot?.name || 'target bot'}`);
      setConflict(null);
    },
  });

  const errorMessage = copyMutation.data?.error === 'alias_taken'
    ? `Alias "${alias}" is already taken by a different user in the target bot`
    : copyMutation.error
      ? (copyMutation.error as any)?.response?.data?.error || 'Failed to copy user'
      : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <h3 className="text-[16px] font-semibold text-white mb-4">Copy User to Bot</h3>

        {successMessage ? (
          <>
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[13px] mb-4">
              {successMessage}
            </div>
            <button onClick={onClose} className="w-full px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
              Close
            </button>
          </>
        ) : conflict ? (
          <>
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[13px] mb-4">
              <p className="font-medium mb-1">User already exists in target bot</p>
              <p>Alias: <span className="font-mono">{conflict.existingUser.alias}</span> (Rep: {conflict.existingUser.reputation})</p>
              <p className="mt-2">Overwrite their profile data?</p>
            </div>
            {errorMessage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">{errorMessage}</div>
            )}
            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
                Cancel
              </button>
              <button
                onClick={() => copyMutation.mutate(true)}
                disabled={copyMutation.isPending}
                className="flex-1 px-4 py-2.5 bg-amber-500 text-white text-[13px] font-medium rounded-lg hover:bg-amber-600 disabled:opacity-50 transition-all"
              >
                {copyMutation.isPending ? 'Copying...' : 'Overwrite'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[13px] text-[var(--color-text-secondary)] mb-4">
              Copy <span className="font-medium text-white">{alias}</span> (ID: {telegramId}) to another bot.
            </p>

            <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">
              Target Bot
            </label>
            <select
              value={targetBotId}
              onChange={(e) => setTargetBotId(e.target.value)}
              className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="">Select a bot...</option>
              {availableBots.map(bot => (
                <option key={bot.id} value={bot.id}>{bot.lobbyName || bot.name}</option>
              ))}
            </select>

            {errorMessage && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">{errorMessage}</div>
            )}

            <div className="flex gap-3">
              <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
                Cancel
              </button>
              <button
                onClick={() => copyMutation.mutate(false)}
                disabled={!targetBotId || copyMutation.isPending}
                className="flex-1 px-4 py-2.5 bg-blue-500 text-white text-[13px] font-medium rounded-lg hover:bg-blue-600 disabled:opacity-50 transition-all"
              >
                {copyMutation.isPending ? 'Copying...' : 'Copy'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add dashboard/src/components/userDetail/CopyToBotModal.tsx
git commit -m "feat: add CopyToBotModal component"
```

---

### Task 8: Dashboard Frontend — PermanentDeleteModal Component

**Files:**
- Create: `dashboard/src/components/userDetail/PermanentDeleteModal.tsx`

A modal with a danger confirmation that requires typing the user's alias to enable the delete button.

- [ ] **Step 1: Create PermanentDeleteModal.tsx**

```tsx
// dashboard/src/components/userDetail/PermanentDeleteModal.tsx
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { permanentDeleteUser } from '../../api/client';

interface PermanentDeleteModalProps {
  userId: number;
  alias: string;
  onClose: () => void;
  onDeleted: () => void;
}

export default function PermanentDeleteModal({ userId, alias, onClose, onDeleted }: PermanentDeleteModalProps) {
  const [confirmAlias, setConfirmAlias] = useState('');

  const deleteMutation = useMutation({
    mutationFn: () => permanentDeleteUser(userId),
    onSuccess: () => onDeleted(),
  });

  const isConfirmed = confirmAlias === alias;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-2xl p-6 w-full max-w-md shadow-2xl">
        <h3 className="text-[16px] font-semibold text-red-400 mb-4">Permanently Delete User</h3>

        <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-300 text-[13px] mb-4">
          <p className="font-medium mb-1">This action cannot be undone.</p>
          <p>This will permanently erase all data for <span className="font-mono font-medium text-white">{alias}</span> including messages, blocks, warnings, bans, and all moderation history.</p>
        </div>

        <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">
          Type <span className="font-mono text-red-400">{alias}</span> to confirm
        </label>
        <input
          type="text"
          value={confirmAlias}
          onChange={(e) => setConfirmAlias(e.target.value)}
          placeholder={alias}
          className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white mb-4 focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-500/50"
          autoFocus
        />

        {deleteMutation.isError && (
          <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">
            {(deleteMutation.error as any)?.response?.data?.error || 'Failed to delete user'}
          </div>
        )}

        <div className="flex gap-3">
          <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">
            Cancel
          </button>
          <button
            onClick={() => deleteMutation.mutate()}
            disabled={!isConfirmed || deleteMutation.isPending}
            className="flex-1 px-4 py-2.5 bg-red-500 text-white text-[13px] font-medium rounded-lg hover:bg-red-600 disabled:opacity-50 transition-all"
          >
            {deleteMutation.isPending ? 'Deleting...' : 'Permanently Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add dashboard/src/components/userDetail/PermanentDeleteModal.tsx
git commit -m "feat: add PermanentDeleteModal component"
```

---

### Task 9: Dashboard Frontend — Wire Up UserDetailPage

**Files:**
- Modify: `dashboard/src/pages/UserDetailPage.tsx`
- Modify: `dashboard/src/components/userDetail/DashboardActions.tsx`

Add "Copy to Bot" and "Permanently Delete" buttons to DashboardActions, and wire modal state + navigation in UserDetailPage.

- [ ] **Step 1: Update DashboardActions.tsx**

Add new props and buttons. The updated props interface:

```typescript
interface DashboardActionsProps {
  userId: number;
  telegramId: number;
  alias: string;
  isApproved?: boolean;
  isMultiBot: boolean;
  resetQuotaMutation: UseMutationResult<unknown, Error, void>;
  requireReapprovalMutation: UseMutationResult<unknown, Error, void>;
  onShowMessageModal: () => void;
  onShowReplaceTelegramIdModal: () => void;
  onShowCopyModal: () => void;
  onShowPermanentDeleteModal: () => void;
}
```

Add `telegramId`, `alias`, `isMultiBot`, `onShowCopyModal`, and `onShowPermanentDeleteModal` to destructured props.

Add "Copy to Bot" button (visible only when `isMultiBot` is true) after the "Replace Telegram ID" button:

```tsx
{/* Copy to Bot */}
{isMultiBot && (
  <button
    onClick={onShowCopyModal}
    className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-blue-500/10 hover:border-blue-500/20 transition-all group"
  >
    <div className="w-7 h-7 bg-blue-500/10 rounded-md flex items-center justify-center">
      <svg className="w-3.5 h-3.5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
      </svg>
    </div>
    <span className="text-[13px] font-medium text-slate-300 group-hover:text-blue-300 transition-colors">Copy to Bot</span>
  </button>
)}
```

Add "Permanently Delete" button at the very end, after the Require Reapproval section, as a danger zone:

```tsx
{/* Danger Zone - Permanent Delete */}
<div className="mt-4 pt-4 border-t border-red-500/10">
  <button
    onClick={onShowPermanentDeleteModal}
    className="w-full flex items-center gap-3 px-3 py-2.5 bg-red-500/5 border border-red-500/15 rounded-lg hover:bg-red-500/10 hover:border-red-500/30 transition-all group"
  >
    <div className="w-7 h-7 bg-red-500/10 rounded-md flex items-center justify-center">
      <svg className="w-3.5 h-3.5 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
      </svg>
    </div>
    <span className="text-[13px] font-medium text-red-400 group-hover:text-red-300 transition-colors">Permanently Delete</span>
  </button>
</div>
```

- [ ] **Step 2: Update UserDetailPage.tsx**

Add imports:

```typescript
import CopyToBotModal from '../components/userDetail/CopyToBotModal';
import PermanentDeleteModal from '../components/userDetail/PermanentDeleteModal';
import { useBot } from '../context/BotContext';
```

Add state (after existing modal states around line 63):

```typescript
const [showCopyModal, setShowCopyModal] = useState(false);
const [showPermanentDeleteModal, setShowPermanentDeleteModal] = useState(false);
```

Add `useBot` hook (after `useAuth`):

```typescript
const { isMultiBot } = useBot();
```

Update the DashboardActions component render (around line 343-350) to pass new props:

```tsx
<DashboardActions
  userId={Number(id)}
  telegramId={user.telegramId}
  alias={user.alias}
  isApproved={user?.isApproved ?? undefined}
  isMultiBot={isMultiBot}
  resetQuotaMutation={resetQuotaMutation}
  requireReapprovalMutation={requireReapprovalMutation}
  onShowMessageModal={() => setShowMessageModal(true)}
  onShowReplaceTelegramIdModal={() => setShowReplaceTelegramIdModal(true)}
  onShowCopyModal={() => setShowCopyModal(true)}
  onShowPermanentDeleteModal={() => setShowPermanentDeleteModal(true)}
/>
```

Add modals at the end of the modals section (after the Replace Telegram ID modal, before the final `</div>`):

```tsx
{showCopyModal && user && (
  <CopyToBotModal
    telegramId={user.telegramId}
    alias={user.alias}
    onClose={() => setShowCopyModal(false)}
  />
)}

{showPermanentDeleteModal && user && (
  <PermanentDeleteModal
    userId={Number(id)}
    alias={user.alias}
    onClose={() => setShowPermanentDeleteModal(false)}
    onDeleted={() => navigate('/users')}
  />
)}
```

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/userDetail/DashboardActions.tsx dashboard/src/pages/UserDetailPage.tsx
git commit -m "feat: wire copy-to-bot and permanent delete into user detail page"
```

---

### Task 10: Dashboard Frontend — CrossBotUsersPage Actions

**Files:**
- Modify: `dashboard/src/pages/CrossBotUsersPage.tsx`

Add an "Actions" column to the search results table with a dropdown menu for Copy to Bot and Permanently Delete. The modals are inlined in the page (not separate components) to keep it simple. The cross-bot modals need source/target bot selection (for copy) and bot checkboxes (for delete), which differs from the user detail page modals.

- [ ] **Step 1: Update CrossBotUsersPage.tsx**

Replace the entire file content. Key changes:
- Add `Actions` column header to the table
- Add action dropdown to each `UserRow` with "Copy to Bot" and "Permanently Delete" options
- Add inline modal states for copy and delete flows
- Copy modal has source + target bot dropdowns
- Delete modal has bot checkboxes + alias confirmation

The `UserRow` component gets new props: `onCopy(user)` and `onDelete(user)`. Two new modal components are added inline: `CrossBotCopyModal` and `CrossBotDeleteModal`.

```tsx
// Full file: dashboard/src/pages/CrossBotUsersPage.tsx
import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { searchCrossBotUsers, copyUserToBot, permanentDeleteUserCrossBot, type CrossBotUser, type CopyUserResponse } from '../api/client';
import { useBot } from '../context/BotContext';
import { PageHeader } from '../components/ui';

export default function CrossBotUsersPage() {
 const [search, setSearch] = useState('');
 const [debouncedSearch, setDebouncedSearch] = useState('');
 const [copyTarget, setCopyTarget] = useState<CrossBotUser | null>(null);
 const [deleteTarget, setDeleteTarget] = useState<CrossBotUser | null>(null);

 useEffect(() => {
  if (search.length < 2) {
   setDebouncedSearch('');
   return;
  }
  const timer = setTimeout(() => setDebouncedSearch(search), 400);
  return () => clearTimeout(timer);
 }, [search]);

 const { data, isLoading, isFetching } = useQuery({
  queryKey: ['cross-bot-users', debouncedSearch],
  queryFn: () => searchCrossBotUsers(debouncedSearch),
  enabled: debouncedSearch.length >= 2,
 });

 const users = data?.users || [];
 const perBot = data?.perBot || [];
 const botsSearched = data?.botsSearched || 0;
 const hasResults = debouncedSearch.length >= 2 && !isLoading;
 const botsWithErrors = perBot.filter(b => b.error);

 return (
  <div className="space-y-6">
   <PageHeader
    title="User Search"
    description="Search for users across all connected bots"
    accentColor="var(--color-section-analytics)"
   />

   {/* Search input */}
   <div className="glass-panel rounded-2xl p-5">
    <div className="relative">
     <svg className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
     </svg>
     <input
      type="text"
      value={search}
      onChange={(e) => setSearch(e.target.value)}
      placeholder="Search by alias, username, name, or Telegram ID..."
      className="w-full pl-12 pr-4 py-3 border border-white/[0.06] rounded-xl bg-[var(--color-surface-secondary)] text-[15px] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)] focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500/50"
      autoFocus
     />
     {isFetching && (
      <div className="absolute right-4 top-1/2 -translate-y-1/2">
       <div className="w-5 h-5 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
      </div>
     )}
    </div>
    {search.length > 0 && search.length < 2 && (
     <p className="text-[13px] text-[var(--color-text-tertiary)] mt-2">Type at least 2 characters to search</p>
    )}
   </div>

   {/* Bot search summary */}
   {hasResults && (
    <div className="flex items-center gap-3 text-[13px] text-[var(--color-text-secondary)]">
     <span>
      {users.length} user{users.length !== 1 ? 's' : ''} found across {botsSearched} bot{botsSearched !== 1 ? 's' : ''}
     </span>
     {botsWithErrors.length > 0 && (
      <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-amber-500/15 text-amber-400">
       {botsWithErrors.length} bot{botsWithErrors.length !== 1 ? 's' : ''} unreachable
      </span>
     )}
    </div>
   )}

   {/* Results */}
   {hasResults && users.length > 0 && (
    <div className="glass-panel rounded-2xl overflow-hidden">
     <table className="w-full">
      <thead>
       <tr className="border-b border-white/[0.06]">
        <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">User</th>
        <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">Telegram</th>
        <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">Bots</th>
        <th className="text-center px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-28">Status</th>
        <th className="text-right px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-24">Rep</th>
        <th className="text-center px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-20">Actions</th>
       </tr>
      </thead>
      <tbody>
       {users.map((user) => (
        <UserRow key={`${user.telegramId}`} user={user} onCopy={setCopyTarget} onDelete={setDeleteTarget} />
       ))}
      </tbody>
     </table>
    </div>
   )}

   {/* Empty state */}
   {hasResults && users.length === 0 && (
    <div className="glass-panel rounded-2xl p-12 text-center">
     <div className="w-16 h-16 bg-[var(--color-surface-tertiary)] rounded-2xl flex items-center justify-center mx-auto mb-4">
      <svg className="w-8 h-8 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
       <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
      </svg>
     </div>
     <p className="text-[15px] text-[var(--color-text-secondary)]">No users found matching &quot;{debouncedSearch}&quot;</p>
     <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">Try a different search term</p>
    </div>
   )}

   {/* Initial state */}
   {!hasResults && debouncedSearch.length < 2 && !isLoading && (
    <div className="glass-panel rounded-2xl p-12 text-center">
     <div className="w-16 h-16 bg-blue-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4">
      <svg className="w-8 h-8 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
       <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
      </svg>
     </div>
     <p className="text-[15px] text-[var(--color-text-secondary)]">Search for a user across all bots</p>
     <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">Enter an alias, username, name, or Telegram ID</p>
    </div>
   )}

   {/* Copy Modal */}
   {copyTarget && (
    <CrossBotCopyModal user={copyTarget} onClose={() => setCopyTarget(null)} />
   )}

   {/* Delete Modal */}
   {deleteTarget && (
    <CrossBotDeleteModal user={deleteTarget} onClose={() => setDeleteTarget(null)} />
   )}
  </div>
 );
}

// ---------------------------------------------------------------------------
// UserRow with action menu
// ---------------------------------------------------------------------------

function UserRow({ user, onCopy, onDelete }: { user: CrossBotUser; onCopy: (u: CrossBotUser) => void; onDelete: (u: CrossBotUser) => void }) {
 const rankEmoji = getRankEmoji(user.reputation);
 const displayName = user.firstName
  ? `${user.firstName}${user.lastName ? ` ${user.lastName}` : ''}`
  : null;
 const [menuOpen, setMenuOpen] = useState(false);
 const menuRef = useRef<HTMLDivElement>(null);

 useEffect(() => {
  if (!menuOpen) return;
  const handler = (e: MouseEvent) => {
   if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
  };
  document.addEventListener('mousedown', handler);
  return () => document.removeEventListener('mousedown', handler);
 }, [menuOpen]);

 return (
  <tr className="border-b border-white/[0.04] last:border-0 hover:bg-[var(--color-surface-secondary)]/50 transition-colors">
   <td className="px-5 py-3.5">
    <div>
     <div className="flex items-center gap-1.5">
      <span className="text-[14px]">{rankEmoji}</span>
      <span className="text-[14px] font-medium text-[var(--color-text-primary)]">{user.alias}</span>
     </div>
     {displayName && (
      <p className="text-[12px] text-[var(--color-text-tertiary)] mt-0.5">{displayName}</p>
     )}
    </div>
   </td>
   <td className="px-5 py-3.5">
    <div>
     <span className="text-[14px] tabular-nums text-[var(--color-text-primary)]">{user.telegramId}</span>
     {user.username && (
      <p className="text-[12px] text-[var(--color-text-tertiary)] mt-0.5">@{user.username}</p>
     )}
    </div>
   </td>
   <td className="px-5 py-3.5">
    <div className="flex flex-wrap gap-1.5">
     {user.bots.map((bot) => (
      <span
       key={bot.botId}
       className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-blue-500/10 text-blue-400 border border-blue-200/50"
      >
       {bot.lobbyName || bot.botName}
      </span>
     ))}
    </div>
   </td>
   <td className="px-5 py-3.5 text-center">
    <div className="flex items-center justify-center gap-1.5">
     {user.isBanned && (
      <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-red-500/15 text-red-400">
       Banned
      </span>
     )}
     {user.isWhitelisted && (
      <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-green-500/15 text-green-400">
       WL
      </span>
     )}
     {!user.isBanned && !user.isWhitelisted && (
      <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]">
       Active
      </span>
     )}
    </div>
   </td>
   <td className="px-5 py-3.5 text-right">
    <span className="text-[14px] tabular-nums font-medium text-[var(--color-text-primary)]">{user.reputation}</span>
   </td>
   <td className="px-5 py-3.5 text-center">
    <div className="relative" ref={menuRef}>
     <button
      onClick={() => setMenuOpen(!menuOpen)}
      className="p-1.5 rounded-lg hover:bg-white/[0.08] transition-colors"
     >
      <svg className="w-4 h-4 text-[var(--color-text-secondary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
       <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01" />
      </svg>
     </button>
     {menuOpen && (
      <div className="absolute right-0 top-full mt-1 w-44 bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-lg shadow-xl z-10 py-1">
       <button
        onClick={() => { onCopy(user); setMenuOpen(false); }}
        className="w-full text-left px-3 py-2 text-[13px] text-slate-300 hover:bg-blue-500/10 hover:text-blue-300 transition-colors"
       >
        Copy to Bot
       </button>
       <button
        onClick={() => { onDelete(user); setMenuOpen(false); }}
        className="w-full text-left px-3 py-2 text-[13px] text-red-400 hover:bg-red-500/10 hover:text-red-300 transition-colors"
       >
        Permanently Delete
       </button>
      </div>
     )}
    </div>
   </td>
  </tr>
 );
}

// ---------------------------------------------------------------------------
// Cross-Bot Copy Modal
// ---------------------------------------------------------------------------

function CrossBotCopyModal({ user, onClose }: { user: CrossBotUser; onClose: () => void }) {
 const { bots } = useBot();
 const connectedBots = bots.filter(b => b.status === 'connected');
 const [sourceBotId, setSourceBotId] = useState(user.bots[0]?.botId || '');
 const [targetBotId, setTargetBotId] = useState('');
 const [conflict, setConflict] = useState<CopyUserResponse['conflict'] | null>(null);
 const [successMessage, setSuccessMessage] = useState('');

 const copyMutation = useMutation({
  mutationFn: (overwrite: boolean) => copyUserToBot({
   telegramId: user.telegramId,
   sourceBotId,
   targetBotId,
   overwrite,
  }),
  onSuccess: (data) => {
   if (!data.success && data.error === 'user_exists' && data.conflict) {
    setConflict(data.conflict);
    return;
   }
   if (!data.success) return;
   const target = connectedBots.find(b => b.id === targetBotId);
   setSuccessMessage(`User copied to ${target?.lobbyName || target?.name || 'target bot'}`);
   setConflict(null);
  },
 });

 const errorMessage = copyMutation.data?.error === 'alias_taken'
  ? `Alias "${user.alias}" is already taken by a different user in the target bot`
  : copyMutation.error
   ? (copyMutation.error as any)?.response?.data?.error || 'Failed to copy user'
   : null;

 return (
  <div className="fixed inset-0 z-50 flex items-center justify-center">
   <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
   <div className="relative bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-2xl p-6 w-full max-w-md shadow-2xl">
    <h3 className="text-[16px] font-semibold text-white mb-4">Copy User to Bot</h3>

    {successMessage ? (
     <>
      <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[13px] mb-4">{successMessage}</div>
      <button onClick={onClose} className="w-full px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">Close</button>
     </>
    ) : conflict ? (
     <>
      <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[13px] mb-4">
       <p className="font-medium mb-1">User already exists in target bot</p>
       <p>Alias: <span className="font-mono">{conflict.existingUser.alias}</span> (Rep: {conflict.existingUser.reputation})</p>
       <p className="mt-2">Overwrite their profile data?</p>
      </div>
      {errorMessage && <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">{errorMessage}</div>}
      <div className="flex gap-3">
       <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">Cancel</button>
       <button onClick={() => copyMutation.mutate(true)} disabled={copyMutation.isPending} className="flex-1 px-4 py-2.5 bg-amber-500 text-white text-[13px] font-medium rounded-lg hover:bg-amber-600 disabled:opacity-50 transition-all">
        {copyMutation.isPending ? 'Copying...' : 'Overwrite'}
       </button>
      </div>
     </>
    ) : (
     <>
      <p className="text-[13px] text-[var(--color-text-secondary)] mb-4">
       Copy <span className="font-medium text-white">{user.alias}</span> (ID: {user.telegramId}) between bots.
      </p>

      <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">Source Bot</label>
      <select value={sourceBotId} onChange={(e) => { setSourceBotId(e.target.value); if (e.target.value === targetBotId) setTargetBotId(''); }}
       className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
       {user.bots.map(bot => (
        <option key={bot.botId} value={bot.botId}>{bot.lobbyName || bot.botName}</option>
       ))}
      </select>

      <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">Target Bot</label>
      <select value={targetBotId} onChange={(e) => setTargetBotId(e.target.value)}
       className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white mb-4 focus:outline-none focus:ring-2 focus:ring-blue-500/30">
       <option value="">Select a bot...</option>
       {connectedBots.filter(b => b.id !== sourceBotId).map(bot => (
        <option key={bot.id} value={bot.id}>{bot.lobbyName || bot.name}</option>
       ))}
      </select>

      {errorMessage && <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">{errorMessage}</div>}

      <div className="flex gap-3">
       <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">Cancel</button>
       <button onClick={() => copyMutation.mutate(false)} disabled={!sourceBotId || !targetBotId || copyMutation.isPending}
        className="flex-1 px-4 py-2.5 bg-blue-500 text-white text-[13px] font-medium rounded-lg hover:bg-blue-600 disabled:opacity-50 transition-all">
        {copyMutation.isPending ? 'Copying...' : 'Copy'}
       </button>
      </div>
     </>
    )}
   </div>
  </div>
 );
}

// ---------------------------------------------------------------------------
// Cross-Bot Delete Modal
// ---------------------------------------------------------------------------

function CrossBotDeleteModal({ user, onClose }: { user: CrossBotUser; onClose: () => void }) {
 const [selectedBotIds, setSelectedBotIds] = useState<Set<string>>(new Set());
 const [confirmAlias, setConfirmAlias] = useState('');
 const [successResults, setSuccessResults] = useState<any[] | null>(null);

 const deleteMutation = useMutation({
  mutationFn: () => permanentDeleteUserCrossBot({
   telegramId: user.telegramId,
   botIds: Array.from(selectedBotIds),
  }),
  onSuccess: (data) => setSuccessResults(data.results),
 });

 const toggleBot = (botId: string) => {
  const next = new Set(selectedBotIds);
  if (next.has(botId)) next.delete(botId); else next.add(botId);
  setSelectedBotIds(next);
 };

 const toggleAll = () => {
  if (selectedBotIds.size === user.bots.length) {
   setSelectedBotIds(new Set());
  } else {
   setSelectedBotIds(new Set(user.bots.map(b => b.botId)));
  }
 };

 const isConfirmed = confirmAlias === user.alias && selectedBotIds.size > 0;

 return (
  <div className="fixed inset-0 z-50 flex items-center justify-center">
   <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
   <div className="relative bg-[var(--color-surface-primary)] border border-white/[0.08] rounded-2xl p-6 w-full max-w-md shadow-2xl">
    <h3 className="text-[16px] font-semibold text-red-400 mb-4">Permanently Delete User</h3>

    {successResults ? (
     <>
      <div className="space-y-2 mb-4">
       {successResults.map((r: any) => (
        <div key={r.botId} className={`p-2.5 rounded-lg text-[13px] border ${r.success ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' : 'bg-red-500/10 border-red-500/20 text-red-400'}`}>
         <span className="font-medium">{r.botName}</span>: {r.success ? 'Deleted' : r.error}
        </div>
       ))}
      </div>
      <button onClick={onClose} className="w-full px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">Close</button>
     </>
    ) : (
     <>
      <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-300 text-[13px] mb-4">
       <p className="font-medium mb-1">This action cannot be undone.</p>
       <p>This will permanently erase all data for <span className="font-mono font-medium text-white">{user.alias}</span> from the selected bots.</p>
      </div>

      <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">Delete from</label>
      <div className="space-y-1.5 mb-4">
       <label className="flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-white/[0.04] cursor-pointer">
        <input type="checkbox" checked={selectedBotIds.size === user.bots.length} onChange={toggleAll}
         className="rounded border-white/20 bg-transparent text-red-500 focus:ring-red-500/30" />
        <span className="text-[13px] font-medium text-[var(--color-text-secondary)]">Select All</span>
       </label>
       {user.bots.map(bot => (
        <label key={bot.botId} className="flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-white/[0.04] cursor-pointer">
         <input type="checkbox" checked={selectedBotIds.has(bot.botId)} onChange={() => toggleBot(bot.botId)}
          className="rounded border-white/20 bg-transparent text-red-500 focus:ring-red-500/30" />
         <span className="text-[13px] text-white">{bot.lobbyName || bot.botName}</span>
        </label>
       ))}
      </div>

      <label className="block text-[12px] font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">
       Type <span className="font-mono text-red-400">{user.alias}</span> to confirm
      </label>
      <input type="text" value={confirmAlias} onChange={(e) => setConfirmAlias(e.target.value)} placeholder={user.alias}
       className="w-full px-3 py-2.5 bg-[var(--color-surface-secondary)] border border-white/[0.08] rounded-lg text-[14px] text-white mb-4 focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-500/50" />

      {deleteMutation.isError && (
       <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] mb-4">
        {(deleteMutation.error as any)?.response?.data?.error || 'Failed to delete user'}
       </div>
      )}

      <div className="flex gap-3">
       <button onClick={onClose} className="flex-1 px-4 py-2.5 bg-white/[0.04] border border-white/[0.08] text-[13px] font-medium text-slate-300 rounded-lg hover:bg-white/[0.08] transition-all">Cancel</button>
       <button onClick={() => deleteMutation.mutate()} disabled={!isConfirmed || deleteMutation.isPending}
        className="flex-1 px-4 py-2.5 bg-red-500 text-white text-[13px] font-medium rounded-lg hover:bg-red-600 disabled:opacity-50 transition-all">
        {deleteMutation.isPending ? 'Deleting...' : `Delete from ${selectedBotIds.size} bot${selectedBotIds.size !== 1 ? 's' : ''}`}
       </button>
      </div>
     </>
    )}
   </div>
  </div>
 );
}

function getRankEmoji(reputation: number): string {
 if (reputation >= 1000) return '\u{1F48E}';
 if (reputation >= 500) return '\u{1F3C6}';
 if (reputation >= 200) return '\u{1F947}';
 if (reputation >= 50) return '\u{1F948}';
 return '\u{1F949}';
}
```

- [ ] **Step 2: Commit**

```bash
git add dashboard/src/pages/CrossBotUsersPage.tsx
git commit -m "feat: add copy and permanent delete actions to cross-bot user search"
```

---

### Task 11: Version Bump

**Files:**
- Modify: `package.json`

Per CLAUDE.md, all code changes require a version bump.

- [ ] **Step 1: Bump minor version in package.json**

Read the current version from `package.json` and bump the minor version (new feature).

- [ ] **Step 2: Commit**

```bash
git add package.json
git commit -m "chore: bump version for user copy and permanent delete features"
```

---

### Task 12: Build Verification

- [ ] **Step 1: Build bot TypeScript**

Run: `npm run build`
Expected: Clean compilation with no errors

- [ ] **Step 2: Build dashboard**

Run: `cd dashboard && npm run build`
Expected: Clean Vite build with no errors

- [ ] **Step 3: Fix any build errors found**

If there are type errors or missing imports, fix them and re-run the build.

- [ ] **Step 4: Commit any fixes**

```bash
git add -A
git commit -m "fix: resolve build errors"
```
