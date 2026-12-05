#!/usr/bin/env bash
# Neon Sync — Oracle Always Free VM deployer (Ubuntu/Debian ARM64 & x86_64)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "Created .env from .env.example."
  echo "Edit .env and paste your CLOUDFLARE_TUNNEL_TOKEN, then re-run ./scripts/deploy-vm.sh."
  exit 1
fi

if ! grep -Eq '^CLOUDFLARE_TUNNEL_TOKEN=[^[:space:]]+' .env; then
  echo "ERROR: CLOUDFLARE_TUNNEL_TOKEN is missing or empty in .env."
  echo "Create a tunnel in Cloudflare -> Networking -> Tunnels, copy its token into .env, and re-run."
  exit 1
fi

if ! grep -Eq '^NEON_SYNC_BASIC_AUTH_USERNAME=[^[:space:]]+' .env ||
   ! grep -Eq '^NEON_SYNC_BASIC_AUTH_PASSWORD=.{24,}$' .env; then
  echo "ERROR: Set NEON_SYNC_BASIC_AUTH_USERNAME and a 24+ character NEON_SYNC_BASIC_AUTH_PASSWORD in .env."
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker Engine + Compose plugin..."
  curl -fsSL https://get.docker.com | sh
  sudo usermod -aG docker "${USER}" || true
  echo "Docker installed. If the next step reports permission denied, log out & back in once and re-run ./scripts/deploy-vm.sh."
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "ERROR: Docker Compose plugin is unavailable. Install it, or log out and back in after Docker installation."
  exit 1
fi

echo "Building and starting Neon Sync + Safe Egress Proxy + Cloudflare Tunnel..."
docker compose -f docker-compose.yml -f docker-compose.cloudflared.yml up -d --build --remove-orphans

echo "Waiting for Neon Sync health check..."
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8000/v1/health >/dev/null 2>&1; then
    echo "Neon Sync's local API is healthy. Check the Cloudflare tunnel status and your public hostname separately."
    docker compose -f docker-compose.yml -f docker-compose.cloudflared.yml ps
    exit 0
  fi
  sleep 2
done

echo "Neon Sync did not report healthy within 60s. Recent logs:"
docker compose -f docker-compose.yml -f docker-compose.cloudflared.yml logs --tail=60 api cloudflared
exit 1
