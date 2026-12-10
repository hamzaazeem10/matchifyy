# Matchify API. Build: docker build -t matchify-api .   Run: docker run --env-file .env -p 4000:4000 matchify-api
# Database migrations run as a separate step before a new version starts: docker run --env-file .env matchify-api npm run migrate:prod
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY db/migrations ./db/migrations
# The assistant's knowledge base (read at runtime, next to dist/).
COPY knowledge ./knowledge
# Discovered sports facilities (read by /api/discovered-facilities until the database has them).
COPY data/facilities ./data/facilities
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/server.js"]
