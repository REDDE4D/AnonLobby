#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}=== AnonLobby Docker Infrastructure Setup ===${NC}\n"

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

# Check if .env.docker exists
if [ ! -f .env.docker ]; then
    echo -e "${YELLOW}Creating .env.docker from template...${NC}"

    if [ ! -f .env.docker.example ]; then
        echo -e "${RED}Error: .env.docker.example not found${NC}"
        exit 1
    fi

    cp .env.docker.example .env.docker

    # Generate secure passwords
    POSTGRES_PASSWORD=$(openssl rand -hex 32)
    REDIS_PASSWORD=$(openssl rand -hex 32)

    # Update .env.docker with generated passwords
    sed -i.bak "s/change-me-to-a-secure-password/$POSTGRES_PASSWORD/g" .env.docker
    sed -i.bak "s/change-me-to-a-secure-redis-password/$REDIS_PASSWORD/g" .env.docker
    rm .env.docker.bak

    echo -e "${GREEN}✓${NC} Generated .env.docker with secure passwords"
    echo -e "${YELLOW}  Passwords saved in .env.docker${NC}\n"
else
    echo -e "${GREEN}✓${NC} .env.docker already exists\n"
fi

# Load environment variables
export $(grep -v '^#' .env.docker | xargs)

# Pull Docker images
echo -e "${YELLOW}Pulling Docker images...${NC}"
docker compose -f docker-compose.data-legacy.yml pull

# Start services
echo -e "\n${YELLOW}Starting services...${NC}"
docker compose -f docker-compose.data-legacy.yml up -d

# Wait for services to be healthy
echo -e "\n${YELLOW}Waiting for services to become healthy...${NC}"
sleep 5

# Check PostgreSQL
echo -e "\n${YELLOW}Checking PostgreSQL...${NC}"
for i in {1..30}; do
    if docker compose -f docker-compose.data-legacy.yml exec -T postgres pg_isready -U postgres > /dev/null 2>&1; then
        echo -e "${GREEN}✓${NC} PostgreSQL is ready"
        break
    fi
    if [ $i -eq 30 ]; then
        echo -e "${RED}✗${NC} PostgreSQL failed to start"
        docker compose -f docker-compose.data-legacy.yml logs postgres
        exit 1
    fi
    sleep 1
done

# Check PgBouncer
echo -e "${YELLOW}Checking PgBouncer...${NC}"
for i in {1..30}; do
    if docker compose -f docker-compose.data-legacy.yml exec -T pgbouncer psql -h localhost -U postgres -c "SELECT 1" > /dev/null 2>&1; then
        echo -e "${GREEN}✓${NC} PgBouncer is ready"
        break
    fi
    if [ $i -eq 30 ]; then
        echo -e "${RED}✗${NC} PgBouncer failed to start"
        docker compose -f docker-compose.data-legacy.yml logs pgbouncer
        exit 1
    fi
    sleep 1
done

# Check Redis
echo -e "${YELLOW}Checking Redis...${NC}"
if docker compose -f docker-compose.data-legacy.yml exec -T redis redis-cli -a "$REDIS_PASSWORD" ping > /dev/null 2>&1; then
    echo -e "${GREEN}✓${NC} Redis is ready"
else
    echo -e "${RED}✗${NC} Redis failed to start"
    docker compose -f docker-compose.data-legacy.yml logs redis
    exit 1
fi

# Display service status
echo -e "\n${GREEN}=== Services are running ===${NC}\n"
docker compose -f docker-compose.data-legacy.yml ps

# Display connection information
echo -e "\n${GREEN}=== Connection Information ===${NC}\n"
echo -e "PostgreSQL (Direct):"
echo -e "  Host: localhost"
echo -e "  Port: 5432"
echo -e "  User: postgres"
echo -e "  Password: ${YELLOW}(see .env.docker)${NC}"
echo -e "  URL: ${YELLOW}postgresql://postgres:***@localhost:5432/postgres${NC}"

echo -e "\nPgBouncer (Pooled):"
echo -e "  Host: localhost"
echo -e "  Port: 6432"
echo -e "  User: postgres"
echo -e "  Password: ${YELLOW}(see .env.docker)${NC}"
echo -e "  URL: ${YELLOW}postgresql://postgres:***@localhost:6432/postgres${NC}"

echo -e "\nRedis:"
echo -e "  Host: localhost"
echo -e "  Port: 6379"
echo -e "  Password: ${YELLOW}(see .env.docker)${NC}"
echo -e "  URL: ${YELLOW}redis://:***@localhost:6379/0${NC}"

# Check if dashboard .env exists
echo -e "\n${GREEN}=== Dashboard Configuration ===${NC}\n"

if [ ! -f dashboard/.env ]; then
    echo -e "${YELLOW}Dashboard .env not found. Creating from template...${NC}"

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
    sed -i.bak "s/REDIS_PASSWORD=your-redis-password/REDIS_PASSWORD=$REDIS_PASSWORD/" dashboard/.env
    rm dashboard/.env.bak

    echo -e "${GREEN}✓${NC} Created dashboard/.env with auto-configuration"
    echo -e "${YELLOW}  Please update DASHBOARD_ADMIN_IDS with your Telegram ID${NC}"
else
    echo -e "${GREEN}✓${NC} dashboard/.env already exists"
    echo -e "${YELLOW}  Make sure to configure:${NC}"
    echo -e "    - POSTGRES_SUPERUSER_URL"
    echo -e "    - REDIS_PASSWORD"
    echo -e "    - BOT_CODE_SOURCE_DIR"
    echo -e "    - BOTS_BASE_DIR"
fi

# Final instructions
echo -e "\n${GREEN}=== Setup Complete! ===${NC}\n"
echo -e "Next steps:"
echo -e "  1. Update ${YELLOW}dashboard/.env${NC} with your Telegram ID (DASHBOARD_ADMIN_IDS)"
echo -e "  2. Start the dashboard:"
echo -e "     ${YELLOW}cd dashboard && npm install && npm run build && npm start${NC}"
echo -e "  3. Access the dashboard at: ${YELLOW}http://localhost:5001${NC}"
echo -e "\nTo view logs:"
echo -e "  ${YELLOW}docker compose -f docker-compose.data-legacy.yml logs -f${NC}"
echo -e "\nTo stop services:"
echo -e "  ${YELLOW}docker compose -f docker-compose.data-legacy.yml stop${NC}"
echo -e "\nFor more information, see: ${YELLOW}DOCKER_SETUP.md${NC}\n"
