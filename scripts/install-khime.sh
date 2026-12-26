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
NGINX_PORT="${KHIME_NGINX_PORT:-80}"
SHARED_IPV4=0
PUBLIC_URL_OVERRIDE="${KHIME_PUBLIC_URL:-}"
SERVICE_USER="${KHIME_USER:-khime}"
MONGO_URI="${KHIME_MONGO_URI:-}"
MONGO_DB_NAME="${KHIME_MONGO_DB_NAME:-khime}"
MONGO_MIRROR="${KHIME_MONGO_MIRROR:-}"
MONGO_DOCKER_IMAGE="${KHIME_MONGO_DOCKER_IMAGE:-mongo:7}"
FORCE_MONGO_DOCKER=0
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
  --domain <domains>         Domain(s) for Nginx, comma or space separated (e.g. "khime.app,web.khime.app")
  --email <email>            Email for Let's Encrypt SSL (dedicated IPv4 mode only)
  --port <port>              Internal Node.js port (default: 3000)
  --nginx-port <port>        Public Nginx listen port (default: 80; use provider port on shared IPv4)
  --shared-ipv4              Shared IPv4/NAT mode (no ports 80/443; skips Certbot, preserves edge HTTPS proto)
  --public-url <url>         Override APP_URL / PUBLIC_URL written to .env (e.g. https://web.khime.app)
  --user <user>              System user to run Khime (default: khime)
  --mongo-uri <uri>    External MongoDB URI (skips local MongoDB install)
  --mongo-db <name>    MongoDB database name (default: khime)
  --mongo-mirror <url>       Custom apt mirror base URL for MongoDB (if repo.mongodb.org returns 403)
  --mongo-docker             Install local MongoDB 7 via Docker (bound to 127.0.0.1:27017)
  --mongo-docker-image <img> Custom Docker image for MongoDB (default: mongo:7)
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
    --domain)             if [[ "${DOMAIN}" == "_" || -z "${DOMAIN}" ]]; then DOMAIN="${2:-}"; else DOMAIN="${DOMAIN} ${2:-}"; fi; shift 2 ;;
    --email)              EMAIL="${2:-}"; shift 2 ;;
    --port)               PORT="${2:-}"; shift 2 ;;
    --nginx-port)         NGINX_PORT="${2:-}"; shift 2 ;;
    --shared-ipv4)        SHARED_IPV4=1; SKIP_SSL=1; shift ;;
    --public-url)         PUBLIC_URL_OVERRIDE="${2:-}"; shift 2 ;;
    --user)               SERVICE_USER="${2:-}"; shift 2 ;;
    --mongo-uri)          MONGO_URI="${2:-}"; WITH_MONGO=0; shift 2 ;;
    --mongo-db)           MONGO_DB_NAME="${2:-}"; shift 2 ;;
    --mongo-mirror)       MONGO_MIRROR="${2:-}"; shift 2 ;;
    --mongo-docker)       FORCE_MONGO_DOCKER=1; shift ;;
    --mongo-docker-image) MONGO_DOCKER_IMAGE="${2:-mongo:7}"; shift 2 ;;
    --no-mongo)           WITH_MONGO=0; shift ;;
    --with-redis)         WITH_REDIS=1; shift ;;
    --skip-ssl)           SKIP_SSL=1; shift ;;
    --skip-ufw)           SKIP_UFW=1; shift ;;
    -h|--help)            usage; exit 0 ;;
    *)                    die "Unknown option: $1 (use --help for usage)" ;;
  esac
done

# Normalize comma/space separated domain list (e.g. "khime.app,web.khime.app" -> "khime.app web.khime.app")
NGINX_SERVER_NAMES="$(printf '%s' "${DOMAIN}" | tr ',' ' ' | xargs)"
if [[ -z "${NGINX_SERVER_NAMES}" ]]; then
  NGINX_SERVER_NAMES="_"
fi
PRIMARY_DOMAIN="$(printf '%s' "${NGINX_SERVER_NAMES}" | awk '{print $1}')"

if [[ "${NGINX_PORT}" != "80" && "${SHARED_IPV4}" -eq 0 ]]; then
  log_info "Custom --nginx-port ${NGINX_PORT} detected; enabling shared IPv4 mode (skipping Certbot 80/443)."
  SHARED_IPV4=1
  SKIP_SSL=1
fi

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

if [[ ! "${NGINX_PORT}" =~ ^[0-9]+$ ]] || (( NGINX_PORT < 1 || NGINX_PORT > 65535 )); then
  die "Invalid --nginx-port value: ${NGINX_PORT}"
fi

if [[ "${NGINX_PORT}" -eq "${PORT}" ]]; then
  die "--nginx-port (${NGINX_PORT}) must be different from internal --port (${PORT})."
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

# ---- 3. Optional local MongoDB (with automatic 403/geo-block fallbacks) ----
cleanup_broken_mongo_apt() {
  rm -f /etc/apt/sources.list.d/mongodb-org-7.0.list /etc/apt/sources.list.d/mongodb-org.list
  rm -f /usr/share/keyrings/mongodb-server-7.0.gpg
}

wait_for_mongo() {
  for _ in $(seq 1 15); do
    if (echo > /dev/tcp/127.0.0.1/27017) >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

start_mongo_docker() {
  local mongo_data="${DATA_DIR}/mongodb"
  mkdir -p "${mongo_data}"
  if ! command -v docker >/dev/null 2>&1; then
    log_info "Installing docker.io for MongoDB container fallback..."
    if ! (apt-get update -y && apt-get install -y --no-install-recommends docker.io); then
      return 1
    fi
    systemctl enable --now docker || true
  fi
  if docker ps -a --format '{{.Names}}' | grep -qx 'khime-mongo'; then
    docker start khime-mongo >/dev/null
    wait_for_mongo || log_warn "khime-mongo started, waiting for port 27017 timed out."
    return 0
  fi
  log_info "Starting MongoDB container (${MONGO_DOCKER_IMAGE}) bound strictly to 127.0.0.1:27017..."
  if ! docker run -d \
    --name khime-mongo \
    --restart unless-stopped \
    -p 127.0.0.1:27017:27017 \
    -v "${mongo_data}:/data/db" \
    "${MONGO_DOCKER_IMAGE}" >/dev/null; then
    return 1
  fi
  wait_for_mongo || log_warn "khime-mongo started, waiting for port 27017 timed out."
  return 0
}

if [[ "${WITH_MONGO}" -eq 1 ]]; then
  MONGO_READY=0
  if command -v mongod >/dev/null 2>&1; then
    log_ok "MongoDB already installed."
    systemctl enable --now mongod || true
    MONGO_READY=1
  elif command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx 'khime-mongo'; then
    log_ok "MongoDB Docker container (khime-mongo) already running."
    MONGO_READY=1
  fi

  if [[ "${MONGO_READY}" -eq 0 && "${FORCE_MONGO_DOCKER}" -eq 1 ]]; then
    if start_mongo_docker; then
      log_ok "MongoDB 7 is running via Docker on 127.0.0.1:27017."
      MONGO_READY=1
    else
      log_warn "Docker MongoDB setup failed."
    fi
  fi

  if [[ "${MONGO_READY}" -eq 0 ]]; then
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
    MONGO_REPO_BASE="${MONGO_MIRROR:-https://repo.mongodb.org/apt/${MONGO_REPO_DIST}}"
    MONGO_REPO_BASE="${MONGO_REPO_BASE%/}"

    # Pre-check reachability so a 403/geo-block does not leave a broken apt source behind
    MONGO_KEY_URL="https://www.mongodb.org/static/pgp/server-7.0.asc"
    MONGO_HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' --connect-timeout 8 --max-time 12 "${MONGO_REPO_BASE}/${MONGO_SERIES}/mongodb-org/7.0/Release" || echo "000")"
    if [[ "${MONGO_HTTP_CODE}" == "200" ]]; then
      log_info "Installing MongoDB 7.0 from ${MONGO_REPO_BASE}..."
      if curl -fsSL --connect-timeout 10 --max-time 30 "${MONGO_KEY_URL}" | gpg --dearmor --yes -o /usr/share/keyrings/mongodb-server-7.0.gpg; then
        echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-7.0.gpg ] ${MONGO_REPO_BASE} ${MONGO_SERIES}/mongodb-org/7.0 multiverse" \
          > /etc/apt/sources.list.d/mongodb-org-7.0.list
        if apt-get update -y && apt-get install -y mongodb-org mongodb-database-tools; then
          systemctl enable --now mongod
          log_ok "MongoDB 7.0 and database tools installed and running."
          MONGO_READY=1
        else
          log_warn "MongoDB apt install failed; removing broken apt source entry."
          cleanup_broken_mongo_apt
          apt-get update -y >/dev/null 2>&1 || true
        fi
      else
        cleanup_broken_mongo_apt
      fi
    else
      log_warn "MongoDB repository returned HTTP ${MONGO_HTTP_CODE} (possible geo-block/403). Cleaning apt list and trying fallbacks..."
      cleanup_broken_mongo_apt
    fi
  fi

  # Fallback A: native distro mongodb package (if present in configured mirrors)
  if [[ "${MONGO_READY}" -eq 0 ]]; then
    if apt-cache show mongodb >/dev/null 2>&1; then
      log_info "Trying distro native mongodb package..."
      if apt-get install -y mongodb; then
        systemctl enable --now mongodb || true
        log_ok "Native MongoDB package installed."
        MONGO_READY=1
      fi
    fi
  fi

  # Fallback B: Docker mongo:7 container bound strictly to 127.0.0.1:27017
  if [[ "${MONGO_READY}" -eq 0 ]]; then
    log_info "Trying MongoDB 7 Docker fallback..."
    if start_mongo_docker; then
      log_ok "MongoDB 7 is running via Docker on 127.0.0.1:27017."
      MONGO_READY=1
    else
      log_warn "Automatic MongoDB install did not succeed (repo returned 403/unreachable and Docker fallback failed)."
      log_warn "Options: (1) pass --mongo-uri <EXTERNAL_URI>, (2) pass --mongo-mirror <MIRROR_URL>, (3) run with https_proxy=... or install MongoDB manually and set MONGO_URI in ${APP_DIR}/.env."
    fi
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
# Do not chown ${DATA_DIR}/mongodb so Docker/mongod keeps ownership of its db files
chown -R "${SERVICE_USER}:${SERVICE_USER}" "${DATA_DIR}/media" "${DATA_DIR}/backups" "${DATA_DIR}/users"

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
  if [[ -n "${PUBLIC_URL_OVERRIDE}" ]]; then
    APP_PUBLIC_URL="${PUBLIC_URL_OVERRIDE%/}"
  elif [[ "${PRIMARY_DOMAIN}" != "_" && -n "${PRIMARY_DOMAIN}" ]]; then
    if [[ "${SHARED_IPV4}" -eq 1 ]]; then
      # Behind edge proxy/CDN (Cloudflare/ArvanCloud) terminating HTTPS on 443
      APP_PUBLIC_URL="https://${PRIMARY_DOMAIN}"
    elif [[ "${SKIP_SSL}" -eq 0 && -n "${EMAIL}" ]]; then
      APP_PUBLIC_URL="https://${PRIMARY_DOMAIN}"
    else
      APP_PUBLIC_URL="http://${PRIMARY_DOMAIN}"
    fi
  else
    APP_PUBLIC_URL="http://127.0.0.1:${PORT}"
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
SMS_IR_API_KEY=${SMS_IR_API_KEY:-PvFMhsBI5a9yIY088pv5oJh9mpqxLz9cR2wOCgS8vjvu5iaj}
SMS_IR_OTP_TEMPLATE_ID=${SMS_IR_OTP_TEMPLATE_ID:-819945}
EOF
  chown "${SERVICE_USER}:${SERVICE_USER}" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  log_ok "Created ${ENV_FILE} with mode 600."
else
  if ! grep -q "^SMS_IR_API_KEY=" "${ENV_FILE}" 2>/dev/null; then
    echo "SMS_IR_API_KEY=\${SMS_IR_API_KEY:-PvFMhsBI5a9yIY088pv5oJh9mpqxLz9cR2wOCgS8vjvu5iaj}" >> "${ENV_FILE}"
    echo "SMS_IR_OTP_TEMPLATE_ID=\${SMS_IR_OTP_TEMPLATE_ID:-819945}" >> "${ENV_FILE}"
    log_info "Added missing SMS_IR credentials to existing ${ENV_FILE}."
  fi
  chmod 600 "${ENV_FILE}"
  chown "${SERVICE_USER}:${SERVICE_USER}" "${ENV_FILE}"
  log_ok "Existing ${ENV_FILE} preserved (secrets untouched)."
fi

# ---- 8. Install npm dependencies & build frontend ----
log_info "Installing Node.js dependencies..."
if [[ -f "${APP_DIR}/package-lock.json" ]]; then
  su -s /bin/bash "${SERVICE_USER}" -c "cd '${APP_DIR}' && npm ci --no-audit --no-fund" || \
    su -s /bin/bash "${SERVICE_USER}" -c "cd '${APP_DIR}' && npm install --no-audit --no-fund"
else
  su -s /bin/bash "${SERVICE_USER}" -c "cd '${APP_DIR}' && npm install --no-audit --no-fund"
fi

log_info "Building production assets..."
if ! su -s /bin/bash "${SERVICE_USER}" -c "cd '${APP_DIR}' && npm run build"; then
  log_warn "Build failed with default memory limit; retrying with NODE_OPTIONS=--max-old-space-size=1536..."
  su -s /bin/bash "${SERVICE_USER}" -c "cd '${APP_DIR}' && NODE_OPTIONS='--max-old-space-size=1536' npm run build"
fi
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
After=network.target mongod.service docker.service redis-server.service
Wants=network-online.target docker.service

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

# ---- 10. Hardened, API-aligned Nginx reverse proxy ----
log_info "Configuring hardened Nginx reverse proxy aligned with Khime APIs..."
mkdir -p /etc/nginx/snippets /etc/nginx/conf.d

cat > /etc/nginx/conf.d/khime-security.conf <<EOF
map \$http_upgrade \$connection_upgrade {
    default upgrade;
    ''      "";
}

# Preserve upstream HTTPS protocol when running behind a CDN/edge proxy (shared IPv4 mode)
map \$http_x_forwarded_proto \$khime_forwarded_proto {
    default \$http_x_forwarded_proto;
    ''      \$scheme;
}

# Only rate-limit mutating auth requests tightly; allow session status GET checks freely
map \$request_method \$khime_auth_limit_key {
    default "";
    POST    \$binary_remote_addr;
    PUT     \$binary_remote_addr;
    PATCH   \$binary_remote_addr;
    DELETE  \$binary_remote_addr;
}

limit_req_zone  \$binary_remote_addr       zone=khime_api:20m  rate=30r/s;
limit_req_zone  \$khime_auth_limit_key     zone=khime_auth:10m rate=15r/m;
limit_conn_zone \$binary_remote_addr       zone=khime_conn:10m;
limit_req_status  429;
limit_conn_status 429;

upstream khime_backend {
    server 127.0.0.1:${PORT};
    keepalive 32;
}
EOF

cat > /etc/nginx/snippets/khime-proxy-params.conf <<'EOF'
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $khime_forwarded_proto;
proxy_set_header X-Forwarded-Host $host;
proxy_set_header X-Forwarded-Port $server_port;
proxy_set_header Range $http_range;
proxy_set_header If-Range $http_if_range;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
proxy_hide_header X-Powered-By;
proxy_hide_header Server;
proxy_connect_timeout 60s;
EOF

cat > /etc/nginx/snippets/khime-security-headers.conf <<'EOF'
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
EOF

NGINX_SITE="/etc/nginx/sites-available/khime"
cat > "${NGINX_SITE}" <<EOF
server {
    listen ${NGINX_PORT};
    listen [::]:${NGINX_PORT};
    server_name ${NGINX_SERVER_NAMES};

    server_tokens off;
    merge_slashes on;
    client_header_timeout 30s;
    client_body_timeout 300s;
    keepalive_timeout 65s;
    send_timeout 300s;
    client_max_body_size 50M;

    limit_conn khime_conn 60;

    include /etc/nginx/snippets/khime-security-headers.conf;

    # Allow only standard REST methods used by Khime
    if (\$request_method !~ ^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$) {
        return 405;
    }

    # Block path traversal, double-encoding, backslashes, and null-byte attacks
    # (Preserves legitimate Persian UTF-8 URLs and filenames.)
    if (\$request_uri ~* "((^|/)\.\.(/|\?|\$|&)|(\.\.%2f|%2e%2e/|\.\.%5c|%2e%2e%2f|%2e%2e%5c|%2e\.%2f|\.%2e%2f|%252e%252e|%252f|%255c|%5c|%00|%2500|\\\\))") {
        return 400;
    }

    # Block absolute paths / traversal inside ?file= query parameter (stream/download/cover)
    if (\$query_string ~* "(^|&)file=(/|%2f|\\\\|%5c|\.\.|%2e%2e|%252e|%00)") {
        return 400;
    }

    # Allow Let's Encrypt ACME HTTP-01 challenges
    location ^~ /.well-known/acme-challenge/ {
        allow all;
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
    }

    # Android Digital Asset Links & iOS Universal Links (AASA, no .json suffix)
    # Static-first from disk with instant RAM-backed backend fallback; never redirects, never 504s
    location = /.well-known/assetlinks.json {
        allow all;
        default_type application/json;
        charset utf-8;
        root ${APP_DIR}/public;
        add_header Cache-Control "public, max-age=60, must-revalidate" always;
        add_header Access-Control-Allow-Origin "*" always;
        include /etc/nginx/snippets/khime-security-headers.conf;
        try_files \$uri @khime_well_known;
    }

    location = /.well-known/apple-app-site-association {
        allow all;
        default_type application/json;
        charset utf-8;
        root ${APP_DIR}/public;
        add_header Cache-Control "public, max-age=60, must-revalidate" always;
        add_header Access-Control-Allow-Origin "*" always;
        include /etc/nginx/snippets/khime-security-headers.conf;
        try_files \$uri @khime_well_known;
    }

    location @khime_well_known {
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        proxy_connect_timeout 5s;
        proxy_read_timeout 10s;
        proxy_send_timeout 10s;
        proxy_buffering off;
        add_header Cache-Control "public, max-age=60, must-revalidate" always;
        add_header Access-Control-Allow-Origin "*" always;
        include /etc/nginx/snippets/khime-security-headers.conf;
    }

    # Block all dotfiles (.env, .git, .htaccess, .ssh, etc.)
    location ~ /\.(?!well-known(/|$)) {
        deny all;
        access_log off;
        log_not_found off;
        return 404;
    }

    # Block common exploit probes before hitting Node.js
    location ~* ^/(wp-admin|wp-login\.php|xmlrpc\.php|phpmyadmin|pma|actuator|server-status|server-info|vendor/|\.aws/|\.ssh/) {
        access_log off;
        log_not_found off;
        return 404;
    }

    # Unthrottled lightweight health check
    location = /api/health {
        access_log off;
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        proxy_read_timeout 15s;
    }

    # Socket.IO real-time WebSocket transport
    location ^~ /socket.io/ {
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        proxy_buffering off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }

    # Backup import (matches backend 4GB multer limit)
    location = /api/admin/backups/import {
        client_max_body_size 4096M;
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        proxy_request_buffering off;
        proxy_buffering off;
        proxy_max_temp_file_size 0;
        proxy_read_timeout 1800s;
        proxy_send_timeout 1800s;
    }

    # Signed backup downloads (no proxy buffering/caching/transformation)
    location ^~ /api/backup-platform/signed/ {
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        include /etc/nginx/snippets/khime-security-headers.conf;
        add_header Cache-Control "no-store, no-transform" always;
        proxy_buffering off;
        proxy_max_temp_file_size 0;
        proxy_read_timeout 1800s;
        proxy_send_timeout 1800s;
    }

    # Admin backup APIs (large archive upload/download streaming)
    location ~ ^/api/admin/(backups|backup-platform)(/|$) {
        client_max_body_size 4096M;
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        include /etc/nginx/snippets/khime-security-headers.conf;
        add_header Cache-Control "no-store, no-transform" always;
        proxy_request_buffering off;
        proxy_buffering off;
        proxy_max_temp_file_size 0;
        proxy_read_timeout 1800s;
        proxy_send_timeout 1800s;
    }

    # Auth & login brute-force protection (mutating methods only)
    location ~ ^/api/(auth(/|$)|manager/auth/login/?$|admin/login/?$) {
        limit_req zone=khime_auth burst=20 nodelay;
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        proxy_read_timeout 60s;
        proxy_send_timeout 60s;
    }

    # Music / Namayeh / chunked uploads (150MB / 300MB + 2MB chunks)
    location ~ ^/api/(manager/(uploads|music/upload|namayeh/upload)|upload|uploads)(/|$) {
        client_max_body_size 350M;
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        proxy_request_buffering off;
        proxy_buffering off;
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }

    # Audio/video/image streaming with HTTP Range support
    location ~ ^/api/(stream|download|cover|thumbnail|artist-photo|artist-banner)(/|$) {
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        proxy_buffering off;
        proxy_force_ranges on;
        proxy_max_temp_file_size 0;
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }

    # All remaining Khime APIs (no ^~ so specialized /api/* regex blocks above match first)
    location /api/ {
        limit_req zone=khime_api burst=80 nodelay;
        client_max_body_size 50M;
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        proxy_buffering off;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }

    # Block direct requests for sensitive file extensions outside /api/
    location ~* ^(?!/api/).*\.(env|bak|old|orig|swp|sql|sqlite|db|log|ini|conf|sh|yml|yaml|toml|pem|key|crt|csr|enc|archive\.gz)$ {
        deny all;
        access_log off;
        log_not_found off;
        return 404;
    }

    # Frontend SPA, SSR SEO pages (/lyrics/:slug), sitemaps, robots.txt & static assets
    location / {
        client_max_body_size 16M;
        proxy_pass http://khime_backend;
        include /etc/nginx/snippets/khime-proxy-params.conf;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
EOF

ln -sf "${NGINX_SITE}" /etc/nginx/sites-enabled/khime
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable --now nginx
systemctl reload nginx
log_ok "Hardened Nginx configured and reloaded."

# ---- 11. Optional SSL via Let's Encrypt (dedicated IPv4 on ports 80/443 only) ----
if [[ "${SHARED_IPV4}" -eq 1 ]]; then
  log_info "Shared IPv4 mode active (Nginx listening on port ${NGINX_PORT}). Skipping Certbot SSL — terminate HTTPS at your CDN/edge proxy and forward to port ${NGINX_PORT}."
elif [[ "${SKIP_SSL}" -eq 0 && "${PRIMARY_DOMAIN}" != "_" && -n "${EMAIL}" ]]; then
  CERTBOT_DOMAIN_ARGS=()
  for d in ${NGINX_SERVER_NAMES}; do
    CERTBOT_DOMAIN_ARGS+=(-d "${d}")
  done
  log_info "Requesting SSL certificate for: ${NGINX_SERVER_NAMES} ..."
  if certbot --nginx "${CERTBOT_DOMAIN_ARGS[@]}" --non-interactive --agree-tos -m "${EMAIL}" --redirect; then
    # Add HSTS once HTTPS is active
    if ! grep -q 'Strict-Transport-Security' /etc/nginx/snippets/khime-security-headers.conf; then
      echo 'add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;' \
        >> /etc/nginx/snippets/khime-security-headers.conf
      nginx -t && systemctl reload nginx
    fi
    log_ok "HTTPS and HSTS enabled for: ${NGINX_SERVER_NAMES}."
  else
    log_warn "Certbot could not obtain a certificate yet (verify DNS points to this server and rerun certbot)."
  fi
fi

# ---- 12. Optional UFW firewall ----
if [[ "${SKIP_UFW}" -eq 0 ]] && command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null 2>&1 || true
  if [[ "${NGINX_PORT}" == "80" ]]; then
    ufw allow 'Nginx Full' >/dev/null 2>&1 || true
  else
    ufw allow "${NGINX_PORT}/tcp" >/dev/null 2>&1 || true
  fi
fi

# ---- 13. Health check ----
log_info "Checking application health on http://127.0.0.1:${PORT}/api/health ..."
HEALTH_OK=0
for _ in $(seq 1 20); do
  CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:${PORT}/api/health" || true)"
  if [[ "${CODE}" != "200" ]]; then
    CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:${PORT}/" || true)"
  fi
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
 Mode          : $( [[ "${SHARED_IPV4}" -eq 1 ]] && echo "Shared IPv4 (Nginx port ${NGINX_PORT})" || echo "Dedicated IPv4 (Nginx 80/443)" )
 Domains       : ${NGINX_SERVER_NAMES}
 Nginx port    : ${NGINX_PORT} -> http://127.0.0.1:${PORT}
 App directory : ${APP_DIR}
 Data directory: ${DATA_DIR}
 Config file   : ${ENV_FILE} (mode 600)
 Service status: systemctl status khime
 Live logs     : journalctl -u khime -f
--------------------------------------------------------------------
 Next steps:
   $( [[ "${SHARED_IPV4}" -eq 1 ]] && printf '0. Point CDN/proxy origin for (%s) to YOUR_VPS_IP:%s (HTTP).\n   ' "${NGINX_SERVER_NAMES}" "${NGINX_PORT}" || true )1. If migrating from an existing server, copy your original
      BACKUP_ENCRYPTION_KEY, TELEGRAM_TOKEN_ENCRYPTION_KEY, and
      SESSION_SECRET into ${ENV_FILE}, then run:
        systemctl restart khime
   2. Open the Admin Panel -> Backups and restore your encrypted
      full backup archive.
   3. CRITICAL: Save BACKUP_ENCRYPTION_KEY from ${ENV_FILE} in a
      password manager outside this server right now! Encrypted
      backups CANNOT be decrypted on a new server without this exact key.
====================================================================
EOF
