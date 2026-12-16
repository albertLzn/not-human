FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 \
    INSERTCOIN_ENABLED=true INSERTCOIN_GAME_SLUG=not-human LLM_MODE=anthropic
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# CLI Claude Code : utilisée seulement avec LLM_MODE=abonnement (accès personnel, code ACCESS_KEY obligatoire en ligne).
RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force
EXPOSE 8080
USER node
CMD ["node", "dist/index.js"]
