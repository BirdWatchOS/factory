// A machine's startup script (docs/design/17-harness-machines.md, supervisor). The web app's server
// renders it from the supervisor's files and puts it in the machine's boot metadata. Google's guest
// environment runs it as root at every boot; every step is safe to run again. It holds no secret:
// the one-time bootstrap value comes from its own metadata key. The boot hash tells the server when
// a stopped machine's boot metadata is older than this build.
import { createHash } from "node:crypto";

import {
  SUPERVISOR_ENTRY,
  SUPERVISOR_FILES,
  SUPERVISOR_VERSION,
} from "@birdwatch/factory-harness-provider/supervisor-files";

import { redisCredentials } from "../redis";
import type { BootMetadata, MachineRecord } from "./provider";
import { keysFor } from "./secrets";

/**
 * Node.js for the supervisor and the runners: the newest 24.x (at least 24.15, which the harness
 * provider needs), from https://nodejs.org/dist/index.json, read 2026-12-15. The checksum is that
 * release's SHASUMS256.txt line for node-v24.24.0-linux-x64.tar.gz.
 */
export const NODE_VERSION = "24.24.0";
export const NODE_SHA256_X64 = "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937";

/** Installed with apt on first boot (and again when this list changes). */
export const APT_PACKAGES = [
  "git",
  "curl",
  "ca-certificates",
  "nftables",
  "jq",
  "ripgrep",
  "build-essential",
  "python3",
];

/** The most a startup script may be here. Google allows 256 KB for one metadata value. */
export const STARTUP_SCRIPT_MAX_BYTES = 200 * 1024;

const VERSION_LABEL = /^[A-Za-z0-9._-]{1,64}$/;
const FILE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;
const BASE64_LINE = 76;

export interface SupervisorBundle {
  /** Relative path -> file text, as SUPERVISOR_FILES holds them. */
  files: Readonly<Record<string, string>>;
  /** SUPERVISOR_VERSION: the files' hash, and the name of the folder they go in. */
  version: string;
  /** SUPERVISOR_ENTRY: the file Node runs, such as supervisor/main.ts. */
  entry: string;
}

/** The startup script for these supervisor files. Throws on a path or version it cannot quote. */
export function renderStartupScript({ files, version, entry }: SupervisorBundle): string {
  if (!VERSION_LABEL.test(version)) throw new Error("The supervisor version cannot be used.");
  if (!FILE_PATH.test(entry) || !(entry in files)) {
    throw new Error("The supervisor entry is not among its files.");
  }
  const paths = Object.keys(files).sort();
  for (const path of paths) {
    if (!FILE_PATH.test(path)) throw new Error(`A supervisor file path cannot be used: ${path}`);
  }
  const writes = paths
    .map((path) => {
      const encoded = Buffer.from(files[path] ?? "", "utf8").toString("base64");
      const lines = encoded.match(new RegExp(`.{1,${BASE64_LINE}}`, "g")) ?? [];
      return [`write_file '${path}' <<'FACTORY_FILE'`, ...lines, "FACTORY_FILE"].join("\n");
    })
    .join("\n");
  const packageJson =
    "package.json" in files ? "" : `printf '{"type":"module"}\\n' >"$new/package.json"\n`;

  return `#!/bin/bash
# A machine's startup script, rendered by the web app's server (docs/design/17-harness-machines.md).
# Google's guest environment runs it as root at every boot. Every step is safe to run again.
# It holds no secret: the bootstrap comes from its own metadata key.
set -euo pipefail
umask 022

readonly SUPERVISOR_VERSION='${version}'
readonly NODE_VERSION='${NODE_VERSION}'
readonly NODE_SHA256_X64='${NODE_SHA256_X64}'
readonly APT_PACKAGES='${APT_PACKAGES.join(" ")}'
readonly METADATA='http://metadata.google.internal/computeMetadata/v1/instance/attributes'

log() { echo "factory-startup: $*"; }

# Installs APT_PACKAGES when this list was not installed yet.
apt_packages() {
  if [ "$(cat /var/lib/factory/apt-packages 2>/dev/null || true)" = "$APT_PACKAGES" ]; then
    return 0
  fi
  export DEBIAN_FRONTEND=noninteractive
  apt-get -o DPkg::Lock::Timeout=600 -q update
  # shellcheck disable=SC2086
  apt-get -o DPkg::Lock::Timeout=600 -q install -y --no-install-recommends $APT_PACKAGES
  mkdir -p /var/lib/factory
  printf '%s\\n' "$APT_PACKAGES" >/var/lib/factory/apt-packages
}

# put <path>: writes stdin to path (0644) when it differs. Succeeds only when it changed the file.
put() {
  local temporary
  temporary=$(mktemp "$1.XXXXXX")
  cat >"$temporary"
  chmod 0644 "$temporary"
  if [ -f "$1" ] && cmp -s "$temporary" "$1"; then
    rm -f "$temporary"
    return 1
  fi
  mv -f "$temporary" "$1"
}

log "1. the agent user and its folders"
if ! id -u agent >/dev/null 2>&1; then
  # No password and no sudo: runners, the harness and its sign-in run as agent.
  useradd --create-home --home-dir /home/agent --shell /bin/bash --user-group agent
fi
install -d -m 0750 -o agent -g agent /home/agent
install -d -m 0700 -o agent -g agent /home/agent/.claude /home/agent/sessions
install -d -m 0755 -o root -g root /opt/factory /opt/factory/runners /opt/factory/supervisor
install -d -m 0700 -o root -g root /etc/factory /run/factory/env
install -d -m 0755 -o root -g root /run/factory /run/factory/runners

log "2. the metadata guard"
# Keeps agent away from the metadata server, which holds the VM's service account token and the
# bootstrap. DNS (port 53) stays open. Loaded at every boot, and by the supervisor's service.
cat >/etc/factory/guard.nft <<'FACTORY_GUARD'
table inet factory_guard
delete table inet factory_guard
table inet factory_guard {
  chain output {
    type filter hook output priority 0; policy accept;
    meta skuid agent ip daddr 169.254.169.254 tcp dport != 53 reject with tcp reset
    meta skuid agent ip daddr 169.254.169.254 udp dport != 53 reject
    meta skuid agent ip6 daddr fd20:ce::254 tcp dport != 53 reject with tcp reset
    meta skuid agent ip6 daddr fd20:ce::254 udp dport != 53 reject
  }
}
FACTORY_GUARD
chmod 0600 /etc/factory/guard.nft
if ! command -v nft >/dev/null 2>&1; then apt_packages; fi
nft -f /etc/factory/guard.nft

log "3. packages and Node.js $NODE_VERSION"
apt_packages
if [ "$(uname -m)" != x86_64 ]; then
  log "only x86_64 machines are supported"
  exit 1
fi
if [ "$(/opt/factory/node/bin/node --version 2>/dev/null || true)" != "v$NODE_VERSION" ]; then
  work=$(mktemp -d /opt/factory/.node-XXXXXX)
  curl -fsSL --retry 5 --retry-delay 3 -o "$work/node.tar.gz" \\
    "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-x64.tar.gz"
  echo "$NODE_SHA256_X64  $work/node.tar.gz" | sha256sum --check --quiet -
  mkdir "$work/node"
  tar -xzf "$work/node.tar.gz" -C "$work/node" --strip-components=1 --no-same-owner
  chmod 0755 "$work/node"
  rm -rf /opt/factory/node.old
  if [ -e /opt/factory/node ]; then mv /opt/factory/node /opt/factory/node.old; fi
  mv "$work/node" /opt/factory/node
  rm -rf /opt/factory/node.old "$work"
fi

log "4. the bootstrap"
# The one-time bootstrap value is there until the server sees the first signed heartbeat. Its
# value is never printed.
rm -f /etc/factory/bootstrap.json.new
if (umask 077 && curl -fsS --retry 3 -H 'Metadata-Flavor: Google' \\
  -o /etc/factory/bootstrap.json.new "$METADATA/factory-bootstrap") 2>/dev/null \\
  && [ -s /etc/factory/bootstrap.json.new ]; then
  chmod 0600 /etc/factory/bootstrap.json.new
  mv -f /etc/factory/bootstrap.json.new /etc/factory/bootstrap.json
fi
rm -f /etc/factory/bootstrap.json.new

log "5. the supervisor $SUPERVISOR_VERSION"
dir="/opt/factory/supervisor/$SUPERVISOR_VERSION"
new="$dir.new"
write_file() {
  mkdir -p "$(dirname "$new/$1")"
  base64 -d >"$new/$1"
}
if [ ! -f "$dir/.complete" ]; then
  rm -rf "$new"
  mkdir -p "$new"
${writes}
${packageJson}  touch "$new/.complete"
  rm -rf "$dir"
  mv "$new" "$dir"
fi
previous=$(readlink /opt/factory/supervisor/current 2>/dev/null || true)
ln -sfn "$dir" /opt/factory/supervisor/current.new
mv -Tf /opt/factory/supervisor/current.new /opt/factory/supervisor/current
for old in /opt/factory/supervisor/*; do
  case "$old" in
    /opt/factory/supervisor/current | "$dir" | "$previous") ;;
    *) rm -rf "$old" ;;
  esac
done

log "6. systemd"
units_changed=0
put /etc/systemd/system/factory-supervisor.service <<'FACTORY_UNIT' && units_changed=1
[Unit]
Description=The machine's supervisor: starts and stops the runners of this machine's sessions
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
User=root
ExecStartPre=-/usr/sbin/nft -f /etc/factory/guard.nft
ExecStart=/opt/factory/node/bin/node /opt/factory/supervisor/current/${entry}
Restart=always
RestartSec=3
OOMScoreAdjust=-900

[Install]
WantedBy=multi-user.target
FACTORY_UNIT
put /etc/systemd/system/factory-runners.slice <<'FACTORY_UNIT' && units_changed=1
[Unit]
Description=The runners of this machine's sessions

[Slice]
CPUWeight=50
IOWeight=50
MemoryMax=85%
FACTORY_UNIT
mkdir -p /etc/systemd/journald.conf.d /var/log/journal
journal_changed=0
put /etc/systemd/journald.conf.d/factory.conf <<'FACTORY_UNIT' && journal_changed=1
[Journal]
Storage=persistent
SystemMaxUse=1G
FACTORY_UNIT
if [ "$journal_changed" = 1 ]; then systemctl restart systemd-journald || true; fi
systemctl daemon-reload
systemctl enable factory-supervisor.service
if [ "$previous" != "$dir" ] || [ "$units_changed" = 1 ]; then
  systemctl --no-block restart factory-supervisor.service
else
  systemctl --no-block start factory-supervisor.service
fi

log "7. factory-sign-in"
put /usr/local/bin/factory-sign-in <<'FACTORY_SIGN_IN' || true
#!/bin/bash
# Signs Claude Code in with a Claude plan on this machine (a subscription login), from a terminal:
#   sudo factory-sign-in
# It runs the newest runner's own Claude Code as agent. The code you paste stays on this machine.
set -euo pipefail
if [ "$(id -u)" != 0 ]; then
  echo "Run it with sudo: sudo factory-sign-in" >&2
  exit 1
fi
newest=""
for version in /opt/factory/runners/*/; do
  version="\${version%/}"
  [ -f "$version/VERSION" ] || continue
  if [ -z "$newest" ] || [ "$version/VERSION" -nt "$newest/VERSION" ]; then newest="$version"; fi
done
if [ -z "$newest" ]; then
  echo "No runner is installed yet. Start a chat on this machine first." >&2
  exit 1
fi
arch=x64
if [ "$(uname -m)" = aarch64 ]; then arch=arm64; fi
claude="$newest/node_modules/@anthropic-ai/claude-agent-sdk-linux-$arch/claude"
if [ ! -x "$claude" ]; then
  echo "Claude Code is missing from $newest." >&2
  exit 1
fi
cd /home/agent
exec runuser -u agent -- env -i HOME=/home/agent CLAUDE_CONFIG_DIR=/home/agent/.claude \\
  PATH=/opt/factory/node/bin:/usr/local/bin:/usr/bin:/bin TERM="\${TERM:-xterm}" \\
  "$claude" auth login --claudeai
FACTORY_SIGN_IN
chmod 0755 /usr/local/bin/factory-sign-in

log "done"
`;
}

/** The first 16 hex characters of the script's SHA-256, kept in the factory-boot-hash metadata. */
export function bootHash(script: string): string {
  return createHash("sha256").update(script, "utf8").digest("hex").slice(0, 16);
}

let current: { startupScript: string; bootHash: string } | undefined;

/** This build's startup script and its boot hash, rendered once. */
export function currentBoot(): { startupScript: string; bootHash: string } {
  if (!current) {
    const startupScript = renderStartupScript({
      files: SUPERVISOR_FILES,
      version: SUPERVISOR_VERSION,
      entry: SUPERVISOR_ENTRY,
    });
    current = { startupScript, bootHash: bootHash(startupScript) };
  }
  return current;
}

/**
 * The boot metadata for a machine. With withBootstrap, it also holds the one-time bootstrap: the
 * machine's secret and the Redis settings, which the startup script copies to
 * /etc/factory/bootstrap.json. Throws when a setting it needs is missing.
 */
export function bootFor(
  machine: Pick<MachineRecord, "machineId" | "secretVersion">,
  { withBootstrap }: { withBootstrap: boolean },
): BootMetadata {
  const { startupScript, bootHash: hash } = currentBoot();
  if (!withBootstrap) return { startupScript, bootHash: hash, bootstrap: null };
  const redis = redisCredentials();
  if (!redis) throw new Error("Redis is not configured: set UPSTASH_REDIS_REST_URL.");
  const bootstrap = JSON.stringify({
    machineId: machine.machineId,
    kv: machine.secretVersion,
    machineSecret: keysFor(machine).secret.toString("base64url"),
    redisUrl: redis.url,
    redisToken: redis.token,
    idleStop: true,
  });
  return { startupScript, bootHash: hash, bootstrap };
}
