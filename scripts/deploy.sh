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
docker compose up -d --build

# Old images pile up: two of them are a few GB together.
docker image prune -f >/dev/null

echo "==> containers"
docker compose ps --format '{{.Name}}  {{.Status}}'
echo "==> health"
curl -s -o /dev/null -w 'http://127.0.0.1:%{port}/api/health -> %{http_code}\n' \
  "http://127.0.0.1:${PORT:-3000}/api/health" || true
