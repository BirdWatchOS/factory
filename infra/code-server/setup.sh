#!/bin/bash
# Factory code server: the whole machine setup for a Compute Engine VM that runs T3 Code's server.
# bootstrap.sh runs it as root at every boot, from the checkout in /opt/factory. It is idempotent:
# work already done is skipped, so a reboot only restarts what changed. See README.md.
#
# Phases, reported as the guest attribute factory/status: installing, building, starting, ready
# (or error). factory/message holds a short line for people.
set -Eeuo pipefail

NODE_VERSION=24.24.0
NODE_SHA256=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
CADDY_MIN_VERSION=2.10.0 # ACME profiles; Let's Encrypt gives IP certificates only with "shortlived"
GH_MIN_VERSION=2.106.0 # the first whose sign-out also ends the token at GitHub; T3 Code needs 2.81
DEFAULT_ACME_CA=https://acme-v02.api.letsencrypt.org/directory

REPO_DIR=/opt/factory
CODE_DIR=$REPO_DIR/code
HERE=$REPO_DIR/infra/code-server
STATE_DIR=/var/lib/factory-code
LOG_FILE=/var/log/factory-code-setup.log
# Exists once this boot's setup has finished: the helper reports it as "setup" in its health
# answer. /run is emptied at every boot.
READY_FILE=/run/factory-code-ready
SERVICE_USER=factory
SERVICE_HOME=/home/factory
T3_HOME=$SERVICE_HOME/.t3
T3_CLI=$CODE_DIR/apps/server/dist/bin.mjs
MD=http://metadata.google.internal/computeMetadata/v1/instance

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin HOME=/root
export T3CODE_TELEMETRY_ENABLED=false DO_NOT_TRACK=1 # also for the T3 CLI runs below

mkdir -p "$STATE_DIR"
exec > >(tee -a "$LOG_FILE") 2>&1
exec 9>/run/factory-code-setup.lock
flock 9 # one setup at a time
rm -f "$READY_FILE" # a setup run by hand is not finished either, until its last line

log() { printf '%s factory-code: %s\n' "$(date -u +%FT%TZ)" "$*"; }
md() { curl -fsS -H 'Metadata-Flavor: Google' "$MD/$1" 2>/dev/null; }
report() { # report <status> <message>
  log "[$1] $2"
  curl -fsS -X PUT -H 'Metadata-Flavor: Google' --data-binary "${2:0:250}" \
    "$MD/guest-attributes/factory/message" >/dev/null 2>&1 || true
  curl -fsS -X PUT -H 'Metadata-Flavor: Google' --data-binary "$1" \
    "$MD/guest-attributes/factory/status" >/dev/null 2>&1 || true
}
fail() { report error "$1"; exit 1; }
trap 'rc=$?; report error "Setup failed (exit $rc) at setup.sh:$LINENO: $BASH_COMMAND"; exit $rc' ERR

# Phase timings, in seconds, for the ready message and the log.
STARTED=$(date +%s); PHASE=; PHASE_START=$STARTED; TIMINGS=
phase() {
  local now; now=$(date +%s)
  [ -z "$PHASE" ] || TIMINGS+="$PHASE $((now - PHASE_START))s, "
  PHASE=$1; PHASE_START=$now
}

# apt-get, waiting out the apt lock (unattended-upgrades runs on first boot) and retrying.
apt_get() {
  local i
  for i in 1 2 3 4 5 6 7 8 9 10; do
    apt-get -q -o DPkg::Lock::Timeout=600 "$@" && return 0
    log "apt-get $1 failed (try $i), retrying"; sleep 15
  done
  return 1
}
as_user() { runuser -u "$SERVICE_USER" -- env HOME="$SERVICE_HOME" \
  PATH="$SERVICE_HOME/.local/bin:/usr/local/bin:/usr/bin:/bin" "$@"; }
# install_file <src> <dst> [mode]: copies when different; returns 0 when it changed dst.
install_file() {
  if cmp -s "$1" "$2"; then return 1; fi
  install -m "${3:-0644}" "$1" "$2"
}
wait_for() { # wait_for <seconds> <command...>
  local deadline=$(($(date +%s) + $1)); shift
  until "$@" >/dev/null 2>&1; do
    [ "$(date +%s)" -lt "$deadline" ] || return 1
    sleep 2
  done
}

# bootstrap.sh passes these; read them here too when setup.sh is run by hand.
export FACTORY_REPO=${FACTORY_REPO:-$(md attributes/factory-repo || true)}
export FACTORY_REF=${FACTORY_REF:-$(md attributes/factory-ref || true)}
commit=$(git -C "$REPO_DIR" rev-parse HEAD)
log "setup for $FACTORY_REF at commit $commit"

# ---------------------------------------------------------------------------------------------
phase install
# fontconfig and fonts-liberation: T3's headless browser (previews) needs system fonts.
packages=(git procps build-essential python3 ca-certificates curl gnupg xz-utils fontconfig
  fonts-liberation)
missing=()
for p in "${packages[@]}"; do dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p"); done
if [ ${#missing[@]} -gt 0 ]; then
  report installing "Installing system packages"
  apt_get update
  apt_get install -y --no-install-recommends "${missing[@]}"
fi

if [ "$(/usr/local/bin/node --version 2>/dev/null)" != "v$NODE_VERSION" ]; then
  report installing "Installing Node $NODE_VERSION"
  tmp=$(mktemp -d)
  curl -fsSL --retry 5 -o "$tmp/node.tar.xz" \
    "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-x64.tar.xz"
  echo "$NODE_SHA256  $tmp/node.tar.xz" | sha256sum -c --quiet -
  tar -xJf "$tmp/node.tar.xz" -C /usr/local --strip-components=1 --no-same-owner
  rm -rf "$tmp" /usr/local/CHANGELOG.md /usr/local/LICENSE /usr/local/README.md
fi
# pnpm through corepack: code/package.json pins the version ("packageManager").
[ -e /usr/local/bin/pnpm ] || corepack enable pnpm

if ! command -v caddy >/dev/null; then
  report installing "Installing Caddy"
  curl -fsSL --retry 5 https://dl.cloudsmith.io/public/caddy/stable/gpg.key |
    gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL --retry 5 -o /etc/apt/sources.list.d/caddy-stable.list \
    https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt
  apt_get update
  apt_get install -y caddy
fi
caddy_version=$(caddy version | awk '{print $1}' | tr -d v)
dpkg --compare-versions "$caddy_version" ge "$CADDY_MIN_VERSION" ||
  fail "Caddy $caddy_version is older than $CADDY_MIN_VERSION"

# GitHub's command-line tool, from GitHub's own apt source. The helper signs people in to GitHub
# with it, and git then uses its token. gh_version prints nothing when gh is not installed, which
# dpkg counts as older than any version.
gh_version() { /usr/bin/gh --version 2>/dev/null | awk 'NR==1 {print $3}' || true; }
if ! dpkg --compare-versions "$(gh_version)" ge "$GH_MIN_VERSION"; then
  report installing "Installing GitHub CLI"
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL --retry 5 -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
    https://cli.github.com/packages/githubcli-archive-keyring.gpg
  chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
    >/etc/apt/sources.list.d/github-cli.list
  apt_get update
  apt_get install -y gh
fi
gh_installed=$(gh_version)
dpkg --compare-versions "$gh_installed" ge "$GH_MIN_VERSION" ||
  fail "GitHub CLI ${gh_installed:-(not installed)} is older than $GH_MIN_VERSION"

# The person's own dev machine: a non-root user (Claude Code refuses full access as root) with
# passwordless sudo.
if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  useradd --create-home --home-dir "$SERVICE_HOME" --shell /bin/bash \
    --comment "Factory code server" "$SERVICE_USER"
fi
echo "$SERVICE_USER ALL=(ALL) NOPASSWD:ALL" >/run/factory-sudoers
visudo -cqf /run/factory-sudoers
install_file /run/factory-sudoers /etc/sudoers.d/90-factory 0440 || true
# Where the helper clones projects (projects/<owner>/<repo>), and where it keeps its own notes.
install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 0755 "$SERVICE_HOME/projects"
install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 0700 "$SERVICE_HOME/.factory"

# Coding agent CLIs, in the user's own npm prefix (~/.local) so they can update themselves.
if [ ! -x "$SERVICE_HOME/.local/bin/claude" ] || [ ! -x "$SERVICE_HOME/.local/bin/codex" ]; then
  report installing "Installing Claude Code and Codex"
  as_user npm config set prefix "$SERVICE_HOME/.local"
  as_user npm install -g --no-fund --no-audit @anthropic-ai/claude-code @openai/codex
fi

# ---------------------------------------------------------------------------------------------
phase build
# Rebuild only when the code/ tree changed since the last good build.
code_tree=$(git -C "$REPO_DIR" rev-parse HEAD:code)
if [ -f "$T3_CLI" ] &&
  [ "$(cat "$STATE_DIR/built-tree" 2>/dev/null)" = "$code_tree" ]; then
  log "T3 server already built for code tree $code_tree"
  built=
else
  report building "Building the T3 server ($(git -C "$REPO_DIR" rev-parse --short HEAD))"
  systemctl stop factory-code.service factory-pair.service 2>/dev/null || true
  rm -f "$STATE_DIR/built-tree"
  # Only the server bundle (tsdown): Factory hosts T3's web app itself, so the VM serves no UI.
  # (T3's full "build" also bundles the web app and then needs code/assets/dev, which code/
  # does not copy.)
  (
    cd "$CODE_DIR"
    export CI=true
    pnpm install --frozen-lockfile
    pnpm --filter t3 run build:bundle
  )
  [ -f "$T3_CLI" ] || fail "The build did not produce apps/server/dist/bin.mjs"
  # Flush the build before the stamp: a reset (a hard power cycle) can drop the last 30 s of
  # writes, and must never leave a stamp over a half-written build.
  sync
  echo "$code_tree" >"$STATE_DIR/built-tree"
  sync "$STATE_DIR/built-tree"
  built=1
fi

# ---------------------------------------------------------------------------------------------
phase start
report starting "Starting the T3 server"
FACTORY_COMMIT=$commit node -e 'const { FACTORY_REPO: repo, FACTORY_REF: ref, FACTORY_COMMIT: commit } =
  process.env; console.log(JSON.stringify({ repo, ref, commit }))' >"$STATE_DIR/source.json"

# Ubuntu's AppArmor blocks Chrome's sandbox, which T3's headless browser (previews) runs in.
# T3's own setup command writes and loads a profile that allows it; it is quick when done.
install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 0700 "$T3_HOME"
# SUDO_USER: run on the service user's behalf (else it warns that the server runs as root).
SUDO_USER=$SERVICE_USER node "$T3_CLI" browser setup --base-dir "$T3_HOME" ||
  log "t3 browser setup failed: browser previews may not start"

# The name the T3 app shows for this server: the metadata value factory-server-name.
label=$(md attributes/factory-server-name | tr -cd 'A-Za-z0-9 ._-' | cut -c1-64) || true
install -d -m 0755 /etc/factory-code
printf 'T3CODE_ENVIRONMENT_LABEL=%s\n' "${label:-$(hostname)}" >/run/factory-t3.env

units_changed=
install_file /run/factory-t3.env /etc/factory-code/t3.env && units_changed=1
install_file "$HERE/factory-code.service" /etc/systemd/system/factory-code.service && units_changed=1
install_file "$HERE/factory-pair.service" /etc/systemd/system/factory-pair.service && units_changed=1
systemctl daemon-reload
systemctl enable --quiet factory-code.service factory-pair.service caddy.service
if [ -n "$built" ] || [ -n "$units_changed" ]; then
  systemctl restart factory-code.service
else
  systemctl start factory-code.service
fi
# Picks up a changed helper. A sign-in or a clone that was running shows as "stopped" afterwards.
systemctl restart factory-pair.service

public_ip=$(md network-interfaces/0/access-configs/0/external-ip) || true
[ -n "$public_ip" ] || fail "This VM has no external IP address"
acme_ca=$(md attributes/factory-acme-ca) || acme_ca=$DEFAULT_ACME_CA
[[ $acme_ca =~ ^https://[A-Za-z0-9./:_-]+$ ]] || fail "factory-acme-ca is not an https URL"
sed -e "s|@PUBLIC_IP@|$public_ip|g" -e "s|@ACME_CA@|$acme_ca|g" "$HERE/Caddyfile" >/run/factory-Caddyfile
caddy validate --adapter caddyfile --config /run/factory-Caddyfile >/dev/null
if install_file /run/factory-Caddyfile /etc/caddy/Caddyfile; then
  systemctl restart caddy.service # a reload can keep the old certificate setup
else
  systemctl start caddy.service
fi

wait_for 180 curl -fsS -m 3 http://127.0.0.1:3773/.well-known/t3/environment ||
  fail "The T3 server did not answer on 127.0.0.1:3773 (journalctl -u factory-code)"
wait_for 60 curl -fsS -m 3 http://127.0.0.1:3774/__factory/health ||
  fail "The helper did not answer on 127.0.0.1:3774 (journalctl -u factory-pair)"
report starting "Waiting for the HTTPS certificate for $public_ip"
# Through Caddy on this machine, checking the certificate against the system's trusted roots.
wait_for 600 curl -fsS -m 5 --connect-to "$public_ip:443:127.0.0.1:443" \
  "https://$public_ip/__factory/health" ||
  fail "No HTTPS certificate for $public_ip after 10 minutes (journalctl -u caddy)"

phase done
sync # so a reset right after "ready" keeps what setup wrote
total=$(($(date +%s) - STARTED))
uptime=$(cut -d. -f1 /proc/uptime)
echo "$(date -u +%FT%TZ) $commit setup ${total}s (${TIMINGS%, }), uptime ${uptime}s" >>"$STATE_DIR/timings.log"
report ready "Ready at https://$public_ip: setup ${total}s (${TIMINGS%, }), ${uptime}s since boot"
: >"$READY_FILE" # the last step: from here on the helper's health answer says "setup": true
