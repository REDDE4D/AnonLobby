#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

# Quick fix for Docker Compose v2 syntax
# Replaces 'docker-compose' with 'docker compose'

echo "Fixing Docker Compose v2 syntax..."
sed -i.bak 's/docker-compose/docker compose/g' setup-postgres.sh
rm -f setup-postgres.sh.bak
echo "✓ Fixed setup-postgres.sh"

echo "Done! You can now run ./setup-postgres.sh"
