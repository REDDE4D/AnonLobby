# Phase 6: External Bot Migration - Implementation Specification

**Status:** Not Implemented (Deferred)
**Priority:** Optional (Nice-to-Have)
**Estimated Effort:** 1-2 weeks
**Dependencies:** Phases 3, 4, 5 must be complete

---

## Overview

Phase 6 adds the ability to migrate an existing bot from an external server or database instance into the dashboard. This is useful for:
- Migrating bots from other hosting providers
- Consolidating multiple bot instances
- Moving production bots to new infrastructure
- Disaster recovery and backup restoration

---

## Architecture

### Backend Services

#### `dashboard/server/services/botMigrationService.ts` (New File)

**Functions:**
```typescript
export interface MigrationConfig {
  connectionType: 'api' | 'ssh';
  targetBotId: string;

  // API Connection
  apiUrl?: string;
  apiKey?: string;

  // SSH Connection
  sshHost?: string;
  sshPort?: number;
  sshUser?: string;
  sshPassword?: string;
  sshKeyPath?: string;

  // Migration Options
  migrateDatabase: boolean;
  migrateSettings: boolean;
  migrateMedia: boolean;
  migrateQueueData: boolean;

  // Conflict Resolution
  mergeStrategy: 'keep' | 'overwrite' | 'skip';
}

export interface MigrationJob {
  id: string;
  targetBotId: string;
  sourceType: 'api' | 'ssh';
  status: 'pending' | 'running' | 'completed' | 'failed';
  currentStep: string;
  progress: number; // 0-100
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

/**
 * Start a migration job
 */
export async function startMigration(
  config: MigrationConfig,
  telegramId: number
): Promise<MigrationJob>;

/**
 * Get migration job status
 */
export function getMigrationJob(jobId: string): MigrationJob | null;

/**
 * Migrate database via SSH
 */
async function migrateDatabaseSSH(
  config: MigrationConfig,
  jobId: string
): Promise<void>;

/**
 * Migrate database via API
 */
async function migrateDatabaseAPI(
  config: MigrationConfig,
  jobId: string
): Promise<void>;

/**
 * Validate migration and compare record counts
 */
async function validateMigration(
  sourceDb: string,
  targetDb: string
): Promise<ValidationResult>;
```

**Implementation Details:**

**SSH-based Migration:**
```typescript
// 1. SSH into source server
const ssh = new NodeSSH();
await ssh.connect({
  host: config.sshHost,
  port: config.sshPort,
  username: config.sshUser,
  password: config.sshPassword,
  privateKey: config.sshKeyPath ? fs.readFileSync(config.sshKeyPath) : undefined,
});

// 2. Dump source database
const dumpCommand = `pg_dump -h localhost -U ${sourceUser} -d ${sourceDb} -F c -f /tmp/migration_${jobId}.dump`;
await ssh.execCommand(dumpCommand);

// 3. Transfer dump file
await ssh.getFile(`/tmp/migration_${jobId}.dump`, `/tmp/migration_${jobId}.dump`);

// 4. Restore to target database
execSync(`pg_restore -h localhost -U ${targetUser} -d ${targetDb} -c /tmp/migration_${jobId}.dump`);

// 5. Cleanup
await ssh.execCommand(`rm /tmp/migration_${jobId}.dump`);
fs.unlinkSync(`/tmp/migration_${jobId}.dump`);
```

**API-based Migration:**
```typescript
// 1. Fetch data from source API
const tables = ['users', 'messages', 'approvals', 'blocks', 'flags'];
for (const table of tables) {
  const response = await axios.get(`${config.apiUrl}/export/${table}`, {
    headers: { 'X-API-Key': config.apiKey },
  });

  // 2. Insert into target database
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: targetDatabaseUrl });
  await client.connect();

  for (const row of response.data.rows) {
    // Handle conflicts based on mergeStrategy
    if (config.mergeStrategy === 'skip') {
      // INSERT ... ON CONFLICT DO NOTHING
    } else if (config.mergeStrategy === 'overwrite') {
      // INSERT ... ON CONFLICT DO UPDATE
    }
  }

  await client.end();
}
```

**Progress Tracking:**
```typescript
async function updateJobProgress(jobId: string, step: string, progress: number) {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  db.prepare(`
    UPDATE migration_jobs
    SET current_step = ?, progress = ?, updated_at = ?
    WHERE id = ?
  `).run(step, progress, now, jobId);
}

// Usage:
await updateJobProgress(jobId, 'Dumping source database', 20);
await updateJobProgress(jobId, 'Transferring data', 50);
await updateJobProgress(jobId, 'Restoring to target', 80);
await updateJobProgress(jobId, 'Validating migration', 95);
```

---

### Backend Routes

#### `dashboard/server/routes/importRoutes.ts` (Add Routes)

```typescript
/**
 * POST /api/bots/:id/start-migration
 * Start external bot migration
 * CSRF protected
 */
router.post('/:id/start-migration', requireManagedBot, csrfProtection, async (req, res) => {
  try {
    const { id } = req.params;
    const config: MigrationConfig = req.body;

    const telegramId = (req as any).dashboardUser?.telegramId;
    if (!telegramId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    const job = await startMigration(config, telegramId);
    res.json(job);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/bots/migration-jobs/:jobId
 * Get migration job status
 */
router.get('/migration-jobs/:jobId', (req, res) => {
  try {
    const { jobId } = req.params;
    const job = getMigrationJob(jobId);

    if (!job) {
      return res.status(404).json({ error: 'Migration job not found' });
    }

    res.json(job);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/bots/:id/test-migration-connection
 * Test connection to source before migration
 */
router.post('/:id/test-migration-connection', csrfProtection, async (req, res) => {
  try {
    const { connectionType, apiUrl, apiKey, sshHost, sshUser, sshPassword } = req.body;

    if (connectionType === 'api') {
      const response = await axios.get(`${apiUrl}/health`, {
        headers: { 'X-API-Key': apiKey },
        timeout: 5000,
      });
      res.json({ success: true, message: 'API connection successful' });
    } else if (connectionType === 'ssh') {
      const ssh = new NodeSSH();
      await ssh.connect({ host: sshHost, username: sshUser, password: sshPassword });
      await ssh.dispose();
      res.json({ success: true, message: 'SSH connection successful' });
    }
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});
```

---

### Frontend Components

#### `dashboard/src/components/import/ImportWizard.tsx` (New File)

**Multi-step wizard component:**

```typescript
interface ImportWizardProps {
  botId: string;
  onClose: () => void;
  onSuccess: () => void;
}

export default function ImportWizard({ botId, onClose, onSuccess }: ImportWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [config, setConfig] = useState<MigrationConfig>({
    connectionType: 'api',
    targetBotId: botId,
    migrateDatabase: true,
    migrateSettings: true,
    migrateMedia: false,
    migrateQueueData: false,
    mergeStrategy: 'skip',
  });

  // Steps:
  // 1. Connection Type & Credentials
  // 2. Data Selection
  // 3. Conflict Resolution
  // 4. Review & Confirm
  // 5. Migration Progress

  return (
    <div className="wizard">
      <StepIndicator currentStep={step} totalSteps={5} />

      {step === 1 && <ConnectionStep config={config} setConfig={setConfig} onNext={() => setStep(2)} />}
      {step === 2 && <DataSelectionStep config={config} setConfig={setConfig} onNext={() => setStep(3)} />}
      {step === 3 && <ConflictResolutionStep config={config} setConfig={setConfig} onNext={() => setStep(4)} />}
      {step === 4 && <ReviewStep config={config} onNext={() => setStep(5)} />}
      {step === 5 && <MigrationProgressStep botId={botId} config={config} onSuccess={onSuccess} />}
    </div>
  );
}
```

**Step 1: Connection Configuration**
```typescript
function ConnectionStep({ config, setConfig, onNext }) {
  const [connectionType, setConnectionType] = useState(config.connectionType);
  const [testResult, setTestResult] = useState(null);

  const testConnection = useMutation({
    mutationFn: () => testMigrationConnection(botId, config),
    onSuccess: (result) => {
      if (result.success) {
        setTestResult({ success: true, message: result.message });
      }
    },
  });

  return (
    <div>
      <h2>Connection Configuration</h2>

      {/* Connection Type */}
      <RadioGroup value={connectionType} onChange={setConnectionType}>
        <Radio value="api">API Connection</Radio>
        <Radio value="ssh">SSH Connection</Radio>
      </RadioGroup>

      {/* API Fields */}
      {connectionType === 'api' && (
        <>
          <Input label="API URL" value={config.apiUrl} onChange={(v) => setConfig({...config, apiUrl: v})} />
          <Input label="API Key" type="password" value={config.apiKey} onChange={(v) => setConfig({...config, apiKey: v})} />
        </>
      )}

      {/* SSH Fields */}
      {connectionType === 'ssh' && (
        <>
          <Input label="SSH Host" value={config.sshHost} onChange={(v) => setConfig({...config, sshHost: v})} />
          <Input label="SSH User" value={config.sshUser} onChange={(v) => setConfig({...config, sshUser: v})} />
          <Input label="SSH Password" type="password" value={config.sshPassword} onChange={(v) => setConfig({...config, sshPassword: v})} />
        </>
      )}

      {/* Test Connection */}
      <Button onClick={() => testConnection.mutate()} disabled={testConnection.isPending}>
        {testConnection.isPending ? 'Testing...' : 'Test Connection'}
      </Button>

      {testResult && (
        <Alert type={testResult.success ? 'success' : 'error'}>
          {testResult.message}
        </Alert>
      )}

      <Button onClick={onNext} disabled={!testResult?.success}>
        Next: Select Data
      </Button>
    </div>
  );
}
```

**Step 2: Data Selection**
```typescript
function DataSelectionStep({ config, setConfig, onNext }) {
  return (
    <div>
      <h2>Select Data to Migrate</h2>

      <Checkbox
        checked={config.migrateDatabase}
        onChange={(checked) => setConfig({...config, migrateDatabase: checked})}
        label="Database (users, messages, approvals, blocks, flags)"
        description="Migrate all database records"
      />

      <Checkbox
        checked={config.migrateSettings}
        onChange={(checked) => setConfig({...config, migrateSettings: checked})}
        label="Settings"
        description="Bot settings and configuration"
      />

      <Checkbox
        checked={config.migrateMedia}
        onChange={(checked) => setConfig({...config, migrateMedia: checked})}
        label="Media Files"
        description="Uploaded images, videos, documents (may take longer)"
      />

      <Checkbox
        checked={config.migrateQueueData}
        onChange={(checked) => setConfig({...config, migrateQueueData: checked})}
        label="Queue Data"
        description="Pending messages and jobs (usually not needed)"
      />

      <EstimatedSize config={config} />

      <Button onClick={onNext}>Next: Conflict Resolution</Button>
    </div>
  );
}
```

**Step 3: Conflict Resolution**
```typescript
function ConflictResolutionStep({ config, setConfig, onNext }) {
  return (
    <div>
      <h2>Conflict Resolution Strategy</h2>

      <p>How should conflicts be handled if data already exists?</p>

      <RadioGroup value={config.mergeStrategy} onChange={(v) => setConfig({...config, mergeStrategy: v})}>
        <Radio value="skip">
          <strong>Skip Duplicates</strong>
          <p>Keep existing data, skip conflicting records from source</p>
        </Radio>

        <Radio value="overwrite">
          <strong>Overwrite</strong>
          <p>Replace existing data with source data (may cause data loss)</p>
        </Radio>

        <Radio value="keep">
          <strong>Keep Both</strong>
          <p>Rename conflicting records and keep both (safest)</p>
        </Radio>
      </RadioGroup>

      <SampleConflicts strategy={config.mergeStrategy} />

      <Button onClick={onNext}>Next: Review</Button>
    </div>
  );
}
```

**Step 4: Review**
```typescript
function ReviewStep({ config, onNext }) {
  return (
    <div>
      <h2>Review Migration</h2>

      <Section title="Connection">
        <KeyValue label="Type" value={config.connectionType.toUpperCase()} />
        {config.connectionType === 'api' && (
          <KeyValue label="API URL" value={config.apiUrl} />
        )}
        {config.connectionType === 'ssh' && (
          <KeyValue label="SSH Host" value={`${config.sshUser}@${config.sshHost}`} />
        )}
      </Section>

      <Section title="Data to Migrate">
        <ul>
          {config.migrateDatabase && <li>✓ Database Records</li>}
          {config.migrateSettings && <li>✓ Settings</li>}
          {config.migrateMedia && <li>✓ Media Files</li>}
          {config.migrateQueueData && <li>✓ Queue Data</li>}
        </ul>
      </Section>

      <Section title="Conflict Resolution">
        <p>{config.mergeStrategy === 'skip' ? 'Skip duplicates' : config.mergeStrategy === 'overwrite' ? 'Overwrite existing' : 'Keep both'}</p>
      </Section>

      <Alert type="warning">
        <strong>Warning:</strong> Migration cannot be undone. Ensure you have backups before proceeding.
      </Alert>

      <Button onClick={onNext} variant="danger">
        Start Migration
      </Button>
    </div>
  );
}
```

**Step 5: Migration Progress**
```typescript
function MigrationProgressStep({ botId, config, onSuccess }) {
  const [jobId, setJobId] = useState<string | null>(null);

  // Start migration
  const startMutation = useMutation({
    mutationFn: () => startMigration(botId, config),
    onSuccess: (job) => setJobId(job.id),
  });

  // Poll job status
  const { data: job } = useQuery({
    queryKey: ['migration-job', jobId],
    queryFn: () => getMigrationJob(jobId!),
    enabled: !!jobId,
    refetchInterval: 2000, // Poll every 2 seconds
  });

  useEffect(() => {
    if (!jobId) {
      startMutation.mutate();
    }
  }, []);

  useEffect(() => {
    if (job?.status === 'completed') {
      onSuccess();
    }
  }, [job?.status]);

  return (
    <div>
      <h2>Migration in Progress</h2>

      {job && (
        <>
          <ProgressBar value={job.progress} max={100} />
          <p>{job.currentStep}</p>

          {job.status === 'failed' && (
            <Alert type="error">
              Migration failed: {job.errorMessage}
            </Alert>
          )}

          {job.status === 'completed' && (
            <Alert type="success">
              Migration completed successfully!
            </Alert>
          )}
        </>
      )}
    </div>
  );
}
```

---

### Integration with Bots Page

Add "Import from External" button next to "Scan Server":

```typescript
// In BotsPage.tsx
<button
  onClick={() => setShowImportWizard(true)}
  className="flex items-center gap-2 px-4 py-2 bg-indigo-500 hover:bg-indigo-600 text-white rounded-xl font-medium transition-colors"
>
  <svg>...</svg>
  Import from External
</button>

{showImportWizard && (
  <ImportWizard
    botId={selectedBotId}
    onClose={() => setShowImportWizard(false)}
    onSuccess={() => {
      queryClient.invalidateQueries({ queryKey: ['bots'] });
      refreshBots();
    }}
  />
)}
```

---

## Database Schema (Already Created)

The `migration_jobs` table already exists in schema.sql:

```sql
CREATE TABLE IF NOT EXISTS migration_jobs (
  id TEXT PRIMARY KEY,
  source_type TEXT NOT NULL CHECK(source_type IN ('api', 'ssh')),
  target_bot_id TEXT NOT NULL,
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending','running','completed','failed')),
  current_step TEXT,
  error_message TEXT,
  config TEXT NOT NULL, -- JSON
  created_at INTEGER DEFAULT (strftime('%s', 'now')),
  updated_at INTEGER DEFAULT (strftime('%s', 'now')),
  completed_at INTEGER,
  FOREIGN KEY (target_bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
```

---

## Dependencies

**NPM Packages to Install:**
```bash
npm install node-ssh
npm install @types/node-ssh --save-dev
```

---

## Security Considerations

1. **SSH Credentials**: Store encrypted in database, never log
2. **API Keys**: Validate before use, rate limit test connections
3. **Database Access**: Use read-only credentials for source database
4. **Progress Tracking**: Store minimal data, cleanup after 7 days
5. **Validation**: Always validate migration (record counts, checksums)
6. **Rollback**: Recommend point-in-time restore backup before migration

---

## Testing Checklist

- [ ] API connection test works
- [ ] SSH connection test works
- [ ] Database migration completes successfully
- [ ] Settings migration preserves all values
- [ ] Conflict resolution (skip) works correctly
- [ ] Conflict resolution (overwrite) works correctly
- [ ] Progress updates appear in real-time
- [ ] Failed migrations show error messages
- [ ] Validation catches mismatched record counts
- [ ] Cleanup removes temporary files

---

## Estimated Timeline

- **Week 1**: Backend service + routes (3 days) + testing (2 days)
- **Week 2**: Frontend wizard (3 days) + integration + E2E testing (2 days)

---

## Alternative: Manual Migration Script

For users who need migration but Phase 6 is not implemented, provide a manual script:

```bash
#!/bin/bash
# manual-bot-migration.sh

SOURCE_HOST="source.example.com"
SOURCE_DB="source_bot_db"
TARGET_DB="target_bot_db"

# 1. Dump source database
ssh user@$SOURCE_HOST "pg_dump -U postgres -d $SOURCE_DB -F c -f /tmp/migration.dump"

# 2. Transfer dump file
scp user@$SOURCE_HOST:/tmp/migration.dump /tmp/migration.dump

# 3. Restore to target database
pg_restore -U postgres -d $TARGET_DB -c /tmp/migration.dump

# 4. Cleanup
rm /tmp/migration.dump
ssh user@$SOURCE_HOST "rm /tmp/migration.dump"

echo "Migration complete! Validate record counts before use."
```

---

This specification provides everything needed to implement Phase 6 in the future.
