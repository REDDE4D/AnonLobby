# PRODUCTION.md - PRIVATE - DO NOT COMMIT

⚠️ This file contains sensitive production credentials.
⚠️ This file is gitignored and should NEVER be committed to version control.

## Production Server Details

The bot is deployed on a production server with the following specifications:

- **CPU**: 8-core/16-thread AMD Ryzen 7 5800U
- **RAM**: 32GB
- **OS**: Debian 12
- **Database**: PostgreSQL 18 running locally
- **Bot API**: Self-hosted Bot API at localhost:8081 for improved performance
- **PgBouncer**: Used for connection pooling running on the same server

## Server Access

- **SSH Access**: `ssh redde4d@10.25.25.21`
- **Process Manager**: PM2 (bot runs as a PM2 service)
- **Services**: Bot application, PostgreSQL database, PgBouncer connection pooler
- **SUDO Password**: Seppel1995

### Production Instances

There are **TWO separate instances** of the bot running in production:

1. **Instance 1 (Primary)**

   - **Directory**: `/home/redde4d/lobbybot`
   - **PM2 Service Name**: NutHouse

2. **Instance 2 (Secondary)**
   - **Directory**: `/home/redde4d/lob`
   - **PM2 Service Name**: TBD (check with `pm2 list`)

**Important**: After making code changes, you must deploy to BOTH instances to keep them in sync. Use the interactive deployment script (`./deploy-interactive.sh`) to choose which instance(s) to update.

## Common Production Tasks

### View Bot Logs

```bash
ssh redde4d@10.25.25.21 "pm2 logs NutHouse"
```

### Restart Bot

```bash
ssh redde4d@10.25.25.21 "cd /home/redde4d/lobbybot && pm2 restart NutHouse"
```

### Deploy Changes

**Quick Deploy**: Use the interactive deployment script:

```bash
./deploy-interactive.sh
```

This script will:

- Prompt you to choose which instance(s) to deploy to
- Clean and rebuild the project
- Sync files to the selected instance(s)
- Restart the bot service(s)

**Manual Deploy** (for reference):

1. Clean local dist: `rm -rf dist` (important: prevents old files from being deployed)
2. Build locally: `npm run build`
3. Sync files with --delete flag:
   - Instance 1: `rsync -avz --delete --exclude node_modules --exclude coverage --exclude .env --exclude .git dist/ redde4d@10.25.25.21:/home/redde4d/lobbybot/dist/`
   - Instance 2: `rsync -avz --delete --exclude node_modules --exclude coverage --exclude .env --exclude .git dist/ redde4d@10.25.25.21:/home/redde4d/lob/dist/`
4. Also sync other necessary files (e.g., package.json, ecosystem.config.js):
   - Instance 1: `rsync -avz --exclude node_modules --exclude .env --exclude .git package.json redde4d@10.25.25.21:/home/redde4d/lobbybot/`
   - Instance 2: `rsync -avz --exclude node_modules --exclude .env --exclude .git package.json redde4d@10.25.25.21:/home/redde4d/lob/`
5. Restart:
   - Instance 1: `ssh redde4d@10.25.25.21 "cd /home/redde4d/lobbybot && pm2 restart NutHouse"`
   - Instance 2: `ssh redde4d@10.25.25.21 "cd /home/redde4d/lob && pm2 restart <service-name>"`

**Important**: Always clean the local `dist/` folder before building to prevent old/renamed files from being deployed. The `--delete` flag in rsync ensures old files are removed from the server as well. Leftover old files can cause conflicts with new code and prevent commands from working correctly. Always exclude `.env` files to prevent overwriting production configuration.

## Security Notes

- Never commit this file to version control
- Keep SSH keys secure
- Rotate passwords regularly
- Monitor server logs for suspicious activity
- Keep backups of production database
