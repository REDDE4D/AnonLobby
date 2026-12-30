#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC


# Deployment Script for AnonLobby Bot
# This script deploys the bot to the production server
# Usage: ./scripts/deploy.sh [options]
# Options:
#   --skip-build    Skip the build step (use existing dist folder)
#   --no-restart    Deploy without restarting the bot
#   --dry-run       Show what would be deployed without actually deploying

set -e  # Exit on error

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Production server details
PROD_USER="redde4d"
PROD_HOST="10.25.25.245"
PROD_DIR="/home/redde4d/lobbybot"
PM2_SERVICE="NutHouse"

# Parse command line arguments
SKIP_BUILD=false
NO_RESTART=false
DRY_RUN=false

for arg in "$@"; do
  case $arg in
    --skip-build)
      SKIP_BUILD=true
      shift
      ;;
    --no-restart)
      NO_RESTART=true
      shift
      ;;
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    --help)
      echo "Usage: ./scripts/deploy.sh [options]"
      echo ""
      echo "Options:"
      echo "  --skip-build    Skip the build step (use existing dist folder)"
      echo "  --no-restart    Deploy without restarting the bot"
      echo "  --dry-run       Show what would be deployed without actually deploying"
      echo "  --help          Show this help message"
      exit 0
      ;;
    *)
      echo -e "${RED}Unknown option: $arg${NC}"
      echo "Use --help to see available options"
      exit 1
      ;;
  esac
done

echo -e "${BLUE}╔════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║   AnonLobby Bot Deployment Script     ║${NC}"
echo -e "${BLUE}╔════════════════════════════════════════╗${NC}"
echo ""

# Check if we're in the correct directory
if [ ! -f "package.json" ]; then
  echo -e "${RED}Error: package.json not found. Please run this script from the project root.${NC}"
  exit 1
fi

# Get current version from package.json
CURRENT_VERSION=$(node -p "require('./package.json').version")
echo -e "${GREEN}Current version: ${CURRENT_VERSION}${NC}"
echo ""

# Step 1: Clean and build
if [ "$SKIP_BUILD" = false ]; then
  echo -e "${YELLOW}[1/5] Cleaning and building...${NC}"

  # Clean dist folder
  if [ -d "dist" ]; then
    echo "  → Removing old dist/ folder..."
    rm -rf dist
  fi

  # Build
  echo "  → Building TypeScript..."
  npm run build

  if [ $? -ne 0 ]; then
    echo -e "${RED}Build failed! Aborting deployment.${NC}"
    exit 1
  fi

  echo -e "${GREEN}  ✓ Build complete${NC}"
  echo ""
else
  echo -e "${YELLOW}[1/5] Skipping build (using existing dist/)${NC}"

  if [ ! -d "dist" ]; then
    echo -e "${RED}Error: dist/ folder not found. Cannot skip build.${NC}"
    exit 1
  fi

  echo ""
fi

# Step 2: Verify SSH connection
echo -e "${YELLOW}[2/5] Verifying SSH connection...${NC}"

if [ "$DRY_RUN" = false ]; then
  ssh -o ConnectTimeout=10 ${PROD_USER}@${PROD_HOST} "echo 'Connection successful'" > /dev/null 2>&1

  if [ $? -ne 0 ]; then
    echo -e "${RED}Error: Cannot connect to production server${NC}"
    echo -e "${RED}Please check your SSH connection and credentials${NC}"
    exit 1
  fi

  echo -e "${GREEN}  ✓ SSH connection successful${NC}"
else
  echo -e "${BLUE}  [DRY RUN] Would verify SSH connection${NC}"
fi

echo ""

# Step 3: Sync files to production
echo -e "${YELLOW}[3/5] Syncing files to production...${NC}"

RSYNC_CMD="rsync -avz --delete"

if [ "$DRY_RUN" = true ]; then
  RSYNC_CMD="$RSYNC_CMD --dry-run"
  echo -e "${BLUE}  [DRY RUN MODE - No files will be changed]${NC}"
fi

# Sync dist folder
echo "  → Syncing dist/ folder..."
$RSYNC_CMD \
  --exclude node_modules \
  --exclude coverage \
  --exclude .env \
  --exclude .git \
  --exclude logs \
  dist/ ${PROD_USER}@${PROD_HOST}:${PROD_DIR}/dist/

if [ $? -ne 0 ]; then
  echo -e "${RED}Error: Failed to sync dist/ folder${NC}"
  exit 1
fi

# Sync package.json (for version info)
echo "  → Syncing package.json..."
$RSYNC_CMD package.json ${PROD_USER}@${PROD_HOST}:${PROD_DIR}/

if [ $? -ne 0 ]; then
  echo -e "${RED}Error: Failed to sync package.json${NC}"
  exit 1
fi

echo -e "${GREEN}  ✓ Files synced successfully${NC}"
echo ""

# Step 4: Run migrations (if needed)
echo -e "${YELLOW}[4/5] Checking for pending migrations...${NC}"

if [ "$DRY_RUN" = false ]; then
  # Check if there are pending migrations by comparing migration files
  LOCAL_MIGRATIONS=$(ls db/migrations/*.sql 2>/dev/null | wc -l)

  if [ $LOCAL_MIGRATIONS -gt 0 ]; then
    echo "  → Found $LOCAL_MIGRATIONS migration files"
    echo "  → You may need to run migrations on production:"
    echo "     ssh ${PROD_USER}@${PROD_HOST} \"cd ${PROD_DIR} && npm run migrate\""
    echo ""
    read -p "  Run migrations now? (y/N): " -n 1 -r
    echo

    if [[ $REPLY =~ ^[Yy]$ ]]; then
      echo "  → Running migrations on production..."
      ssh ${PROD_USER}@${PROD_HOST} "cd ${PROD_DIR} && npm run migrate"

      if [ $? -eq 0 ]; then
        echo -e "${GREEN}  ✓ Migrations completed${NC}"
      else
        echo -e "${RED}  ✗ Migration failed${NC}"
        echo -e "${YELLOW}  You may need to run migrations manually${NC}"
      fi
    else
      echo -e "${YELLOW}  Skipping migrations${NC}"
    fi
  else
    echo "  → No migration files found"
  fi
else
  echo -e "${BLUE}  [DRY RUN] Would check for pending migrations${NC}"
fi

echo ""

# Step 5: Restart bot
if [ "$NO_RESTART" = false ]; then
  echo -e "${YELLOW}[5/5] Restarting bot on production...${NC}"

  if [ "$DRY_RUN" = false ]; then
    ssh ${PROD_USER}@${PROD_HOST} "cd ${PROD_DIR} && pm2 restart ${PM2_SERVICE}"

    if [ $? -ne 0 ]; then
      echo -e "${RED}Error: Failed to restart bot${NC}"
      exit 1
    fi

    echo -e "${GREEN}  ✓ Bot restarted successfully${NC}"
    echo ""

    # Wait a moment for the bot to start
    echo "  → Waiting for bot to start..."
    sleep 3

    # Show recent logs
    echo -e "${YELLOW}Recent logs:${NC}"
    echo -e "${BLUE}──────────────────────────────────────────${NC}"
    ssh ${PROD_USER}@${PROD_HOST} "pm2 logs ${PM2_SERVICE} --lines 20 --nostream"
    echo -e "${BLUE}──────────────────────────────────────────${NC}"

  else
    echo -e "${BLUE}  [DRY RUN] Would restart bot: pm2 restart ${PM2_SERVICE}${NC}"
  fi
else
  echo -e "${YELLOW}[5/5] Skipping bot restart${NC}"
fi

echo ""
echo -e "${GREEN}╔════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║     Deployment Complete! ✓             ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════╝${NC}"
echo ""

if [ "$DRY_RUN" = false ]; then
  echo -e "${BLUE}Deployed version: ${CURRENT_VERSION}${NC}"
  echo ""
  echo "Useful commands:"
  echo "  • View logs:    ssh ${PROD_USER}@${PROD_HOST} \"pm2 logs ${PM2_SERVICE}\""
  echo "  • Check status: ssh ${PROD_USER}@${PROD_HOST} \"pm2 status\""
  echo "  • Restart bot:  ssh ${PROD_USER}@${PROD_HOST} \"pm2 restart ${PM2_SERVICE}\""
else
  echo -e "${BLUE}This was a dry run. No changes were made to production.${NC}"
  echo "Run without --dry-run to actually deploy."
fi

echo ""
