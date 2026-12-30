-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Initial database schema for AnonLobby bot
-- Create tables for users, messages, blocks, warnings, bans, kicks, and flags

-- Create ENUM types first (idempotent - safe to run multiple times)
DO $$ BEGIN
    CREATE TYPE user_role AS ENUM ('user', 'mod', 'admin');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE message_type AS ENUM ('text', 'photo', 'video', 'document', 'audio', 'voice', 'animation', 'sticker', 'video_note');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE flag_status AS ENUM ('open', 'reviewing', 'resolved', 'dismissed');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- Users table (idempotent)
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  telegram_id BIGINT NOT NULL UNIQUE,
  alias TEXT UNIQUE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  joined_at TIMESTAMP WITH TIME ZONE,
  last_active_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  role user_role NOT NULL DEFAULT 'user',
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  ban_reason TEXT,
  is_whitelisted BOOLEAN NOT NULL DEFAULT FALSE,
  reputation INTEGER NOT NULL DEFAULT 0,
  initial_media_count INTEGER NOT NULL DEFAULT 0,
  initial_window_expires_at TIMESTAMP WITH TIME ZONE,
  weekly_media_count INTEGER NOT NULL DEFAULT 0,
  weekly_period_start TIMESTAMP WITH TIME ZONE,
  CONSTRAINT alias_length CHECK (alias IS NULL OR (LENGTH(alias) >= 3 AND LENGTH(alias) <= 24))
);

-- Create indexes on users
CREATE INDEX IF NOT EXISTS idx_users_telegram_id ON users(telegram_id);
CREATE INDEX IF NOT EXISTS idx_users_alias ON users(alias);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_is_banned ON users(is_banned);

-- Messages table
CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_message_id BIGINT NOT NULL,
  media_group_id TEXT,
  type message_type NOT NULL,
  caption TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  reply_to_message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  replied_to_alias TEXT
);

-- Create indexes on messages
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_user_id);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_media_group ON messages(media_group_id) WHERE media_group_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_reply_to ON messages(reply_to_message_id) WHERE reply_to_message_id IS NOT NULL;

-- Blocks table
CREATE TABLE IF NOT EXISTS blocks (
  id SERIAL PRIMARY KEY,
  blocker_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CONSTRAINT no_self_block CHECK (blocker_user_id != blocked_user_id)
);

-- Unique constraint and indexes on blocks
CREATE UNIQUE INDEX IF NOT EXISTS idx_blocks_unique ON blocks(blocker_user_id, blocked_user_id);
CREATE INDEX IF NOT EXISTS idx_blocks_blocker ON blocks(blocker_user_id);
CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_user_id);

-- Warnings table
CREATE TABLE IF NOT EXISTS warnings (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issued_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE
);

-- Create indexes on warnings
CREATE INDEX IF NOT EXISTS idx_warnings_user ON warnings(user_id);
CREATE INDEX IF NOT EXISTS idx_warnings_is_deleted ON warnings(is_deleted);
CREATE INDEX IF NOT EXISTS idx_warnings_created_at ON warnings(created_at DESC);

-- Bans table
CREATE TABLE IF NOT EXISTS bans (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issued_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE
);

-- Create indexes on bans
CREATE INDEX IF NOT EXISTS idx_bans_user ON bans(user_id);
CREATE INDEX IF NOT EXISTS idx_bans_is_deleted ON bans(is_deleted);
CREATE INDEX IF NOT EXISTS idx_bans_created_at ON bans(created_at DESC);

-- Kicks table
CREATE TABLE IF NOT EXISTS kicks (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issued_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE
);

-- Create indexes on kicks
CREATE INDEX IF NOT EXISTS idx_kicks_user ON kicks(user_id);
CREATE INDEX IF NOT EXISTS idx_kicks_is_deleted ON kicks(is_deleted);
CREATE INDEX IF NOT EXISTS idx_kicks_created_at ON kicks(created_at DESC);

-- Flags table
CREATE TABLE IF NOT EXISTS flags (
  id SERIAL PRIMARY KEY,
  flagged_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  reason TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  status flag_status NOT NULL DEFAULT 'open'
);

-- Create indexes on flags
CREATE INDEX IF NOT EXISTS idx_flags_flagged_by ON flags(flagged_by_user_id);
CREATE INDEX IF NOT EXISTS idx_flags_message ON flags(message_id);
CREATE INDEX IF NOT EXISTS idx_flags_status ON flags(status);
CREATE INDEX IF NOT EXISTS idx_flags_created_at ON flags(created_at DESC);

