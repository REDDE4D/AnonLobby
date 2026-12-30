# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

FROM build AS bot-build
COPY package.json package-lock.json ./
RUN npm ci --no-audit
COPY tsconfig.json ./
COPY src ./src
RUN npm run build:backend && npm prune --omit=dev --no-audit

FROM build AS dashboard-build
WORKDIR /app/dashboard
COPY dashboard/package.json dashboard/package-lock.json ./
COPY dashboard/scripts ./scripts
RUN npm ci --no-audit
COPY dashboard ./
RUN npm run build:all && npm prune --omit=dev --no-audit
FROM build AS dashboard-python
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv python3-dev python3-pyqt5 \
    && rm -rf /var/lib/apt/lists/*
COPY dashboard/server/scripts/tg/requirements.txt /tmp/requirements.txt
RUN python3 -m venv --system-site-packages /opt/tdata-venv \
    && /opt/tdata-venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt

FROM node:24-bookworm-slim AS dashboard
WORKDIR /app/dashboard
ENV NODE_ENV=production TDATA_VENV_PYTHON=/opt/tdata-venv/bin/python
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pyqt5 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p data && chown node:node data
COPY --from=dashboard-python /opt/tdata-venv /opt/tdata-venv
COPY LICENSE ./LICENSE
COPY --from=dashboard-build /app/dashboard/package.json ./
COPY --from=dashboard-build /app/dashboard/node_modules ./node_modules
COPY --from=dashboard-build /app/dashboard/dist ./dist
COPY --from=dashboard-build /app/dashboard/dist-server ./dist-server
USER node
CMD ["node", "dist-server/index.js"]

FROM node:24-bookworm-slim AS bot
WORKDIR /app
ARG ANONLOBBY_REVISION
ENV NODE_ENV=production ANONLOBBY_REVISION=$ANONLOBBY_REVISION
RUN mkdir -p logs && chown node:node logs
COPY LICENSE ./LICENSE
COPY --from=bot-build /app/package.json ./
COPY --from=bot-build /app/node_modules ./node_modules
COPY --from=bot-build /app/dist ./dist
COPY db/migrations ./db/migrations
COPY scripts/migrate.js ./scripts/migrate.js
USER node
CMD ["node", "dist/bot/index.js"]
