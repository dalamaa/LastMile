FROM node:22-bookworm-slim

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /app/.lastmile-state && chown -R node:node /app

COPY artifacts ./artifacts
COPY src ./src
COPY public ./public
COPY server.mjs ./server.mjs

ENV PORT=5127
ENV HOST=0.0.0.0
ENV ENABLE_MAINNET_SUBMIT=0
USER node
EXPOSE 5127
CMD ["node", "server.mjs"]
