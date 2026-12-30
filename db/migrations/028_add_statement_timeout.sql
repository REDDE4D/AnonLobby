-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 028: Add statement timeout for query protection
-- Prevents long-running queries from blocking the connection pool
-- Set to 30 seconds to allow for complex queries but prevent runaway operations

-- Note: This migration documents the recommended PostgreSQL configuration.
-- The actual setting should be applied manually via:
--   ALTER DATABASE your_database_name SET statement_timeout = '30s';
-- Or in postgresql.conf:
--   statement_timeout = 30000  # milliseconds
--
-- For PgBouncer setups, set in postgresql.conf on the PostgreSQL server.
-- After setting, restart PostgreSQL and the bot to apply the change.

-- This migration file serves as documentation and version tracking
-- No actual schema changes are made here
