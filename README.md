# AnonLobby - Anonymous Telegram Lobby Bot

A production-ready Telegram bot that creates an anonymous media-driven lobby where users interact using aliases, with quota systems, moderation tools, and reputation ranking.

## Features

### Core Functionality

- **Anonymous Messaging**: All messages are relayed with user aliases instead of real names
- **Rank System**: Users earn reputation by sharing media and progress through ranks (Bronze → Silver → Gold → Platinum → Diamond)
- **Media Quotas**: Active participation requirements keep the lobby engaged
- **Reply Chains**: Users can reply to messages, creating conversation threads
- **Album Support**: Send media groups/albums that are relayed as a unit
- **User Blocking**: Block other users to stop seeing their content

### Moderation & Administration

- **Role-Based Access**: User, Moderator, and Admin roles
- **Moderation Actions**: Warn, kick, and ban users
- **Action History**: Track warnings, kicks, and bans
- **Content Flagging**: Users can report inappropriate content
- **Member Management**: Browse and manage all lobby members
- **Announcements**: Broadcast messages to all users
- **Whitelisting**: Bypass quotas for specific users

### Quota System

- **Initial Onboarding**: New users must send 5 media items within 30 minutes
- **Weekly Requirement**: Send 25 media items per week to remain active
- **Automatic Enforcement**: Users failing quotas are automatically removed
- **Whitelist Override**: Admins can whitelist users to bypass requirements

## Tech Stack

- **Runtime**: Node.js 20.x (LTS)
- **Framework**: Telegraf v4 (Telegram bot framework)
- **Database**: PostgreSQL with migration support
- **Language**: TypeScript
- **Logging**: Winston
- **Scheduling**: node-cron
- **Process Manager**: PM2 (production)

## Prerequisites

- Node.js 20.x or higher
- PostgreSQL 12.x or higher
- A Telegram Bot Token (from [@BotFather](https://t.me/BotFather))
- Admin and Mod group chat IDs

## Installation

### 1. Clone and Install Dependencies

```bash
git clone https://github.com/yourusername/AnonLobby.git
cd AnonLobby
npm install
```

### 2. Configure Environment Variables

Copy the example environment file:

```bash
cp .env.example .env
```

Edit `.env` with your configuration:

```env
# Telegram Bot Token from @BotFather
BOT_TOKEN=your_bot_token_here

# PostgreSQL connection string
DATABASE_URL=postgresql://username:password@localhost:5432/anonlobby

# Admin and Moderation Group Chat IDs
ADMIN_GROUP_CHAT_ID=-1001234567890
MOD_GROUP_CHAT_ID=-1001234567890

# Lobby Configuration
LOBBY_NAME=AnonLobby
NODE_ENV=production

# Quota Settings (optional - defaults shown)
WEEKLY_MEDIA_REQUIREMENT=25
INITIAL_MEDIA_REQUIREMENT=5
INITIAL_MEDIA_WINDOW_MINUTES=30
```

**Getting Chat IDs:**

1. Add your bot to a group
2. Send a message in the group
3. Visit `https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates`
4. Look for `"chat":{"id":-1001234567890` in the response

### 3. Setup Database

Create a PostgreSQL database:

```bash
createdb anonlobby
```

Run migrations:

```bash
npm run migrate
```

This will create all necessary tables:

- `users` - User accounts and quotas
- `messages` - Message history
- `blocks` - User blocking relationships
- `warnings`, `kicks`, `bans` - Moderation records
- `flags` - Content reports

### 4. Build the Project

```bash
npm run build
```

### 5. Start the Bot

For production:

```bash
npm start
```

For development (with auto-reload):

```bash
npm run dev
```

## Usage

### For Users

#### Getting Started

1. Start a private chat with your bot
2. Send `/start`
3. Choose a unique alias (3-24 characters)
4. Send 5 media items within 30 minutes to complete onboarding
5. Continue sending at least 25 media items per week

#### Commands

- `/start` - Begin onboarding or restart
- `/help` - Show help and available commands
- `/stats` - View your statistics and progress
- `/alias` - Change your alias
- `/block <alias>` - Block or unblock a user
- `/rules` - View lobby rules

#### Ranks

Users progress through ranks based on reputation (earned by sending media):

- 🥉 **Bronze** (0-49 points)
- 🥈 **Silver** (50-199 points)
- 🥇 **Gold** (200-499 points)
- 🏆 **Platinum** (500-999 points)
- 👑 **Diamond** (1000+ points)

## Documentation

- **README.md** - This file: Project overview, features, and setup guide
- **QUICKSTART.md** - Step-by-step quick start for developers
- **CLAUDE.md** - Comprehensive guide for Claude Code when working with this codebase
- **docs/** - Additional documentation:
  - `docs/architecture/` - Architecture and implementation details
  - `docs/reports/` - Project reports and code reviews

For production deployment, see QUICKSTART.md section 5.

### For Moderators

All moderation commands work in the bot's private chat.

#### Commands

- `/user <alias>` - View user details with action buttons
- `/warn <alias> [reason]` - Issue a warning
- `/kick <alias> [reason]` - Kick user (can rejoin)
- `/ban <alias> [reason]` - Permanently ban user
- `/unban <alias>` - Remove a ban
- `/delwarn <alias>` - Delete last warning
- `/delkick <alias>` - Delete last kick record
- `/delban <alias>` - Delete last ban record
- `/members` - Browse all members with inline keyboard

### For Admins

Admin commands include all moderator commands plus:

- `/announce <message>` - Send announcement to all users
- `/promote <alias> <role>` - Change user role (user/mod/admin)
- `/whitelist <alias>` - Add user to whitelist (bypass quotas)
- `/unwhitelist <alias>` - Remove from whitelist
- `/queuestats` - View current queue statistics
- `/clearqueues` - Clear all message queues (emergency recovery)

## Project Structure

```
AnonLobby/
├── src/
│   ├── bot/
│   │   ├── handlers/
│   │   │   ├── commands.ts      # User commands (/start, /help, /stats, etc.)
│   │   │   ├── moderation.ts    # Moderation commands
│   │   │   └── callbacks.ts     # Inline keyboard callbacks
│   │   ├── middleware/
│   │   │   ├── auth.ts          # Authentication and role checks
│   │   │   └── relay/           # Message relay logic
│   │   ├── services/
│   │   │   ├── userService.ts   # User management
│   │   │   ├── mediaService.ts  # Media handling
│   │   │   ├── statsService.ts  # Statistics
│   │   │   ├── rankService.ts   # Rank calculation
│   │   │   ├── quotaService.ts  # Quota enforcement
│   │   │   ├── moderationService.ts  # Moderation actions
│   │   │   ├── blockService.ts  # User blocking
│   │   │   ├── flagService.ts   # Content flagging
│   │   │   ├── approvalService.ts # User approval workflow
│   │   │   └── rulesService.ts  # Lobby rules management
│   │   └── index.ts             # Bot initialization
│   ├── db/
│   │   └── index.ts             # Database connection and helpers
│   └── utils/
│       ├── config.ts            # Configuration management
│       ├── logger.ts            # Winston logger setup
│       ├── time.ts              # Time utilities
│       └── telegram.ts          # Telegram formatting helpers
├── db/
│   └── migrations/
│       └── 001-015_*.sql        # Database migrations (numbered)
├── scripts/
│   └── migrate.js               # Migration runner
├── docs/                         # Documentation
│   ├── architecture/            # Architecture details
│   └── reports/                 # Project reports
├── package.json
├── tsconfig.json
├── .env.example
└── README.md
```

## Database Schema

### Users Table

Stores user accounts, aliases, quotas, and reputation.

### Messages Table

Records all messages sent through the lobby for reply tracking and statistics.

### Blocks Table

Tracks which users have blocked each other.

### Moderation Tables

- `warnings` - Warning records
- `kicks` - Kick records
- `bans` - Ban records

### Flags Table

Content reports from users to moderators.

## Scheduled Jobs

The bot runs two scheduled jobs:

1. **Daily Quota Enforcement** (midnight)

   - Removes users who haven't met weekly media requirements
   - Removes users who didn't complete onboarding

2. **Hourly Quota Reset** (every hour)
   - Resets weekly counters for users whose week has passed

## Logging

Logs are managed by Winston:

- **Development**: Pretty console output with debug level
- **Production**: File logging (`logs/error.log`, `logs/combined.log`) + console

## Error Handling

- All bot errors are caught and logged
- Users receive friendly error messages
- Database errors trigger retries where appropriate
- Graceful shutdown on SIGINT/SIGTERM

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Submit a pull request

## Security Considerations

- Never commit `.env` file
- Keep your bot token secure
- Use strong database passwords
- Regular database backups recommended
- Monitor logs for suspicious activity

## Troubleshooting

### Bot doesn't respond

- Check if bot is running: `ps aux | grep node`
- Verify bot token is correct
- Check logs for errors

### Database connection fails

- Verify DATABASE_URL is correct
- Check PostgreSQL is running: `pg_isready`
- Ensure database exists and migrations ran

### Messages not relaying

- Check user has completed onboarding
- Verify user is not banned
- Check logs for relay errors

## License

ISC

## Support

For issues and questions, please open an issue on GitHub.
