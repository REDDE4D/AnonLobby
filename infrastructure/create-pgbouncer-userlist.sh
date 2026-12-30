#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

# Create PgBouncer userlist.txt from environment

if [ -f .env.postgres ]; then
    source .env.postgres
else
    echo "Error: .env.postgres not found"
    exit 1
fi

# Generate MD5 hash for PgBouncer (format: md5 + md5(password + username))
PASSWORD_HASH=$(echo -n "${POSTGRES_PASSWORD}postgres" | md5sum | cut -d' ' -f1)
MD5_HASH="md5${PASSWORD_HASH}"

# Create userlist.txt
cat > pgbouncer-userlist.txt << EOF
"postgres" "${MD5_HASH}"
EOF

echo "✓ Created pgbouncer-userlist.txt"
