#!/bin/sh
# Updates the running app from the git repository.
#
# Usage, on the server:
#   sh scripts/deploy.sh
#
# It pulls the newest commit, rebuilds the web and worker images and restarts
# only the containers whose image changed. The database, .env and the linked
# WhatsApp keys in data/whatsapp are not touched.
set -eu
cd "$(dirname "$0")/.."

echo "==> before: $(git log --oneline -1)"
# This directory is a deployment copy of the repository: what GitHub has is what
# runs here, so a local edit is thrown away rather than merging.
git fetch --prune origin main
git reset --hard origin/main
echo "==> after:  $(git log --oneline -1)"

# Rebuilding takes a while when the dependencies changed: npm ci runs inside the
# image. It is safe to close the terminal; run it with nohup if you want that.
#
# The download can die on a bad line (ECONNRESET / ETIMEDOUT). The npm cache is a
# build cache mount, so a failed attempt keeps every package it already fetched:
# retrying picks up where it stopped instead of starting from zero. Three tries
# are normally enough.
build_ok=0
attempt=1
while [ "$attempt" -le 3 ]; do
  echo "==> build attempt $attempt of 3"
  if docker compose build; then
    build_ok=1
    break
  fi
  echo "==> attempt $attempt failed, keeping the npm cache and trying again"
  attempt=$((attempt + 1))
  sleep 20
done
if [ "$build_ok" -ne 1 ]; then
  echo "==> build failed three times; the old containers are still serving"
  exit 1
fi
docker compose up -d

# Old images pile up: two of them are a few GB together.
docker image prune -f >/dev/null

echo "==> containers"
docker compose ps --format '{{.Name}}  {{.Status}}'
echo "==> health"
# Read the published port from .env: port 3000 on this host belongs to another
# stack, so a hard-coded default could report someone else's 200.
host_port="${PORT:-$(sed -n 's/^PORT=//p' .env 2>/dev/null | tail -1)}"
host_port="${host_port:-3000}"
# The app publishes on the docker bridge (Traefik fronts it), so 127.0.0.1 is wrong.
bridge="${DOCKER_BRIDGE:-$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}' 2>/dev/null)}"
bridge="${bridge:-172.17.0.1}"
app_host="${APP_HOST:-$(sed -n 's/^APP_HOST=//p' .env 2>/dev/null | tail -1)}"
app_host="${app_host:-app.sinzooffcial.com}"
# Next answers a second or two after the container starts, so give it a minute.
code=000
waited=0
while [ "$waited" -lt 120 ]; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://${bridge}:${host_port}/api/health" || true)
  [ "$code" = "200" ] && break
  sleep 3
  waited=$((waited + 3))
done
echo "http://${bridge}:${host_port}/api/health -> ${code} (after ${waited}s)"
if [ "$code" != "200" ]; then
  echo "==> health check failed: the app is not answering on ${bridge}:${host_port}"
  echo "==> web logs:"
  docker compose logs --tail 40 web || true
  exit 1
fi

# And through the reverse proxy, which is how visitors reach it: HTTPS, the real
# hostname and the real certificate, resolved to this machine.
public_code=$(curl -s -o /dev/null -w '%{http_code}' --resolve "${app_host}:443:127.0.0.1" \
  "https://${app_host}/api/health" || true)
echo "https://${app_host} (via traefik) -> ${public_code}"
if [ "$public_code" != "200" ]; then
  echo "==> the app answers locally but traefik does not forward it;"
  echo "==> check /etc/dokploy/traefik/dynamic/sinzo.yml on the server"
fi
