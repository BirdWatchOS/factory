# Code servers and cloud accounts

A **code server** is a Google Compute Engine VM that runs T3 Code's server for one person.
People add them with one click in Factory's **Settings → Code → Servers**; the app at `/code`
can switch between them (Decided, D95, D98). A **cloud account** is the Google Cloud project and
key the VMs are created with. Owners add them ahead of time in
**Settings → Code → Cloud accounts**, a page only owners see (Proposed, P127).
The copy of T3 Code itself is in [README.md](./README.md).

## How it works

**Decided (D99).** T3 Code's backend runs on each server. The front end is part of Factory: its
code is copied into this repo, Factory serves it at `/code` and decides who its users are, and it
writes to the backend on the person's server.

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

**Decided (D98).** Adding a server is one click on **Add server**. There is no form and nothing
to choose: Factory prepares everything ahead of time. The user: "the add server is simply like
create a server on google. we prepare all of that, user just need to click the button".

**Proposed (P127).** How Factory prepares it: owners add the cloud account ahead of time, and
Factory picks the rest:

| What          | Factory picks                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Cloud account | The oldest one: the first an owner added                                                                                 |
| Machine       | `e2-standard-2`: 2 vCPU and 8 GB of memory. The 8 GB is Decided (D103)                                                   |
| Disk          | 100 GB                                                                                                                   |
| Name          | Your handle, or `<handle>-2`, `<handle>-3` and so on when you already have a server by that name (at most 40 characters) |

With no cloud account yet, no server can be added: the Servers page says an owner must add one
first, and the create function fails with `not_configured` ("No cloud account yet. An owner
adds one in Settings, Cloud accounts.").

The button calls `codeServers:create` with no fields set. The function still takes an optional
name, cloud account, machine type (`e2-standard-2`, `-4` or `-8`) and disk (50, 100 or 200 GB),
and checks any it is given, as before.

**Decided (D100, D101).** Anyone signed in may add a server, and cost is set aside for now: the
Servers page shows no price.

**Proposed (P124).** At most five servers a person. Idle stop (P115) is not built, so a server
runs until someone stops it.

What happens after the click, with the status the Servers page shows:

| Status                      | What is going on                                                                                                                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Creating                    | Convex makes sure the firewall rule `factory-code-https` exists (TCP 80 and 443 to the tag `factory-code`), reserves a static IP, and creates the VM (Ubuntu 24.04, labels `app=factory`).            |
| Setting up                  | The VM runs [bootstrap.sh](../../infra/code-server/bootstrap.sh), which fetches this repo and runs [setup.sh](../../infra/code-server/setup.sh). Convex polls every 15 s and shows its progress line. |
| Ready                       | `https://<ip>/__factory/health` says T3's server answers. About 3 minutes after the create on a 4 vCPU machine, measured 2026-12-10.                                                                  |
| Stopping, Stopped, Starting | Start and stop the VM. A start is ready about 35 s after boot: nothing is rebuilt.                                                                                                                    |
| Deleting                    | Deletes the VM, its disk and its IP. Work on the machine that was not pushed is lost.                                                                                                                 |
| Error                       | The message says why. Refresh re-reads the VM's real state.                                                                                                                                           |

The Servers page says a new server is ready in about 4 minutes. That is an estimate, not a
measurement. The test of 2026-12-10 ([infra/code-server](../../infra/code-server/README.md#how-it-was-tested))
measured about 3 minutes from the create command, on a 4 vCPU machine with the IP reserved
beforehand. Through Factory, Convex first checks the firewall rule and reserves the IP, and it
sees Ready only at its next 15 s poll. A new server now has 2 vCPU (D103), which has not been
timed yet.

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

**Decided:** Factory decides who may use `/code` (D99), and anyone signed in may add a server
(D100). **Proposed (P119, P124, P127):** the other rows.

| Act                           | Who                                   |
| ----------------------------- | ------------------------------------- |
| Load `/code`                  | Anyone signed in to Factory           |
| See servers                   | Your own; board owners see everyone's |
| Add a server (one click)      | Anyone signed in                      |
| Start, stop, refresh, delete  | The server's owner, or a board owner  |
| Open in Code (pair)           | The server's owner only               |
| See the Cloud accounts page   | Board owners                          |
| Add or remove a cloud account | Board owners                          |

A member who opens the Cloud accounts page's address sees a note instead of the list. The list
itself, without the keys, can still be read by anyone signed in: the Servers page uses it to know
whether there is one to add a server in.

## Cloud accounts

Cloud accounts are owners' preparation: only owners see this page (Proposed, P127). An owner
adds a Google Cloud **service account key** (the JSON file), a zone and, optionally, the service
account the VMs run as. Convex checks the key with Google (it lists VMs in that zone) before
keeping it. The key needs to create VMs, addresses and firewall rules; Factory's own key,
`factory-admin` on `birdwatch-ai`, is set up that way (D94, P118). A cloud account cannot be
removed while servers use it.

**Add server** always uses the oldest cloud account (Proposed, P127), so a newer one is used only
once the older ones are removed. The page marks that account **New servers go here**, and when an
account already exists, the add dialog and its confirmation say new servers keep going there.

## HTTPS

**Decided (D102).** Certificates are created automatically: nobody sets one up by hand. The
user also named a second way, one wildcard DNS name for all servers; it is not built.

**Proposed (P120).** How it is done today: each server has a static IP and a Let's Encrypt certificate for that IP,
which Caddy on the VM gets and renews (six-day certificates, the `shortlived` profile). No DNS
record is needed. Let's Encrypt gives at most five certificates a week for one IP; each new
server gets a new IP, so this only matters when one VM is set up again and again.

## Secrets

**Decided (D106).** Cloud account keys and pairing secrets are encrypted in the database with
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
