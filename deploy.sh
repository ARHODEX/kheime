#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="/root/kheime"
SERVICE="kheime.service"
BRANCH="main"
HEALTH_URL="http://127.0.0.1:3000/"
LOCK="/run/lock/khime-deploy.lock"

cd "$ROOT"

log() { echo "[$(date '+%F %T')] $*"; }
die() { log "ERROR: $*"; exit 1; }

exec 9>"$LOCK"
flock -n 9 || die "Another deployment is running"

[[ "$(git branch --show-current)" == "$BRANCH" ]] ||
  die "Branch must be main"

for d in storage users uploads backups public/lyrics; do
  [[ -d "$d" ]] || die "Missing runtime directory: $d"
  git check-ignore -q "$d" || die "Runtime is not ignored: $d"
done

[[ -f .env ]] || die ".env missing"
git check-ignore -q .env || die ".env is not ignored"
[[ -s public/robots.txt ]] || die "robots.txt missing"

ROBOTS_HASH="$(sha256sum public/robots.txt | awk '{print $1}')"

check_worktree() {
  local line
  while IFS= read -r line; do
    case "$line" in
      "?? deploy.sh"|"?? public/robots.txt") ;;
      *) die "Unexpected Git change: $line" ;;
    esac
  done < <(git status --porcelain)
}

check_worktree

log "Fetching origin..."
git fetch origin

git merge-base --is-ancestor HEAD "origin/$BRANCH" ||
  die "Local branch diverged from origin"

if [[ "$(git rev-parse HEAD)" != "$(git rev-parse "origin/$BRANCH")" ]]; then
  log "Fast-forwarding..."
  git merge --ff-only "origin/$BRANCH"
else
  log "Already up to date"
fi

for d in storage users uploads backups public/lyrics; do
  git check-ignore -q "$d" || die "Ignore rule missing: $d"
done

[[ -s public/robots.txt ]] || die "robots.txt missing after update"
[[ "$(sha256sum public/robots.txt | awk '{print $1}')" == "$ROBOTS_HASH" ]] ||
  die "robots.txt changed"

check_worktree

WORK_DIR="$(mktemp -d /root/khime-deploy.XXXXXX)"
STAGED_DIST="$WORK_DIR/dist"
STAMP="$(date '+%Y%m%d-%H%M%S')"
DIST_BACKUP="/root/khime-dist-backup-$STAMP"

cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

log "Building into temporary directory..."
npm run build -- --outDir "$STAGED_DIST" --emptyOutDir

[[ -s "$STAGED_DIST/index.html" ]] || die "Build output missing"
[[ -d "$STAGED_DIST/assets" ]] || die "Build assets missing"
[[ -s "$STAGED_DIST/robots.txt" ]] || die "Build robots.txt missing"
[[ -s "$STAGED_DIST/sw.js" ]] || die "Build service worker missing"
[[ -s "$STAGED_DIST/push-sw.js" ]] || die "Build push service worker missing"

log "Build successful; required assets verified"

[[ -d dist ]] || die "Current dist directory missing"
[[ ! -e "$DIST_BACKUP" ]] || die "Backup destination already exists"

if ! mv dist "$DIST_BACKUP"; then
  die "Could not move current dist; deployment stopped"
fi

if ! mv "$STAGED_DIST" dist; then
  log "Could not install new dist; restoring previous dist"
  if ! mv "$DIST_BACKUP" dist; then
    die "CRITICAL: automatic dist restoration failed; backup remains at $DIST_BACKUP"
  fi
  die "New dist installation failed; previous dist restored"
fi

log "Restarting service..."
if ! systemctl restart "$SERVICE"; then
  mv dist "$WORK_DIR/failed-dist"
  mv "$DIST_BACKUP" dist
  systemctl restart "$SERVICE" || true
  die "Restart failed; previous dist restored"
fi

HEALTH_OK=0
for i in $(seq 1 30); do
  if systemctl is-active --quiet "$SERVICE" &&
     curl -fsS --max-time 5 "$HEALTH_URL" -o /dev/null; then
    HEALTH_OK=1
    break
  fi
  sleep 2
done

if [[ "$HEALTH_OK" -ne 1 ]]; then
  log "Health check failed; restoring previous dist"
  mv dist "$WORK_DIR/failed-dist"
  mv "$DIST_BACKUP" dist
  systemctl restart "$SERVICE" || true
  die "Health check failed; previous dist restored"
fi

log "DEPLOYMENT SUCCESSFUL"
log "Commit: $(git rev-parse --short HEAD)"
log "Previous dist backup: $DIST_BACKUP"
log "Runtime and .env preserved"
