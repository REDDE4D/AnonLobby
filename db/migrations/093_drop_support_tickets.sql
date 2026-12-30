-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 093: Drop support ticket system
-- The ticket system has been removed from the bot

-- Drop triggers first
DROP TRIGGER IF EXISTS trigger_update_ticket_timestamp ON ticket_messages;
DROP TRIGGER IF EXISTS trigger_assign_ticket_number ON support_tickets;

-- Drop functions
DROP FUNCTION IF EXISTS update_ticket_timestamp();
DROP FUNCTION IF EXISTS assign_ticket_number();

-- Drop tables (ticket_messages references support_tickets, so drop it first)
DROP TABLE IF EXISTS ticket_messages;
DROP TABLE IF EXISTS support_tickets;

-- Drop sequence
DROP SEQUENCE IF EXISTS ticket_number_seq;
