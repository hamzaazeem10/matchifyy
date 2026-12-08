# Matchify web app, served by nginx with /api forwarded to the API.
# Build: docker build --build-arg VITE_LIVE_MODULES=auth,venues,bookings,people,community,reports,pricing,staff,ai -t matchify-web .
# Run:   docker run -e API_UPSTREAM=http://api:4000 -p 8080:8080 matchify-web
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG VITE_LIVE_MODULES=auth,venues,bookings,people,community,reports,pricing,staff,ai
ARG VITE_MAP_TILE_URL=
ARG VITE_MAP_ATTRIBUTION=
ENV VITE_LIVE_MODULES=$VITE_LIVE_MODULES VITE_MAP_TILE_URL=$VITE_MAP_TILE_URL VITE_MAP_ATTRIBUTION=$VITE_MAP_ATTRIBUTION
RUN npm run build

FROM nginx:1.29-alpine
ENV API_UPSTREAM=http://api:4000
# The official image fills ${...} in /etc/nginx/templates/*.template into conf.d at start-up.
COPY deploy/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1
