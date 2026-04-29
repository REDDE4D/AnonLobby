# Bot Deactivation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow dashboard admins to deactivate bots so they won't start (and self-terminate if started manually), with a toggle in the dashboard UI.

**Architecture:** Dashboard sets `BOT_DEACTIVATED=true` in the bot's `.env` and stores deactivation metadata in MongoDB. The bot process checks this env var at the very top of startup and exits immediately if set. The dashboard also guards the start endpoint and skips deactivated bots in health checks.

**Tech Stack:** TypeScript, Express, Mongoose, React, TanStack React Query, Tailwind CSS

---

### Task 1: Add deactivation fields to MongoDB Bot model

**Files:**
- Modify: `dashboard/server/db/models.ts:20-53` (IBot interface)
- Modify: `dashboard/server/db/models.ts:63-93` (botSchema)

- [ ] **Step 1: Add fields to IBot interface**

In `dashboard/server/db/models.ts`, add three fields to the `IBot` interface after the `crosspostSettings` field (line 52):

```typescript
  // Deactivation
  deactivated: boolean;
  deactivatedAt?: number;
  deactivatedBy?: number;
```

- [ ] **Step 2: Add fields to botSchema**

In the same file, add the schema fields after the `crosspostSettings` line (line 92):

```typescript
  deactivated: { type: Boolean, default: false },
  deactivatedAt: Number,
  deactivatedBy: Number,
```

- [ ] **Step 3: Commit**

```bash
git add dashboard/server/db/models.ts
git commit -m "feat: add deactivation fields to Bot model"
```

---

### Task 2: Add deactivation fields to botRegistry service and API serialization

**Files:**
- Modify: `dashboard/server/services/botRegistry.ts:15-38` (Bot interface)
- Modify: `dashboard/server/services/botRegistry.ts:268+` (docToBot function)
- Modify: `dashboard/server/routes/bots/crudRoutes.ts:48-63` (safeBots mapping)

- [ ] **Step 1: Add fields to Bot interface in botRegistry.ts**

Add after the `bot_token` field (line 37):

```typescript
  // Deactivation
  deactivated?: boolean;
  deactivatedAt?: number;
  deactivatedBy?: number;
```

- [ ] **Step 2: Add fields to docToBot return value**

In the `docToBot` function, add to the return object:

```typescript
    deactivated: doc.deactivated || false,
    deactivatedAt: doc.deactivatedAt,
    deactivatedBy: doc.deactivatedBy,
```

- [ ] **Step 3: Expose deactivated field in GET /api/bots response**

In `dashboard/server/routes/bots/crudRoutes.ts`, add `deactivated: bot.deactivated` to the `safeBots` mapping (around line 61, after the `managed` field):

```typescript
        managed: bot.managed,
        deactivated: bot.deactivated,
```

- [ ] **Step 4: Commit**

```bash
git add dashboard/server/services/botRegistry.ts dashboard/server/routes/bots/crudRoutes.ts
git commit -m "feat: expose bot deactivation fields in registry and API"
```

---

### Task 3: Add deactivate/activate endpoints and guard start endpoint

**Files:**
- Modify: `dashboard/server/services/lifecycleService.ts` (add deactivateBot, activateBot functions)
- Modify: `dashboard/server/routes/bots/lifecycleRoutes.ts` (add routes, guard start)

- [ ] **Step 1: Add deactivateBot function to lifecycleService.ts**

Add after the `stopBot` function (after line 92):

```typescript
/**
 * Deactivate a managed bot: set .env flag and stop processes
 */
export async function deactivateBot(botId: string, deactivatedBy?: number): Promise<void> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  // Set BOT_DEACTIVATED=true in .env
  await updateBotEnvConfig(botId, { BOT_DEACTIVATED: 'true' });

  // Stop PM2 processes
  try {
    execFileSync('pm2', ['stop', bot.pm2BotName, bot.pm2WorkerName], {
      timeout: 15000,
      stdio: 'pipe',
    });
  } catch {
    // Process may not exist, that's ok
  }

  // Update MongoDB
  await BotModel.updateOne({ _id: botId }, {
    $set: {
      deactivated: true,
      deactivatedAt: Math.floor(Date.now() / 1000),
      deactivatedBy: deactivatedBy || undefined,
      updatedAt: Math.floor(Date.now() / 1000),
    },
  });
}

/**
 * Activate a managed bot: remove .env flag (does NOT auto-start)
 */
export async function activateBot(botId: string): Promise<void> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  // Set BOT_DEACTIVATED=false in .env
  await updateBotEnvConfig(botId, { BOT_DEACTIVATED: 'false' });

  // Update MongoDB
  await BotModel.updateOne({ _id: botId }, {
    $set: {
      deactivated: false,
      updatedAt: Math.floor(Date.now() / 1000),
    },
    $unset: {
      deactivatedAt: '',
      deactivatedBy: '',
    },
  });
}

/**
 * Check if a bot is deactivated
 */
export async function isBotDeactivated(botId: string): Promise<boolean> {
  const doc = await BotModel.findOne({ _id: botId }, { deactivated: 1 }).lean();
  return doc?.deactivated === true;
}
```

- [ ] **Step 2: Guard the start endpoint in lifecycleRoutes.ts**

Modify the `POST /:id/start` handler to check deactivation before starting:

```typescript
router.post('/:id/start', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const isDeactivated = await isBotDeactivated(req.params.id);
    if (isDeactivated) {
      res.status(400).json({ error: 'Bot is deactivated. Activate it before starting.' });
      return;
    }
    await startBot(req.params.id);
    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error starting bot:', error);
    res.status(500).json({ error: 'Failed to start bot' });
  }
});
```

Update the imports at the top of `lifecycleRoutes.ts` to include the new functions:

```typescript
import {
  startBot,
  stopBot,
  restartBot,
  getBotProcessStatus,
  getBotLogs,
  getBotEnvConfig,
  updateBotEnvConfig,
  runBotMigrations,
  deleteFullBot,
  deactivateBot,
  activateBot,
  isBotDeactivated,
} from '../../services/lifecycleService.js';
```

- [ ] **Step 3: Add deactivate endpoint**

Add after the restart route (after line 84):

```typescript
/**
 * POST /api/bots/:id/deactivate
 */
router.post('/:id/deactivate', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const botId = req.params.id;
    const bot = await getBotById(botId);

    await deactivateBot(botId, req.dashboardUser?.telegramId);

    if (bot) {
      await logAuditEvent({
        event: 'bot.deactivated',
        resourceType: 'bot',
        resourceId: botId,
        userTelegramId: req.dashboardUser?.telegramId,
        severity: 'warning',
        data: {
          botName: bot.name,
          lobbyName: bot.lobbyName,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error deactivating bot:', error);
    res.status(500).json({ error: 'Failed to deactivate bot' });
  }
});
```

- [ ] **Step 4: Add activate endpoint**

Add after the deactivate route:

```typescript
/**
 * POST /api/bots/:id/activate
 */
router.post('/:id/activate', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const botId = req.params.id;
    const bot = await getBotById(botId);

    await activateBot(botId);

    if (bot) {
      await logAuditEvent({
        event: 'bot.activated',
        resourceType: 'bot',
        resourceId: botId,
        userTelegramId: req.dashboardUser?.telegramId,
        severity: 'info',
        data: {
          botName: bot.name,
          lobbyName: bot.lobbyName,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error activating bot:', error);
    res.status(500).json({ error: 'Failed to activate bot' });
  }
});
```

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/services/lifecycleService.ts dashboard/server/routes/bots/lifecycleRoutes.ts
git commit -m "feat: add deactivate/activate endpoints with start guard"
```

---

### Task 4: Skip deactivated bots in health monitor

**Files:**
- Modify: `dashboard/server/services/healthMonitor.ts:176-189` (runHealthChecks)

- [ ] **Step 1: Filter out deactivated bots in runHealthChecks**

In `dashboard/server/services/healthMonitor.ts`, modify `runHealthChecks` to skip deactivated bots:

```typescript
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
```

The `Bot` type imported from `botRegistry.ts` already has the `deactivated` field from Task 2.

- [ ] **Step 2: Commit**

```bash
git add dashboard/server/services/healthMonitor.ts
git commit -m "feat: skip deactivated bots in health checks"
```

---

### Task 5: Add bot-side startup check

**Files:**
- Modify: `src/bot/index.ts:1-6` (top of file, before existing imports)
- Modify: `src/workers/relayWorker.ts:1-10` (top of file, before existing imports)

- [ ] **Step 1: Add deactivation check to bot entry point**

At the very top of `src/bot/index.ts`, before any imports, add:

```typescript
// Deactivation check — must run before any imports to avoid DB connections
if (process.env.BOT_DEACTIVATED === 'true') {
  console.error('[Bot] Bot is deactivated. Remove BOT_DEACTIVATED from .env or activate via dashboard to start.');
  process.exit(0);
}
```

- [ ] **Step 2: Add deactivation check to relay worker entry point**

At the very top of `src/workers/relayWorker.ts`, before any imports, add:

```typescript
// Deactivation check — must run before any imports to avoid DB connections
if (process.env.BOT_DEACTIVATED === 'true') {
  console.error('[Worker] Bot is deactivated. Remove BOT_DEACTIVATED from .env or activate via dashboard to start.');
  process.exit(0);
}
```

- [ ] **Step 3: Commit**

```bash
git add src/bot/index.ts src/workers/relayWorker.ts
git commit -m "feat: add deactivation self-check at bot/worker startup"
```

---

### Task 6: Add frontend API client functions

**Files:**
- Modify: `dashboard/src/api/botClient.ts:56-69` (Bot interface)
- Modify: `dashboard/src/api/botClient.ts:400-410` (after lifecycle functions)

- [ ] **Step 1: Add deactivated field to frontend Bot interface**

In `dashboard/src/api/botClient.ts`, add to the `Bot` interface after `healthCheckPort` (line 68):

```typescript
  deactivated?: boolean;
```

- [ ] **Step 2: Add deactivate/activate API functions**

After the `restartManagedBot` function (line 409), add:

```typescript
export async function deactivateManagedBot(id: string): Promise<void> {
  await api.post(`/bots/${id}/deactivate`);
}

export async function activateManagedBot(id: string): Promise<void> {
  await api.post(`/bots/${id}/activate`);
}
```

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/api/botClient.ts
git commit -m "feat: add deactivate/activate to frontend API client"
```

---

### Task 7: Add deactivation UI to BotDetailPanel

**Files:**
- Modify: `dashboard/src/components/BotDetailPanel.tsx`

- [ ] **Step 1: Update imports and props**

Add `deactivateManagedBot` and `activateManagedBot` to the imports from `botClient`:

```typescript
import {
 startManagedBot,
 stopManagedBot,
 restartManagedBot,
 deactivateManagedBot,
 activateManagedBot,
 getBotProcesses,
 getBotLogsApi,
 getBotEnvConfigApi,
 updateBotEnvConfigApi,
 runBotMigrationsApi,
 fullDeleteBot,
} from '../api/botClient';
```

Add `deactivated` to the `BotDetailPanelProps` interface:

```typescript
interface BotDetailPanelProps {
 botId: string;
 botStatus: 'connected' | 'disconnected' | 'error' | 'unknown';
 deactivated?: boolean;
 onDeleted: () => void;
}
```

Update the destructuring:

```typescript
export default function BotDetailPanel({ botId, botStatus, deactivated, onDeleted }: BotDetailPanelProps) {
```

- [ ] **Step 2: Add deactivation state and mutations**

Add state for the confirmation dialog after the existing state declarations (after line 55):

```typescript
 const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);
```

Add mutations after the existing mutations (after `restartMutation`):

```typescript
 const deactivateMutation = useMutation({
   mutationFn: () => deactivateManagedBot(botId),
   onSuccess: () => {
     queryClient.invalidateQueries({ queryKey: ['bots'] });
     queryClient.invalidateQueries({ queryKey: ['bot-processes', botId] });
     setShowDeactivateConfirm(false);
   },
 });

 const activateMutation = useMutation({
   mutationFn: () => activateManagedBot(botId),
   onSuccess: () => {
     queryClient.invalidateQueries({ queryKey: ['bots'] });
   },
 });
```

Update `isAnyLoading` to include deactivation mutations:

```typescript
 const isAnyLoading = startMutation.isPending || stopMutation.isPending || restartMutation.isPending || deactivateMutation.isPending || activateMutation.isPending;
```

- [ ] **Step 3: Add deactivation banner and toggle to the UI**

Add a deactivation banner at the top of the processes tab content, right after `{activeTab === 'processes' && (` and before the lifecycle controls `<div className="space-y-4">`:

```typescript
 {activeTab === 'processes' && (
 <div className="space-y-4">
   {/* Deactivation banner */}
   {deactivated && (
     <div className="flex items-center justify-between p-3 bg-red-500/10 border border-red-500/30 rounded-lg">
       <div className="flex items-center gap-2">
         <svg className="w-5 h-5 text-red-400 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
           <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
         </svg>
         <span className="text-sm font-medium text-red-400">Bot is deactivated</span>
       </div>
       <button
         onClick={() => activateMutation.mutate()}
         disabled={isAnyLoading}
         className="px-3 py-1.5 bg-green-500 hover:bg-green-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
       >
         {activateMutation.isPending ? 'Activating...' : 'Activate'}
       </button>
     </div>
   )}

   {/* Lifecycle controls */}
   <div className="flex items-center gap-2">
```

Disable the Start button when deactivated by updating it:

```typescript
     <button
       onClick={() => startMutation.mutate()}
       disabled={isAnyLoading || deactivated}
       title={deactivated ? 'Bot is deactivated. Activate it first.' : undefined}
       className="px-3 py-1.5 bg-green-500 hover:bg-green-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
     >
       Start
     </button>
```

- [ ] **Step 4: Add Deactivate button in the danger zone**

In the danger zone section (around line 276), add a Deactivate button before the Delete Bot button. Replace the existing danger zone with:

```typescript
   {/* Danger zone */}
   <div className="pt-3 border-t border-red-200 border-red-500/20">
     {/* Deactivate */}
     {!deactivated && !showDeleteConfirm && (
       showDeactivateConfirm ? (
         <div className="flex items-center gap-2 mb-3">
           <span className="text-sm text-yellow-400">This will stop the bot and prevent it from starting.</span>
           <button
             onClick={() => deactivateMutation.mutate()}
             disabled={deactivateMutation.isPending}
             className="px-3 py-1.5 bg-yellow-500 hover:bg-yellow-600 text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
           >
             {deactivateMutation.isPending ? 'Deactivating...' : 'Confirm'}
           </button>
           <button
             onClick={() => setShowDeactivateConfirm(false)}
             className="px-3 py-1.5 text-[var(--color-text-secondary)] text-sm"
           >
             Cancel
           </button>
         </div>
       ) : (
         <button
           onClick={() => setShowDeactivateConfirm(true)}
           className="px-3 py-1.5 text-yellow-500 hover:text-yellow-600 border border-yellow-300 hover:bg-yellow-500/10 text-sm rounded-lg font-medium transition-colors mb-3"
         >
           Deactivate Bot
         </button>
       )
     )}

     {/* Delete (existing code below, unchanged) */}
```

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/components/BotDetailPanel.tsx
git commit -m "feat: add deactivate/activate UI to BotDetailPanel"
```

---

### Task 8: Show deactivated badge on BotsPage bot list

**Files:**
- Modify: `dashboard/src/pages/BotsPage.tsx:654-668` (bot info section)
- Modify: `dashboard/src/pages/BotsPage.tsx:734-741` (BotDetailPanel usage)

- [ ] **Step 1: Add "Deactivated" badge to bot list item**

In `dashboard/src/pages/BotsPage.tsx`, in the bot info section (around line 659), add a Deactivated badge after the Managed badge:

```typescript
                 {bot.managed && (
                 <Badge variant="success">Managed</Badge>
                 )}
                 {bot.deactivated && (
                 <Badge variant="danger">Deactivated</Badge>
                 )}
```

- [ ] **Step 2: Pass deactivated prop to BotDetailPanel**

Where `BotDetailPanel` is rendered (around line 736), add the `deactivated` prop:

```typescript
               <BotDetailPanel
                 botId={bot.id}
                 botStatus={bot.status}
                 deactivated={bot.deactivated}
                 onDeleted={() => {
```

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/pages/BotsPage.tsx
git commit -m "feat: show deactivated badge and pass prop to detail panel"
```

---

### Task 9: Build and verify

**Files:** None (verification only)

- [ ] **Step 1: Build the dashboard**

```bash
cd dashboard && npm run build
```

Expected: Build completes with no TypeScript errors.

- [ ] **Step 2: Build the bot**

```bash
cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby && npm run build
```

Expected: Build completes with no TypeScript errors.

- [ ] **Step 3: Bump version in package.json**

Bump the patch version in `package.json` (this is a new feature, so bump minor version).

- [ ] **Step 4: Final commit**

```bash
git add package.json
git commit -m "chore: bump version for bot deactivation feature"
```
