# Code servers and cloud accounts

A **code server** is a Google Compute Engine VM that runs T3 Code's server for one person.
People add them in Factory's **Settings → Code → Servers**; the app at `/code` can switch
between them (Decided, D95). A **cloud account** is the Google Cloud project and key the VMs are
created with, kept in **Settings → Code → Cloud accounts**. The copy of T3 Code itself is in
[README.md](./README.md).

## How it works

**Proposed (P126).** Convex is the control plane: it creates, starts, stops and deletes VMs
through the Compute Engine API, and keeps one row per server. Browsers talk to a server
straight at its HTTPS address; Factory never sees that traffic.

| Piece                    | Where                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| Tables                   | `cloudAccounts` and `codeServers` in [schema.ts](../../packages/backend/convex/schema.ts)            |
| Reads and writes         | [codeServers.ts](../../packages/backend/convex/codeServers.ts)                                       |
| Google Cloud and pairing | [codeServersNode.ts](../../packages/backend/convex/codeServersNode.ts) (Node actions)                |
| The VM's own setup       | [infra/code-server](../../infra/code-server/README.md): startup script, setup, pairing helper, Caddy |
| Settings pages           | `apps/factory/src/features/settings/` (`servers-*`, `cloud-accounts-*`, `add-*-dialog.tsx`)          |

## Adding a server

**Proposed (P124).** Anyone signed in may add a server: a name, a cloud account, a size
(`e2-standard-2`, `-4` or `-8`) and a disk (50, 100 or 200 GB). At most five a person.
`e2-standard-4` with 100 GB costs about $111 a month if it never stops (P111), so stop it when
you are not using it. Idle stop (P115) is not built.

What happens, with the status the Servers page shows:

| Status                      | What is going on                                                                                                                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Creating                    | Convex makes sure the firewall rule `factory-code-https` exists (TCP 80 and 443 to the tag `factory-code`), reserves a static IP, and creates the VM (Ubuntu 24.04, labels `app=factory`).            |
| Setting up                  | The VM runs [bootstrap.sh](../../infra/code-server/bootstrap.sh), which fetches this repo and runs [setup.sh](../../infra/code-server/setup.sh). Convex polls every 15 s and shows its progress line. |
| Ready                       | `https://<ip>/__factory/health` says T3's server answers. About 3 minutes after the create, measured 2026-12-10.                                                                                      |
| Stopping, Stopped, Starting | Start and stop the VM. A start is ready about 35 s after boot: nothing is rebuilt.                                                                                                                    |
| Deleting                    | Deletes the VM, its disk and its IP. Work on the machine that was not pushed is lost.                                                                                                                 |
| Error                       | The message says why. Refresh re-reads the VM's real state.                                                                                                                                           |

The VM checks out the branch the deployment names: `CODE_SERVER_REF` is `dev` on the dev
deployment and `main` on production. Every boot fetches it again and rebuilds T3's server only
when `code/` changed, so restarting a server picks up a new T3 version.

The VM also has Claude Code and Codex installed. Each person signs in to them once, in T3
Code's terminal on their server.

## Opening a server in Code

**Proposed (P122).** **Open in Code** on a ready server:

1. The browser asks Convex for a pairing link. Only the server's own owner may.
2. Convex calls `POST https://<ip>/__factory/pair` with the server's pairing secret. When
   Factory created the VM it made that secret, kept it encrypted, and gave the VM only its
   SHA-256.
3. The pairing helper on the VM runs T3's own `t3 auth pairing create` and returns a one-time
   token that lasts 10 minutes.
4. The browser goes to `/code/pair?host=https://<ip>&label=<name>#token=<token>`. T3 Code's
   pairing page adds the server to the browser's list and signs in. The token sits after `#`,
   so it never reaches Factory's or Vercel's logs.

After that, the app at `/code` lists the server in its own server switcher, and talks to it
directly. Pair once per browser.

## Who may do what

**Proposed (P119, P124).**

| Act                           | Who                                   |
| ----------------------------- | ------------------------------------- |
| Load `/code`                  | Anyone signed in to Factory           |
| See servers                   | Your own; board owners see everyone's |
| Add a server                  | Anyone signed in                      |
| Start, stop, refresh, delete  | The server's owner, or a board owner  |
| Open in Code (pair)           | The server's owner only               |
| See cloud accounts            | Anyone signed in, without their keys  |
| Add or remove a cloud account | Board owners                          |

## Cloud accounts

An owner adds a Google Cloud **service account key** (the JSON file), a zone and, optionally,
the service account the VMs run as. Convex checks the key with Google (it lists VMs in that
zone) before keeping it. The key needs to create VMs, addresses and firewall rules; Factory's
own key, `factory-admin` on `birdwatch-ai`, is set up that way (D94, P118). A cloud account
cannot be removed while servers use it.

## HTTPS

**Proposed (P120).** Each server has a static IP and a Let's Encrypt certificate for that IP,
which Caddy on the VM gets and renews (six-day certificates, the `shortlived` profile). No DNS
record is needed. Let's Encrypt gives at most five certificates a week for one IP; each new
server gets a new IP, so this only matters when one VM is set up again and again.

## Secrets

**Proposed (P123).** Cloud account keys and pairing secrets are encrypted in the database with
AES-256-GCM under `FACTORY_SECRETS_KEY`, a Convex environment variable per deployment. Copies
live in `.envs/.env.production` as `FACTORY_SECRETS_KEY` (production) and
`DEV_FACTORY_SECRETS_KEY` (dev), per D71. Losing it means adding the cloud accounts again and
recreating the servers' pairing secrets. A key is never sent back to a browser.

Known gap: at every start, T3's `serve` writes a one-time admin pairing token to the VM's
system log, readable by root and the log groups only. Hiding it needs a small T3 patch.

## Setting up a deployment

1. Set the Convex environment variables: `FACTORY_SECRETS_KEY` (32 random bytes in base64),
   `CODE_SERVER_REF` (`dev` or `main`) and, for a fork, `CODE_SERVER_REPO`.
2. An owner adds the first cloud account in Settings, or from the command line with the
   internal action `codeServersNode:importCloudAccount` (`npx convex run`).
