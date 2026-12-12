#!/usr/bin/env bash
# Build this app's Docker image on THIS machine (your laptop) and push it to GitHub's registry.
# The VPS then only downloads the finished image and runs it: no npm install, no Next build,
# no build cache on the server.
#
#   ./scripts/ship.sh              build + push (refuses uncommitted changes)
#   ALLOW_DIRTY=1 ./scripts/ship.sh   build what is on disk, tagged <sha>-dirty
#   NO_DEPLOY=1 ./scripts/ship.sh     push only, don't ask Dokploy to redeploy
#
# Optional settings go in .ship.env next to package.json (git-ignored, never commit it):
#   IMAGE=ghcr.io/<owner>/<name>      default: ghcr.io/sigmabysoul/<folder name, lowercase>
#   DOKPLOY_URL=https://dokploy.example.com
#   DOKPLOY_API_KEY=...               Dokploy → Settings → Profile → API/CLI → Generate
#   DOKPLOY_APP_ID=...                for an "Application" (the id is in the app's URL)
#   DOKPLOY_COMPOSE_ID=...            or, for a "Compose" service
# With the Dokploy values set, the script tells Dokploy to redeploy after pushing.
set -euo pipefail

cd "$(dirname "$0")/.."
die() { echo "❌ $*" >&2; exit 1; }

if [ -f .ship.env ]; then set -a; . ./.ship.env; set +a; fi

APP_NAME="$(basename "$PWD" | tr '[:upper:]' '[:lower:]')"
IMAGE="${IMAGE:-ghcr.io/sigmabysoul/$APP_NAME}"

command -v docker >/dev/null || die "Docker is not installed."
docker info >/dev/null 2>&1 || die "Docker is not running. Start it: sudo systemctl start docker"
docker buildx version >/dev/null 2>&1 || die "The Docker buildx plugin is missing. Install it: sudo pacman -S docker-buildx"
[ -f Dockerfile ] || die "No Dockerfile in $PWD"
[ -f .dockerignore ] || die "No .dockerignore: node_modules, .next and .env would be sent into the image."

SHA="$(git rev-parse --short HEAD)"
if [ -n "$(git status --porcelain)" ]; then
  [ "${ALLOW_DIRTY:-}" = "1" ] || die "There are uncommitted changes. Commit them first (or ALLOW_DIRTY=1 to build what's on disk)."
  SHA="$SHA-dirty"
fi

echo "📦 Building $IMAGE:$SHA (linux/amd64) on this machine…"
START=$(date +%s)
docker buildx build \
  --platform linux/amd64 \
  --pull \
  --load \
  --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
  --label "org.opencontainers.image.source=$(git remote get-url origin 2>/dev/null | sed 's/\.git$//')" \
  -t "$IMAGE:$SHA" \
  -t "$IMAGE:latest" \
  .
echo "✅ Built in $(( $(date +%s) - START ))s"

echo "⬆️  Pushing to ${IMAGE%%/*}…"
docker push "$IMAGE:$SHA" || die "Push failed. Log in once: gh auth refresh -s write:packages && gh auth token | docker login ghcr.io -u <your GitHub username> --password-stdin"
docker push "$IMAGE:latest"
echo "✅ Pushed $IMAGE:$SHA and :latest"

# Keep the laptop tidy: drop this app's older local images (the registry keeps every version)
docker image ls "$IMAGE" --format '{{.Repository}}:{{.Tag}}' \
  | grep -v -e ":$SHA\$" -e ':latest$' | xargs -r docker image rm >/dev/null 2>&1 || true

if [ "${NO_DEPLOY:-}" = "1" ] || [ -z "${DOKPLOY_URL:-}" ] || [ -z "${DOKPLOY_API_KEY:-}" ]; then
  echo "👉 Now press Deploy in Dokploy (it pulls $IMAGE:latest). Rollback: set the tag to an older version, e.g. :$SHA"
  exit 0
fi

if [ -n "${DOKPLOY_APP_ID:-}" ]; then
  ENDPOINT="application.deploy"; BODY="{\"applicationId\":\"$DOKPLOY_APP_ID\"}"
elif [ -n "${DOKPLOY_COMPOSE_ID:-}" ]; then
  ENDPOINT="compose.deploy"; BODY="{\"composeId\":\"$DOKPLOY_COMPOSE_ID\"}"
else
  die "Set DOKPLOY_APP_ID or DOKPLOY_COMPOSE_ID in .ship.env to redeploy automatically."
fi

echo "🚀 Asking Dokploy to redeploy…"
curl -fsS -X POST "${DOKPLOY_URL%/}/api/$ENDPOINT" \
  -H "x-api-key: $DOKPLOY_API_KEY" \
  -H "Content-Type: application/json" \
  -d "$BODY" >/dev/null || die "Dokploy did not accept the deploy request. Press Deploy in Dokploy instead."
echo "✅ Dokploy is deploying $IMAGE:latest. Watch it under the app's Deployments tab."
