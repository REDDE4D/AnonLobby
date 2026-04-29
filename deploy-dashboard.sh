#!/bin/bash

# Interactive deployment script for AnonLobby Multi-Bot Dashboard
# Deploys the dashboard server and frontend to production

set -e  # Exit on error

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

# Server configuration
SERVER_USER="redde4d"
SERVER_HOST="10.25.25.21"
DASHBOARD_DIR="/home/redde4d/dashboard"
DASHBOARD_PM2_NAME="Dashboard"

echo -e "${BLUE}╔══════════════════════════════════════════════════════════════╗${NC}"
echo -e "${BLUE}║       AnonLobby Multi-Bot Dashboard - Deployment            ║${NC}"
echo -e "${BLUE}╚══════════════════════════════════════════════════════════════╝${NC}\n"

# Function to show current configuration
show_config() {
    echo -e "${CYAN}Current Configuration:${NC}"
    echo -e "  Server:      ${SERVER_USER}@${SERVER_HOST}"
    echo -e "  Remote Dir:  ${DASHBOARD_DIR}"
    echo -e "  PM2 Name:    ${DASHBOARD_PM2_NAME}"
    echo ""
}

# Function to check if server is reachable
check_server() {
    echo -e "${YELLOW}Checking server connectivity...${NC}"
    if ssh -o ConnectTimeout=5 ${SERVER_USER}@${SERVER_HOST} "echo 'connected'" > /dev/null 2>&1; then
        echo -e "${GREEN}✓ Server is reachable${NC}\n"
        return 0
    else
        echo -e "${RED}✗ Cannot connect to server${NC}"
        echo -e "  Please check your SSH configuration and try again.\n"
        return 1
    fi
}

# Function to build the dashboard
build_dashboard() {
    echo -e "${YELLOW}Building dashboard...${NC}"

    # Clean previous builds
    echo "  → Cleaning previous builds..."
    rm -rf dashboard/dist dashboard/dist-server

    # Build frontend (Vite)
    echo "  → Building frontend (Vite)..."
    cd dashboard && npm run build

    # Build server (TypeScript → dist-server/)
    echo "  → Building server (tsc)..."
    npm run build:server

    cd ..

    echo -e "${GREEN}✓ Build complete${NC}\n"
}

# Function to deploy dashboard
deploy_dashboard() {
    echo -e "${YELLOW}Deploying to ${DASHBOARD_DIR}...${NC}"

    # Create remote directory if it doesn't exist
    echo "  → Ensuring remote directory exists..."
    ssh ${SERVER_USER}@${SERVER_HOST} "mkdir -p ${DASHBOARD_DIR}/data"

    # Sync frontend dist
    echo "  → Syncing frontend dist/..."
    rsync -avz --delete \
        dashboard/dist/ ${SERVER_USER}@${SERVER_HOST}:${DASHBOARD_DIR}/dist/

    # Sync compiled server (dist-server/)
    echo "  → Syncing compiled server dist-server/..."
    rsync -avz --delete \
        dashboard/dist-server/ ${SERVER_USER}@${SERVER_HOST}:${DASHBOARD_DIR}/dist-server/

    # Sync server source (for reference/debugging)
    echo "  → Syncing server/ source..."
    rsync -avz --delete \
        --exclude '*.test.ts' \
        dashboard/server/ ${SERVER_USER}@${SERVER_HOST}:${DASHBOARD_DIR}/server/

    # Sync package.json and package-lock.json
    echo "  → Syncing package files..."
    rsync -avz \
        dashboard/package.json dashboard/package-lock.json \
        ${SERVER_USER}@${SERVER_HOST}:${DASHBOARD_DIR}/

    # Sync tsconfig for tsx
    echo "  → Syncing TypeScript config..."
    rsync -avz \
        dashboard/tsconfig.json dashboard/tsconfig.server.json \
        ${SERVER_USER}@${SERVER_HOST}:${DASHBOARD_DIR}/

    # Sync scripts (postinstall patches, etc.)
    echo "  → Syncing scripts/..."
    rsync -avz --delete \
        dashboard/scripts/ ${SERVER_USER}@${SERVER_HOST}:${DASHBOARD_DIR}/scripts/

    # Install dependencies on server (including tsx)
    echo "  → Installing dependencies on server..."
    ssh ${SERVER_USER}@${SERVER_HOST} "cd ${DASHBOARD_DIR} && npm install"

    echo -e "${GREEN}✓ Files deployed${NC}\n"
}

# Function to restart PM2 service
restart_service() {
    echo -e "${YELLOW}Restarting PM2 service...${NC}"

    # Check if PM2 process exists
    if ssh ${SERVER_USER}@${SERVER_HOST} "pm2 describe ${DASHBOARD_PM2_NAME} > /dev/null 2>&1"; then
        echo "  → Restarting existing service..."
        ssh ${SERVER_USER}@${SERVER_HOST} "pm2 restart ${DASHBOARD_PM2_NAME}"
    else
        echo "  → Starting new service..."
        ssh ${SERVER_USER}@${SERVER_HOST} "cd ${DASHBOARD_DIR} && pm2 start ecosystem.config.cjs"
        ssh ${SERVER_USER}@${SERVER_HOST} "pm2 save"
    fi

    echo -e "${GREEN}✓ Service restarted${NC}\n"
}

# Function to show logs
show_logs() {
    echo -e "${YELLOW}Fetching recent logs...${NC}\n"
    ssh ${SERVER_USER}@${SERVER_HOST} "pm2 logs ${DASHBOARD_PM2_NAME} --lines 20 --nostream"
}

# Function to check service status
check_status() {
    echo -e "${YELLOW}Checking service status...${NC}\n"
    ssh ${SERVER_USER}@${SERVER_HOST} "pm2 describe ${DASHBOARD_PM2_NAME}"
}

# Function to create ecosystem file on server
create_ecosystem() {
    echo -e "${YELLOW}Creating PM2 ecosystem file...${NC}"

    ssh ${SERVER_USER}@${SERVER_HOST} "cat > ${DASHBOARD_DIR}/ecosystem.config.cjs << 'EOF'
module.exports = {
  apps: [{
    name: '${DASHBOARD_PM2_NAME}',
    script: 'node_modules/.bin/tsx',
    args: 'server/index.ts',
    cwd: '${DASHBOARD_DIR}',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '500M',
    env: {
      // NODE_ENV and other config should be in .env file
      DASHBOARD_PORT: 5001,
    },
  }],
};
EOF"

    echo -e "${GREEN}✓ Ecosystem file created${NC}\n"
}

# Display menu
show_config

echo "Select an action:"
echo "  1) Full Deploy (build + deploy + restart)"
echo "  2) Deploy Only (skip build, use existing dist)"
echo "  3) Restart Service Only"
echo "  4) Check Service Status"
echo "  5) View Recent Logs"
echo "  6) Setup (first-time deployment)"
echo "  7) Cancel"
echo ""
read -p "Enter your choice (1-7): " choice

case $choice in
    1)
        check_server || exit 1
        build_dashboard
        deploy_dashboard
        restart_service
        echo -e "${GREEN}╔══════════════════════════════════════════════════════════════╗${NC}"
        echo -e "${GREEN}║              Deployment Complete!                            ║${NC}"
        echo -e "${GREEN}╚══════════════════════════════════════════════════════════════╝${NC}"
        echo -e "\nView logs with:"
        echo -e "  ${BLUE}ssh ${SERVER_USER}@${SERVER_HOST} \"pm2 logs ${DASHBOARD_PM2_NAME}\"${NC}"
        ;;
    2)
        check_server || exit 1
        if [ ! -d "dashboard/dist" ]; then
            echo -e "${RED}Error: Frontend build not found. Run a full deploy first.${NC}"
            exit 1
        fi
        deploy_dashboard
        restart_service
        echo -e "${GREEN}✓ Deployment complete!${NC}"
        ;;
    3)
        check_server || exit 1
        restart_service
        echo -e "${GREEN}✓ Service restarted!${NC}"
        ;;
    4)
        check_server || exit 1
        check_status
        ;;
    5)
        check_server || exit 1
        show_logs
        ;;
    6)
        echo -e "\n${CYAN}=== First-Time Setup ===${NC}\n"
        check_server || exit 1

        echo "This will:"
        echo "  1. Build the dashboard"
        echo "  2. Create the remote directory structure"
        echo "  3. Deploy all files"
        echo "  4. Create PM2 ecosystem file"
        echo "  5. Start the service"
        echo ""
        read -p "Continue? (y/n): " confirm

        if [ "$confirm" == "y" ] || [ "$confirm" == "Y" ]; then
            build_dashboard
            deploy_dashboard
            create_ecosystem

            echo -e "${YELLOW}Starting service with PM2...${NC}"
            ssh ${SERVER_USER}@${SERVER_HOST} "cd ${DASHBOARD_DIR} && pm2 start ecosystem.config.cjs && pm2 save"

            echo -e "\n${GREEN}╔══════════════════════════════════════════════════════════════╗${NC}"
            echo -e "${GREEN}║              Setup Complete!                                 ║${NC}"
            echo -e "${GREEN}╚══════════════════════════════════════════════════════════════╝${NC}"
            echo -e "\n${CYAN}Important:${NC} Don't forget to:"
            echo -e "  1. Create ${DASHBOARD_DIR}/.env with your configuration"
            echo -e "  2. Set DASHBOARD_ADMIN_IDS with your Telegram ID"
            echo -e "  3. Set DASHBOARD_JWT_SECRET with a secure secret"
            echo -e "\nView logs with:"
            echo -e "  ${BLUE}ssh ${SERVER_USER}@${SERVER_HOST} \"pm2 logs ${DASHBOARD_PM2_NAME}\"${NC}"
        else
            echo -e "${RED}Setup cancelled.${NC}"
        fi
        ;;
    7)
        echo -e "${RED}Cancelled.${NC}"
        exit 0
        ;;
    *)
        echo -e "${RED}Invalid choice.${NC}"
        exit 1
        ;;
esac
