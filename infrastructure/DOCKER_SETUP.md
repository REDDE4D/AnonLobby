<!--
SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
SPDX-License-Identifier: ISC
-->

# Install AnonLobby with Docker Compose

Install Docker Engine or Docker Desktop with the Compose v2 plugin. Create a
bot with [BotFather](https://t.me/BotFather) and have your numeric Telegram user
ID ready. Keep a single polling instance per token.

For a host installation, use the [manual installation guide](MANUAL_SETUP.md).

## Start the stack

From the repository root:

```sh
cp infrastructure/.env.example infrastructure/.env
chmod 600 infrastructure/.env
```

Set `BOT_TOKEN` and `ADMIN_TELEGRAM_ID`. Run `openssl rand -hex 32` once for
each of `POSTGRES_PASSWORD` and `REDIS_PASSWORD`. Keep the environment file
in a secure backup alongside the databases.

```sh
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml config --quiet
export ANONLOBBY_REVISION="$(git rev-parse HEAD)"
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml up -d --build --wait --wait-timeout 180
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml ps -a
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml logs -f migrate bot worker
```

Send `/start` from your configured Telegram admin account and choose an alias.
The initial admin is approved automatically. Open `/admin` and `/settings` in
that private chat. Use `/setup` to choose the approval mode, registration policy, and media quotas.

The `dashboard` profile adds the dashboard and MongoDB to the bot services:

| Service | Role |
| --- | --- |
| PostgreSQL | Stores lobby users, settings and moderation data. |
| PgBouncer | Pools the bot and worker's connections to the PostgreSQL server. |
| Redis | Stores BullMQ jobs and provides shared caching and pub/sub. |
| MongoDB | Stores dashboard accounts, sessions and bot registrations. |
| Migrations | Applies schema changes directly to PostgreSQL and exits with status 0 on success. |
| Bot | Long-polls Telegram and exposes the internal bot API. |
| Relay worker | Consumes BullMQ jobs from Redis, including message and media delivery. |
| Dashboard | Serves the admin interface and proxies requests to the bot API. |

The Dockerfile builds the bot and dashboard from the repository's npm lockfiles.
PgBouncer runs in transaction pooling mode against a single PostgreSQL primary.
It does not provide replication or failover.

## Telegram administration

| Task | Telegram controls |
| --- | --- |
| Lobby settings, quotas, registration, and rejection reasons | `/settings`, `/allowregister`, `/denyregister` |
| Admin group and lobby topics | `/adminchat <negative group ID>`, `/managetopics` |
| Review join requests and ban appeals | `/pendingapprovals`, `/appeals` |
| Members, permissions, and moderation | `/admin`, `/members`, `/user`, `/setrole`, `/warn`, `/mute`, `/kick`, `/ban`, `/flags` |
| Invites, vouchers, and content | `/invites`, `/createinvite`, `/voucher`, `/blockmedia`, `/listblockedmedia` |
| Announcements, lobby text, and polls | `/announce`, `/editrules`, `/editwelcome`, `/createpoll`, `/pollhistory` |
| Queue and rate-limit checks | `/queuestats`, `/ratelimits` |

### Configure the admin group and topics

1. Add the bot to your Telegram group as an administrator with permission
   to delete messages. For automatic topic creation, use a forum supergroup
   and grant the bot permission to manage topics.
2. In your private bot chat, run `/adminchat <negative group ID>` and confirm
   the group name. The account running the command must administer both the
   lobby and the Telegram group.
3. To reuse existing topics, run `/admintopic approvals`, `audit`, `botlog`,
   `flags`, or `purchases` in the corresponding topic. Telegram's Bot API
   can create topics, and the wizard takes existing topic IDs from your
   commands instead of posting probes across the group.
4. Return to `/adminchat` and tap **Create missing topics**. The bot creates
   and saves each unmapped topic separately. Use the same command to retry
   after a partial failure or review the saved mappings.

Switching groups clears notification topic mappings tied to the previous
group. Join requests and ban appeals can also be handled from the bot's
private menus.

### Receive GitHub update notices

The bot checks GitHub `main` daily at 09:00 UTC and posts once per new
revision to the admin group's main chat. It checks for new commits and
never installs updates. Use `/version` to see the running build and the
official repository.

When building from Git, pass the installed revision to Compose:

```sh
export ANONLOBBY_REVISION="$(git rev-parse HEAD)"
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml up -d --build
```

If you deploy from a source archive, set `ANONLOBBY_REVISION` to that archive's
full Git commit SHA before building. Update notices need both an installed
revision and a configured admin group.

Send `/health` in a private chat with the bot as a lobby admin. It shows
when Telegram polling last succeeded and reports connected workers, backlog,
and retained failures for the message and album queues.

Dashboard account security, host provisioning, Telegram Desktop account
uploads, and cross-bot panel controls require the optional dashboard or
host tooling. They do not have equivalent Telegram commands.

## Enable the web dashboard

Set `DASHBOARD_ENABLED=true` in `infrastructure/.env`. Fill in
`MONGO_PASSWORD`, `BOT_JWT_SECRET`, `DASHBOARD_API_KEY`,
`DASHBOARD_JWT_SECRET`, and `DASHBOARD_ENCRYPTION_KEY` with distinct
`openssl rand -hex 32` values. Keep the encryption key with your MongoDB
backup so the dashboard can read stored credentials. Then start the profile:

```sh
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml --profile dashboard up -d --build --wait --wait-timeout 180
```

## Sign in and configure Telegram

1. Open a private chat with your bot and send `/start` using the account whose
   ID you configured. AnonLobby assigns that account the initial bot admin
   role when it creates the user and approves it when it sets its first alias.
2. Open [the dashboard](http://localhost:5001). Enter the same Telegram ID
   and select the AnonLobby bot. Enter the one-time code the bot sends you,
   then finish creating your dashboard account.
3. In the bot settings, configure your lobby name and any admin, moderation
   or hub groups you use. Add the bot to those groups and grant the Telegram
   permissions required for the features you enable, such as managing forum
   topics. Keep Bot API `callback_query_mode` at its default so the bot's
   group and private callback handlers receive their message context.

The dashboard registers the Compose bot in MongoDB on first startup and uses
its token to send Telegram sign-in codes. For an existing deployment, keep
the MongoDB data and encryption key. If you rotate the bot token or dashboard
API key, update the Compose environment and recreate the bot, worker and
dashboard. The dashboard updates the stored credentials on startup.
The panel can monitor and administer the Compose bot through its API. Use
Compose for its process lifecycle. Panel features that provision or manage
additional PM2 bot installations require the separate host provisioning setup.

## Verify the services and relay

For the dashboard health check, use the host port from `DASHBOARD_HOST_PORT` if you changed it from 5001. Skip that HTTP check in bot-only mode.

```sh
curl -fsS http://127.0.0.1:5001/health
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml --profile dashboard exec redis redis-cli ping
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml --profile dashboard exec pgbouncer \
  sh -c 'PGPASSWORD="$DB_PASSWORD" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -c "SELECT current_database();"'
```

Expect a successful dashboard response, Redis `PONG`, and a PostgreSQL
result from the PgBouncer connection. For an end-to-end relay test, have a
second Telegram account open a private chat with the bot, send `/start`,
choose an alias, and complete your lobby's approval flow. Send a message
from one approved account to the bot and confirm it arrives in the other
account's bot chat. The worker logs show relay processing.

If the dashboard cannot find the admin, send `/start` from the configured
Telegram account and confirm that the bot and dashboard are running. If
Telegram logs a polling conflict, check for another deployment using the
same bot token. If messages fail to relay, check the worker and Redis logs
and confirm both users are approved and have access to the same lobby topic.

## Dashboard access

The dashboard port is published on the Docker host's loopback interface.
For remote access, point a DNS hostname at the host and allow inbound TCP
ports 80 and 443. Set `DASHBOARD_ORIGIN` to the public HTTPS origin,
`WEBAUTHN_RP_ID` to its hostname, and `DASHBOARD_SECURE_COOKIES=true`.
Start the optional Caddy reverse proxy from the same Compose file:

```sh
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml --profile dashboard --profile https up -d --build
```

Caddy handles TLS certificates, dashboard routes and WebSocket upgrades.
Keep the `https` profile enabled when upgrading that deployment. If you
already have a reverse proxy, forward the dashboard routes and Socket.IO
WebSocket upgrades to `http://127.0.0.1:5001` and configure the proxy to
overwrite forwarded headers with trusted values.

PostgreSQL, PgBouncer, Redis, MongoDB and the bot API use the internal Compose network.
The default stack uses Telegram's hosted Bot API. A self-hosted Telegram
Bot API server is optional and requires its own setup.

## Run without the dashboard

Set `DASHBOARD_ENABLED=false` in `infrastructure/.env`. For a new bot-only
install, fill in the bot token, initial admin ID, PostgreSQL password, and Redis
password. Dashboard secrets can stay blank.

If the dashboard is already running, stop it, MongoDB, and the optional proxy
before switching. The stop command preserves their volumes:

```sh
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml --profile dashboard --profile https stop dashboard mongo caddy
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml up -d --build --wait --wait-timeout 180
```

Omit both profiles in bot-only mode. Compose runs PostgreSQL, PgBouncer,
migrations, Redis, the Telegram bot, and the BullMQ worker. The bot doesn't
listen on its dashboard HTTP port. Manage the lobby through Telegram admin
commands. To restore the dashboard, set `DASHBOARD_ENABLED=true`, restore any
dashboard secrets from your environment backup, and start the `dashboard`
profile again.

## Restart behavior

The bot and relay worker use Docker's `unless-stopped` policy. Docker
restarts them after a process exit, and a container you stop manually stays
stopped until you start it again. The Telegram **Full Restart** action in
`/admin` → **System** → **System Control** requests a graceful restart of
the bot and relay worker through Docker. PostgreSQL, Redis and the optional
dashboard stay running. The worker finishes active jobs during shutdown.

## Upgrade and maintain

Back up PostgreSQL and MongoDB before upgrades. Retain the Redis volume for
queued jobs and the dashboard volume for uploaded account data and profile
images. The Compose project uses its own named volumes. For an existing host
or legacy Docker installation, import your PostgreSQL and MongoDB backups
into the new services before switching the bot token over, and stop the old
polling process first.

After pulling changes, stop the application services and rebuild:

```sh
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml --profile dashboard stop dashboard bot worker
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml rm -f migrate
export ANONLOBBY_REVISION="$(git rev-parse HEAD)"
docker compose --env-file infrastructure/.env -f infrastructure/docker-compose.yml --profile dashboard up -d --build
```

Use `docker compose ... stop` to stop services while retaining their data.
Removing volumes with `down -v` deletes the data stored in them.

The previous data-only deployment is available as
`docker-compose.data-legacy.yml` for installations that still use it.
