# Stage 1: Build from static frontend files
FROM oven/bun:1.3.0 AS frontend-build
WORKDIR /app

# Copy the lockfile and workspace manifests so bun install resolves the frontend.
COPY package.json bun.lock ./
COPY apps/backend/package.json apps/backend/package.json
COPY apps/bots/package.json apps/bots/package.json
COPY apps/client-ws/package.json apps/client-ws/package.json
COPY apps/engine/package.json apps/engine/package.json
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/ws/package.json apps/ws/package.json
COPY packages/commons/package.json packages/commons/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/eslint-config/package.json packages/eslint-config/package.json
COPY packages/typescript-config/package.json packages/typescript-config/package.json
COPY packages/ui/package.json packages/ui/package.json

# Install workspace dependencies inside the container.
RUN bun install

COPY apps/frontend apps/frontend

# We get the /ws argunment from compose.yaml and set it as environment variable
# Default /ws makes the browser connect back to the NGINX host over ws:// or wss://
ARG VITE_WS_URL=/ws
ENV VITE_WS_URL=$VITE_WS_URL

RUN cd apps/frontend && bun run build

# Stage 2: Create final NGINX image
FROM nginx:1.27-alpine
COPY --from=frontend-build /app/apps/frontend/dist /usr/share/nginx/html
COPY deploy/nginx/nginx.conf /etc/nginx/nginx.conf
COPY deploy/nginx/snippets /etc/nginx/snippets
COPY deploy/nginx/25-realip.sh /docker-entrypoint.d/25-realip.sh
RUN sed -i 's/\r$//' /docker-entrypoint.d/25-realip.sh && chmod +x /docker-entrypoint.d/25-realip.sh

# Stage 3: Container running, expose the ports
EXPOSE 80 443
