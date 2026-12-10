// The startup script every code server VM runs at boot (GCE metadata "startup-script"). It
// fetches the Factory repo at the ref Factory chose and runs infra/code-server/setup.sh, which
// does the real work. A copy of infra/code-server/bootstrap.sh: codeServers.test.ts checks
// that the two match, so change the .sh file and paste it here.
export const CODE_SERVER_BOOTSTRAP = `#!/bin/bash
# Factory code server: the GCE startup-script. Factory passes this file as the instance metadata
# value "startup-script", so it runs as root at every boot. It fetches the Factory repo at
# factory-ref into /opt/factory, then runs infra/code-server/setup.sh from it. See README.md.
set -uo pipefail
MD=http://metadata.google.internal/computeMetadata/v1/instance
md() { curl -fsS -H 'Metadata-Flavor: Google' "$MD/attributes/$1" 2>/dev/null; }
report() { # report <status> <message>: guest attributes factory/status and factory/message
  curl -fsS -X PUT -H 'Metadata-Flavor: Google' --data-binary "$2" "$MD/guest-attributes/factory/message" >/dev/null 2>&1
  curl -fsS -X PUT -H 'Metadata-Flavor: Google' --data-binary "$1" "$MD/guest-attributes/factory/status" >/dev/null 2>&1
  echo "factory-code: $1: $2"
}
repo=$(md factory-repo) || repo=https://github.com/BirdWatchOS/factory.git
ref=$(md factory-ref) || ref=main
dir=/opt/factory
if [ -d $dir/.git ]; then report starting "Fetching $ref"; else report installing "Fetching $ref"; fi
command -v git >/dev/null || { apt-get -qq update && DEBIAN_FRONTEND=noninteractive apt-get -qq install -y git; }
[ -d $dir/.git ] || git init -q $dir
# A branch, a tag or a full commit SHA. Retry for 5 minutes: the network can be slow at boot.
for _ in $(seq 30); do
  if git -C $dir fetch -q --depth 1 "$repo" "$ref"; then fetched=1; break; fi
  sleep 10
done
if [ -n "\${fetched:-}" ]; then
  git -C $dir checkout -qf --detach FETCH_HEAD
elif git -C $dir rev-parse -q --verify HEAD >/dev/null; then
  echo "factory-code: could not fetch $ref; keeping $(git -C $dir rev-parse --short HEAD)"
else
  report error "Could not fetch $ref from $repo"; exit 1
fi
FACTORY_REPO=$repo FACTORY_REF=$ref exec bash $dir/infra/code-server/setup.sh
`;
