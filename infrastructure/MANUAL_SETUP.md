<!--
SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
SPDX-License-Identifier: ISC
-->

# Install AnonLobby without Docker

These instructions run one bot and one BullMQ relay worker on the same host, with an optional standalone dashboard. The examples use loopback addresses and Linux
service commands. Use the equivalent service manager on other platforms.

## 1. Install the prerequisites

- [Node.js](https://nodejs.org/en/download) 24.9 or newer with npm, plus Git.
  On Debian or Ubuntu, install native build prerequisites with
  `sudo apt-get install build-essential python3`.
- PostgreSQL 16 or newer. Install the server and `psql` client for your OS.
  [PostgreSQL downloads](https://www.postgresql.org/download/)
- Redis 8. BullMQ uses it for the relay queue and job status.
  [Redis installation](https://redis.io/docs/latest/operate/oss_and_stack/install/install-redis/install-redis-on-linux/)
- Optional: MongoDB 8 and `mongosh` for the dashboard's accounts, sessions, and bot
  registration. Select the MongoDB instructions for your OS and architecture.
  [MongoDB Community installation](https://www.mongodb.com/docs/v8.0/administration/install-community/)
- A token from [BotFather](https://t.me/BotFather) and your numeric Telegram
  user ID. Stop any previous deployment that is polling with the same token.

Keep the database and application API ports private. On a remote host, use
the host firewall to restrict ports 3000, 5001, 5432, 6379, and 27017.
For public dashboard access, expose the HTTPS reverse proxy.

## 2. Configure the databases

**PostgreSQL.** Start the server. Create a login and a database owned by that
login. Use a distinct random password, such as a value from
`openssl rand -hex 32`. The commands below use the default Linux service
account. On macOS, run the equivalent commands as your database administrator.

```sh
sudo -u postgres createuser --login --pwprompt anonlobby
sudo -u postgres createdb --owner=anonlobby anonlobby
psql -h 127.0.0.1 -U anonlobby -d anonlobby -c 'SELECT current_database();'
```

**Redis.** Edit the configuration used by your Redis service. On a dedicated
local instance, set the following, substituting a distinct random password:

```conf
bind 127.0.0.1
protected-mode yes
appendonly yes
maxmemory-policy noeviction
requirepass REPLACE_WITH_REDIS_PASSWORD
```

Restrict access to the config file to the service account and administrator.
Restart Redis, then run `redis-cli --askpass ping` and expect `PONG`.
Use a dedicated instance or configure a distinct `REDIS_DB` and
`QUEUE_PREFIX` for each lobby sharing a Redis server.

**MongoDB (dashboard only).** Bind the server to loopback and enable authorization. Connect
with a MongoDB administrator. If this is a fresh server, create the
administrator first using MongoDB's local user setup workflow. Create a
separate dashboard login scoped to its database:

```javascript
use anonlobby-dashboard
db.createUser({
  user: "anonlobby_dashboard",
  pwd: passwordPrompt(),
  roles: [{ role: "readWrite", db: "anonlobby-dashboard" }]
})
```

Verify the dashboard login:

```sh
mongosh --host 127.0.0.1 --username anonlobby_dashboard \
  --authenticationDatabase anonlobby-dashboard anonlobby-dashboard \
  --eval 'db.runCommand({ping: 1})'
```

PgBouncer is optional for manual installs. If you already run it, use its
connection URL in the bot and worker environment for day-to-day queries.
Run migrations with a direct PostgreSQL connection. Use a private listener
and test the pool with `psql` before starting the bot.

## 3. Set up AnonLobby

Clone the repository and work from its root. Install both lockfiles:

```sh
npm ci
npm --prefix dashboard ci  # Optional dashboard
```

Create private environment files with `touch .env dashboard/.env` and
`chmod 600 .env dashboard/.env`. Edit the files locally. The examples below
use hex passwords to avoid URL-escaping issues. Generate a distinct value
for each secret except the dashboard API key, which must match in both files.

Root `.env`:

```dotenv
NODE_ENV=production
BOT_TOKEN=REPLACE_WITH_BOTFATHER_TOKEN
INITIAL_ADMIN_TELEGRAM_ID=REPLACE_WITH_YOUR_NUMERIC_ID
DATABASE_URL=postgresql://anonlobby:REPLACE_WITH_POSTGRES_PASSWORD@127.0.0.1:5432/anonlobby
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
REDIS_PASSWORD=REPLACE_WITH_REDIS_PASSWORD
HEALTH_CHECK_PORT=3000
DASHBOARD_ENABLED=false
DASHBOARD_JWT_SECRET=REPLACE_WITH_BOT_SIGNING_SECRET
DASHBOARD_API_KEY=REPLACE_WITH_SHARED_API_KEY
BOT_API_URL=http://127.0.0.1:3000
```

To enable the dashboard, change `DASHBOARD_ENABLED` to `true` in the root file, fill in its JWT secret and API key, then configure `dashboard/.env`:

```dotenv
NODE_ENV=production
DASHBOARD_PORT=5001
DASHBOARD_MONGO_URI=mongodb://anonlobby_dashboard:REPLACE_WITH_MONGO_PASSWORD@127.0.0.1:27017/anonlobby-dashboard?authSource=anonlobby-dashboard
DASHBOARD_SUPER_ADMIN_ID=REPLACE_WITH_SAME_NUMERIC_ID
DASHBOARD_JWT_SECRET=REPLACE_WITH_DASHBOARD_SIGNING_SECRET
DASHBOARD_ENCRYPTION_KEY=REPLACE_WITH_DASHBOARD_ENCRYPTION_KEY
DASHBOARD_BOOTSTRAP_BOT_URL=http://127.0.0.1:3000
DASHBOARD_BOOTSTRAP_BOT_API_KEY=REPLACE_WITH_SHARED_API_KEY
DASHBOARD_BOOTSTRAP_BOT_TOKEN=REPLACE_WITH_SAME_BOTFATHER_TOKEN
DASHBOARD_SECURE_COOKIES=false
WEBAUTHN_ORIGIN=http://localhost:5001
WEBAUTHN_RP_ID=localhost
```

Apply the schema and build the applications:

```sh
npm run migrate
npm run build:backend
npm --prefix dashboard run build:all  # Optional dashboard
```

If `.env` points through PgBouncer, supply the direct PostgreSQL URL for
`npm run migrate` via a private environment file or a shell variable read
without echo.

The Telegram Desktop account import and BotFather automation features use a
Python bridge. From the repository root, create its environment if you need
these features. On Debian, install `python3-venv python3-dev python3-pyqt5`
first so the virtual environment can use system Qt bindings.

```sh
python3 -m venv --system-site-packages dashboard/tdata-venv
dashboard/tdata-venv/bin/pip install -r dashboard/server/scripts/tg/requirements.txt
```

## 4. Start and verify the processes

Run each command in its own terminal. For a persistent deployment, run each
under a supervisor such as systemd using an unprivileged user, the working
directories shown below, and a restart-on-failure policy. Allow time for the
worker to shut down gracefully during deployments.

| Process | Working directory | Command |
| --- | --- | --- |
| Telegram bot and private bot API | Repository root | `npm start` |
| BullMQ relay worker | Repository root | `npm run start:worker` |
| Dashboard (optional) | `dashboard/` | `node dist-server/index.js` |

If you enabled the dashboard, verify both HTTP processes. In bot-only mode, verify startup and relay from the Telegram chat and worker logs.

```sh
curl -fsS http://127.0.0.1:3000/health
curl -fsS http://127.0.0.1:5001/health
```

1. Send `/start` from the configured initial admin account and choose an
   alias. Its first alias setup grants immediate approval. Use `/setup` to choose the approval mode, registration policy, and media quotas.
2. If you enabled the dashboard, open [the dashboard](http://localhost:5001), enter that same numeric
   Telegram ID, select the registered bot, and enter the one-time code in
   the panel. Finish creating your dashboard account.
3. Set the lobby name, approvals, and quotas with `/settings`. Use
   `/adminchat <negative group ID>` for guided group and topic setup or
   `/pendingapprovals` to review requests from a private chat. For a relay test, have a second Telegram
   account open the bot, send `/start`, choose an alias, and complete
   approval. Send a test message in one private bot chat and verify receipt
   in the other. Check the worker logs for relay processing.

For HTTPS, forward requests and WebSocket upgrades to the dashboard with a
trusted reverse proxy. Set `DASHBOARD_SECURE_COOKIES=true`,
`WEBAUTHN_ORIGIN=https://your-dashboard-hostname`, and
`WEBAUTHN_RP_ID=your-dashboard-hostname`, then restart the dashboard.

Use `/adminchat` to review notification topics. Use `/admintopic <kind>`
inside an existing topic before choosing **Create missing topics**. See the
[admin-group setup guide](DOCKER_SETUP.md#configure-the-admin-group-and-topics)
for the topic names and permissions.

The bot checks GitHub daily at 09:00 UTC and posts new revision notices to the
configured admin group's main chat. A Git checkout supplies its own revision.
When running built files from an archive, set `ANONLOBBY_REVISION` in `.env`
to the full SHA of the installed commit. Use `/version` to verify it.

## 5. Run without the dashboard

Set `DASHBOARD_ENABLED=false` in the root `.env` and restart the bot and worker.
Skip the dashboard startup command and dashboard build. If the panel is already
running, stop it and its reverse proxy route. MongoDB can stay stopped if no other
application uses it. Keep PostgreSQL and Redis running for the bot and BullMQ.
Manage the lobby with Telegram admin commands. Keep the dashboard data and
encryption key if you plan to re-enable it.

## 6. Upgrade

Back up PostgreSQL, MongoDB, dashboard uploads, and both environment files.
Keep the dashboard encryption key with the backup. Stop the bot, worker,
and dashboard, pull the changes, and repeat the lockfile installation,
migration, and build commands. Restart the three processes and repeat the
health checks. If you rotate the bot token or API key, edit both environment
files and restart all three processes so the dashboard refreshes its stored
bot credentials.
