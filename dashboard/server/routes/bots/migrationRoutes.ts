// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Database migration routes for managed bots.
 *
 * Allows moving a bot's database from one PostgreSQL server to another, and
 * checking the status of in-progress migrations.
 */

import { Router, Request, Response } from 'express';
import { requirePermission } from '../../middleware/permissions.js';
import {
  migrateDatabase,
  getDbMigrationJob,
  testDbConnection,
  isMigrationLocked,
} from '../../services/databaseMigrationService.js';
import { getDashboardIO } from '../../socketServer.js';
import { requireManagedBot } from './helpers.js';

const router = Router();

/**
 * GET /api/bots/:id/local-db-info
 * Get local database server info for quick migration to local
 */
router.get('/:id/local-db-info', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const { config: serverConfig } = await import('../../config.js');
    if (!serverConfig.postgresSuperuserUrl) {
      res.status(400).json({ error: 'Local database server not configured (POSTGRES_SUPERUSER_URL)' });
      return;
    }

    // Parse the superuser URL to get host info (don't expose credentials)
    try {
      const parsed = new URL(serverConfig.postgresSuperuserUrl);
      res.json({
        available: true,
        host: parsed.hostname,
        port: parsed.port || '5432',
      });
    } catch {
      res.status(400).json({ error: 'Invalid local database server configuration' });
    }
  } catch (error) {
    console.error('[Bots] Error getting local DB info:', error);
    res.status(500).json({ error: 'Failed to get local database info' });
  }
});

/**
 * POST /api/bots/:id/migrate-database-local
 * Quick migration to the local database server (uses dashboard's POSTGRES_SUPERUSER_URL)
 */
router.post('/:id/migrate-database-local', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    if (isMigrationLocked()) {
      res.status(409).json({ error: 'Another database migration is already in progress' });
      return;
    }

    const { config: serverConfig } = await import('../../config.js');
    if (!serverConfig.postgresSuperuserUrl) {
      res.status(400).json({ error: 'Local database server not configured (POSTGRES_SUPERUSER_URL)' });
      return;
    }

    const { newDbName, newDbUser, newDbPassword } = req.body;
    if (!newDbPassword) {
      res.status(400).json({ error: 'Database password is required' });
      return;
    }

    const io = getDashboardIO();

    const { jobId } = await migrateDatabase(
      req.params.id,
      {
        newSuperuserUrl: serverConfig.postgresSuperuserUrl,
        newDbName,
        newDbUser,
        newDbPassword,
        createNewDatabase: true,
      },
      (callbackJobId, step, stepName, total) => {
        if (io) {
          io.to(`db-migration:${callbackJobId}`).emit('db-migration:progress', {
            jobId: callbackJobId,
            step,
            totalSteps: total,
            stepName,
            status: step === -1 ? 'failed' : step === total ? 'completed' : 'running',
          });
        }
      }
    );

    res.status(202).json({ jobId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to start database migration';
    console.error('[Bots] Error starting local database migration:', error);
    res.status(500).json({ error: message });
  }
});

/**
 * POST /api/bots/:id/test-db-connection
 * Test connection to a target PostgreSQL server before migration
 */
router.post('/:id/test-db-connection', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const { connectionUrl } = req.body;
    if (!connectionUrl) {
      res.status(400).json({ error: 'Connection URL is required' });
      return;
    }

    const result = await testDbConnection(connectionUrl);
    res.json(result);
  } catch (error) {
    console.error('[Bots] Error testing DB connection:', error);
    res.status(500).json({ error: 'Failed to test connection' });
  }
});

/**
 * POST /api/bots/:id/migrate-database
 * Start database migration to a new server
 */
router.post('/:id/migrate-database', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    if (isMigrationLocked()) {
      res.status(409).json({ error: 'Another database migration is already in progress' });
      return;
    }

    const { newSuperuserUrl, newDbName, newDbUser, newDbPassword, createNewDatabase } = req.body;

    if (!newSuperuserUrl) {
      res.status(400).json({ error: 'New superuser connection URL is required' });
      return;
    }
    if (!newDbPassword) {
      res.status(400).json({ error: 'New database password is required' });
      return;
    }

    const io = getDashboardIO();

    const { jobId } = await migrateDatabase(
      req.params.id,
      { newSuperuserUrl, newDbName, newDbUser, newDbPassword, createNewDatabase: createNewDatabase !== false },
      (callbackJobId, step, stepName, total) => {
        if (io) {
          io.to(`db-migration:${callbackJobId}`).emit('db-migration:progress', {
            jobId: callbackJobId,
            step,
            totalSteps: total,
            stepName,
            status: step === -1 ? 'failed' : step === total ? 'completed' : 'running',
          });
        }
      }
    );

    res.status(202).json({ jobId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to start database migration';
    console.error('[Bots] Error starting database migration:', error);
    res.status(500).json({ error: message });
  }
});

/**
 * GET /api/bots/:id/migrate-database/:jobId
 * Get database migration job status
 */
router.get('/:id/migrate-database/:jobId', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const job = await getDbMigrationJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Migration job not found' });
      return;
    }
    res.json(job);
  } catch (error) {
    console.error('[Bots] Error getting migration job:', error);
    res.status(500).json({ error: 'Failed to get migration status' });
  }
});

export default router;
