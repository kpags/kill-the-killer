FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim AS backend
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY backend ./backend
COPY shared/ranking.js shared/inventory.js shared/economy.js shared/perks.js ./shared/
COPY data/inventory.json data/perks.json ./data/
USER node
CMD ["node", "backend/index.js"]

FROM node:24-bookworm-slim AS websocket
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY data ./data
COPY shared ./shared
COPY server ./server
COPY assets/gameplay/atlases.json ./assets/gameplay/atlases.json
USER node
CMD ["node", "server/index.js"]

FROM node:24-bookworm-slim AS admin-setup
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY admin/setupDatabase.js ./admin/setupDatabase.js
USER node
CMD ["node", "admin/setupDatabase.js"]

FROM node:24-bookworm-slim AS admin
WORKDIR /app/admin
COPY admin/package.json admin/package-lock.json ./
COPY admin/prisma ./prisma
RUN npm ci && npm run generate && npm prune --omit=dev
COPY admin ./
COPY backend/security.js /app/backend/security.js
COPY package.json /app/package.json
ENV NODE_ENV=production
RUN npm run bundle
ENV ADMIN_JS_SKIP_BUNDLE=true
ENV ADMIN_LISTEN_HOST=0.0.0.0
USER node
CMD ["node", "server.js"]

FROM node:24-bookworm-slim AS build-frontend
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.js ./
COPY assets ./assets
COPY data ./data
COPY shared ./shared
COPY src ./src
RUN npm run build

FROM nginx:1.28-alpine AS frontend
COPY --from=build-frontend /app/dist/ /usr/share/nginx/html/
COPY docker/frontend.conf.template /etc/nginx/templates/default.conf.template
