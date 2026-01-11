#!/bin/bash

# Interactive deployment script for AnonLobby bot
# Allows choosing which production instance to deploy to

set -e  # Exit on error

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Server configuration
SERVER_USER="redde4d"
SERVER_HOST="10.25.25.21"
INSTANCE1_DIR="/home/redde4d/lobbybot"
INSTANCE2_DIR="/home/redde4d/lob"
INSTANCE3_DIR="/home/redde4d/todlob"
INSTANCE4_DIR="/home/redde4d/lobby3"  # Update this if there's a fourth instance
INSTANCE1_PM2_NAME="NutHouse"
INSTANCE1_PM2_Worker_NAME="NutHouse-worker"  # Update this if instance 1 has a worker PM2 service name
INSTANCE2_PM2_NAME="SilentLobby"  # Update this if instance 2 has a different PM2 service name
INSTANCE2_PM2_Worker_NAME="SilentLobby-worker"  # Update this if instance 2 has a worker PM2 service name
INSTANCE3_PM2_NAME="ToddLobby-bot"  # Update this if instance 3 has a different PM2 service name
INSTANCE3_PM2_Worker_NAME="ToddLobby-worker"    # Update this if instance 3 has a worker PM2 service name
INSTANCE4_PM2_NAME="NoRules"  # Update this if instance 4 has a different PM2 service name
INSTANCE4_PM2_Worker_NAME="NoRules-worker"  # Update this if instance 4 has a worker PM2 service name

echo -e "${BLUE}=== AnonLobby Bot - Interactive Deployment ===${NC}\n"

# Function to deploy to a specific instance
deploy_to_instance() {
    local instance_dir=$1
    local pm2_name=$2
    local pm2_name_Worker_NAME=$3
    local instance_label=$4

    echo -e "${YELLOW}Deploying to ${instance_label}...${NC}"

    # Sync dist directory
    echo "  → Syncing dist/ directory..."
    rsync -avz --delete \
        --exclude node_modules \
        --exclude coverage \
        --exclude .env \
        --exclude .git \
        dist/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/dist/

    # Sync db/migrations directory
    echo "  → Syncing db/migrations/ directory..."
    rsync -avz --delete \
        db/migrations/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/db/migrations/

    # Sync scripts directory
    echo "  → Syncing scripts/ directory..."
    rsync -avz --delete \
        --exclude node_modules \
        --exclude coverage \
        --exclude .env \
        --exclude .git \
        scripts/ ${SERVER_USER}@${SERVER_HOST}:${instance_dir}/scripts/

    # Sync package.json
    echo "  → Syncing package.json..."
    rsync -avz \
        --exclude node_modules \
        --exclude .env \
        --exclude .git \
        package.json ${SERVER_USER}@${SERVER_HOST}:${instance_dir}

    # Run migrations
    echo "  → Running database migrations..."
    ssh ${SERVER_USER}@${SERVER_HOST} "cd ${instance_dir} && npm i && npm run migrate"

    # Restart PM2 service
    echo "  → Restarting PM2 service (${pm2_name})..."
    ssh ${SERVER_USER}@${SERVER_HOST} "cd ${instance_dir} && pm2 restart ecosystem.config.cjs"

    echo -e "${GREEN}  ✓ Successfully deployed to ${instance_label}${NC}\n"
}

# Display menu
echo "Select deployment target:"
echo "  1) Instance 1 - Primary (/home/redde4d/lobbybot)"
echo "  2) Instance 2 - Secondary (/home/redde4d/lob)"
echo "  3) Instance 3 - ToddLobby (/home/redde4d/todlob)"
echo "  4) Instance 4 - NoRules (/home/redde4d/lobby3)"
echo "  5) All Instances"
echo "  6) Cancel"
echo ""
read -p "Enter your choice (1-6): " choice
case $choice in
    1|2|3|4|5)
        # Clean and build
        echo -e "\n${YELLOW}Step 1: Cleaning dist/ directory...${NC}"
        rm -rf dist
        echo -e "${GREEN}✓ Cleaned${NC}\n"

        echo -e "${YELLOW}Step 2: Building project...${NC}"
        npm run build
        echo -e "${GREEN}✓ Build complete${NC}\n"

        echo -e "${YELLOW}Step 3: Deploying to production...${NC}\n"

        # Deploy based on choice
        if [ "$choice" == "1" ]; then
            deploy_to_instance "$INSTANCE1_DIR" "$INSTANCE1_PM2_NAME" "$INSTANCE1_PM2_WORKER_NAME" "Instance 1 (NutHouse)"
        elif [ "$choice" == "2" ]; then
            deploy_to_instance "$INSTANCE2_DIR" "$INSTANCE2_PM2_NAME" "$INSTANCE2_PM2_WORKER_NAME" "Instance 2 (SilentLobby)"
        elif [ "$choice" == "3" ]; then
            deploy_to_instance "$INSTANCE3_DIR" "$INSTANCE3_PM2_NAME" "$INSTANCE3_PM2_WORKER_NAME" "Instance 3 (ToddLobby)"
        elif [ "$choice" == "4" ]; then
            deploy_to_instance "$INSTANCE4_DIR" "$INSTANCE4_PM2_NAME" "$INSTANCE4_PM2_WORKER_NAME" "Instance 4 (NoRules)"
        elif [ "$choice" == "5" ]; then
            deploy_to_instance "$INSTANCE1_DIR" "$INSTANCE1_PM2_NAME" "$INSTANCE1_PM2_WORKER_NAME" "Instance 1 (NutHouse)"
            deploy_to_instance "$INSTANCE2_DIR" "$INSTANCE2_PM2_NAME" "$INSTANCE2_PM2_WORKER_NAME" "Instance 2 (SilentLobby)"
            deploy_to_instance "$INSTANCE3_DIR" "$INSTANCE3_PM2_NAME" "$INSTANCE3_PM2_WORKER_NAME" "Instance 3 (ToddLobby)"
            deploy_to_instance "$INSTANCE4_DIR" "$INSTANCE4_PM2_NAME" "$INSTANCE4_PM2_WORKER_NAME" "Instance 4 (NoRules)"
        fi

        echo -e "${GREEN}=== Deployment Complete! ===${NC}"
        echo -e "\nYou can view logs with:"
        if [ "$choice" == "1" ] || [ "$choice" == "3" ]; then
            echo -e "  ${BLUE}ssh ${SERVER_USER}@${SERVER_HOST} \"pm2 logs ${INSTANCE1_PM2_NAME}\"${NC}"
        fi
        if [ "$choice" == "2" ] || [ "$choice" == "3" ]; then
            echo -e "  ${BLUE}ssh ${SERVER_USER}@${SERVER_HOST} \"pm2 logs ${INSTANCE2_PM2_NAME}\"${NC}"
        fi
        ;;
    6)
        echo -e "${RED}Deployment cancelled.${NC}"
        exit 0
        ;;
    *)
        echo -e "${RED}Invalid choice. Deployment cancelled.${NC}"
        exit 1
        ;;
esac
