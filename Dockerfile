FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim AS backend
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY backend ./backend
COPY shared/ranking.js ./shared/ranking.js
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
