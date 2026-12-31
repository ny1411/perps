#!/usr/bin/env bash
set -euo pipefail

# Remote EC2 deployment script invoked over SSH by .github/workflows/deploy.yml.

if [ "$#" -lt 4 ]; then
  echo "Usage: $0 <app_dir> <target_sha> <bun_image> <nginx_image>" >&2
  exit 1
fi

APP_DIR="$1"
TARGET_SHA="$2"
BUN_IMAGE="$3"
NGINX_IMAGE="$4"

cd "$APP_DIR"

if [ ! -f .env ]; then
  echo "Missing $APP_DIR/.env" >&2
  exit 1
fi

tls_dir="./deploy/certs"
env_tls_dir="$(grep -E '^TLS_CERTS_DIR=' .env | tail -n1 | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]$//" | xargs || true)"
if [ -n "$env_tls_dir" ]; then
  tls_dir="$env_tls_dir"
fi
if [ ! -f "$tls_dir/fullchain.pem" ] || [ ! -f "$tls_dir/privkey.pem" ]; then
  echo "Missing TLS certificate files in $tls_dir" >&2
  exit 1
fi

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Working tree has uncommitted changes to tracked files on EC2:" >&2
  git status --short --untracked-files=no >&2
  exit 1
fi

PREV_SHA="$(git rev-parse HEAD)"
export PERPS_BUN_IMAGE="${BUN_IMAGE}:${TARGET_SHA}"
export PERPS_NGINX_IMAGE="${NGINX_IMAGE}:${TARGET_SHA}"

COMPOSE_ARGS=(
  -f compose.yaml
  -f deploy/compose.prod.yaml
  -f deploy/compose.tls.yaml
)

# Pull the prebuilt GHCR images directly before touching git or stopping containers.
docker pull "$PERPS_BUN_IMAGE"
docker pull "$PERPS_NGINX_IMAGE"
EXPECTED_BUN_IMAGE_ID="$(docker image inspect -f '{{.Id}}' "$PERPS_BUN_IMAGE")"
EXPECTED_NGINX_IMAGE_ID="$(docker image inspect -f '{{.Id}}' "$PERPS_NGINX_IMAGE")"

# Capture currently running image IDs using base compose.yaml (works even before compose.prod.yaml exists on EC2).
OLD_BUN_IMAGE_ID=""
OLD_NGINX_IMAGE_ID=""
OLD_NGINX_IMAGE_REF=""
OLD_BACKEND_CONTAINER="$(docker compose -f compose.yaml ps -a -q backend 2>/dev/null || true)"
OLD_NGINX_CONTAINER="$(docker compose -f compose.yaml ps -a -q nginx 2>/dev/null || true)"
if [ -n "$OLD_BACKEND_CONTAINER" ]; then
  OLD_BUN_IMAGE_ID="$(docker inspect -f '{{.Image}}' "$OLD_BACKEND_CONTAINER" 2>/dev/null || true)"
fi
if [ -n "$OLD_NGINX_CONTAINER" ]; then
  OLD_NGINX_IMAGE_ID="$(docker inspect -f '{{.Image}}' "$OLD_NGINX_CONTAINER" 2>/dev/null || true)"
  OLD_NGINX_IMAGE_REF="$(docker inspect -f '{{.Config.Image}}' "$OLD_NGINX_CONTAINER" 2>/dev/null || true)"
fi

# Create a local backup of Postgres, Redis, and engine_snapshots before stopping services.
bash ./deploy/backup.sh < /dev/null

# Sync repository files on EC2 so compose.prod.yaml and deploy configs match TARGET_SHA.
git fetch --prune origin main
if ! git cat-file -e "${TARGET_SHA}^{commit}" 2>/dev/null; then
  git fetch origin "$TARGET_SHA"
fi
git cat-file -e "${TARGET_SHA}^{commit}"
git checkout -B main "$TARGET_SHA"

# Stop edge and stateful engine containers before running migrations or starting the new images.
docker compose "${COMPOSE_ARGS[@]}" stop nginx backend client-ws ws engine bots

all_services_running() {
  local running_services
  running_services="$(docker compose "${COMPOSE_ARGS[@]}" ps --services --filter status=running)"
  for svc in postgres redis engine ws backend client-ws bots nginx; do
    if ! printf '%s\n' "$running_services" | grep -qx "$svc"; then
      return 1
    fi
  done
  return 0
}

services_match_target_images() {
  local cid actual_id
  for svc in engine ws backend client-ws bots; do
    cid="$(docker compose "${COMPOSE_ARGS[@]}" ps -q "$svc" 2>/dev/null || true)"
    [ -n "$cid" ] || return 1
    actual_id="$(docker inspect -f '{{.Image}}' "$cid" 2>/dev/null || true)"
    [ "$actual_id" = "$EXPECTED_BUN_IMAGE_ID" ] || return 1
  done

  cid="$(docker compose "${COMPOSE_ARGS[@]}" ps -q nginx 2>/dev/null || true)"
  [ -n "$cid" ] || return 1
  actual_id="$(docker inspect -f '{{.Image}}' "$cid" 2>/dev/null || true)"
  [ "$actual_id" = "$EXPECTED_NGINX_IMAGE_ID" ] || return 1

  return 0
}

start_and_verify() {
  docker compose "${COMPOSE_ARGS[@]}" up -d --no-build --remove-orphans

  for _ in $(seq 1 30); do
    if curl -kfsS https://127.0.0.1/api/health | grep -q '"ok"' \
      && curl -kfsS https://127.0.0.1/ >/dev/null 2>&1 \
      && all_services_running \
      && services_match_target_images; then
      return 0
    fi
    sleep 2
  done

  return 1
}

if ! start_and_verify; then
  echo "Deployment verification failed; inspecting container state and logs..." >&2
  docker compose "${COMPOSE_ARGS[@]}" ps >&2 || true
  docker compose "${COMPOSE_ARGS[@]}" logs --tail=80 engine backend bots nginx >&2 || true

  if [ -n "$OLD_BUN_IMAGE_ID" ] && [ -n "$OLD_NGINX_IMAGE_ID" ]; then
    echo "Reverting containers to previous commit $PREV_SHA..." >&2
    docker compose "${COMPOSE_ARGS[@]}" stop nginx backend client-ws ws engine bots || true
    git checkout -B main "$PREV_SHA"
    docker tag "$OLD_BUN_IMAGE_ID" perps-bun:rollback
    docker tag "$OLD_NGINX_IMAGE_ID" perps-nginx:rollback
    export PERPS_BUN_IMAGE="perps-bun:rollback"
    export PERPS_NGINX_IMAGE="perps-nginx:rollback"
    if [ -f deploy/compose.prod.yaml ]; then
      docker compose "${COMPOSE_ARGS[@]}" up -d --no-build --remove-orphans || true
    else
      docker tag "$OLD_BUN_IMAGE_ID" perps-bun:latest
      if [[ -n "$OLD_NGINX_IMAGE_REF" && "$OLD_NGINX_IMAGE_REF" != sha256:* ]]; then
        docker tag "$OLD_NGINX_IMAGE_ID" "$OLD_NGINX_IMAGE_REF" || true
      fi
      docker compose -f compose.yaml -f deploy/compose.tls.yaml up -d --no-build --remove-orphans || true
    fi
    echo "If a Prisma migration ran before failure, restore the pre-deploy archive in ./backups per deploy/README.md." >&2
  fi

  exit 1
fi

docker rmi perps-bun:rollback perps-nginx:rollback >/dev/null 2>&1 || true
docker image prune -f
echo "Deployment succeeded at commit $TARGET_SHA"
