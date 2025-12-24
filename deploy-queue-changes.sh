#!/bin/bash
set -e

echo "🏗️  Building project..."
npm run build

echo "📦 Creating deployment package..."
rm -f deploy.tar.gz
tar czf deploy.tar.gz dist/ package.json package-lock.json

echo "📤 Uploading to production server..."
scp deploy.tar.gz redde4d@10.25.25.245:/home/redde4d/lobbybot/

echo "🚀 Deploying on production server..."
ssh redde4d@10.25.25.245 << 'ENDSSH'
cd /home/redde4d/lobbybot

echo "⏸️  Stopping bot and workers..."
pm2 stop NutHouse || true
pm2 stop NutHouse-worker || true

echo "📦 Extracting new code..."
tar xzf deploy.tar.gz
rm deploy.tar.gz

echo "🔄 Starting bot and workers..."
pm2 start ecosystem.config.js

echo "✅ Deployment complete!"
pm2 list
ENDSSH

echo "✅ All done! The bot and workers are now running with the queue changes."
