-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 044: Add support ticket system
-- Creates tables for ticket management with forum topic integration

-- Ticket status enum
DO $$ BEGIN
    CREATE TYPE ticket_status AS ENUM ('open', 'assigned', 'resolved', 'closed');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- Ticket category enum
DO $$ BEGIN
    CREATE TYPE ticket_category AS ENUM (
        'bug_report',
        'question',
        'ban_appeal',
        'report_user',
        'feature_request',
        'technical_issue',
        'other'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- Support tickets table
CREATE TABLE IF NOT EXISTS support_tickets (
  id SERIAL PRIMARY KEY,
  ticket_number INTEGER NOT NULL UNIQUE, -- Auto-incrementing ticket number for display
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category ticket_category NOT NULL,
  status ticket_status NOT NULL DEFAULT 'open',
  subject TEXT, -- Optional subject line
  initial_message TEXT, -- First message content (for record keeping)

  -- Forum topic tracking
  topic_id INTEGER, -- Telegram forum topic ID
  topic_message_id INTEGER, -- Initial message in the topic

  -- Assignment tracking
  assigned_to_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMP WITH TIME ZONE,

  -- Status tracking
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMP WITH TIME ZONE,
  closed_at TIMESTAMP WITH TIME ZONE,
  closed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,

  -- Metadata
  last_message_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  message_count INTEGER NOT NULL DEFAULT 0
);

-- Ticket messages table (tracks all messages in ticket conversation)
CREATE TABLE IF NOT EXISTS ticket_messages (
  id SERIAL PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,

  -- Message source
  sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_telegram_id BIGINT NOT NULL,

  -- Message content
  message_text TEXT,
  message_type TEXT NOT NULL DEFAULT 'text', -- text, photo, video, document, etc.

  -- Telegram message tracking (for deletion and reference)
  user_telegram_message_id BIGINT, -- Message ID in user's private chat
  admin_telegram_message_id BIGINT, -- Message ID in admin group topic

  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(user_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status);
CREATE INDEX IF NOT EXISTS idx_support_tickets_category ON support_tickets(category);
CREATE INDEX IF NOT EXISTS idx_support_tickets_assigned_to ON support_tickets(assigned_to_user_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_topic_id ON support_tickets(topic_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_created_at ON support_tickets(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_ticket_number ON support_tickets(ticket_number);

-- Composite index for active tickets lookup
CREATE INDEX IF NOT EXISTS idx_support_tickets_user_active
  ON support_tickets(user_id, status)
  WHERE status IN ('open', 'assigned');

-- Composite index for admin ticket list
CREATE INDEX IF NOT EXISTS idx_support_tickets_admin_view
  ON support_tickets(status, updated_at DESC);

-- Ticket messages indexes
CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket ON ticket_messages(ticket_id);
CREATE INDEX IF NOT EXISTS idx_ticket_messages_sender ON ticket_messages(sender_user_id);
CREATE INDEX IF NOT EXISTS idx_ticket_messages_created_at ON ticket_messages(created_at DESC);

-- Sequence for ticket numbers (separate from ID for clean numbering)
CREATE SEQUENCE IF NOT EXISTS ticket_number_seq START 1;

-- Function to auto-assign ticket number
CREATE OR REPLACE FUNCTION assign_ticket_number()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.ticket_number IS NULL THEN
    NEW.ticket_number := nextval('ticket_number_seq');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to auto-assign ticket number
DROP TRIGGER IF EXISTS trigger_assign_ticket_number ON support_tickets;
CREATE TRIGGER trigger_assign_ticket_number
  BEFORE INSERT ON support_tickets
  FOR EACH ROW
  EXECUTE FUNCTION assign_ticket_number();

-- Function to update ticket's updated_at timestamp
CREATE OR REPLACE FUNCTION update_ticket_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE support_tickets
  SET updated_at = NOW(),
      last_message_at = NOW(),
      message_count = message_count + 1
  WHERE id = NEW.ticket_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update ticket timestamp when message added
DROP TRIGGER IF EXISTS trigger_update_ticket_timestamp ON ticket_messages;
CREATE TRIGGER trigger_update_ticket_timestamp
  AFTER INSERT ON ticket_messages
  FOR EACH ROW
  EXECUTE FUNCTION update_ticket_timestamp();
