# Code servers on Compute Engine

A code server is a Google Compute Engine VM that runs T3 Code's server for one person. Factory
hosts T3's web app at `https://factory.birdwatch.com/code`; the browser talks straight to the VM
over HTTPS and WebSocket after T3's normal pairing. These files set up such a VM from a blank
Ubuntu image.

> **Status: Decided ([D105](../../docs/design/decisions.md#d105)).** Built and tested on 2026-12-10
> (see [How it was tested](#how-it-was-tested)). It runs T3's server under systemd on the VM, not
> in Docker as [03](../../docs/plans/agent-machines/03-gcp-plan.md) proposes.

## Files

| File                   | What it does                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bootstrap.sh`         | The GCE startup script (metadata `startup-script`), so it runs as root at every boot. Fetches `factory-ref` of `factory-repo` into `/opt/factory`, then runs `setup.sh` from it. Kept tiny. |
| `setup.sh`             | The whole machine setup. Idempotent: it skips work already done, so a reboot only restarts what changed. Reports progress as guest attributes.                                              |
| `pair-helper.mjs`      | A dependency-free Node HTTP service on `127.0.0.1:3774`: health, and pairing tokens for Factory.                                                                                            |
| `factory-code.service` | systemd unit: T3's server as the user `factory`, on `127.0.0.1:3773`.                                                                                                                       |
| `factory-pair.service` | systemd unit: the pairing helper, same user and T3 home.                                                                                                                                    |
| `Caddyfile`            | Template for Caddy in front on ports 443 and 80. `setup.sh` fills in the VM's external IP address and the ACME directory.                                                                   |

## What a boot does

1. `bootstrap.sh` reads the metadata, fetches the ref (`git fetch --depth 1`, retried for 5
   minutes), checks it out in `/opt/factory`, and runs `infra/code-server/setup.sh`. If the fetch
   fails but a checkout exists, it keeps the old checkout.
2. **installing.** Missing apt packages (git, procps, build-essential, python3, ca-certificates,
   curl, gnupg, xz-utils, fontconfig, fonts-liberation); Node 24.24.0 from nodejs.org, checked
   against a pinned SHA-256; pnpm through corepack (`code/package.json` pins pnpm 12.14.0); Caddy
   from Caddy's apt repository (2.10 or later); the user `factory` with passwordless sudo; Claude
   Code (`@anthropic-ai/claude-code`) and Codex (`@openai/codex`) in `/home/factory/.local`, the
   user's own npm prefix, so they can update themselves.
3. **building.** Only when the git tree of `code/` differs from the last good build
   (`/var/lib/factory-code/built-tree`): stop the server, `pnpm install --frozen-lockfile`, then
   `pnpm --filter t3 run build:bundle`. That builds the server alone: Factory hosts the web app, so
   the VM serves no UI of its own.
4. **starting.** `t3 browser setup` (T3's own command: an AppArmor profile so the preview
   browser's sandbox works on Ubuntu), the units, `/etc/factory-code/t3.env`, the Caddyfile; then
   it waits for the T3 server, the pairing helper, and HTTPS with a certificate that the VM's own
   trusted roots accept.
5. **ready.** The message gives the timings.

Logs: `/var/log/factory-code-setup.log`, and `journalctl -u factory-code`, `-u factory-pair`,
`-u caddy`, `-u google-startup-scripts`.

## Metadata keys

| Key                          | Meaning                                                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `startup-script`             | The contents of `bootstrap.sh`.                                                                                             |
| `factory-repo`               | Git URL of the Factory repo. Default `https://github.com/BirdWatchOS/factory.git`.                                          |
| `factory-ref`                | Branch, tag or full 40-character commit SHA to check out. Default `main`.                                                   |
| `factory-pair-secret-sha256` | Hex SHA-256 of a random secret only Factory knows. The secret itself never goes on the VM. Unset: pairing answers 503.      |
| `factory-server-name`        | The server's name in the T3 app (`T3CODE_ENVIRONMENT_LABEL`). Letters, digits, space, `.`, `_`, `-`; at most 64 characters. |
| `factory-acme-ca`            | Optional. Another ACME directory, such as Let's Encrypt staging. Default Let's Encrypt production.                          |
| `enable-oslogin`             | `TRUE`: SSH through OS Login only.                                                                                          |
| `block-project-ssh-keys`     | `TRUE`: keeps project-wide SSH keys off the VM.                                                                             |
| `enable-guest-attributes`    | `TRUE`: lets the VM report progress (below).                                                                                |

A changed key takes effect at the next boot, or when the startup script runs again
(`sudo google_metadata_script_runner startup`). The pairing helper reads the secret hash on every
request, so a new hash works at once.

## Progress: guest attributes

Namespace `factory`, written through the metadata server, readable before HTTPS works:

| Key       | Values                                                                                      |
| --------- | ------------------------------------------------------------------------------------------- |
| `status`  | `installing`, `building`, `starting`, `ready`, `error`                                      |
| `message` | A short line for people, such as `Installing Caddy` or the failing command and line number. |

```bash
gcloud compute instances get-guest-attributes <vm> --query-path=factory/
```

Guest attributes survive a reboot, so right after a reset the old `ready` shows for about 30
seconds until `bootstrap.sh` writes `starting`. Check `/__factory/health` too.

## Network

| Port | Listens on | Who                                                                       |
| ---- | ---------- | ------------------------------------------------------------------------- |
| 443  | all        | Caddy: HTTPS for the VM's external IP address.                            |
| 80   | all        | Caddy: Let's Encrypt's http-01 challenge, and a redirect to HTTPS.        |
| 3773 | 127.0.0.1  | T3's server (`t3 serve --host 127.0.0.1 --port 3773`).                    |
| 3774 | 127.0.0.1  | The pairing helper.                                                       |
| 2019 | 127.0.0.1  | Caddy's admin API.                                                        |
| 22   | all        | SSH, through OS Login (the `default` network's `default-allow-ssh` rule). |

Caddy sends `/__factory/*` to the pairing helper and everything else, WebSocket upgrades
included, to T3's server. The firewall rule `factory-code-https` opens tcp:80 and tcp:443 from
anywhere to VMs with the network tag `factory-code`.

**HTTPS for a bare IP address.** Let's Encrypt issues IP address certificates only with its
`shortlived` profile: valid for about 6.7 days. Caddy (2.10 or later) asks for that profile and
renews on its own. Clients send no SNI to an IP address, so the Caddyfile sets `default_sni` to
the external IP; without it Caddy looks for a certificate for the internal address. Caddy keeps
the certificate in `/var/lib/caddy`, so a reboot reuses it. The IP address is read at every
boot, so a new ephemeral IP gets a new certificate. Let's Encrypt allows 5 certificates a week
for the same IP address, so recreating VMs on one static IP more often than that fails.

## Pairing helper

| Request                 | Answer                                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /__factory/health` | `200 {"ok": true, "server": <T3 answers on 3773>, "ref": <factory-ref>, "commit": <checked-out SHA>}`                                                                                                                     |
| `POST /__factory/pair`  | Header `Authorization: Bearer <secret>`, optional JSON body `{"label": "..."}`. `200 {"token", "expiresAt"}`: a one-time T3 pairing token for 10 minutes, from `t3 auth pairing create --json --ttl 10m --label <label>`. |
| Wrong or missing secret | `401 {"error": "unauthorized"}`. `sha256(secret)` is compared with the metadata hash in constant time.                                                                                                                    |
| No hash in metadata     | `503 {"error": "pairing_not_configured"}`                                                                                                                                                                                 |
| Anything else           | `404`                                                                                                                                                                                                                     |

The client then trades the token at T3's `POST /oauth/token` (T3's normal pairing).

## On the VM

| Path                       | What                                                                                     |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| `/opt/factory`             | The checkout (root's). The build writes `code/node_modules` and `code/apps/server/dist`. |
| `/home/factory`            | The user's home; agents' working directory.                                              |
| `/home/factory/.t3`        | `T3CODE_HOME`: T3's database, settings and logs.                                         |
| `/home/factory/.local/bin` | `claude` and `codex`.                                                                    |
| `/var/lib/factory-code`    | `built-tree`, `source.json` (for health), `timings.log`.                                 |
| `/etc/factory-code/t3.env` | `T3CODE_ENVIRONMENT_LABEL`.                                                              |

Both units set `T3CODE_TELEMETRY_ENABLED=false` and `DO_NOT_TRACK=1`: otherwise T3's server sends
analytics to T3's servers (`code/apps/server/src/telemetry/AnalyticsService.ts`). `t3 serve`
opens no browser.

## Create one

```bash
gcloud compute instances create factory-<name> \
  --zone=us-central1-a --machine-type=e2-standard-4 \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
  --boot-disk-size=100GB --boot-disk-type=pd-balanced \
  --service-account=factory-vm@birdwatch-ai.iam.gserviceaccount.com --scopes=cloud-platform \
  --tags=factory-code --labels=app=factory \
  --metadata=enable-oslogin=TRUE,block-project-ssh-keys=TRUE,enable-guest-attributes=TRUE,factory-ref=main,factory-server-name=<name>,factory-pair-secret-sha256=<hex> \
  --metadata-from-file=startup-script=infra/code-server/bootstrap.sh
```

To update a running VM, set `factory-ref` and reset it (or run the startup script again). A
change outside `code/` restarts services without a rebuild.

## How it was tested

On 2026-12-10, in `birdwatch-ai`, us-central1-a, with a static IP. The changes were not pushed,
so the test used a git bundle of `code/` and `infra/code-server/` copied to the VM
(`factory-repo=/var/tmp/factory-test.bundle`): `bootstrap.sh` ran its normal git path against it.

Two fresh VMs (the second with the final files) gave nearly the same numbers:

| Step                                      | Time                                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------- |
| `instances create` to RUNNING             | 14–15 s                                                                               |
| Boot to startup script                    | 21–35 s                                                                               |
| Waiting for the bundle upload (test only) | 10–23 s                                                                               |
| installing                                | 79–80 s: apt packages 49 s, Node 4 s, Caddy 12 s, Claude Code and Codex 14 s          |
| building                                  | 25–27 s: `pnpm install` 16 s (8 s of it pnpm's supply-chain check), server bundle 6 s |
| starting                                  | 9 s, the Let's Encrypt certificate included (Caddy got it in about 5 s)               |
| **Fresh VM to ready**                     | **161 s after boot, about 3 min after the create command, both times**                |
| `instances reset` to ready                | 30–39 s after boot: no install, no build, the same certificate                        |
| New commit, `code/` unchanged             | setup 5–7 s, no rebuild                                                               |
| New commit, `code/` changed               | setup 14–15 s: build 8–9 s                                                            |

Without the test's upload wait, and with a shallow fetch from GitHub instead, a fresh VM should be
ready about 2.5 minutes after the create command (not measured).

A reset is a hard power cycle: the first reset tests lost writes from the last 30 seconds before
it, which once forced a rebuild. `setup.sh` now flushes the build before its stamp and flushes
again before it reports `ready`; a reset right after `ready` then came back in 30 s with no
rebuild.

Checked from outside, with curl's default trust store (no `-k`):

- `https://<ip>/__factory/health` answered 200 with `server: true`; the certificate was issued by
  Let's Encrypt (YE2), `IP Address:<ip>`, valid 6 days 16 hours.
- `POST /__factory/pair` with the secret: 200 with a token; with a wrong or no secret: 401.
- `GET /.well-known/t3/environment` (T3's unauthenticated descriptor) through Caddy: 200.
- The whole chain: pairing token, `POST /oauth/token` (200, a Bearer session; the same token a
  second time: 401), `POST /api/auth/websocket-ticket/rpc`, then `wss://<ip>/ws` opened.
- After `instances reset`: ready again with no rebuild; all of the above passed again.

## Known gaps

- `t3 serve` prints a one-time administrative pairing token (and a QR code) to the journal at
  every start. Only root and the `adm` and `systemd-journal` groups can read it; it does not
  reach the serial console.
- T3 runs agents without its per-agent systemd scopes (memory caps, OOM detection): they need a
  systemd user manager for `factory`, which a system unit does not have. T3 turns them off on
  its own.
- The VM serves no web UI. Building it too needs `code/assets/dev`, which `code/` does not copy.
- A certificate lasts under 7 days, so a VM that cannot reach Let's Encrypt for days loses HTTPS.
