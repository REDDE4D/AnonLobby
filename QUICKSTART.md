# Quick Start Guide

## Prerequisites Check

```bash
# Check Node.js version (should be 20.x or higher)
node --version

# Check PostgreSQL installation
psql --version
```

## 1. Setup (5 minutes)

### Clone and Install

```bash
git clone https://github.com/yourusername/AnonLobby.git
cd AnonLobby
npm install
```

### Configure Environment

```bash
cp .env.example .env
```

Edit `.env`:

```env
BOT_TOKEN=<your_bot_token_from_botfather>
DATABASE_URL=postgresql://localhost/anonlobby
ADMIN_GROUP_CHAT_ID=<your_telegram_chat_id>
MOD_GROUP_CHAT_ID=<your_telegram_chat_id>
LOBBY_NAME=MyLobby
NODE_ENV=development
```

**Getting your bot token:**

1. Message [@BotFather](https://t.me/BotFather) on Telegram
2. Send `/newbot`
3. Follow prompts to create your bot
4. Copy the token

**Getting chat IDs:**

1. Create a group chat
2. Add your bot to the group
3. Send a message
4. Visit: `https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates`
5. Find the chat ID in the response (starts with `-100`)

## 2. Database Setup

```bash
# Create database
createdb anonlobby

# Run migrations
npm run migrate
```

You should see:

```
Starting database migrations...
Running migration: 001_init.sql
✓ Completed: 001_init.sql
All migrations completed successfully!
```

## 3. Development

### Build TypeScript

```bash
npm run build
```

### Run in Development Mode

```bash
npm run dev
```

You should see:

```
2024-XX-XX XX:XX:XX [info]: Starting AnonLobby Bot...
2024-XX-XX XX:XX:XX [info]: Environment: development
2024-XX-XX XX:XX:XX [info]: Lobby name: MyLobby
2024-XX-XX XX:XX:XX [info]: ✅ Bot started successfully!
```

## 4. Testing

### Test User Flow

1. Start private chat with your bot
2. Send `/start`
3. Choose an alias (e.g., "TestUser")
4. Send 5 photos to complete onboarding
5. Your messages should now relay to all users

### Test Moderation (Requires Admin Role)

First, manually promote yourself to admin in the database:

```sql
UPDATE users SET role = 'admin' WHERE telegram_id = <your_telegram_id>;
```

Then test:

```
/members - View all members
/user <alias> - View user info
/warn <alias> Test warning
```

## 5. Production Deployment

**Note**: If you have access to the production server, see `PRODUCTION.md` for specific deployment procedures and credentials.

### Build for Production

```bash
npm run build
```

### Set Production Environment

```env
NODE_ENV=production
```

### Start Bot

```bash
npm start
```

### Using PM2 (Recommended)

```bash
npm install -g pm2

# Start bot
pm2 start dist/bot/index.js --name anonlobby

# View logs
pm2 logs anonlobby

# Restart
pm2 restart anonlobby

# Stop
pm2 stop anonlobby
```

### Using systemd

Create `/etc/systemd/system/anonlobby.service`:

```ini
[Unit]
Description=AnonLobby Telegram Bot
After=network.target postgresql.service

[Service]
Type=simple
User=youruser
WorkingDirectory=/path/to/AnonLobby
ExecStart=/usr/bin/node dist/bot/index.js
Restart=always
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

Enable and start:

```bash
sudo systemctl enable anonlobby
sudo systemctl start anonlobby
sudo systemctl status anonlobby
```

## 6. Monitoring

### View Logs (Development)

Logs appear in console with colors and timestamps.

### View Logs (Production)

```bash
# Real-time errors
tail -f logs/error.log

# Real-time all logs
tail -f logs/combined.log

# With PM2
pm2 logs anonlobby
```

## 7. Common Tasks

### Add an Admin

```sql
UPDATE users SET role = 'admin' WHERE alias = 'username';
```

### Whitelist a User

```sql
UPDATE users SET is_whitelisted = TRUE WHERE alias = 'username';
```

### Check User Stats

```sql
SELECT alias, reputation, weekly_media_count, role
FROM users
ORDER BY reputation DESC
LIMIT 10;
```

### Clear All Data (Careful!)

```bash
psql anonlobby -c "TRUNCATE users, messages, blocks, warnings, kicks, bans, flags CASCADE;"
```

## 8. Troubleshooting

### Bot Not Responding

```bash
# Check if bot is running
ps aux | grep node

# Check logs for errors
tail -f logs/error.log

# Restart bot
pm2 restart anonlobby
```

### Database Connection Error

```bash
# Check PostgreSQL is running
sudo systemctl status postgresql

# Test connection
psql anonlobby -c "SELECT 1;"

# Check DATABASE_URL in .env
```

### Messages Not Relaying

1. Ensure user has completed onboarding (alias set + 5 media sent)
2. Check user is not banned
3. Verify recipient hasn't blocked sender
4. Check logs for errors

## 9. Updating the Bot

```bash
git pull
npm install
npm run build
pm2 restart anonlobby
```

## 10. Backup & Restore

### Backup Database

```bash
pg_dump anonlobby > backup_$(date +%Y%m%d).sql
```

### Restore Database

```bash
psql anonlobby < backup_20240101.sql
```

## Commands Reference

### User Commands

- `/start` - Begin/restart onboarding
- `/help` - Show help
- `/stats` - View statistics
- `/alias` - Change alias
- `/block <alias>` - Block user
- `/rules` - View rules

### Moderator Commands

- `/user <alias>` - User details
- `/warn <alias> [reason]` - Warn user
- `/kick <alias> [reason]` - Kick user
- `/ban <alias> [reason]` - Ban user
- `/unban <alias>` - Unban user
- `/delwarn <alias>` - Delete last warning
- `/delkick <alias>` - Delete last kick
- `/delban <alias>` - Delete last ban record

### Admin Commands

- `/members` - Browse members
- `/announce <message>` - Broadcast
- `/promote <alias> <role>` - Change role
- `/whitelist <alias>` - Add to whitelist
- `/unwhitelist <alias>` - Remove from whitelist

## Support

- Check logs first: `logs/error.log`
- Review database state: `psql anonlobby`
- Enable debug logging: Set `LOG_LEVEL=debug` in `.env`

## Security Reminders

- ✅ Never commit `.env` file
- ✅ Use strong database passwords
- ✅ Keep bot token secret
- ✅ Regular database backups
- ✅ Monitor logs for suspicious activity
- ✅ Update dependencies regularly

---

**Ready to launch!** 🚀

Your bot is production-ready. Just configure, deploy, and enjoy your anonymous lobby!
