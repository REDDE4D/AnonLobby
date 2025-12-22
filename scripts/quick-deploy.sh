#!/bin/bash

# Quick Deployment Script for AnonLobby Bot
# This is a simplified version of deploy.sh for quick deployments
# Usage: ./scripts/quick-deploy.sh

set -e

# Color codes
GREEN='\033[0;32m'
BLUE='\033[0;34m'
NC='\033[0m'

echo -e "${BLUE}🚀 Quick Deploy to Production${NC}"
echo ""

# Run the full deployment script with all default options
./scripts/deploy.sh

echo -e "${GREEN}✓ Quick deployment complete!${NC}"
