#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

# Setup script for PgBouncer userlist
# This script helps generate the userlist.txt file with MD5 password hashes

set -e

echo "========================================="
echo "PgBouncer Userlist Setup"
echo "========================================="
echo ""

# Check if userlist.txt already exists
if [ -f "pgbouncer/userlist.txt" ]; then
    echo "⚠️  Warning: pgbouncer/userlist.txt already exists!"
    read -p "Do you want to overwrite it? (y/n): " -n 1 -r
    echo
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        echo "Aborted."
        exit 0
    fi
fi

# Prompt for database username
read -p "Enter PostgreSQL username (default: postgres): " DB_USER
DB_USER=${DB_USER:-postgres}

# Prompt for database password (hidden input)
echo ""
echo "Enter PostgreSQL password for user '$DB_USER':"
read -s DB_PASSWORD

if [ -z "$DB_PASSWORD" ]; then
    echo "Error: Password cannot be empty!"
    exit 1
fi

echo ""
echo "Generating MD5 hash..."

# Generate MD5 hash
# Format: md5(password + username)
HASH_INPUT="${DB_PASSWORD}${DB_USER}"
MD5_HASH=$(echo -n "$HASH_INPUT" | md5sum | awk '{print $1}')
FULL_HASH="md5${MD5_HASH}"

echo "Hash generated: $FULL_HASH"
echo ""

# Create userlist.txt
mkdir -p pgbouncer
echo "\"$DB_USER\" \"$FULL_HASH\"" > pgbouncer/userlist.txt
chmod 600 pgbouncer/userlist.txt

echo "✅ Created pgbouncer/userlist.txt"
echo "✅ Set permissions to 600 (read/write for owner only)"
echo ""
echo "File contents:"
cat pgbouncer/userlist.txt
echo ""

# Verify connection string format
echo "========================================="
echo "Next Steps"
echo "========================================="
echo ""
echo "1. Update your .env file with:"
echo "   DATABASE_URL=postgresql://$DB_USER:YOUR_PASSWORD@localhost:6432/anonlobby"
echo ""
echo "2. Start PgBouncer:"
echo "   docker-compose -f docker-compose.pgbouncer.yml up -d"
echo ""
echo "3. Test the connection:"
echo "   psql -h localhost -p 6432 -U $DB_USER -d anonlobby"
echo ""
echo "4. View PgBouncer stats:"
echo "   psql -h localhost -p 6432 -U $DB_USER pgbouncer -c 'SHOW STATS'"
echo ""
echo "For more information, see SCALING.md"
echo ""
