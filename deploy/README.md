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
        Bots["apps/bots (worker)"]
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

    Bots -->|"HTTP"| Backend
    Bots <-->|"WS"| ClientWs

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

`compose.yaml` enforces these required secret variables (`:?`) and blocks startup if `.env` or any of them is missing or empty.

## 2. Start the stack

```bash
docker compose up --build -d
```

Open `http://localhost` (or your server IP) in a browser:

- `/` serves the built React app (`apps/frontend`)
- `/api/*` proxies to `apps/backend` on port `3000`
- `/ws` proxies WebSockets to `apps/client-ws` on port `8080`

## 3. Enable HTTPS/WSS in production

### Option A: Terminate TLS in NGINX (port 443)

1. Point your domain's DNS `A` record to your server IP and open ports `80` and `443`.
2. Obtain TLS certificates (for example with Certbot while port `80` is free):

```bash
sudo certbot certonly --standalone -d your-domain.com
```

3. Copy the dereferenced certificate files into a directory that Docker can mount directly (Let's Encrypt's `/etc/letsencrypt/live/...` uses symlinks to `../../archive/...` that do not resolve inside the container if only the `live` subfolder is mounted):

```bash
mkdir -p deploy/certs
sudo cp -L /etc/letsencrypt/live/your-domain.com/fullchain.pem deploy/certs/fullchain.pem
sudo cp -L /etc/letsencrypt/live/your-domain.com/privkey.pem deploy/certs/privkey.pem
```

4. Start NGINX with `deploy/compose.tls.yaml`:

```bash
TLS_CERTS_DIR=./deploy/certs docker compose -f compose.yaml -f deploy/compose.tls.yaml up -d nginx
```

5. Renewing Let's Encrypt certificates when `nginx` occupies port `80`: stop NGINX briefly (or switch to DNS-01 challenge), renew, re-copy the dereferenced files, and start NGINX again:

```bash
docker compose stop nginx && sudo certbot renew && \
  sudo cp -L /etc/letsencrypt/live/your-domain.com/fullchain.pem deploy/certs/fullchain.pem && \
  sudo cp -L /etc/letsencrypt/live/your-domain.com/privkey.pem deploy/certs/privkey.pem && \
  TLS_CERTS_DIR=./deploy/certs docker compose -f compose.yaml -f deploy/compose.tls.yaml up -d nginx
```

### Option B: Terminate TLS at an AWS Application Load Balancer

Configure the ALB listener on port `443` with an ACM certificate and forward HTTP/WebSocket traffic to NGINX on port `80` using the default `deploy/nginx/nginx.conf` (do not enable `nginx.tls.conf`'s port `80` redirect when the ALB forwards to port `80`).

When running behind an ALB in front of NGINX:

- Set `TRUST_PROXY_HOPS=2` in `.env` so Express resolves `req.ip` past both the ALB and NGINX for rate limiting.
- Set `NGINX_REAL_IP_FROM=<VPC_CIDR>` in `.env` (for example `10.0.0.0/16` or `172.31.0.0/16`, comma- or space-separated for multiple CIDRs) so NGINX writes `set_real_ip_from`, `real_ip_header X-Forwarded-For`, and `real_ip_recursive on` into `/etc/nginx/snippets/realip.conf` at container startup. Then NGINX's `$binary_remote_addr` rate and WebSocket connection limits (`ws_conn_limit 10`) apply per client IP instead of across all users sharing the ALB's private IP. Leave `NGINX_REAL_IP_FROM` empty when traffic reaches NGINX directly on ports `80` and `443`.

## 4. Backups and managed Postgres (AWS S3 / RDS)

`compose.yaml` stores state in three local volumes: `postgres_data`, `redis_data`, and `engine_snapshots`.

Make the script executable once on Linux/AWS after checkout (`chmod +x deploy/backup.sh`), or invoke it with `bash ./deploy/backup.sh`.

To create a compressed backup of Postgres, Redis (`dump.rdb` via non-blocking `BGSAVE`), and `engine_snapshots` (and optionally upload to S3):

```bash
chmod +x deploy/backup.sh
S3_BUCKET=your-backup-bucket ./deploy/backup.sh
```

By default `deploy/backup.sh` keeps the newest `7` local archives in `BACKUP_DIR` (`./backups` by default); set `KEEP_LOCAL_BACKUPS` to adjust retention.

Schedule it with `cron` on the host (for example, hourly, after running `chmod +x deploy/backup.sh`, or using `bash ./deploy/backup.sh`):

```cron
0 * * * * cd /path/to/perps && S3_BUCKET=your-backup-bucket ./deploy/backup.sh >> /var/log/perps-backup.log 2>&1
```

If you replace the `postgres` container with AWS RDS, enable RDS automated backups, set `DATABASE_URL` in `.env` to your RDS endpoint (with `?sslmode=require`), remove the `postgres` service and `depends_on.postgres` entries from `compose.yaml`, and run `./deploy/backup.sh` with `SKIP_POSTGRES_BACKUP=1`.

### Restoring from a backup archive

1. Stop `backend`, `bots`, `ws`, `client-ws`, and `engine` before restoring state (`docker compose stop backend bots ws client-ws engine`).
2. Restore Postgres: unpack `postgres.sql.gz` and pipe into `psql` inside the `postgres` container (`gunzip -c postgres.sql.gz | docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`).
3. Restore Redis (`--appendonly yes` ignores `dump.rdb` if an AOF directory exists or on startup): stop `redis`, clear `/data` inside `redis_data`, copy `redis-dump.rdb` to `/data/dump.rdb`, start Redis once with `--appendonly no` and run `redis-cli BGREWRITEAOF` until AOF rewrite finishes, then restart `redis` normally with `--appendonly yes`.
4. Restore `engine_snapshots`: clear `/app/apps/engine/src/infrastructure/snapshot/data` and extract `engine_snapshots.tar.gz` while `engine` is stopped (`docker compose run --rm -T --no-deps engine sh -c 'rm -rf /app/apps/engine/src/infrastructure/snapshot/data/* && tar -xzf - -C /app/apps/engine/src/infrastructure/snapshot/data' < engine_snapshots.tar.gz`), then start the stack (`docker compose up -d`).

## 5. CI/CD (GitHub Actions + GHCR + EC2)

- **CI (`.github/workflows/ci.yml`):** Runs on pull requests and pushes to `main`. Verifies `bun run check-types`, `bun run lint`, `bun run build`, and `CI=true bun run test`, then runs a Docker Compose build and `/api/health` smoke test.
- **CD (`.github/workflows/deploy.yml`):** Runs automatically after `CI` passes on `main` (or via `workflow_dispatch`). Builds and pushes `ghcr.io/<owner>/<repo>-bun` and `ghcr.io/<owner>/<repo>-nginx` tagged by commit SHA, logs into GHCR on EC2, runs `deploy/ec2-deploy.sh` with `deploy/compose.prod.yaml` and `deploy/compose.tls.yaml`, creates a local backup via `deploy/backup.sh`, restarts containers cleanly, verifies HTTPS `/api/health`, and reverts to the prior local images if startup fails.

Required GitHub Actions secrets for CD (in repository or `production` environment secrets):

- `EC2_HOST` — EC2 public IP or hostname.
- `EC2_USER` — SSH username on the EC2 host (for example `ubuntu`).
- `EC2_SSH_KEY` — Private SSH key used by the runner to connect to EC2.
- `EC2_APP_DIR` — Absolute path to this repository on EC2 (for example `/home/ubuntu/perps`).

Optional GitHub Actions settings:

- `EC2_SSH_PORT` (secret, defaults to `22`).
- `VITE_WS_URL` (repository variable, defaults to `/ws` when building `perps-nginx`).
- `HEALTHCHECK_URL` (repository variable, optional external `https://your-domain.com/api/health` check from GitHub Actions).
