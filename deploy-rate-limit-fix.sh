#!/bin/bash

# Rate Limit Fix Deployment
# Reduces workers from 6 to 3 and deploys PARALLEL_BATCHES=2 fix

set -e

echo "======================================"
echo "Rate Limit Fix Deployment"
echo "======================================"
echo ""

# Configuration
REMOTE_USER="redde4d"
REMOTE_HOST="10.25.25.245"
REMOTE_DIR="/home/redde4d/lobbybot"

echo "1. Cleaning local dist folder..."
rm -rf dist/
echo "   ✓ Cleaned"
echo ""

echo "2. Building TypeScript..."
npm run build
echo "   ✓ Built"
echo ""

echo "3. Deploying to server..."
rsync -avz --delete \
  --exclude 'node_modules' \
  --exclude '.git' \
  --exclude '.env' \
  --exclude 'logs' \
  --exclude '*.log' \
  . ${REMOTE_USER}@${REMOTE_HOST}:${REMOTE_DIR}/
echo "   ✓ Deployed"
echo ""

echo "4. Installing dependencies on server..."
ssh ${REMOTE_USER}@${REMOTE_HOST} "cd ${REMOTE_DIR} && npm install --production"
echo "   ✓ Installed"
echo ""

echo "5. Scaling workers from 6 to 3..."
echo "   Scaling NutHouse workers..."
ssh ${REMOTE_USER}@${REMOTE_HOST} "pm2 scale NutHouse-worker 3"
echo "   Scaling NoRules workers..."
ssh ${REMOTE_USER}@${REMOTE_HOST} "pm2 scale NoRules-worker 3"
echo "   Scaling SilentLobby workers..."
ssh ${REMOTE_USER}@${REMOTE_HOST} "pm2 scale SilentLobby-worker 3"
echo "   Scaling ToddLobby workers..."
ssh ${REMOTE_USER}@${REMOTE_HOST} "pm2 scale ToddLobby-worker 3"
echo "   ✓ Scaled all workers to 3 instances"
echo ""

echo "6. Restarting all services..."
ssh ${REMOTE_USER}@${REMOTE_HOST} "pm2 restart all"
echo "   ✓ Restarted"
echo ""

echo "7. Checking status..."
ssh ${REMOTE_USER}@${REMOTE_HOST} "pm2 list"
echo ""

echo "======================================"
echo "Deployment Complete!"
echo "======================================"
echo ""
echo "Changes deployed:"
echo "  - PARALLEL_BATCHES: 4 → 2"
echo "  - Workers per lobby: 6 → 3"
echo "  - Expected concurrent ops: ~300 (was ~1,200)"
echo ""
echo "Monitor logs with: ssh ${REMOTE_USER}@${REMOTE_HOST} 'pm2 logs NutHouse-worker'"
