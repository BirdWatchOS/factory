# Code servers and cloud accounts

A **code server** is a Google Compute Engine VM that runs T3 Code's server for one person.
People add them with one click in Factory's **Settings → Code → Servers**; the app at `/code`
can switch between them (Decided, D95, D98). Each person signs their own server in to GitHub and
to Claude Code or Codex, adds GitHub repos to it as projects, and starts each session in a
project (Decided, D107–D110). A **cloud account** is the Google Cloud project and
key the VMs are created with. Owners add them ahead of time in
**Settings → Code → Cloud accounts**, a page only owners see (Proposed, P127).
The copy of T3 Code itself is in [README.md](./README.md).

The [glossary](../design/02-glossary.md#code-and-services) defines **project**, **session**,
**sign-in** and **the helper**.

## What a person does

**Decided (D98, D107–D110)** is what a person gets. **Proposed (P128–P137)** is how each step is
built; the sections below name the row for each part.

Four steps, all on the Servers page:

1. **Add server.** One click. The server is ready in about 4 minutes
   ([Adding a server](#adding-a-server)).
2. **Sign in.** On the server's card, the person signs in to GitHub, and to Claude Code or Codex.
   One coding agent is enough. Each sign-in is a link and a code, and the person finishes it on
   the provider's own site ([Sign-ins](#sign-ins)).
3. **Add project.** The person picks a GitHub repo. The server clones it and adds it to T3 Code
   ([Projects](#projects)).
4. **New session.** On a project, **New session** opens T3 Code with an empty new session in
   that repo ([Opening a server in Code](#opening-a-server-in-code)).

Day to day, **Code** in Factory's sidebar opens T3 Code, which starts in the project used last.
In T3 Code, the Factory icon at the foot of its sidebar leads back to Factory
([Moving between Factory and T3 Code](#moving-between-factory-and-t3-code)).

T3 Code calls a session a thread, and its own screens say thread.

## How it works

**Decided (D99).** T3 Code's backend runs on each server. The front end is part of Factory: its
code is copied into this repo, Factory serves it at `/code` and decides who its users are, and it
writes to the backend on the person's server.

**Proposed (P126).** Convex is the control plane: it creates, starts, stops and deletes VMs
through the Compute Engine API, and keeps one row per server. Browsers talk to a server
straight at its HTTPS address; Factory never sees that traffic.

**Proposed (P128).** Sign-ins and projects take another road. The Servers page asks Convex,
Convex asks [the helper](#the-helper) on the server, and the helper runs the tools there.
Factory keeps no copy of the answers (Proposed, P130).

| Piece                          | Where                                                                                                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tables                         | `cloudAccounts` and `codeServers` in [schema.ts](../../packages/backend/convex/schema.ts)                                                                                                       |
| Reads and writes               | [codeServers.ts](../../packages/backend/convex/codeServers.ts)                                                                                                                                  |
| Google Cloud                   | [codeServersNode.ts](../../packages/backend/convex/codeServersNode.ts) (Node actions)                                                                                                           |
| Pairing, sign-ins and projects | [codeServerRemote.ts](../../packages/backend/convex/codeServerRemote.ts) (Node actions), with its checks in [lib/codeServerRemote.ts](../../packages/backend/convex/lib/codeServerRemote.ts)    |
| The VM's own setup             | [infra/code-server](../../infra/code-server/README.md): startup script, setup, the helper, Caddy                                                                                                |
| Settings pages                 | `apps/factory/src/features/settings/` (`servers-*`, `server-*`, `sign-in-*`, `add-project-dialog.tsx`, `cloud-accounts-*`, `add-cloud-account-dialog.tsx`, with the rules in `code-servers.ts`) |
| T3 Code's side                 | 18 overlay files and the patches `0003` to `0010` ([the copy](./README.md#our-changes))                                                                                                         |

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
| Ready                       | T3 Code's server answers and this boot's setup has finished ([the rule](#when-a-server-is-ready)). About 4 minutes after the click on a new server.                                                   |
| Stopping, Stopped, Starting | Start and stop the VM. A start rebuilds nothing when `code/` did not change: a 4 vCPU test machine was ready about 35 s after boot.                                                                   |
| Deleting                    | Signs the server out of GitHub when it can be reached (Proposed, P135), then deletes the VM, its disk and its IP. Work on the machine that was not pushed is lost.                                    |
| Error                       | The message says why. Refresh re-reads the VM's real state. After a failed setup, stop the server, then start it: the setup runs only when the machine boots.                                         |

Deleting one of your own servers also makes T3 Code forget it in this browser
([Deleted servers](#deleted-servers)).

The Servers page says a new server is ready in about 4 minutes. It was measured on 2026-12-10
on the 2 vCPU size (D103): Ready 233 s after the create command on a test VM, and 239 s when
added through Factory on the dev site.

Both runs were made before the setup installed `gh`, GitHub's command-line tool. Installing it
took 11 s on a server that was set up already, so a new server should now take about 11 s
longer. A fresh server has not been timed with the new setup. The step-by-step timings of an
earlier test, on a 4 vCPU machine, are in
[infra/code-server](../../infra/code-server/README.md#how-it-was-tested).

The VM checks out the branch the deployment names: `CODE_SERVER_REF` is `dev` on the dev
deployment and `main` on production. Every boot fetches it again and rebuilds T3's server only
when `code/` changed, so restarting a server picks up a new T3 version and a new helper. Who
restarts servers after such a change, and how a person learns it is needed, is Open (O54). In T3
Code, the update button of a server that Factory made links to Factory's Servers page and says to
stop and start the server there (Proposed, P139).

The VM also has `gh`, Claude Code and Codex installed. Each person signs their server in to them
from its card ([Sign-ins](#sign-ins)).

### When a server is Ready

**Proposed (P136).** A server is Ready only when both are true:

- T3 Code's server answers on the VM.
- This boot's setup has finished.

The helper's health answer, `GET https://<ip>/__factory/health`, reports them as `server` and
`setup`. Convex reads it every 15 s while a server is setting up or starting, and when someone
presses Refresh.

The setup removes the file `/run/factory-code-ready` when it starts and creates it as its last
step. `/run` is emptied at every boot. So `setup` is true only after this boot's setup finished.

Before this rule, Ready meant only that T3 Code's server answered. A restarted server could then
show Ready while its setup was still replacing the helper. A helper from before the rule reports
no `setup`; Factory then goes by `server` alone.

While a server is setting up or starting, the card shows the progress line that the VM reports, or
the error of a failed setup. That report survives a restart
([infra/code-server](../../infra/code-server/README.md#progress-guest-attributes)). So for the first
90 seconds after a start Convex does not read it, because it can still be the last boot's. The card
then says "Booting".

## The helper

**Proposed (P128).** The helper is the small program on each server that Factory talks to. It
hands out T3 pairing tokens, runs the sign-ins, clones repos, and reports the server's health.

It is [pair-helper.mjs](../../infra/code-server/pair-helper.mjs) with the modules in
`infra/code-server/helper/`. It runs as the Linux user `factory`, listens on `127.0.0.1:3774`,
and Caddy serves it at `https://<ip>/__factory/*`. It uses Node's built-ins only, and starts
each tool with a list of arguments, never through a shell.

Every route except health needs the server's pairing secret (Proposed, P122). The VM holds only
the secret's SHA-256. Requests and answers are JSON, and an error is always
`{"error": "<code>"}`.

| Route                                    | What it does                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /__factory/health`                  | No secret needed. Says whether T3 Code's server answers, whether this boot's setup has finished, and which commit the server runs.                            |
| `POST /__factory/pair`                   | Returns a one-time T3 pairing token that lasts 10 minutes.                                                                                                    |
| `GET /__factory/state`                   | The server's three sign-ins, its projects, and T3 Code's id for the server.                                                                                   |
| `POST /__factory/accounts/<kind>/login`  | Starts a sign-in; `<kind>` is `github`, `claude` or `codex`. Answers with the link and the code. A sign-in that is waiting is returned again, never replaced. |
| `POST /__factory/accounts/claude/code`   | Takes the code a person pasted, to finish the Claude Code sign-in.                                                                                            |
| `POST /__factory/accounts/<kind>/cancel` | Stops a sign-in that is waiting.                                                                                                                              |
| `POST /__factory/accounts/<kind>/logout` | Signs the tool out.                                                                                                                                           |
| `GET /__factory/github/repos`            | The repos the signed-in GitHub account can reach, most recently pushed first, at most 300.                                                                    |
| `POST /__factory/projects`               | Clones `owner/name` and adds it to T3 Code. At most 3 clones run at once, and a server has at most 100 projects.                                              |
| `POST /__factory/projects/dismiss`       | Forgets a clone that failed.                                                                                                                                  |

Every answer and status code is in
[infra/code-server](../../infra/code-server/README.md#the-helper).

Only Convex holds the secret. It calls the helper through these actions in
`codeServerRemote.ts`. That file never loads Google's library, because a person waits for each of
these answers. On 2026-12-10, pairing from `codeServersNode.ts`, which loads that library,
sometimes waited about 9 seconds inside Convex before it called the server.

| Action                                                   | What it asks the helper                                                                                                     |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `pair`                                                   | A one-time T3 pairing token.                                                                                                |
| `state`                                                  | The state. It also says how the server answered: `ok`, `old` (a helper from before sign-ins and projects) or `unreachable`. |
| `startSignIn`, `finishSignIn`, `cancelSignIn`, `signOut` | The four account routes. `finishSignIn` is for Claude Code only.                                                            |
| `repos`                                                  | The repo list.                                                                                                              |
| `addProject`, `dismissProject`                           | The two project routes.                                                                                                     |

Each action is for the server's own owner only. A board owner who does not own the server is
refused: "Only the server's owner can connect to it."

Convex does not trust what the helper answers, because the helper runs as the same Linux user as
the coding agents. It checks the shape of every answer. It passes on a sign-in link only when
the link is the provider's own: `https://github.com/login/device`,
`https://auth.openai.com/codex/device`, or the page `/oauth/authorize` on `claude.ai` or
`claude.com`.

For these actions Convex waits at most 10 seconds for the helper, 15 seconds for `pair`, or 60
seconds for the four account routes: the helper answers those only after the tool on the server has done its part. The
longest is about 53 seconds, when Claude's tool hangs on a pasted code. Convex follows no redirect
and logs nothing the helper sent.

## Sign-ins

**Decided (D108, D109).** Each person signs their own server in to their own accounts: GitHub,
and Claude Code or Codex. No account is shared by the team.

**Proposed (P128).** The helper runs each tool's own sign-in on the server, and Factory shows the
link and the code:

1. The person presses **Sign in** on the card. Convex asks the helper to start the sign-in.
2. A dialog says what the sign-in allows. Then it shows the code, and a button that opens the
   provider's own page in a new tab.
3. The person finishes there. For Claude Code, they then paste a code back into the dialog.
4. The card reads the server again every 3 seconds. It says **Signed in** once the tool's own
   status command says so.

| Sign-in     | Tool on the server             | What the person does                                                                                                                                                                                                                                                                      | Waits for the person |
| ----------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| GitHub      | `gh auth login`                | Copies the code, opens `https://github.com/login/device` and pastes it. GitHub asks to authorize "GitHub CLI": that is `gh` on the server.                                                                                                                                                | 15 minutes           |
| Codex       | `codex login --device-auth`    | Opens `https://auth.openai.com/codex/device`, signs in with ChatGPT and enters the code. ChatGPT takes it only when [device code sign-in is turned on](https://learn.chatgpt.com/docs/auth) (read 2026-12-10): in the person's security settings, or by an admin for a company workspace. | 15 minutes           |
| Claude Code | `claude auth login --claudeai` | Opens the Claude sign-in page, signs in, and pastes the code that page shows into the dialog.                                                                                                                                                                                             | 10 minutes           |

The card shows each account as **Signed in**, **Not signed in** or **Waiting for you to
finish**. Signed in comes with the account's name when the tool gives one: the GitHub login, or
the email of the Claude account.

A GitHub sign-in can also end at GitHub, for example when the person revokes "GitHub CLI" there.
The card then says **Not signed in**, and **Sign in** starts a new one.

A sign-in that is waiting keeps its link and its code. Closing the dialog leaves it waiting, and
the card then offers **Continue**. **Cancel** stops it on the server.

A sign-in that runs out of time says "This code expired." A sign-in that was cut off, for
example by a restart of the helper, says "The sign-in did not finish." Each has a button that
starts a new one.

**Sign out** on the card is one press, with no question. The helper runs the tool's own sign-out
(`gh auth logout`, `claude auth logout` or `codex logout`).

**Proposed (P129).** The GitHub sign-in asks for one permission more than `gh` asks for by
itself: `workflow`. GitHub needs it for a push that adds or changes a GitHub Actions workflow
file. `gh` itself asks for `repo`, `read:org` and `gist`.

After a GitHub sign-in the helper sets git up on the server. Git then uses the GitHub sign-in
for `github.com`, so clones of private repos and pushes work. Commits get the person's GitHub
name and GitHub's private email address, unless the person set a name or an email. Signing out
of GitHub removes the name and the email that the helper set.

The Claude Code code is the one thing a person types into Factory for a sign-in. It goes through
Convex to the helper, which hands it to Claude's tool. Factory does not store it.

## Projects

**Decided (D107, D110).** A server can have many projects. A project is one GitHub repo, cloned
on the server ahead of time, and it can be any repo the person's GitHub account can reach. A
session is started in a project.

Today **New session** in Factory always does that. T3 Code's own screens still offer a session
with no project: for example "No project" in its list for a new thread, or "Start without a
project", a quieter button on its "No projects yet" screen (Proposed, P142). Such a session runs in T3 Code's own data
folder, under `/home/factory/.t3/scratch`, outside every repo, and the card does not show it.
Whether to hide that choice is Open (O57).

**Proposed (P128, P133, P134).** How it is built:

- **Add project** on the card opens a dialog. With a GitHub sign-in it lists the person's repos,
  most recently pushed first and at most 300, with a search box. Any other repo can be added by
  typing `owner/name` or pasting its `github.com` address.
- Without a GitHub sign-in the dialog offers the sign-in. A public repo can still be added by
  name.
- The helper clones the repo over HTTPS into a temporary folder. It moves the finished clone to
  `/home/factory/projects/<owner>/<repo>` in one step, so a half clone is never a project.
- The helper then adds the folder to T3 Code with T3's own command, `t3 project add`.
- The card says **Cloning…** and reads the server again every 3 seconds. A clone may take up to
  30 minutes.
- A folder that is on the server already is not cloned again. It is added to T3 Code as it is.

T3 Code's own project list is the source of truth. The card shows T3 Code's projects, and the
clones that are still running or failed. It leaves out archived projects and anything in T3
Code's own data folder. A project that T3 Code has in another folder shows too; Factory did not
make it.

A clone that failed stays on the card with the reason, **Try again** and **Dismiss**:

| The card says                                                                                                                  | When                                                      |
| ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| "This repo is private, or it does not exist. Sign in to GitHub first."                                                         | GitHub refused, and the server is not signed in to GitHub |
| "The server could not open `<repo>` on GitHub. Try again. If it fails again, check the name, or ask for access for `<login>`." | GitHub refused, and the server is signed in               |
| "The server's disk is full. Free up space on it in T3 Code and try again, or add another server."                              | The disk filled up during the clone                       |
| "The server could not reach GitHub. Try again."                                                                                | A network failure                                         |
| "The server restarted while cloning. Try again."                                                                               | The helper restarted during the clone                     |
| "T3 Code did not take the project. Try again."                                                                                 | T3 Code still did not list the folder after several tries |
| "Cloning failed: `<git's last line, or the helper's own sentence>`"                                                            | Anything else, such as a clone that took over 30 minutes  |

A project that T3 Code still lists, but whose folder is gone, says "The folder is missing on the
server." When the folder was under `/home/factory/projects`, **Try again** clones the repo again.
There is no **Dismiss**: T3 Code lists the project until someone removes it there.

**Proposed (P133).** Factory does not remove projects. T3 Code's own project settings do that,
with **Remove project**. T3 Code says there that it deletes the project entry and its threads,
and that files on disk are not touched. So the repo's folder stays on the server.

## Opening a server in Code

**Proposed (P122, P131, P137, P143).** Two buttons on the card of a Ready server open T3 Code.
**Open Code** opens T3 Code in the most recent project on that server. **New session** on a
project opens T3 Code with a new session in that project. Both take the same steps:

1. The browser asks Convex for a pairing link. Only the server's own owner may.
2. Convex calls `POST https://<ip>/__factory/pair` with the server's pairing secret. When
   Factory created the VM it made that secret, kept it encrypted, and gave the VM only its
   SHA-256.
3. The helper runs T3's own `t3 auth pairing create` and returns a one-time token that lasts
   10 minutes.
4. The Servers page leaves a note for T3 Code in the browser tab's session storage. The note
   names the server and, for New session, the project's folder.
5. The browser goes to `/code/pair?host=https://<ip>&label=<name>#token=<token>`. The token sits
   after `#`, so it never reaches Factory's or Vercel's logs.
6. T3 Code's pairing page adds the server to the browser's list and signs in. With a fresh note
   from Factory it does not ask "Add this backend?" first.
7. T3 Code loads again at its home page and opens what the note asks for.

Every click asks for a new pairing token, so New session always pairs first and then opens the
project (Proposed, P131).

### The note

Factory and `/code` share one origin, so a note written on the Servers page can be read at
`/code` in the same tab. It is JSON under the key `factory:code:open`:

| Field           | What it holds                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `v`             | `1`                                                                                                                    |
| `host`          | The server's address, as the pairing call returned it                                                                  |
| `environmentId` | T3 Code's id for the server, or `null` when the card could not read it                                                 |
| `folder`        | The project's folder on the server, or `null` for Open Code                                                            |
| `server`        | The server's name                                                                                                      |
| `title`         | The project's name for people: `owner/repo`, its name in T3 Code when no GitHub repo is known, or `null` for Open Code |
| `at`            | When the note was written, in milliseconds. T3 Code sets it again when it presses **Add backend**                      |

The project's folder and repo are only in the note, never in the address. The address still
names the server, as it did before.

T3 Code reads the note strictly. A note with a wrong shape, or one that is too old, counts as no
note:

| What T3 Code does                                    | When                                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Presses **Add backend** by itself, once              | The note is under 5 minutes old and names the same address as the pairing link                                          |
| Shows its own pairing page, "Pairing backend"        | While the pairing runs                                                                                                  |
| Opens the note's project                             | New session: the note is under 5 minutes old, and that server lists an active project in that folder                    |
| Opens the server's most recent project               | Open Code: the note is under 5 minutes old, and that server lists a project                                             |
| Says "Opening `<project>`…" or "Opening `<server>`…" | After the pairing, while it waits for the server's current project list and for a coding agent to use                   |
| Says "Could not open `<project>` on `<server>`."     | New session: the project is not there, the server cannot be reached, or its project list did not come within 20 seconds |
| Says "Could not reach `<server>`."                   | Open Code: the server cannot be reached, or its project list did not come within 20 seconds (Proposed, P143)            |
| Says "`<server>` has no projects yet."               | Open Code: the server answered, and it has no projects (Proposed, P143)                                                 |
| Says "Could not connect this browser to `<server>`." | The pairing failed                                                                                                      |

When T3's own page says that the pairing failed, the browser may still have the server from before.
Factory's code checks that first. For up to a second the page then says "Opening …" with the name of
the project, or of the server for Open Code.

T3 Code never opens another project or another server than the note names. Every problem screen
links back to the Servers page. "Could not open …", "Could not reach …" and "… has no projects
yet." also offer **Open T3 Code anyway**, which drops the note and lets T3 Code choose by itself.

Leaving the home page while it says "Opening …", for example for a session in T3's sidebar, ends
the request too: the note is dropped, and a later visit to the home page is T3's own. A reload
while it waits asks again.

**Proposed (P143).** A note without a folder (Open Code) names only the server. T3 Code then opens
the most recent project on that server, the one it would pick if that server were the only one,
and keeps the session on that server. Before, it opened the project used last on any saved
server, so with two servers Open Code could open the other one. The cost: every Open Code click
says "Opening `<server>`…" until that server is ready, usually for a second or two.

When T3 Code arrives with a note, it also asks the server to look at its coding agents again.
Open Code and New session wait for the answer when no coding agent can be used yet, so a session
that opens right after a sign-in sees that agent. The wait is at most 20 seconds in all. After
that, a project that T3 Code has found opens without one.

Without a note, the home page opens the most recent project and the pairing page asks "Add this
backend?" first, as upstream's do. Three things there always differ: the screens for a browser
with no server and with no projects ([First screens](#first-screens)), and the button to
Factory's Servers page next to **Cancel** on the pairing page ([Back to Factory](#back-to-factory)).
Other screens differ where Factory does the job: see
[Moving between Factory and T3 Code](#moving-between-factory-and-t3-code).

### New session without a coding agent

**Proposed (P132).** A session needs a coding agent. When neither Claude Code nor Codex is
signed in on the server, New session first shows a dialog: "Sign in to Claude Code or Codex
first. One is enough." It offers both sign-ins, and a link, **Open the project anyway**. When
the sign-in the person picked is done, the session opens by itself. **Cancel** opens nothing.

### Opening T3 Code without pairing again

After the first pairing, the app at `/code` lists the server in its own server switcher and
talks to it directly. **Code** in Factory's sidebar is a plain link to `/code`: it asks for no new
pairing. The Servers page has no such link: its **Open Code** buttons are on the servers' cards,
and they always pair. In a browser that has no server saved yet, T3 Code says so and links to the
Servers page.

When a server cannot be reached, T3 Code shows its own banner above the message box. For a
stopped server it usually says "`<server>` is reconnecting", with **Retry now**. It says
"`<server>` is offline" only when the connection is blocked, the browser is offline, or the server
was switched off in this browser. None of T3's buttons can start a stopped server.

**Proposed (P141).** The banner also has **Open Servers in Factory**, in every state, because the
server is started there. T3's **Reconnect**, **Retry now** and **Disconnect server** stay.
**Disconnect server** is the only way inside T3 Code to quiet a server that Factory stopped. Open
Code on Factory's Servers page switches that server on again, as long as it is running. This
answers the Open question O56 as a proposal; the user has not decided it.

In the command palette, Add project's entry for "no server connected" opens Factory's Servers
page too (P141). That also helps when this browser has switched a saved server off: **Open Code**
there switches it on again.

## Moving between Factory and T3 Code

**Decided (D111, D112).** T3 Code at `/code` has a way back to Factory, and its settings that
Factory already covers can be hidden. How it is built is Proposed (P138–P147), including which
screens and settings link to Factory's Servers page; the files are listed in
[the copy](./README.md#our-changes). Every link to Factory is a plain link, so the browser loads
Factory's page.

### Back to Factory

**Proposed (P138).**

- A Factory icon comes first in the row of icons at the foot of T3 Code's sidebar, on every page
  that has the sidebar. Its tooltip says **Back to Factory**. It opens Factory's `/board`, which
  goes on to the person's last channel. T3 Code's setting that hides some of those icons does not
  hide it.
- T3's crash page, "Something went wrong.", has **Back to Factory** after **Copy error**.
- The command palette has **Back to Factory** and **Open Servers in Factory**, after **Open
  settings**. It is for keyboard users: the sidebar icon is the way back on screen.
- Settings has **Open Servers in Factory** in its header, next to Close. On a phone only the
  Factory icon shows ([Settings that Factory covers](#settings-that-factory-covers)).
- "Thread unavailable", for a session on a server that cannot be reached, has **Open Servers in
  Factory** next to T3's **Open Environments**.
- T3's own question "Add this backend?", which shows when Factory's note is missing, has a button
  to Factory's Servers page next to **Cancel**.

### Sign-in advice

**Proposed (P140).** Where T3 Code tells a person to run a login command for Claude Code, Codex or
GitHub, or to use T3's own sign-in, it sends them to Factory's Servers page instead:

| Where                               | What it says or offers                                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| The banner above a session          | "Sign in to `<agent>` on Factory's Servers page, then press Refresh."                                                                      |
| The Providers page                  | "Sign in to `<agent>` on Factory's Servers page." It also has an **Account** row with **Open Servers in Factory**                          |
| The empty message box               | "Sign in to Claude Code or Codex on Factory's Servers page", and **Open Servers in Factory** in place of T3's "Open provider settings"     |
| The send button's tooltip           | The same sentence, in place of "Environment disconnected". When a project must be picked first: "Choose a project above to start a thread" |
| An agent's icon in the model picker | "Sign in to `<agent>` on Factory's Servers page."                                                                                          |
| The Welcome page                    | **Open Servers in Factory**, in place of T3's **Sign in**, which runs the login command in a terminal on the server                        |
| Settings → Source control, GitHub   | "GitHub is not signed in on this server. Sign in on Factory's Servers page." Opened, it says which account GitHub uses, with the same link |
| Add project in the command palette  | For GitHub, when the server's check found `gh` signed out: "Sign in to GitHub on Factory's Servers page, then come back."                  |

The banner and the empty message box gave this advice before (P137); the other places are new.

Every other agent and host keeps T3's advice. So does a Claude Code or Codex that keeps its
sign-in in a folder of its own: Factory signs in only the usual folder. T3's texts name such a
folder (`CLAUDE_CONFIG_DIR` or `CODEX_HOME`), and the Providers page leaves out the **Account**
row when the agent's settings give it one: the `CLAUDE_CONFIG_DIR` or `CODEX_HOME` path, Codex's
shadow home, or one of those two variables.

In Add project, GitHub keeps T3's text and its button to Source control settings whenever a sign-in
on Factory would not help: while the server's check of its hosts has not answered, when `gh` is
missing, when `gh` is signed in but github.com is turned off in Source control, and when a token
or sign-in saved there is refused or cannot be read.

For GitHub, T3's form for a new personal token shows only when a token is saved already, for any
host, so that it can be replaced or removed. A token saved for github.com takes the place of the
account signed in on Factory's Servers page, and the panel says so. A token for another host,
such as a GitHub Enterprise one, does not. T3's account choices and the switch that turns
github.com off stay. With no token saved, the form is hidden for GitHub Enterprise too, which
Factory does not sign in.

Texts that T3 Code's server writes still give T3's advice, to run `claude auth login` or
`gh auth login`: the error when Claude's sign-in ends during a session, and GitHub's errors, for
example on a pull request. Changing them is Open (O61).

### Settings that Factory covers

**Proposed (P139).**

| Setting                                         | At `/code`                                                                                                                                                                             |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SnapShots page                                  | Hidden from the settings menu, the settings search and the command palette. Its address opens General. It needs T3's desktop app                                                       |
| Labs → Guest links, About → Mobile app          | Hidden, with their search entries, unless T3 Connect is set up. It never is at `/code`                                                                                                 |
| Projects → import projects and their threads    | Replaced by **Add projects**, which links to Factory's Servers page                                                                                                                    |
| Environments → **Add environment**              | Replaced by **Open Servers in Factory**. T3's pairing dialog still opens from Add route, a linked thread and the map. An empty list says "Servers you open from Factory show up here." |
| The update button of a server that Factory made | Links to Factory's Servers page. Its tooltip says to stop and start the server there, and that sessions running on it stop (O54). Every other server keeps T3's button                 |
| Providers, Source control                       | See [Sign-in advice](#sign-in-advice)                                                                                                                                                  |

T3 Code knows a server that Factory made by its address. Each time Factory's Servers page lists
your servers, it leaves their addresses in the browser's localStorage, under
`factory:code:servers`. A server at another address, such as a laptop that runs T3 from a git
checkout, keeps T3's **Copy relaunch command**, and so does every server in a browser that never
opened Factory's Servers page.

Kept as T3 has them: Environments' list of saved servers, with each server's on/off switch and
**Remove from this device…**, which Factory does not have; **Disconnect server**; Sharing &
access, whose **Create link** lets another device pair outside Factory (Open, O58); and every
other page.

What the changes cost, for the user to weigh:

- `/code` has no button left to import past Claude Code or Codex sessions that someone ran in a
  terminal on the server. Setting `FACTORY_ADDS_PROJECTS` to false brings T3's row back.
- A T3 server that Factory did not make, such as a laptop running `t3 serve`, can no longer be
  paired from **Add environment**.
- The App Store and Google Play links for T3's phone app are gone. The phone app needs T3
  Connect.
- If anyone had switched Guest links on, no switch is left to turn them off. They are off by
  default.

### First screens

**Proposed (P142).**

- **No saved server.** "No server connected in this browser". It says that the coding agents run
  on a server that Factory makes, that **Open Code** or **New session** on Factory's Servers page
  connects this browser to it, and that **Add server** there makes one in about 4 minutes. Its
  button is **Open Servers in Factory**.
- **No project on any saved server.** "No projects yet". It says to add a GitHub repo on a
  server's card in Factory, and to press **New session** there once the clone is done. Its main
  button is **Open Servers in Factory**. T3's **Add project** and **Start without a project**
  stay as quieter buttons; whether to drop the second is Open (O57). Once a session with no
  project exists, the home page opens that instead, and this screen no longer shows.

### Smaller fixes

- **Copied links keep `/code`** (Proposed, P144). Copied session links, prompt links and pairing
  links start at `https://factory.birdwatch.com/code/`. Before, they started at the site's root
  and opened Factory's not-found page. A copied session link opens T3's "Open this thread" page,
  which still offers T3's desktop app.
- **Add to Home Screen** opens `/code/` with T3 Code's icons (Proposed, P144).
- **No prompt to star T3's repo** (Proposed, P147). It asked people to star T3's repo with the
  GitHub account signed in through Factory. It is part of T3 Code's look, which D97 keeps, so it
  needs the user's yes.
- **VS Code over SSH** (Proposed, P147). The Open button no longer offers the server's local
  network name (`<name>.local`), which nobody outside Google Cloud can reach. Without Tailscale on
  the server, T3 Code says that there is no SSH route to it.
- **Dev servers** (Proposed, P147). A dev server that an agent starts shows in T3 Code's browser
  panel, through the server's own browser. Cmd-click or a middle click in the session's Servers
  list, and the panel's **Open in browser**, used to open `localhost` on the person's own
  computer. They now say "Cannot open in your browser" and why. Opening a dev server in the
  person's own browser needs new work on the servers; it is Open (O59).
- **Light or dark mode.** T3 Code keeps its own setting. Whether it should follow Factory's is
  Open (O60).

## The browser: one person, and deleted servers

Factory and `/code` share one origin, and T3 Code keeps its data in the browser: the servers it
saved, with the credentials that connect to them, drafts and settings. Only a server's owner may
connect to it.

### One person per browser

**Proposed (P145).**

1. Every page of `/code` sets the cookie `factory_code_person` to the signed-in person's id: the
   session token's subject, Better Auth's id for the person. The cookie is for `/code` only, and
   T3 Code can read it.
2. Before T3 Code starts, it compares that id with the person this browser remembers, under
   `factory:code:person` in localStorage.
3. The same person keeps everything. A browser that remembers nobody yet starts to remember the
   person. If it holds T3 Code data already, as a browser that used `/code` before this shipped
   does, it first deletes that data as in step 4, because the data could be anyone's. Such a
   browser then pairs once more: **Open Code** does that by itself, and **Code** in the sidebar
   shows the screen for a browser with no server. A browser with no T3 Code data deletes nothing.
4. For another person, T3 Code deletes all its data in the browser: every localStorage key that
   starts with `t3code:`, `t3code.`, `t3.` or `t3:`, which hold drafts, settings, saved pull
   requests and folder paths on the server, and its browser databases (IndexedDB), which hold the
   saved servers with their credentials, project icons, browser history and the key for T3's own
   cloud. A few of T3's keys for the layout start otherwise and stay. Then the page loads once
   more.

Before it deletes, the page waits until every other `/code` page in the browser has unloaded, for
at most 10 seconds. An older tab could otherwise save the first person's data again while it
waits to load. Each `/code` page shares a Web Lock (the browser's own locks for pages of one
site) while it runs, and the page that deletes takes it alone. Pages that open meanwhile wait
until the delete is done.

Open `/code` tabs load again when another person opens `/code`, and when someone signs out of
Factory: with any **Sign out**, **Sign out and continue** on an invitation, **Sign in again** on
the page for a board that refused access, or a password reset. Each writes `factory:code:signed-out` in localStorage. The tabs then land on the
sign-in page. A session that simply expires does not tell them.

Limits: when the browser cannot save the person's id, nothing is deleted. Factory's own unsent
drafts (the `factory.draft.` keys) stay after a sign-out.

### Deleted servers

**Proposed (P146).** Deleting a server in Factory does not reach T3 Code by itself. The browser
would keep the server, its sessions and a banner that says it cannot be reached, and a new server
often gets the same name. So when a delete of one of your own servers succeeds, the Servers page
leaves a note in localStorage, under `factory:code:forget`: the server's address, and T3 Code's
id for it when the card knew it. At most 20 notes are kept.

The next page of `/code` in that browser waits for its list of saved servers, removes each server
a note names, and drops the notes. A note with an id removes only the saved server with that id at
that address, so a new server that later gets the same address stays. A note without an id
removes every saved server at that address.

Other browsers keep the server until someone removes it in T3 Code's Settings → Environments,
with **Remove from this device…**. Open `/code` tabs see the removal on their next page load.

## Where things live on a server

Everything a person adds is in the home folder of the Linux user `factory`.

| Path                                    | What is there                                                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `/home/factory/projects/<owner>/<repo>` | A project's folder (Proposed, P134). `projects/.tmp` holds clones that are still running.                                        |
| `/home/factory/.t3`                     | T3 Code's own data: its database with the projects and sessions, its settings and its logs.                                      |
| `/home/factory/.factory/state.json`     | The helper's notes: its clone jobs, the last GitHub login name, the name and email it gave git, and which sign-ins were waiting. |
| The tools' own folders                  | Each tool keeps its sign-in in its own files, owned by `factory`. The helper never reads them.                                   |
| `/usr/bin/gh`                           | GitHub's command-line tool.                                                                                                      |
| `/home/factory/.local/bin`              | `claude` and `codex`.                                                                                                            |
| `/opt/factory`                          | The checkout of this repo that the server runs.                                                                                  |

The helper's notes never hold a token, a code or a link, and its log gets fixed lines only.
The full list of paths is in [infra/code-server](../../infra/code-server/README.md#on-the-vm).

## What Factory stores

**Proposed (P130).** Factory stores nothing about a server's sign-ins or projects. The Servers
page reads them from the server each time it shows a card, and the database got no new field.

| Thing                                                           | Where it is kept                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------ |
| A server's name, owner, cloud account, size, address and status | Factory's database, one row a server                         |
| The server's pairing secret                                     | Factory's database, encrypted (D106). The VM has its SHA-256 |
| A cloud account's Google key                                    | Factory's database, encrypted (D106)                         |
| The sign-in tokens for GitHub, Claude Code and Codex            | On the server only                                           |
| Which accounts are signed in, and the list of projects          | On the server only                                           |
| The repos and T3 Code's sessions                                | On the server only                                           |
| The note for T3 Code                                            | The browser tab's session storage                            |
| Who is signed in, for T3 Code                                   | A cookie and the browser's localStorage (P145)               |
| Notes about deleted servers                                     | localStorage, until the next page of `/code` (P146)          |

Factory does not store the token of any sign-in. It does not store a one-time code or a sign-in
link either. Links and one-time codes go through Convex on their way to the browser, and the
code a person pastes for Claude Code goes through Convex on its way to the server.

The card reads a server when it appears and when the window gets focus. It reads every 3 seconds
while a sign-in is waiting, while a repo is cloning and after a read that got no answer. It reads
every 10 seconds while T3 Code has not given its project list, and while a server that turned Ready
in the last 10 minutes does not give its state yet. The card keeps what it last showed for up to
three reads in a row without an answer, so one lost read does not close a sign-in. A stopped server
shows neither sign-ins nor projects: "Stopped. Start it to work in your projects."

Whether one sign-in could cover all of a person's servers is Open (O55). Factory would have to
store the credential for that.

## Risks

These follow from D108 and D109 as they are built (Proposed, P128). The sign-in dialogs say the
first two in short.

- **A GitHub sign-in is not limited to the server's projects.** Every coding agent and terminal
  on the server can use it, for every repo that GitHub account can reach, until the person signs
  out. The token sits in a plain file owned by the Linux user `factory`.
- **The same holds for the Claude Code and Codex sign-ins.** Coding agents on the server use the
  person's own Claude or ChatGPT plan until the person signs out.
- **Whoever holds a cloud account's Google key can log in to any server made with it.** They can
  then use the sign-ins on it. Owners add that key, and Factory keeps it encrypted (D106). What
  Factory's own key may do is in
  [04](../plans/agent-machines/04-gcp-access.md#what-the-key-can-and-cannot-do).
- **Stopping a server does not sign it out.** The sign-ins are still on its disk when it starts
  again.

Signing out of GitHub also ends the token at GitHub, not only on the server. `gh auth logout`
does that from version 2.106.0, the oldest the setup accepts
([references](../design/references.md#code-server-sign-ins-read-2026-12-10)). This was not
tried on a server: no sign-in was finished in a test.

**Proposed (P135).** Deleting a server signs it out of GitHub first, when the server can be
reached. Convex waits at most 5 seconds for that and deletes the server either way. A stopped
server cannot be reached, so its GitHub token is deleted with the disk but not ended at GitHub.
To end it there, start the server and sign out before deleting it. The person can also revoke
"GitHub CLI" at `https://github.com/settings/applications`; `gh`'s own help says that ends
every GitHub CLI token on all of their devices.

The Claude Code and Codex sign-ins are not signed out on a delete. Their files are deleted with
the disk.

## Servers made before sign-ins and projects

How Factory treats such a server is part of how sign-ins and projects are built (Proposed, P128,
P136). Who restarts servers after a later change, and how a person learns it is needed, is Open
(O54).

A server fetches this repo only when it boots. A server that was last started before this change
still runs the old helper, which only pairs. Its card then says: "Stop this server, then start
it, to turn on sign-ins and projects." "This change" is sign-ins and projects, built on
2026-12-10.

Stop the server, then start it, once. That boot fetches the new helper, installs `gh`, and
rebuilds T3 Code's server because `code/` changed. It takes longer than a normal start; how long
was not measured.

For the first 10 minutes after such a server turns Ready, its card can say "Updating this
server. Sign-ins and projects show here in a few minutes." The old helper is then still being
replaced.

The order on each environment is: merge, wait for the deploy, then stop and start each server
once.

## Who may do what

**Decided:** Factory decides who may use `/code` (D99), anyone signed in may add a server
(D100), and each person signs their own server in (D108, D109).
**Proposed (P119, P124, P127, P128):** the other rows.

| Act                                  | Who                                   |
| ------------------------------------ | ------------------------------------- |
| Load `/code`                         | Anyone signed in to Factory           |
| See servers                          | Your own; board owners see everyone's |
| Add a server (one click)             | Anyone signed in                      |
| Start, stop, refresh, delete         | The server's owner, or a board owner  |
| Open Code and New session (pair)     | The server's owner only               |
| See a server's sign-ins and projects | The server's owner only               |
| Sign in, sign out, add a project     | The server's owner only               |
| See the Cloud accounts page          | Board owners                          |
| Add or remove a cloud account        | Board owners                          |

A board owner sees other people's servers in a table under their own, with no sign-ins, no
projects and no way to open them.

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

## Not proven yet

Tested on 2026-12-10:

- The helper, against stub tools, and on a real test server: every route, each sign-in
  started and cancelled, clones of public repos, and a restart of the helper. A review then changed
  the helper, and the changed helper was tested on that server too: with GitHub tokens that GitHub
  refuses, a sign-in that nobody finished, a project whose folder was gone, and its own tests
  ([infra/code-server](../../infra/code-server/README.md#sign-ins-and-projects)).
- Convex's side, in unit tests with a fake helper, and the Servers page, in unit tests with a
  fake backend.
- T3 Code's side: its type check, a build of the web app, and unit tests of the rules for the
  note ([the copy](./README.md#changing-t3-codes-code)).
- The whole flow on the dev site, in a browser. A server added with one click was ready 225 s
  after the click, with `gh` from the setup. A server from before this change asked for a stop and
  a start, and then had sign-ins and projects. On the card, each sign-in started and was
  cancelled, and a wrong Claude code was refused. Projects came from a pasted GitHub address, a
  repo that does not exist was refused, and **New session** opened T3 Code in the project, also
  on a phone-sized screen.
- Two problems found there were fixed the same day. A GitHub sign-in failed once on the new
  server, so the helper now starts the tool a second time
  ([infra/code-server](../../infra/code-server/README.md#how-it-was-tested)). Pairing sometimes
  waited about 9 seconds inside Convex, so it moved out of the file that loads Google's library.

Not proven, because each needs a real GitHub, Claude or ChatGPT account:

- Finishing each of the three sign-ins.
- What follows a finished sign-in: the name on the card, git set up for GitHub, and signing out.
- The list of a person's repos in Add project.
- Cloning a private repo.

Not proven for other reasons:

- A stop and a start after a failed setup, on a real server. Convex's side of it was tested with a
  fake Google Cloud only.
- That pairing no longer waits on a fresh Convex machine. The wait was seen before the move only.
- The changes for D111 and D112 (P138–P147), written on 2026-12-11, in a browser. That day they
  passed T3 Code's type check, a build of `/code`, Factory's type check and tests, and the unit
  tests of their rules. They have not been tried on the dev site yet.

## Setting up a deployment

1. Set the Convex environment variables: `FACTORY_SECRETS_KEY` (32 random bytes in base64),
   `CODE_SERVER_REF` (`dev` or `main`) and, for a fork, `CODE_SERVER_REPO`.
2. An owner adds the first cloud account in Settings, or from the command line with the
   internal action `codeServersNode:importCloudAccount` (`npx convex run`).
