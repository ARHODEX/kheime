#!/usr/bin/env bash
# ==============================================================================
# Khime — One-Command Production Server Installer (Ubuntu / Debian)
# ==============================================================================
# Installs system packages, Node.js 22 LTS, optional MongoDB & Redis, ffmpeg,
# Nginx reverse proxy (350MB chunked upload ready), systemd service, persistent
# storage directories, and generates secure .env secrets if missing.
#
# Usage:
#   sudo bash install-khime.sh --repo https://github.com/ORG/REPO.git --domain khime.example.com --email admin@example.com
#
# After running this script, the only remaining step for migration is restoring
# your encrypted full backup (and keeping the original encryption keys in .env).
# ==============================================================================
set -euo pipefail

# ---- Defaults (override via flags or environment variables) ----
REPO_URL="${KHIME_REPO_URL:-}"
BRANCH="${KHIME_BRANCH:-main}"
APP_DIR="${KHIME_APP_DIR:-/opt/khime}"
DATA_DIR="${KHIME_DATA_DIR:-/var/lib/khime}"
DOMAIN="${KHIME_DOMAIN:-_}"
EMAIL="${KHIME_SSL_EMAIL:-}"
PORT="${KHIME_PORT:-3000}"
SERVICE_USER="${KHIME_USER:-khime}"
MONGO_URI="${KHIME_MONGO_URI:-}"
MONGO_DB_NAME="${KHIME_MONGO_DB_NAME:-khime}"
WITH_MONGO=1
WITH_REDIS=0
SKIP_SSL=0
SKIP_UFW=0

# ---- Logging helpers ----
log_info()  { printf '\033[1;34m[khime]\033[0m %s\n' "$*"; }
log_ok()    { printf '\033[1;32m[ok]\033[0m %s\n' "$*"; }
log_warn()  { printf '\033[1;33m[warn]\033[0m %s\n' "$*" >&2; }
die()       { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Khime Automated Server Installer

Options:
  --repo <url>         Git repository URL (required for a fresh install)
  --branch <name>      Git branch or tag to deploy (default: main)
  --dir <path>         Application install directory (default: /opt/khime)
  --data-dir <path>    Persistent data directory (default: /var/lib/khime)
  --domain <domain>    Public domain name for Nginx (e.g. khime.ir)
  --email <email>      Email for Let's Encrypt SSL (used with --domain)
  --port <port>        Internal Node.js port (default: 3000)
  --user <user>        System user to run Khime (default: khime)
  --mongo-uri <uri>    External MongoDB URI (skips local MongoDB install)
  --mongo-db <name>    MongoDB database name (default: khime)
  --no-mongo           Do not install local MongoDB
  --with-redis         Install and enable local Redis server
  --skip-ssl           Do not run Certbot SSL provisioning
  --skip-ufw           Do not modify UFW firewall rules
  -h, --help           Show this help message
EOF
}

# ---- Parse CLI arguments ----
while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)       REPO_URL="${2:-}"; shift 2 ;;
    --branch)     BRANCH="${2:-}"; shift 2 ;;
    --dir)        APP_DIR="${2:-}"; shift 2 ;;
    --data-dir)   DATA_DIR="${2:-}"; shift 2 ;;
    --domain)     DOMAIN="${2:-}"; shift 2 ;;
    --email)      EMAIL="${2:-}"; shift 2 ;;
    --port)       PORT="${2:-}"; shift 2 ;;
    --user)       SERVICE_USER="${2:-}"; shift 2 ;;
    --mongo-uri)  MONGO_URI="${2:-}"; WITH_MONGO=0; shift 2 ;;
    --mongo-db)   MONGO_DB_NAME="${2:-}"; shift 2 ;;
    --no-mongo)   WITH_MONGO=0; shift ;;
    --with-redis) WITH_REDIS=1; shift ;;
    --skip-ssl)   SKIP_SSL=1; shift ;;
    --skip-ufw)   SKIP_UFW=1; shift ;;
    -h|--help)    usage; exit 0 ;;
    *)            die "Unknown option: $1 (use --help for usage)" ;;
  esac
done

# ---- Pre-flight checks ----
if [[ "${EUID}" -ne 0 ]]; then
  die "Please run this installer as root (e.g. sudo bash $0 ...)."
fi

if ! command -v apt-get >/dev/null 2>&1; then
  die "This installer currently supports Debian/Ubuntu (apt-get required)."
fi

if [[ ! "${PORT}" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then
  die "Invalid --port value: ${PORT}"
fi

if [[ -z "${REPO_URL}" && ! -d "${APP_DIR}/.git" ]]; then
  die "No repository found at ${APP_DIR}. Provide --repo <GITHUB_URL>."
fi

export DEBIAN_FRONTEND=noninteractive

# ---- 1. Base system dependencies ----
log_info "Installing base system dependencies..."
apt-get update -y
apt-get install -y --no-install-recommends \
  ca-certificates \
  curl \
  git \
  build-essential \
  ffmpeg \
  gnupg \
  openssl \
  nginx \
  lsb-release

if [[ "${SKIP_SSL}" -eq 0 && "${DOMAIN}" != "_" && -n "${EMAIL}" ]]; then
  apt-get install -y --no-install-recommends certbot python3-certbot-nginx
fi

if [[ "${SKIP_UFW}" -eq 0 ]]; then
  apt-get install -y --no-install-recommends ufw || true
fi

# ---- 2. Node.js 22 LTS ----
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
  if [[ "${NODE_MAJOR}" =~ ^[0-9]+$ ]] && (( NODE_MAJOR >= 20 )); then
    log_ok "Node.js $(node -v) already installed."
    NEED_NODE=0
  fi
fi

if [[ "${NEED_NODE}" -eq 1 ]]; then
  log_info "Installing Node.js 22 LTS..."
  mkdir -p /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -y
  apt-get install -y nodejs
  log_ok "Installed Node.js $(node -v)."
fi

# ---- 3. Optional local MongoDB ----
if [[ "${WITH_MONGO}" -eq 1 ]]; then
  if command -v mongod >/dev/null 2>&1; then
    log_ok "MongoDB already installed."
  else
    log_info "Installing MongoDB 7.0..."
    . /etc/os-release
    MONGO_SERIES="jammy"
    case "${VERSION_CODENAME:-}" in
      focal|jammy|noble) MONGO_SERIES="${VERSION_CODENAME}" ;;
      bookworm|bullseye) MONGO_SERIES="${VERSION_CODENAME}" ;;
      *) MONGO_SERIES="jammy" ;;
    esac
    if [[ "${ID:-ubuntu}" == "debian" ]]; then
      MONGO_REPO_DIST="debian"
    else
      MONGO_REPO_DIST="ubuntu"
    fi
    curl -fsSL https://www.mongodb.org/static/pgp/server-7.0.asc \
      | gpg --dearmor --yes -o /usr/share/keyrings/mongodb-server-7.0.gpg
    echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-7.0.gpg ] https://repo.mongodb.org/apt/${MONGO_REPO_DIST} ${MONGO_SERIES}/mongodb-org/7.0 multiverse" \
      > /etc/apt/sources.list.d/mongodb-org-7.0.list
    if apt-get update -y && apt-get install -y mongodb-org; then
      systemctl enable --now mongod
      log_ok "MongoDB installed and running."
    else
      log_warn "MongoDB package install failed for ${ID:-unknown}/${VERSION_CODENAME:-unknown}. Continuing; configure MONGO_URI in ${APP_DIR}/.env if using an external DB."
    fi
  fi
  if systemctl list-unit-files | grep -q '^mongod\.service'; then
    systemctl enable --now mongod || true
  fi
  if [[ -z "${MONGO_URI}" ]]; then
    MONGO_URI="mongodb://127.0.0.1:27017/${MONGO_DB_NAME}"
  fi
fi

# ---- 4. Optional local Redis ----
if [[ "${WITH_REDIS}" -eq 1 ]]; then
  log_info "Installing Redis..."
  apt-get install -y redis-server
  systemctl enable --now redis-server
  log_ok "Redis installed and running."
fi

# ---- 5. Service user & persistent data directories ----
if ! id -u "${SERVICE_USER}" >/dev/null 2>&1; then
  log_info "Creating system user '${SERVICE_USER}'..."
  useradd --system --create-home --home-dir "/home/${SERVICE_USER}" --shell /bin/bash "${SERVICE_USER}"
fi

log_info "Preparing persistent storage directories under ${DATA_DIR}..."
mkdir -p "${DATA_DIR}/media/Playlists" "${DATA_DIR}/media/Singles" "${DATA_DIR}/backups" "${DATA_DIR}/users"
mkdir -p "${APP_DIR}"
chown -R "${SERVICE_USER}:${SERVICE_USER}" "${DATA_DIR}"

# ---- 6. Clone or update repository ----
if [[ -d "${APP_DIR}/.git" ]]; then
  log_info "Updating existing repository in ${APP_DIR} (${BRANCH})..."
  git -C "${APP_DIR}" fetch --all --tags
  git -C "${APP_DIR}" checkout "${BRANCH}"
  git -C "${APP_DIR}" pull --ff-only origin "${BRANCH}" || true
else
  log_info "Cloning ${REPO_URL} (${BRANCH}) into ${APP_DIR}..."
  if [[ -n "$(ls -A "${APP_DIR}" 2>/dev/null || true)" ]]; then
    die "${APP_DIR} is not empty and is not a git repository."
  fi
  git clone --branch "${BRANCH}" --depth 1 "${REPO_URL}" "${APP_DIR}"
fi
chown -R "${SERVICE_USER}:${SERVICE_USER}" "${APP_DIR}"

# ---- 7. Generate .env ONLY if missing (never prints secrets) ----
ENV_FILE="${APP_DIR}/.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  log_info "Generating ${ENV_FILE} with fresh random secrets (values are not logged)..."
  gen_hex() { openssl rand -hex 32; }
  APP_PUBLIC_URL="http://127.0.0.1:${PORT}"
  if [[ "${DOMAIN}" != "_" && -n "${DOMAIN}" ]]; then
    if [[ "${SKIP_SSL}" -eq 0 && -n "${EMAIL}" ]]; then
      APP_PUBLIC_URL="https://${DOMAIN}"
    else
      APP_PUBLIC_URL="http://${DOMAIN}"
    fi
  fi
  umask 077
  cat > "${ENV_FILE}" <<EOF
NODE_ENV=production
PORT=${PORT}
APP_URL=${APP_PUBLIC_URL}
PUBLIC_URL=${APP_PUBLIC_URL}
MONGO_URI=${MONGO_URI}
MONGO_DB_NAME=${MONGO_DB_NAME}
SESSION_SECRET=$(gen_hex)
BACKUP_ENCRYPTION_KEY=$(gen_hex)
BACKUP_ENCRYPTION_KEY_ID=primary
TELEGRAM_TOKEN_ENCRYPTION_KEY=$(gen_hex)
TELEGRAM_TOKEN_ENCRYPTION_KEY_ID=primary
BACKUP_LINK_SECRET=$(gen_hex)
BACKUP_STORAGE_DIR=${DATA_DIR}/backups
MEDIA_DIR=${DATA_DIR}/media
EOF
  chown "${SERVICE_USER}:${SERVICE_USER}" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  log_ok "Created ${ENV_FILE} with mode 600."
else
  chmod 600 "${ENV_FILE}"
  chown "${SERVICE_USER}:${SERVICE_USER}" "${ENV_FILE}"
  log_ok "Existing ${ENV_FILE} preserved (secrets untouched)."
fi

# ---- 8. Install npm dependencies & build frontend ----
log_info "Installing Node.js dependencies..."
if [[ -f "${APP_DIR}/package-lock.json" ]]; then
  su - "${SERVICE_USER}" -c "cd '${APP_DIR}' && npm ci --no-audit --no-fund" || \
    su - "${SERVICE_USER}" -c "cd '${APP_DIR}' && npm install --no-audit --no-fund"
else
  su - "${SERVICE_USER}" -c "cd '${APP_DIR}' && npm install --no-audit --no-fund"
fi

log_info "Building production assets..."
su - "${SERVICE_USER}" -c "cd '${APP_DIR}' && npm run build"
log_ok "Build completed."

# ---- 9. Install & start hardened systemd unit ----
log_info "Configuring systemd service khime.service..."
TSX_BIN="${APP_DIR}/node_modules/.bin/tsx"
if [[ ! -x "${TSX_BIN}" ]]; then
  die "Expected tsx binary at ${TSX_BIN}. Check package.json dependencies."
fi

cat > /etc/systemd/system/khime.service <<EOF
[Unit]
Description=Khime Media Platform
After=network.target mongod.service redis-server.service
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${TSX_BIN} ${APP_DIR}/server.ts
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal
SyslogIdentifier=khime
LimitNOFILE=65536
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=${DATA_DIR} ${APP_DIR}

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable khime.service
systemctl restart khime.service

# ---- 10. Configure Nginx reverse proxy (350MB uploads + streaming + WS) ----
log_info "Configuring Nginx reverse proxy..."
NGINX_SITE="/etc/nginx/sites-available/khime"
cat > "${NGINX_SITE}" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    client_max_body_size 350M;
    client_body_timeout 300s;
    send_timeout 300s;

    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_http_version 1.1;

        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;

        # WebSocket / Socket.IO support
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";

        # Smooth streaming & large chunked uploads
        proxy_request_buffering off;
        proxy_buffering off;
        proxy_read_timeout 300s;
        proxy_connect_timeout 60s;
        proxy_send_timeout 300s;
    }
}
EOF

ln -sf "${NGINX_SITE}" /etc/nginx/sites-enabled/khime
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable --now nginx
systemctl reload nginx
log_ok "Nginx configured and reloaded."

# ---- 11. Optional SSL via Let's Encrypt ----
if [[ "${SKIP_SSL}" -eq 0 && "${DOMAIN}" != "_" && -n "${EMAIL}" ]]; then
  log_info "Requesting SSL certificate for ${DOMAIN}..."
  if certbot --nginx -d "${DOMAIN}" --non-interactive --agree-tos -m "${EMAIL}" --redirect; then
    log_ok "HTTPS enabled for ${DOMAIN}."
  else
    log_warn "Certbot could not obtain a certificate yet (verify DNS points to this server and rerun certbot)."
  fi
fi

# ---- 12. Optional UFW firewall ----
if [[ "${SKIP_UFW}" -eq 0 ]] && command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null 2>&1 || true
  ufw allow 'Nginx Full' >/dev/null 2>&1 || true
fi

# ---- 13. Health check ----
log_info "Checking application health on http://127.0.0.1:${PORT}/ ..."
HEALTH_OK=0
for _ in $(seq 1 20); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:${PORT}/" || true)"
  if [[ "${CODE}" == "200" || "${CODE}" == "301" || "${CODE}" == "302" ]]; then
    HEALTH_OK=1
    log_ok "Khime responded with HTTP ${CODE}."
    break
  fi
  sleep 2
done

if [[ "${HEALTH_OK}" -ne 1 ]]; then
  log_warn "Service did not return HTTP 200 within 40s. Inspect logs with: journalctl -u khime -n 80 --no-pager"
fi

# ---- Final summary ----
cat <<EOF

====================================================================
 Khime installation finished!
--------------------------------------------------------------------
 App directory : ${APP_DIR}
 Data directory: ${DATA_DIR}
 Config file   : ${ENV_FILE} (mode 600)
 Service status: systemctl status khime
 Live logs     : journalctl -u khime -f
--------------------------------------------------------------------
 Remaining step:
   1. If migrating from an existing server, copy your original
      BACKUP_ENCRYPTION_KEY, TELEGRAM_TOKEN_ENCRYPTION_KEY, and
      SESSION_SECRET into ${ENV_FILE}, then run:
        systemctl restart khime
   2. Open the Admin Panel -> Backups and restore your encrypted
      full backup archive.
====================================================================
EOF
