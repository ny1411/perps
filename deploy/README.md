# Deployment Guide (NGINX + Docker Compose)

This setup runs every service in separate containers behind NGINX on one machine. Only NGINX exposes ports `80` and `443`.

## Architecture & Request Flow

```mermaid
flowchart LR
    Browser["Browser (React UI)"]
    Exchanges["External Exchanges"]

    subgraph NGINX["NGINX Container (:80 / :443)"]
        Static["Static / (apps/frontend/dist)"]
        AuthProxy["Proxy /api/auth/ (30r/m limit)"]
        ApiProxy["Proxy /api/ (30r/s limit)"]
        WsProxy["Proxy /ws (10 conn/IP)"]
    end

    subgraph Docker["Internal Docker Network (no public ports)"]
        Backend["apps/backend (:3000)"]
        ClientWs["apps/client-ws (:8080)"]
        WsWorker["apps/ws (worker)"]
        Postgres[("Postgres (:5432)")]
        Redis[("Redis (:6379)")]
        Engine["apps/engine (worker)"]
    end

    Browser <-->|"GET /"| Static
    Browser -->|"/api/auth/*"| AuthProxy
    Browser -->|"/api/*"| ApiProxy
    Browser <-->|"/ws"| WsProxy

    AuthProxy --> Backend
    ApiProxy --> Backend
    WsProxy <--> ClientWs

    Backend <--> Postgres
    Backend <--> Redis
    Redis --> ClientWs

    Exchanges -->|"Market feeds"| WsWorker
    Postgres -.->|"Feed config"| WsWorker
    WsWorker -->|"Price updates"| Redis
    Redis <-->|"Commands, replies, snapshots"| Engine
```

## 1. Create `.env`

Copy `.env.example` to `.env` at the repository root and replace the placeholder secrets:

- `POSTGRES_PASSWORD` (and matching password in `DATABASE_URL`)
- `PUBLIC_JWT_SECRET`
- `ADMIN_SECRET`

## 2. Start the stack

```bash
docker compose up --build -d
```

Open `http://localhost` (or your server IP) in a browser:

- `/` serves the built React app (`apps/frontend`)
- `/api/*` proxies to `apps/backend` on port `3000`
- `/ws` proxies WebSockets to `apps/client-ws` on port `8080`

## 3. Enable HTTPS/WSS in production

Uncomment the `volumes:` section under `nginx` in `compose.yaml` to mount `deploy/nginx/nginx.tls.conf` and your TLS certificate directory (`fullchain.pem` and `privkey.pem`), then run:

```bash
docker compose up -d nginx
```
