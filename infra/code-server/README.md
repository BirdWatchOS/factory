# Code servers on Compute Engine

A code server is a Google Compute Engine VM that runs T3 Code's server for one person. Factory
hosts T3's web app at `https://factory.birdwatch.com/code`; the browser talks straight to the VM
over HTTPS and WebSocket after T3's normal pairing. These files set up such a VM from a blank
Ubuntu image.

> **Status: Decided ([D105](../../docs/design/decisions.md#d105)).** Built and tested on 2026-12-10
> (see [How it was tested](#how-it-was-tested)). It runs T3's server under systemd on the VM, not
> in Docker as the agent machines plan
> ([03](https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/agent-machines/03-gcp-plan.md))
> proposed. That plan was removed as unused on 2026-12-12
> ([D113](../../docs/design/decisions.md#d113)).
>
> **Sign-ins and projects** were added to the helper on 2026-12-10. The user decided that day
> that each person signs their own server in to GitHub, Claude Code and Codex, and that a project
> is one GitHub repo on the server (Decided,
> [D107](../../docs/design/decisions.md#d107)–[D110](../../docs/design/decisions.md#d110)). That
> the helper runs the sign-ins and the clones is Proposed
> ([P128](../../docs/design/decisions.md#p128)). So are the extra GitHub permission
> ([P129](../../docs/design/decisions.md#p129)), the projects folder
> ([P134](../../docs/design/decisions.md#p134)) and the ready file
> ([P136](../../docs/design/decisions.md#p136)).
> [docs/code/servers.md](../../docs/code/servers.md) explains them.

## Files

| File                   | What it does                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bootstrap.sh`         | The GCE startup script (metadata `startup-script`), so it runs as root at every boot. Fetches `factory-ref` of `factory-repo` into `/opt/factory`, then runs `setup.sh` from it. Kept tiny. |
| `setup.sh`             | The whole machine setup. Idempotent: it skips work already done, so a reboot only restarts what changed. Reports progress as guest attributes.                                              |
| `pair-helper.mjs`      | The helper: the small program Factory talks to, a dependency-free Node HTTP service on `127.0.0.1:3774`. This file is its entry and its routes. See [The helper](#the-helper).              |
| `helper/`              | The helper's modules: sign-ins (`accounts.mjs`), projects (`projects.mjs`), T3 Code (`t3.mjs`), running tools (`run.mjs`), its state file (`store.mjs`), and the pure checks and parsers.   |
| `test/`                | The helper's tests against stub tools (`test/stubs/`). See [Tests](#tests).                                                                                                                 |
| `factory-code.service` | systemd unit: T3's server as the user `factory`, on `127.0.0.1:3773`.                                                                                                                       |
| `factory-pair.service` | systemd unit: the helper, same user and T3 home.                                                                                                                                            |
| `Caddyfile`            | Template for Caddy in front on ports 443 and 80. `setup.sh` fills in the VM's external IP address and the ACME directory.                                                                   |

## What a boot does

1. `bootstrap.sh` reads the metadata, fetches the ref (`git fetch --depth 1`, retried for 5
   minutes), checks it out in `/opt/factory`, and runs `infra/code-server/setup.sh`. If the fetch
   fails but a checkout exists, it keeps the old checkout.
2. **installing.** Missing apt packages (git, procps, build-essential, python3, ca-certificates,
   curl, gnupg, xz-utils, fontconfig, fonts-liberation); Node 24.24.0 from nodejs.org, checked
   against a pinned SHA-256; pnpm through corepack (`code/package.json` pins pnpm 12.14.0); Caddy
   from Caddy's apt repository (2.10 or later); GitHub's command-line tool `gh` from GitHub's
   apt repository (2.106.0 or later: from that version on, its sign-out also ends the token at
   GitHub; T3 Code needs 2.81.0, and Ubuntu's own is 2.45.0); the user
   `factory` with passwordless sudo, and its folders `projects` and `.factory`; Claude Code
   (`@anthropic-ai/claude-code`) and Codex (`@openai/codex`) in `/home/factory/.local`, the
   user's own npm prefix, so they can update themselves.
3. **building.** Only when the git tree of `code/` differs from the last good build
   (`/var/lib/factory-code/built-tree`): stop the server, `pnpm install --frozen-lockfile`, then
   `pnpm --filter t3 run build:bundle`. That builds the server alone: Factory hosts the web app, so
   the VM serves no UI of its own.
4. **starting.** `t3 browser setup` (T3's own command: an AppArmor profile so the preview
   browser's sandbox works on Ubuntu), the units, `/etc/factory-code/t3.env`, the Caddyfile; then
   it waits for the T3 server, the helper, and HTTPS with a certificate that the VM's own
   trusted roots accept. The helper is restarted at every run, so it runs the fetched code.
5. **ready.** The message gives the timings. As its last step `setup.sh` creates the empty file
   `/run/factory-code-ready`. It removes that file when it starts, and `/run` is emptied at every
   boot, so the file is there only while this boot's setup has finished. The helper's health
   answer reports it as `"setup"`.

Logs: `/var/log/factory-code-setup.log`, and `journalctl -u factory-code`, `-u factory-pair`,
`-u caddy`, `-u google-startup-scripts`.

## Metadata keys

| Key                          | Meaning                                                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `startup-script`             | The contents of `bootstrap.sh`.                                                                                             |
| `factory-repo`               | Git URL of the Factory repo. Default `https://github.com/BirdWatchOS/factory.git`.                                          |
| `factory-ref`                | Branch, tag or full 40-character commit SHA to check out. Default `main`.                                                   |
| `factory-pair-secret-sha256` | Hex SHA-256 of a random secret only Factory knows. The secret itself never goes on the VM. Unset: the helper answers 503.   |
| `factory-server-name`        | The server's name in the T3 app (`T3CODE_ENVIRONMENT_LABEL`). Letters, digits, space, `.`, `_`, `-`; at most 64 characters. |
| `factory-acme-ca`            | Optional. Another ACME directory, such as Let's Encrypt staging. Default Let's Encrypt production.                          |
| `enable-oslogin`             | `TRUE`: SSH through OS Login only.                                                                                          |
| `block-project-ssh-keys`     | `TRUE`: keeps project-wide SSH keys off the VM.                                                                             |
| `enable-guest-attributes`    | `TRUE`: lets the VM report progress (below).                                                                                |

A changed key takes effect at the next boot, or when the startup script runs again
(`sudo google_metadata_script_runner startup`). The helper reads the secret hash on every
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
| 3774 | 127.0.0.1  | The helper.                                                               |
| 2019 | 127.0.0.1  | Caddy's admin API.                                                        |
| 22   | all        | SSH, through OS Login (the `default` network's `default-allow-ssh` rule). |

Caddy sends `/__factory/*` to the helper and everything else, WebSocket upgrades included, to
T3's server. The firewall rule `factory-code-https` opens tcp:80 and tcp:443 from
anywhere to VMs with the network tag `factory-code`.

**HTTPS for a bare IP address.** Let's Encrypt issues IP address certificates only with its
`shortlived` profile: valid for about 6.7 days. Caddy (2.10 or later) asks for that profile and
renews on its own. Clients send no SNI to an IP address, so the Caddyfile sets `default_sni` to
the external IP; without it Caddy looks for a certificate for the internal address. Caddy keeps
the certificate in `/var/lib/caddy`, so a reboot reuses it. The IP address is read at every
boot, so a new ephemeral IP gets a new certificate. Let's Encrypt allows 5 certificates a week
for the same IP address, so recreating VMs on one static IP more often than that fails.

## The helper

The helper is the small program on each server that Factory talks to. It issues T3 pairing
tokens, signs the server in to GitHub, Claude Code and Codex, and clones GitHub repos as T3 Code
projects. It runs as the user `factory`, uses Node's built-ins only, and never starts a tool
through a shell.

Everything is JSON. Every route except health needs the header `Authorization: Bearer <secret>`;
`sha256(secret)` is compared with the metadata hash in constant time. A request body is at most
4 KB.

| Request                                            | Answer                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /__factory/health`                            | No secret needed. `200 {"ok": true, "server": <T3 answers on 3773>, "ref": <factory-ref>, "commit": <checked-out SHA>, "setup": <this boot's setup.sh has finished>}`                                                                                                                                                              |
| `POST /__factory/pair`                             | Optional body `{"label": "..."}`. `200 {"token", "expiresAt"}`: a one-time T3 pairing token for 10 minutes. The client trades it at T3's `POST /oauth/token` (T3's normal pairing). Its errors keep their old texts: `400 invalid JSON`, `400 label must be a string`, `413 body too large`, `500 internal_error`.                 |
| `GET /__factory/state`                             | `200 {"environmentId", "accounts": {"github", "claude", "codex"}, "projects": [Project], "projectsError"}`. See below.                                                                                                                                                                                                             |
| `POST /__factory/accounts/<kind>/login`            | `<kind>` is `github`, `claude` or `codex`. Starts a sign-in. `200 {"account": Account}`: `pending` with the link (and the code), or `signed_in` when the tool is signed in already. A sign-in that is waiting is never replaced: the answer is that one. `500 failed` when the tool printed no link within 20 s.                   |
| `POST /__factory/accounts/claude/code`             | Body `{"id": <signIn.id>, "code": <what the person pasted>}`. `200 {"account": Account}`: `signed_in`, or `signed_out` with the problem `bad_code`. `400 invalid_code` when the code is not one line of printable characters with a `#` inside (the sign-in keeps waiting). `409 no_sign_in` for a wrong id or no waiting sign-in. |
| `POST /__factory/accounts/<kind>/cancel`           | Stops a waiting sign-in and clears the last problem. `200 {"account": Account}`.                                                                                                                                                                                                                                                   |
| `POST /__factory/accounts/<kind>/logout`           | Stops a waiting sign-in and signs the tool out, for GitHub out of every account `gh` holds. `200 {"account": Account}`; when the tool still says signed in, or gives no answer, the status stays as it was, with the problem `logout_failed`.                                                                                      |
| `GET /__factory/github/repos`                      | `200 {"repos": [{"repo", "private", "description", "pushedAt"}], "more"}`: the person's repos, most recently pushed first, at most 300. `409 github_signed_out`. `500 failed` when GitHub did not answer.                                                                                                                          |
| `POST /__factory/projects`                         | Body `{"repo": "owner/name"}`. `200 {"project": Project}`: `ready` when T3 Code has it already, else `cloning` (the clone runs on). `400 invalid_repo`, `429 busy` (3 clones are running), `409 too_many` (100 projects), `500 failed` (the helper could not write its state file).                                                |
| `POST /__factory/projects/dismiss`                 | Body `{"repo": "owner/name"}`. Forgets a failed clone. `200 {}`; `400 invalid_repo`.                                                                                                                                                                                                                                               |
| Wrong or missing secret, on every route but health | `401 {"error": "unauthorized"}`                                                                                                                                                                                                                                                                                                    |
| No hash in metadata, on every route but health     | `503 {"error": "pairing_not_configured"}`                                                                                                                                                                                                                                                                                          |
| A body over 4 KB, or one that is not a JSON object | `400 {"error": "invalid_request"}` (the pairing route keeps its own two answers, above)                                                                                                                                                                                                                                            |
| Anything else                                      | `404 {"error": "not_found"}`                                                                                                                                                                                                                                                                                                       |

An error is always `{"error": "<code>"}`.

### Accounts

```text
Account = {
  "status":  "signed_out" | "pending" | "signed_in",
  "login":   <GitHub login, or Claude's email when the tool gives one> | null,
  "signIn":  { "id", "url", "code": <one-time code> | null, "needsCode", "expiresAt": <epoch ms> } | null,
  "problem": "expired" | "failed" | "bad_code" | "stopped" | "logout_failed" | null
}
```

`signIn` is set only while the status is `pending`. `problem` says how the last sign-in or
sign-out ended when it did not work; the next login or a cancel clears it. `stopped` means the
helper restarted while the sign-in was waiting.

| Kind     | The tool's sign-in                                                                                    | What the person gets                                               | Waits  |
| -------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------ |
| `github` | `gh auth login --hostname github.com --git-protocol https --web --insecure-storage --scopes workflow` | The link `https://github.com/login/device` and a code              | 15 min |
| `codex`  | `codex login --device-auth`                                                                           | The link `https://auth.openai.com/codex/device` and a code         | 15 min |
| `claude` | `claude auth login --claudeai`                                                                        | A link on `claude.ai`; the person pastes a code back (`needsCode`) | 10 min |

- The tokens stay with the tools, in files owned by the user `factory`. The helper never reads
  one, and Factory stores none. Every coding agent and terminal on the server can use them.
- GitHub's link is fixed in the helper, never read from `gh`. Codex's link must be exactly the
  one above. Claude's must start with `https://claude.ai/oauth/authorize?`.
- `gh` and `codex` ask their provider once for a code, and end when that one request fails. When
  a sign-in tool ends before it prints its link, the helper starts it once more a second later, if
  the 20 s that a link may take are not over by then. A tool that is still waiting when they are
  over is stopped, not started again. The person sees an error when no start printed a link in
  those 20 s.
- Whether a sign-in worked is what the tool's status command says, not what the sign-in printed:
  `gh api user` (or `gh auth token` when GitHub does not answer), `codex login status`,
  `claude auth status --json`. An answer is kept for 30 s. A command that gives no answer within
  10 s changes nothing: the last known status stays.
- When GitHub refuses the token that `gh` holds (HTTP 401), the sign-in was ended at GitHub. The
  account then counts as signed out, so the person can sign in again. `gh` keeps that token: its
  sign-out first ends the token at GitHub, and that fails here.
- After a GitHub sign-in the helper runs `gh auth setup-git`, so git uses gh's token, and sets
  git's global `user.name` and `user.email` (GitHub's private address,
  `<id>+<login>@users.noreply.github.com`). It notes what it set. The next GitHub sign-in replaces
  that, and a sign-out removes it. It never changes a name or an email that the person set.
- A sign-in that runs out of time is stopped, with the problem `expired`. GitHub's codes live one
  second less than the helper waits, so `gh` ends by itself just before that: `expired` too.

### Projects

```text
Project = {
  "path":    "/home/factory/projects/octocat/Hello-World",
  "name":    "Hello-World",
  "repo":    "octocat/Hello-World" | null,
  "status":  "ready" | "cloning" | "error",
  "error":   "not_found_or_private" | "disk_full" | "network" | "stopped" | "t3" | "failed" | null,
  "detail":  <git's last line (at most 300 characters, secrets masked), or the helper's own sentence> | null,
  "managed": <the path is under /home/factory/projects/>
}
```

- T3 Code's own project list is the source of truth. `projects` is that list, without archived
  and deleted projects and without anything under T3's home (`/home/factory/.t3`), each as
  `ready`; then the helper's clone jobs that T3 does not list yet, as `cloning` or `error`.
  A T3 project whose folder is gone is an `error` with the detail
  `The folder is missing on the server.` When the helper clones it again, it is `cloning`, and
  it keeps the error of a clone that failed.
- `repo` is what T3 says the folder's GitHub repo is, and `null` for a repo on another host. T3
  names no repo at all for a folder that is gone, for a minute or two after it is back, and for its
  own first seconds. `repo` is then the `<owner>/<repo>` of the folder's place under
  `/home/factory/projects`, and `null` for a folder anywhere else.
- T3 has 2 s to answer with its list. When it refused the helper's token, the helper issues a new
  one first, and the answer can take up to 4 s. When the read fails, the answer has the last good
  list and `projectsError`: `starting` when T3 did not answer or answered 503 (it does that for
  its first seconds), `unavailable` when it answered with something else than a list. The last
  good list is kept in memory, so it is empty after the helper restarts.
- A repo is cloned with `git clone --progress -- https://github.com/<owner>/<repo>.git` into
  `/home/factory/projects/.tmp/<random>`, then moved to `/home/factory/projects/<owner>/<repo>`
  in one step, then added to T3 with `t3 project add <path>`. The job is done when T3 lists the
  folder; the helper tries `project add` again up to 5 times, 3 s apart, then the error is `t3`.
- A folder that is there already is not cloned again: it goes straight to `project add`. A
  folder that differs only in letter case is reused.
- A clone may take 30 minutes. A longer one is stopped: the error is `failed` with the detail
  `The clone took longer than 30 minutes.`
- When the finished clone cannot be moved into place and no folder is there, the error is
  `failed` with the detail `The cloned folder could not be moved into place.`
- `not_found_or_private` also covers a private repo when GitHub is not signed in, and a repo that
  GitHub refuses (HTTP 403), as for an organization that wants single sign-on.
- The helper deletes only its own folders in `.tmp`, never a path made from a request.

### What the helper keeps, and what it logs

- `/home/factory/.factory/state.json` (mode 0600, in a folder with mode 0700): the clone jobs,
  the last GitHub login, the name and email it gave git, and which kinds have a sign-in waiting.
  Never a token, a code or a link. A job is written before its clone starts and removed when T3
  lists the project and its folder is there.
- When the helper starts, it deletes what a clone left in `.tmp`, turns every unfinished job into
  the error `stopped`, and gives every sign-in that was waiting the problem `stopped`. When the
  tool says that such a sign-in worked after all, it is signed in, and the helper sets git up.
  Stopping the helper stops its sign-in tools and clones.
- The token for T3's project list is kept in memory only. A new one is issued only after T3
  refuses the old one. Each token lasts 12 hours, can only read, and has the label
  `Factory helper`. T3 Code lists each one with its clients until it runs out, so that list can
  show more than one.
- The log (`journalctl -u factory-pair`) gets fixed lines only, such as `github sign-in started`,
  `github sign-in ended: signed_in` and `project octocat/Hello-World: ready`. A sign-in that failed
  says how its tool ended: its exit code, with the HTTP status when `gh` named one before its code
  (`github sign-in ended: failed (exit 1, HTTP 503)`), or `failed (no link in time)` when the
  helper stopped it. Never a code, a link, a token, a tool's output or a command line. A refused
  request is not logged.

## On the VM

| Path                       | What                                                                                     |
| -------------------------- | ---------------------------------------------------------------------------------------- |
| `/opt/factory`             | The checkout (root's). The build writes `code/node_modules` and `code/apps/server/dist`. |
| `/home/factory`            | The user's home; agents' working directory.                                              |
| `/home/factory/.t3`        | `T3CODE_HOME`: T3's database, settings and logs.                                         |
| `/home/factory/projects`   | The projects, as `<owner>/<repo>`. `.tmp` holds clones that are still running.           |
| `/home/factory/.factory`   | `state.json`, the helper's own notes (mode 0600).                                        |
| `/home/factory/.local/bin` | `claude` and `codex`.                                                                    |
| `/usr/bin/gh`              | GitHub's command-line tool.                                                              |
| `/var/lib/factory-code`    | `built-tree`, `source.json` (for health), `timings.log`.                                 |
| `/etc/factory-code/t3.env` | `T3CODE_ENVIRONMENT_LABEL`.                                                              |
| `/run/factory-code-ready`  | Empty file: this boot's `setup.sh` has finished.                                         |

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

## Tests

`pnpm test` runs them after the workspaces' own tests. Alone, from the repo root:

```bash
node --test "infra/code-server/**/*.test.mjs"
```

They need Node 24 and nothing else, and take one to three minutes.

- `helper/*.test.mjs` test the modules alone: the parsers for what `gh`, `codex`, `claude` and
  T3's tool print (with the exact texts seen on a real server), the input checks, the error codes
  for a failed clone, the folder paths, the state file, and how a tool is started and stopped.
- `test/*.test.mjs` start the real helper on a free local port, in a temporary home folder,
  against the stub tools in `test/stubs/`: sign-ins, clones, T3 stopped, a helper restart, bad
  input for every route, and that no secret reaches a log line or the state file.
- `test/upstream.test.mjs` reads T3 Code's source in `code/` as text. It fails when a command, a
  flag, the route or a field the helper uses is gone. Run it after `pnpm code pull`.

The tests point the helper at the stubs through the environment. A server sets none of these:
each default is the real value.

| Variable                                                                                    | Default                                                               |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `FACTORY_HELPER_PORT`                                                                       | `3774` (`0`: any free port)                                           |
| `FACTORY_HELPER_HOME`                                                                       | `/home/factory`: `projects`, `.factory` and `.local/bin` are in it    |
| `FACTORY_HELPER_GH`, `FACTORY_HELPER_GIT`                                                   | `/usr/bin/gh`, `/usr/bin/git`                                         |
| `FACTORY_HELPER_CODEX`, `FACTORY_HELPER_CLAUDE`                                             | `codex` and `claude` in `/home/factory/.local/bin`                    |
| `FACTORY_HELPER_T3_ENTRY`, `FACTORY_HELPER_T3_URL`                                          | `/opt/factory/code/apps/server/dist/bin.mjs`, `http://127.0.0.1:3773` |
| `FACTORY_HELPER_SOURCE_FILE`, `FACTORY_HELPER_READY_FILE`, `FACTORY_HELPER_SECRET_HASH_URL` | `source.json`, `/run/factory-code-ready`, the metadata key            |
| `FACTORY_HELPER_LIMITS`                                                                     | A JSON object that replaces some waiting times (`helper/config.mjs`)  |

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

Those two VMs had 4 vCPU. Factory now makes servers with 2 vCPU
([D103](../../docs/design/decisions.md#d103)). On that size, also on 2026-12-10 and before `gh`
was part of the setup, a new server was ready 233 s after the create command on a test VM, and
239 s when it was added through Factory on the dev site.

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

### Sign-ins and projects

On 2026-12-10, on a server made from `main` through Factory, with these files copied over its
checkout by hand (they were not pushed yet). No sign-in was finished and no account was used:
every sign-in was started, read and cancelled.

- **Setup.** With `gh` and its apt source removed first, `setup.sh` took 22 s; installing `gh`
  (2.106.1, from GitHub's apt repository) was 11 s of it. The fresh install of this server, before
  `gh`, had taken 152 s, so a fresh server should now need about 11 s more (not measured in one
  run). A second run took 5 s and changed nothing; it restarted only the helper.
- **The ready file.** Health said `"setup": false` until `/run/factory-code-ready` appeared, which
  was 14 ms before `setup.sh` ended, and `true` from then on.
- **State.** `GET /__factory/state` from outside took 0.7 s, the same as health, and 1.1 s the
  first time. It left out a project under T3's home and an archived one, and listed a project in
  another folder with `"managed": false`.
- **Refusals.** Every route but health answered 401 without the secret; unknown routes 404; a
  body over 4 KB 400 (`pair`: 413); 21 bad repo names 400 `invalid_repo`, with nothing made on
  the disk.
- **Sign-ins.** Each tool gave its link (and its code) within 1.5 s. A second login returned the
  same sign-in. Cancel stopped the tool: no process was left. The helper refused a Claude code
  without `#` with 400, and the sign-in kept waiting; a well shaped wrong code ended in
  `bad_code`. A helper restart turned two waiting sign-ins into `stopped`. The journal had only
  fixed lines.
- **Projects.** A small public repo went from `cloning` to `ready` in under 2 s and showed in T3
  Code's own list. A folder that was on the disk already was added without a clone. A repo that
  does not exist ended in `not_found_or_private`, and dismiss removed it. A helper restart during
  a clone of `git/git`, 43 MB in, left the job as `stopped`, an empty `.tmp` and no half folder.
- **T3 stopped.** State answered in under 1 s with the last good list and
  `"projectsError": "starting"`. After a start, T3 refused connections for 2.5 to 4 s, answered
  503 for 2 to 3 s more, and the list was back 5 to 8 s after the start; state said `starting`
  until then.

Later that day, on the same server, after a review of the helper. The GitHub tokens in these tests
were made up, so GitHub refused them:

- **A token that GitHub refuses.** The account showed as signed out, the repo list answered 409, and
  a new sign-in gave its code.
- **Two GitHub accounts in `gh`.** One sign-out, in 1.3 s, and `gh` held no token any more. These
  tokens looked like personal access tokens, which `gh` removes without ending them at GitHub.
- **A GitHub sign-in that nobody finished.** `gh` ended by itself, less than a second before the
  helper's 15 minutes were over, and the sign-in was `expired`.
- **git's name and email**, with git 2.43. A sign-out removed the name that the helper had set, and
  left an email that was changed by hand.
- **A project whose folder was gone.** T3 no longer said which repo it was; state still did. Adding
  it again cloned it. For a repo that does not exist, the row kept `not_found_or_private` until it
  was dismissed or the folder was back.
- **A T3 token that T3 refuses.** One read of state got a new one and the list, in 2.4 s.
- **The tests** of this folder passed there too, in 160 s on 2 vCPU.

On the dev site the same day, through Factory in a browser, after this folder was merged to `dev`:

- **A fresh server**, added with one click, was ready 225 s after the click, with `gh` 2.106.1, the
  sign-ins and the projects.
- **A server from before sign-ins and projects** was ready 52 s after a start, and showed them
  about a minute later.
- **A GitHub sign-in that failed once.** On the fresh server, the first GitHub sign-in ended half
  a second after it started, and the journal said only `failed`. By hand, the same command then
  gave its code every time, 37 times. Nothing else was in the journal or in apt's log at that
  moment. Through a fake HTTPS proxy on a test server, `gh` and `codex` printed an error and ended
  with exit 1 when the provider answered 503 or 429, cut the connection or refused it. That is why
  the helper now starts the tool a second time, and logs how it ended.

Then on the test server, with that change:

- **35 sign-ins in a row**, 30 for GitHub and 5 for Codex, each gave its code in 1.1 to 1.4 s, and
  Cancel ended each one.
- **The second start**, with a stand-in for `gh` that failed with GitHub's 503 text and then ran
  the real `gh`: one failure, and the code came in 2.3 s; two failures, and the answer was 500
  after 2.2 s. The journal had `github sign-in ended: failed (exit 1, HTTP 503)` for each.

## Known gaps

- No sign-in was finished in a test. What happens after a person signs in was tested against stub
  tools only: the status commands, `gh auth setup-git`, the repo list and the clone of a private
  repo. git's name and email were set with the real git, after a sign-in with the stub `gh`.
- Every run of `setup.sh` restarts the helper: at every boot, and when the startup script is run
  again by hand. That stops a sign-in that is waiting and a clone that is running; both show as
  `stopped`, and the person starts them again.
- `POST /__factory/accounts/claude/code` waits up to 30 s for Claude's tool, and up to 20 s more
  when its status command gives no answer either. Factory waits 60 s for each account route. A
  caller that gives up sooner sees the result in the next `GET /__factory/state`.
- `t3 serve` prints a one-time administrative pairing token (and a QR code) to the journal at
  every start. Only root and the `adm` and `systemd-journal` groups can read it; it does not
  reach the serial console.
- T3 runs agents without its per-agent systemd scopes (memory caps, OOM detection): they need a
  systemd user manager for `factory`, which a system unit does not have. T3 turns them off on
  its own.
- The VM serves no web UI. Building it too needs `code/assets/dev`, which `code/` does not copy.
- A certificate lasts under 7 days, so a VM that cannot reach Let's Encrypt for days loses HTTPS.
