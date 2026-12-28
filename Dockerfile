# AI Bridge in a container: the CLI sees only what is mounted. See docs/CONTAINER.md.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY postcss.config.js tailwind.config.js ./
COPY public ./public
RUN npm run build:css

FROM node:24-slim
ARG CLAUDE_VERSION=latest
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g "@anthropic-ai/claude-code@${CLAUDE_VERSION}" \
  && npm cache clean --force
COPY --from=cloudflare/cloudflared:latest /usr/local/bin/cloudflared /usr/local/bin/cloudflared
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src ./src
COPY public ./public
COPY --from=build /app/public/dist ./public/dist
# Volumes inherit the owner of these folders.
RUN mkdir -p /data /workspace && chown node:node /data /home/node
ENV NODE_ENV=production \
  AIBRIDGE_CONTAINER=1 \
  AIBRIDGE_DATA_DIR=/data \
  AIBRIDGE_HOST=0.0.0.0 \
  AIBRIDGE_GUI_HOST=0.0.0.0 \
  DISABLE_AUTOUPDATER=1
USER node
EXPOSE 7777 7778
CMD ["node", "src/server.js"]
