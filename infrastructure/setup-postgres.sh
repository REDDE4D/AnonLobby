#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}=== AnonLobby PostgreSQL + PgBouncer Setup ===${NC}\n"

# Check for Docker
if ! command -v docker &> /dev/null; then
    echo -e "${RED}Error: Docker is not installed${NC}"
    echo "Please install Docker from: https://docs.docker.com/get-docker/"
    exit 1
fi

# Check for Docker Compose
if ! command -v docker compose &> /dev/null && ! docker compose version &> /dev/null; then
    echo -e "${RED}Error: Docker Compose is not installed${NC}"
    echo "Please install Docker Compose from: https://docs.docker.com/compose/install/"
    exit 1
fi

echo -e "${GREEN}✓${NC} Docker is installed"
echo -e "${GREEN}✓${NC} Docker Compose is installed\n"

# Check if Redis is accessible
echo -e "${YELLOW}Checking for existing Redis installation...${NC}"
if command -v redis-cli &> /dev/null; then
    if redis-cli ping > /dev/null 2>&1 || redis-cli -a "" ping > /dev/null 2>&1; then
        echo -e "${GREEN}✓${NC} Redis is installed and accessible"
        REDIS_AVAILABLE=true
    else
        echo -e "${YELLOW}⚠${NC} Redis is installed but may require authentication"
        REDIS_AVAILABLE=false
    fi
else
    echo -e "${YELLOW}⚠${NC} Redis CLI not found, assuming Redis is configured"
    REDIS_AVAILABLE=false
fi
echo ""

# Check if .env.postgres exists
if [ ! -f .env.postgres ]; then
    echo -e "${YELLOW}Creating .env.postgres from template...${NC}"

    if [ ! -f .env.postgres.example ]; then
        echo -e "${RED}Error: .env.postgres.example not found${NC}"
        exit 1
    fi

    cp .env.postgres.example .env.postgres

    # Generate secure password
    POSTGRES_PASSWORD=$(openssl rand -hex 32)

    # Update .env.postgres with generated password
    sed -i.bak "s/change-me-to-a-secure-password/$POSTGRES_PASSWORD/g" .env.postgres
    rm .env.postgres.bak

    echo -e "${GREEN}✓${NC} Generated .env.postgres with secure password"
    echo -e "${YELLOW}  Password: $POSTGRES_PASSWORD${NC}"
    echo -e "${YELLOW}  (saved in .env.postgres)${NC}\n"
else
    echo -e "${GREEN}✓${NC} .env.postgres already exists\n"
    # Load existing password
    export $(grep -v '^#' .env.postgres | xargs)
fi


# Create PgBouncer userlist
echo -e "${YELLOW}Creating PgBouncer authentication file...${NC}"
chmod +x create-pgbouncer-userlist.sh
./create-pgbouncer-userlist.sh
echo ""

# Pull Docker images
echo -e "${YELLOW}Pulling Docker images...${NC}"
docker compose -f docker-compose.postgres.yml pull

# Start services
echo -e "\n${YELLOW}Starting PostgreSQL and PgBouncer...${NC}"
docker compose -f docker-compose.postgres.yml up -d

# Wait for services to be healthy
echo -e "\n${YELLOW}Waiting for services to become healthy...${NC}"
sleep 5

# Check PostgreSQL
echo -e "\n${YELLOW}Checking PostgreSQL...${NC}"
for i in {1..30}; do
    if docker compose -f docker-compose.postgres.yml exec -T postgres pg_isready -U postgres > /dev/null 2>&1; then
        echo -e "${GREEN}✓${NC} PostgreSQL is ready"
        break
    fi
    if [ $i -eq 30 ]; then
        echo -e "${RED}✗${NC} PostgreSQL failed to start"
        docker compose -f docker-compose.postgres.yml logs postgres
        exit 1
    fi
    sleep 1
done

# Check PgBouncer
echo -e "${YELLOW}Checking PgBouncer...${NC}"
for i in {1..30}; do
    if docker compose -f docker-compose.postgres.yml exec -T pgbouncer psql -h localhost -U postgres -c "SELECT 1" > /dev/null 2>&1; then
        echo -e "${GREEN}✓${NC} PgBouncer is ready"
        break
    fi
    if [ $i -eq 30 ]; then
        echo -e "${RED}✗${NC} PgBouncer failed to start"
        docker compose -f docker-compose.postgres.yml logs pgbouncer
        exit 1
    fi
    sleep 1
done

# Display service status
echo -e "\n${GREEN}=== Services are running ===${NC}\n"
docker compose -f docker-compose.postgres.yml ps

# Display connection information
echo -e "\n${GREEN}=== Connection Information ===${NC}\n"
echo -e "PostgreSQL (Direct - for migrations and database creation):"
echo -e "  Host: localhost"
echo -e "  Port: 5432"
echo -e "  User: postgres"
echo -e "  Password: ${YELLOW}(see .env.postgres)${NC}"
echo -e "  URL: ${YELLOW}postgresql://postgres:***@localhost:5432/postgres${NC}"

echo -e "\nPgBouncer (Pooled - for bot runtime):"
echo -e "  Host: localhost"
echo -e "  Port: 6432"
echo -e "  User: postgres"
echo -e "  Password: ${YELLOW}(see .env.postgres)${NC}"
echo -e "  URL: ${YELLOW}postgresql://postgres:***@localhost:6432/database_name${NC}"

if [ "$REDIS_AVAILABLE" = true ]; then
    echo -e "\nRedis (System installation):"
    echo -e "  ${GREEN}✓${NC} Using your existing Redis installation"
    echo -e "  Configure in dashboard/.env: REDIS_HOST, REDIS_PORT, REDIS_PASSWORD"
else
    echo -e "\nRedis:"
    echo -e "  ${YELLOW}⚠${NC} Configure your existing Redis in dashboard/.env"
    echo -e "  Required: REDIS_HOST, REDIS_PORT, REDIS_PASSWORD, REDIS_DB"
fi

# Check if dashboard .env exists
echo -e "\n${GREEN}=== Dashboard Configuration ===${NC}\n"

# Load the postgres password for dashboard config
if [ -f .env.postgres ]; then
    export $(grep POSTGRES_PASSWORD .env.postgres | xargs)
fi

if [ ! -f dashboard/.env ]; then
    echo -e "${YELLOW}Creating dashboard/.env from template...${NC}"

    if [ ! -f dashboard/.env.example ]; then
        echo -e "${RED}Error: dashboard/.env.example not found${NC}"
        exit 1
    fi

    cp dashboard/.env.example dashboard/.env

    # Generate secure secrets
    JWT_SECRET=$(openssl rand -hex 32)
    ENCRYPTION_KEY=$(openssl rand -hex 32)

    # Update dashboard .env
    sed -i.bak "s/your-secure-jwt-secret-at-least-32-chars/$JWT_SECRET/" dashboard/.env
    sed -i.bak "s/your-secure-encryption-key-at-least-32-chars/$ENCRYPTION_KEY/" dashboard/.env
    sed -i.bak "s|postgresql://postgres:your-password@localhost:5432/postgres|postgresql://postgres:$POSTGRES_PASSWORD@localhost:5432/postgres|" dashboard/.env
    sed -i.bak "s|BOT_CODE_SOURCE_DIR=/path/to/AnonLobby|BOT_CODE_SOURCE_DIR=$(pwd)|" dashboard/.env
    sed -i.bak "s|BOTS_BASE_DIR=/path/to/bots|BOTS_BASE_DIR=$(pwd)/bots|" dashboard/.env
    rm dashboard/.env.bak

    echo -e "${GREEN}✓${NC} Created dashboard/.env with PostgreSQL auto-configuration"
    echo -e "${YELLOW}  You still need to configure:${NC}"
    echo -e "    - ${YELLOW}DASHBOARD_ADMIN_IDS${NC} (your Telegram ID)"
    echo -e "    - ${YELLOW}REDIS_PASSWORD${NC} (your existing Redis password)"
    echo -e "    - ${YELLOW}REDIS_HOST/PORT/DB${NC} (if different from defaults)"
else
    echo -e "${GREEN}✓${NC} dashboard/.env already exists"
    echo -e "${YELLOW}  Make sure these are configured:${NC}"
    echo -e "    - ${YELLOW}POSTGRES_SUPERUSER_URL${NC} (use password from .env.postgres)"
    echo -e "    - ${YELLOW}REDIS_PASSWORD${NC} (your existing Redis password)"
    echo -e "    - ${YELLOW}REDIS_HOST/PORT/DB${NC} (your Redis configuration)"
    echo -e "    - ${YELLOW}BOT_CODE_SOURCE_DIR${NC} (path to this repository)"
    echo -e "    - ${YELLOW}BOTS_BASE_DIR${NC} (where to install bots)"
fi

# Create bots directory if it doesn't exist
BOTS_DIR="$(pwd)/bots"
if [ ! -d "$BOTS_DIR" ]; then
    mkdir -p "$BOTS_DIR"
    echo -e "\n${GREEN}✓${NC} Created bots directory: $BOTS_DIR"
fi

# Final instructions
echo -e "\n${GREEN}=== Setup Complete! ===${NC}\n"
echo -e "PostgreSQL and PgBouncer are now running.\n"
echo -e "Next steps:"
echo -e "  1. Configure Redis in ${YELLOW}dashboard/.env${NC}:"
echo -e "     ${YELLOW}REDIS_HOST=localhost${NC}"
echo -e "     ${YELLOW}REDIS_PORT=6379${NC}"
echo -e "     ${YELLOW}REDIS_PASSWORD=your-redis-password${NC}"
echo -e "     ${YELLOW}REDIS_DB=0${NC}"
echo -e "\n  2. Set your Telegram ID in ${YELLOW}dashboard/.env${NC}:"
echo -e "     ${YELLOW}DASHBOARD_ADMIN_IDS=your-telegram-id${NC}"
echo -e "\n  3. Start the dashboard:"
echo -e "     ${YELLOW}cd dashboard && npm install && npm run build && npm start${NC}"
echo -e "\n  4. Access the dashboard at: ${YELLOW}http://localhost:5001${NC}"
echo -e "\nUseful commands:"
echo -e "  View logs:     ${YELLOW}docker compose -f docker-compose.postgres.yml logs -f${NC}"
echo -e "  Stop services: ${YELLOW}docker compose -f docker-compose.postgres.yml stop${NC}"
echo -e "  Start services:${YELLOW}docker compose -f docker-compose.postgres.yml start${NC}"
echo -e "\nFor troubleshooting, see: ${YELLOW}DOCKER_SETUP.md${NC}\n"
