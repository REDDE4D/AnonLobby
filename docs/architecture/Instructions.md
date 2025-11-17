# Project Specification: Telegram Lobby Bot

You are an expert Node.js backend engineer.
Your task: **implement a production-ready Telegram Lobby Bot** according to the following specification.

The bot acts as an anonymous media-driven lobby: users chat 1:1 with the bot, and the bot relays their content to all other lobby members with aliases and rich reply/visual handling.

---

## 1. Tech Stack & General Requirements

**Languages & Frameworks**

- Runtime: Node.js (LTS, e.g. 20.x)
- Bot framework: **Telegraf v4**
- Database: **PostgreSQL**
- Logging: **Winston**
- DB access: use the `pg` library (`node-postgres`) with a small query helper layer (no heavy ORM needed unless you think it’s clearly beneficial).

**Code Quality**

- Use TypeScript if possible; otherwise well-typed JSDoc in JS is OK.
- Organize the code into modules (no giant single file).
- Include basic error handling and input validation.
- Write clear comments for important flows and tricky parts.

**Project Structure (suggested)**

Create a structure similar to:

```text
project-root/
  src/
    bot/
      index.ts           // Telegraf setup & launch
      middleware/
        auth.ts          // user registration / alias / quota checks
        relay.ts         // message relay logic
      handlers/
        commands.ts      // /start, /help, /stats, /alias, etc.
        callbacks.ts     // button callbacks
        moderation.ts    // warn/kick/ban/etc handlers
      services/
        userService.ts
        mediaService.ts
        statsService.ts
        moderationService.ts
        rankService.ts
        quotaService.ts
        flagService.ts
      utils/
        logger.ts        // Winston logger factory
        config.ts        // env parsing + config object
        time.ts
        telegram.ts      // helpers for formatting messages, keyboards
    db/
      migrations/
        001_init.sql
        ...
      index.ts           // DB pool + helper functions
  package.json
  tsconfig.json (if TS)
  .env.example
  README.md
```

You may adjust file names for clarity, but keep the separation of concerns.

---

## 2. Environment & Configuration

Use environment variables and a central `config.ts` module.

Required env vars (extend if needed):

- `BOT_TOKEN` – Telegram bot token
- `DATABASE_URL` – PostgreSQL connection URL
- `ADMIN_GROUP_CHAT_ID` – Telegram chat ID for the admin group
- `MOD_GROUP_CHAT_ID` – Telegram chat ID for the mod group (can be same as admin if desired)
- `LOBBY_NAME` – Name used in messages/announcements
- `NODE_ENV` – `development` | `production`

Optional / QOL:

- `WEEKLY_MEDIA_REQUIREMENT` (default 25)
- `INITIAL_MEDIA_REQUIREMENT` (default 5)
- `INITIAL_MEDIA_WINDOW_MINUTES` (default 30)

The `config.ts` should:

- Parse these env vars.
- Provide defaults when reasonable.
- Throw a clear error if critical variables are missing.

---

## 3. Core Concepts & Data Model

### 3.1. Concepts

- **User**: A Telegram user that started the bot and joined the lobby.

- **Alias**: User-chosen display name within the lobby. Used as header/caption in relayed messages, plus rank emoji prefix.

- **Media**: Any photo / video / document / voice / audio / animation (you decide the exact list).

- **Album (Media Group)**: Telegram media groups (multiple media in one message).

- **Rank / Reputation**:

  - Users earn **reputation points** by sending media.
  - More media in a message / album ⇒ more points.
  - Rank is derived from reputation and visualized as an emoji prefix before alias.

- **Onboarding Quotas**:

  - Within the **first 30 minutes** after joining, user must send **at least 5 media messages**.
  - Per week, the user must send **at least 25 media items**.
  - If quotas are not met, the user will be **removed from the lobby** (or marked inactive).

- **Block**:

  - Users can block other users; blocked users’ content is not relayed to them.

- **Flagging**:

  - Users can flag content (e.g. via reply command or button).
  - This sends a detailed report to the **admin/mod group**.

- **Moderation**:

  - Mods/Admins can warn, kick, ban users, etc., based on alias or by replying to relayed messages.

### 3.2. Database Schema (PostgreSQL)

Define the following tables (you can refine names and fields as needed, but keep the semantics):

#### `users`

- `id` (PK, serial or UUID)
- `telegram_id` (bigint, unique, indexed)
- `alias` (text, unique)
- `created_at` (timestamp with time zone)
- `joined_at` (timestamp with time zone) – when user completed initial alias + join
- `last_active_at` (timestamp with time zone)
- `role` (enum: `user`, `mod`, `admin`)
- `is_banned` (boolean, default false)
- `ban_reason` (text, nullable)
- `is_whitelisted` (boolean, default false) – bypass quotas
- `reputation` (integer, default 0)
- `initial_media_count` (integer, default 0) – count of media in first 30 minutes
- `initial_window_expires_at` (timestamp, nullable) – onboarding deadline
- `weekly_media_count` (integer, default 0) – reset weekly
- `weekly_period_start` (timestamp, nullable) – when current week tracking started

#### `messages`

- `id` (PK)
- `sender_user_id` (FK → users.id)
- `original_message_id` (bigint) – Telegram message ID in sender chat
- `media_group_id` (text, nullable) – Telegram media group ID
- `type` (enum: `text`, `photo`, `video`, `document`, `audio`, etc.)
- `caption` (text, nullable)
- `created_at` (timestamp with time zone)
- `reply_to_message_id` (FK → messages.id, nullable) – logical reply chain
- `replied_to_alias` (text, nullable cache)

You can split media details into a separate table if needed, but this simple schema is fine.

#### `blocks`

- `id` (PK)
- `blocker_user_id` (FK → users.id)
- `blocked_user_id` (FK → users.id)
- unique index on (`blocker_user_id`, `blocked_user_id`)

#### `warnings`

- `id` (PK)
- `user_id` (FK → users.id)
- `issued_by_user_id` (FK → users.id or nullable for “system”)
- `reason` (text)
- `created_at` (timestamp with time zone)
- `is_deleted` (boolean, default false)

#### `bans`

- `id` (PK)
- `user_id` (FK → users.id)
- `issued_by_user_id` (FK → users.id)
- `reason` (text)
- `created_at` (timestamp with time zone)
- `is_deleted` (boolean, default false)

#### `kicks`

- Similar to `bans`, but for kicks.

#### `flags`

- `id` (PK)
- `flagged_by_user_id` (FK → users.id)
- `message_id` (FK → messages.id)
- `reason` (text, nullable)
- `created_at` (timestamp with time zone)
- `status` (enum: `open`, `reviewing`, `resolved`, `dismissed`)

You may add any helper tables you find useful (e.g., `user_stats_cache`, `audit_log`).

---

## 4. User Flow & Behavior

### 4.1. /start & Onboarding

When a user starts or messages the bot in a private chat:

1. If user not found in DB:

   - Create a new `users` row with:

     - `telegram_id`
     - `created_at = now()`
     - `initial_window_expires_at = now() + INITIAL_MEDIA_WINDOW_MINUTES`
     - `initial_media_count = 0`
     - `weekly_period_start = now()`

   - Ask them to set an alias:

     - Send a message:
       “Welcome to **{{LOBBY_NAME}}**. Please choose an alias (display name) for this lobby. It must be unique and cannot be changed too often.”

   - Wait for user to send alias text (validate length, characters, uniqueness).

2. Alias selection:

   - Validate alias:

     - Not empty.
     - Reasonable length (e.g., 3–24 chars).
     - No special control chars / obscene words (basic check).
     - Unique in DB.

   - If invalid or already taken, send an error and ask again with a helpful explanation.
   - On success:

     - Save alias in DB.
     - Acknowledge:
       “Your alias is set to: 🌟 `<rank_emoji> Alias` (rank may start as default).”
     - Explain rules:

       - Within **30 minutes**, send **5 media items** to fully join.
       - Weekly requirement: **25 media items**.
       - Messages are relayed to all lobby members **anonymously by alias**.
       - Content guidelines and flagging.

3. Onboarding media requirement:

   - For every media they send during the initial period:

     - Increment `initial_media_count`.
     - If `initial_media_count >= INITIAL_MEDIA_REQUIREMENT`, consider them **fully joined**.

   - If initial window expires and they haven’t met the requirement:

     - Option A: Mark them as inactive / blocked from sending until they restart onboarding.
     - Option B: Auto-remove; send a message explaining they didn’t meet the requirement and can `/start` again.

   - Implement whichever is simpler but consistent. Add explicit comments.

### 4.2. Message Relay Logic (Core)

Users interact with the bot **via private chat**. The “lobby” is a logical construct over all active users.

**For every incoming message** from a non-banned, onboarded user:

1. Check if user meets conditions:

   - Not banned.
   - Not missing alias.
   - Not blocked by quotas etc. (except system messages).

2. Store message metadata in `messages` table.

3. Determine whether the message is:

   - Text.
   - Single media.
   - Media group (album).

4. **Relay to all other lobby members**:

   - For each active user `target`:

     - Skip if `target` is:

       - The sender and you will handle separately.
       - Has blocked the sender (`blocks` table).
       - Banned or inactive.

     - Send:

       - **Text message**:

         - Format:
           `"<rank_emoji> Alias\n\nOriginal text"`

           - Optionally add a subtle reply marker if this is a reply (e.g., “↪ in reply to <other_alias>”).

       - **Single media**:

         - Send media with caption:
           `"<rank_emoji> Alias"`

           - If original caption exists, you may include it below (e.g., alias as header, caption below).

       - **Media group** (album):

         - Relay media as an album.
         - Each album should have a caption like:
           `"Alias – Album 1/X"` on the first item (or a separate text message before/after sending album).
         - X is the total number of albums in that sequence; if this is a single album, use `1/1`.

5. **For the sender themselves**:

   - Delete their original message from the bot chat (if possible).
   - Re-send (relay) the message back to them as if from the lobby:

     - Same formatting as for other users, so they see what everyone else sees.

6. **Confirmation checkmark**:

   - For any **text** message sent by user:

     - Send a ✅ checkmark message as confirmation.
     - Delete it after 5 seconds.

   - For **media**:

     - Send a ✅ with media count, e.g., `✅ Media #5/25 this week` or at least `✅ (total media: N)`.
     - Also delete after 5 seconds.

   - Make sure this checkmark is independent and doesn’t break the relay logic.

7. **Reply handling**:

   - When a user **replies to a relayed message**:

     - Determine which original `messages.id` this relates to (you might store mapping in DB or in a transient in-memory map keyed by `(chat_id, message_id)`).
     - Determine the original sender’s alias and user ID.
     - When relaying this reply:

       - Prefix text with something like:

         - `"<rank_emoji> Alias\n↪ in reply to <other_alias>\n\ntext"`

       - For media replies, similar caption or preceding text message.

     - Ensure the original sender also receives this reply among all others (respect block list).

---

## 5. Quotas, Weekly Reset & Removal

### 5.1. Weekly Media Requirement

- Each user must send **25 media items per week** (configurable).
- These are counted in `weekly_media_count`.
- A week can be defined as rolling 7 days or a fixed weekly period (e.g., Monday–Sunday). For simplicity, you can:

  - Store `weekly_period_start`, and if `now() - weekly_period_start >= 7 days`, reset `weekly_media_count` and set a new `weekly_period_start`.

### 5.2. Enforcement

Implement a scheduled job (e.g., using `node-cron` or a simple `setInterval` + checking logic) that:

- Runs at least once per day (or more frequently if you like).
- For each user:

  - If not `is_whitelisted` and **week is over** and `weekly_media_count < WEEKLY_MEDIA_REQUIREMENT`:

    - Mark the user as **removed**:

      - Could be `is_banned` with reason “Inactive quota failure” **or** a separate `is_active` field set to false.

    - Optionally send them a message explaining:

      - They didn’t meet the weekly requirement.
      - They’re removed and may rejoin later (depending on desired behavior).

- Reset weekly counters when period ends.

On each media message:

- Increase:

  - `weekly_media_count`.
  - `reputation` (e.g., +1 per media item).

- Optionally, show progress to user in the checkmark message.

---

## 6. User Commands & Features

### 6.1. Basic Commands

Implement at least:

- `/start` — onboarding flow (as described).
- `/help` — show:

  - How the lobby works.
  - Media quotas.
  - How alias / replies / blocking / flagging / ranks work.

- `/alias` — change alias (with a cooldown, e.g., once per 7 days).
- `/stats` — show detailed user stats.
- `/block <alias>` / `Unblock` via menu or:

  - Use either inline keyboard toggles or text commands.

- `/flag` — can be done by replying to a message and sending `/flag`, or via a “Flag” button.

### 6.2. Stats Command

`/stats` should give:

- Alias + rank emoji + reputation.
- Lifetime sent messages count.
- Lifetime sent media count, broken down by type (img/video/etc.).
- This week’s media count & progress (e.g., `12/25`).
- Warnings count.
- Whether user is whitelisted, and current role (user/mod/admin).

Implement `statsService` to compute this efficiently (maybe combining DB queries with small aggregation).

### 6.3. Rank System

Define a simple rank system:

- For example:

  - `0–49` points: `🥉`
  - `50–199`: `🥈`
  - `200–499`: `🥇`
  - `500+`: `🏆`

Implement a `rankService` that:

- Given `reputation`, returns the rank emoji.
- For convenience, store rank emoji in user state per message or compute on the fly.

Rank emoji should be prefixed to alias anywhere alias is displayed.

### 6.4. Blocking

Blocking flow:

- User sends a command or uses buttons from user info to **block/unblock** another alias.
- Insert or delete from `blocks` table.
- When relaying:

  - Skip messages where `target` has blocked `sender`.

---

## 7. Moderation & Admin Features

### 7.1. Roles

Implement roles in `users.role`:

- `user`
- `mod`
- `admin`

Allow:

- Admins: all mod actions + admin actions.
- Mods: only moderation, not promotions/whitelist.

### 7.2. Mod Commands

Implement commands (accessible only to `mod` or `admin`):

- `/user <alias>` – show user info:

  - Alias, reputation, rank, weekly media, warnings count, status (banned/active/whitelisted).
  - Show inline buttons for:

    - Warn
    - Kick
    - Ban
    - Delete last warn (`delwarn`)
    - Delete last kick (`delkick`)
    - Delete last ban (`delban`)
    - Block/Unblock (if relevant)

- `/warn <alias> [reason]`
- `/kick <alias> [reason]`
- `/ban <alias> [reason]`
- `/delwarn <alias>`
- `/delkick <alias>`
- `/delban <alias>`

All actions should also be possible by **replying to a relayed message**:

- When a mod/admin replies to a relayed message with `/warn`, `/kick`, `/ban`, etc.:

  - The bot determines the originating user and applies the action.
  - Provide confirmation messages to the mod/admin.
  - Inform the affected user when appropriate (for warn/kick/ban).

Maintain history in `warnings`, `kicks`, `bans` tables.

**Member Search via Buttons:**

- Provide a command, e.g. `/members`, that:

  - Shows a paginated list of members as inline buttons (aliases).
  - Clicking an alias button opens the user info view with the action buttons.
  - This view should use inline keyboards only (no free text needed).

### 7.3. Admin-Only Features

Admin commands:

- `/announce` — admin can send an announcement to all members:

  - Implementation: Admin writes the message in private chat or admin group, replies with `/announce`, bot relays to all active users.

- `/promote <alias> <role>` — change role to `mod` or `admin`.
- `/whitelist <alias>` / `/unwhitelist <alias>` — set `is_whitelisted` to bypass quotas.
- Mods should not be warnable/kickable/bannable by normal users; ensure moderation commands ignore mod/admin targets unless executed by admin.

### 7.4. Flagging Content

Flow:

- User replies to a relayed message and sends `/flag` or clicks a “🚩 Flag” button.
- Optional: Ask user for optional reason.
- Create a `flags` row.
- Notify `MOD_GROUP_CHAT_ID` or `ADMIN_GROUP_CHAT_ID`:

  - Include:

    - Alias of the flagger.
    - Alias of the content owner.
    - Link or copy of the flagged message content (text/media).
    - Timestamp.
    - Buttons: “Warn”, “Ignore”, “Ban”, etc., which trigger moderation commands on that user.

---

## 8. Logging & Error Handling

### 8.1. Winston Logger

Implement a Winston logger:

- Log levels: `error`, `warn`, `info`, `debug`.
- In development, log to console with pretty format.
- In production, log to file(s) and optionally console.

Log important events:

- User onboarding success/failure.
- Alias changes.
- Quota enforcement actions (e.g., users removed for inactivity).
- Moderation actions.
- DB errors and Telegram API errors.

### 8.2. Error Handling

- Wrap main handlers in try/catch.
- For recoverable errors:

  - Log error with context (user ID, action).
  - Send user a generic “something went wrong” message if appropriate.

- For unrecoverable errors:

  - Let the process crash only if necessary; otherwise log and continue.

---

## 9. User Experience & QOL Features

Please add any reasonable QOL / UX improvements, for example:

- **Inline keyboards** for:

  - Alias confirmation.
  - Block/unblock.
  - Viewing stats and switching pages.
  - Moderation actions from user info.

- **Rate limiting / spam protection**:

  - Minimal per-user flood control (e.g., max X messages per 5 seconds).
  - If exceeded, temporarily ignore or warn.

- **Consistency**:

  - Centralized message templates with clear wording and a neutral tone.
  - Reuse components for alias headers, reply markers, etc.

- **Resilience**:

  - Graceful handling if Telegram API temporarily fails.
  - Retry short-lived Telegram send errors a couple of times.

- **Help & Rules**:

  - `/help` and `/rules` should clearly explain:

    - Anonymity model.
    - Media quotas.
    - Ranking & reputation.
    - Blocking, flagging, moderation.

Document any assumptions or non-obvious decisions in comments or README.

---

## 10. Deliverables

Please produce:

1. **Fully working codebase** matching this spec, including:

   - `package.json` with necessary dependencies.
   - TypeScript config (if TS) or equivalent JS project setup.
   - Database connection and migration SQL files.

2. **DB migration scripts** (`db/migrations/*.sql`) that create all necessary tables and enums.

3. A clear **README.md** that explains:

   - How to install.
   - How to configure env vars.
   - How to run migrations.
   - How to start the bot.
   - Basic overview of commands.

You can also slightly refine or extend the design if needed for practicality, but keep all **explicitly requested features** and behaviors intact.
