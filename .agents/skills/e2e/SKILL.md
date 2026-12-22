---
name: e2e
description: End-to-end test Factory's web app in a real browser with agent-browser, on the dev site after a change deploys there. Use to check that a feature or fix works, run a plan's acceptance checks, QA or bug-hunt the board, check phone widths, accessibility or speed, or gather proof for a council review of built work. Never test against a local server.
---

# End-to-end tests on the dev site

Factory is checked on the dev site, <https://dev.factory.birdwatch.com>, in a real browser driven
by agent-browser (Vercel's browser CLI for agents). Changes go to dev first (D75), and the user's
rule is to test there, never on a local server. This skill says how to do that for Factory.
agent-browser's own guide covers its commands.

## 1. Before you start

- Load agent-browser's guide for the installed version: `agent-browser skills get core`. For
  open-ended QA or a bug hunt, also load `agent-browser skills get dogfood`.
- If `agent-browser` is missing, install it: `npm i -g agent-browser && agent-browser install --with-deps`.
- Write down what you will check before you open the browser: a numbered list of steps, each
  with its expected result. For board work, take them from the feature's acceptance checks in
  `docs/plans/board/12-completeness.md`. For a bug, take the repro steps.

## 2. Wait until the change is live on dev

A merge to `dev` deploys the Vercel project `factory-dev` (D80). Find the deployment for your
commit and wait until its status is **Ready**:

```bash
p=$(git rev-parse --show-toplevel)/.envs/.env.production
d=$(git rev-parse --show-toplevel)/.envs/.env.dev
SHA=$(git rev-parse origin/dev)
VERCEL_ORG_ID=$(grep -m1 '^VERCEL_TEAM_ID=' $p | cut -d= -f2-) \
VERCEL_PROJECT_ID=$(grep -m1 '^VERCEL_PROJECT_ID=' $d | cut -d= -f2-) \
VERCEL_TOKEN=$(grep -m1 '^VERCEL_TOKEN=' $p | cut -d= -f2-) \
vercel ls --meta githubCommitSha=$SHA
```

The token goes in the `VERCEL_TOKEN` environment variable, never in a `--token` flag, where other
programs on the machine can read it in the process list.

Run it again every minute until the row shows `● Ready`. An empty list means the deploy has not
started yet. `● Error` means the build failed: read why with `vercel inspect <deployment url> --logs --scope birdwatch-team`
(same settings and token), and stop testing until it is fixed.

## 3. Use your own browser session

```bash
export AGENT_BROWSER_SESSION="$(agent-browser session id --scope worktree --prefix e2e)"
```

Never use the default session: every agent on the machine shares it. Run at most 4 browser
sessions at once on this machine. Close yours when you finish: `agent-browser close`.

## 4. Sign in

The dev admin account is `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.envs/.env.dev`.
Never print them, never put the password on a command line and never write it to a file. Keep it
in agent-browser's vault, which is encrypted and readable only by this machine's user. Check
whether the vault entry exists with `agent-browser auth list`. If it doesn't, save it once:

```bash
f=$(git rev-parse --show-toplevel)/.envs/.env.dev
grep -m1 '^ADMIN_PASSWORD=' $f | cut -d= -f2- | tr -d '\n' | \
  agent-browser auth save factory-dev-admin --url https://dev.factory.birdwatch.com/sign-in \
  --username "$(grep -m1 '^ADMIN_EMAIL=' $f | cut -d= -f2-)" --password-stdin
```

When the password in `.envs/.env.dev` changes, or the login fails, remove the old entry with
`agent-browser auth delete factory-dev-admin` and save it again with the same command.

Then sign in at the start of each run:

```bash
agent-browser auth login factory-dev-admin
agent-browser wait --url "**/board**"
```

**A second person.** Checks with two people (live updates, direct messages, mentions, private
channels, a member without a machine) use the second dev account, **QA Tester**. It is a member,
not an owner. It was made directly in the dev database with the app's own invite code (D160), so
it needed no email. Its address ends in `.invalid` and never receives mail, so never use it for a
check that needs an email to arrive. Its settings are `QA_EMAIL` and `QA_PASSWORD` in
`.envs/.env.dev`, under the same rules as the admin's: never print them and never put the
password on a command line. If `agent-browser auth list` has no `factory-dev-qa` entry, save it
once as above, with `QA_EMAIL`, `QA_PASSWORD` and the name `factory-dev-qa`, and save it again
the same way when its password changes or its login fails. QA Tester
runs in a second browser session of its own, so the two people never share cookies:

```bash
export AGENT_BROWSER_SESSION="$(agent-browser session id --scope worktree --prefix e2e-qa)"
agent-browser auth login factory-dev-qa
agent-browser wait --url "**/board**"
```

Run each person's steps with that person's session set. Close both sessions when you finish.

## 5. Test data on the shared dev site

The team shares the dev site and its database. Keep your traces small and easy to spot:

- Post only in the channel `qa-e2e` or in channels under it, such as `qa-e2e/access-sec`. Create
  them if they are missing. Change settings, members or privacy only of channels your check
  created.
- Start every thread title, message and task title with `[e2e]`.
- Don't invite people, don't change anyone's role and don't disable anyone. Don't make tokens or
  service keys unless the check is about them; then revoke them at the end.
- Delete or cancel only what you created.
- The audit log has no page yet. Checking its rows takes one read-only query on the dev
  database (`select at, actor, action, target, ip, user_agent, details from audit_log order by
  at desc limit 20`), and only after the user says yes to it.
- Upload only small test files you made in the scratchpad, never real documents.
- Production, <https://factory.birdwatch.com>, gets read-only smoke checks, and only when the user
  asks for a production check.

### The load-test board

The board `load` on dev is for speed and scale checks only
([the quality bar](../../../docs/plans/board/12-completeness.md#the-quality-bar)). The
`load-board` script makes it: `pnpm --filter @birdwatch/factory-backend run load-board <command>`.

| Command                                               | What it does                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `seed [--private-channels <n>] [--viewer <email>]...` | Makes the board, its load-test people and agents, and gives the dev admin (and `QA_EMAIL` from `.envs/.env.dev`, if set) their state there. |
| `reseed`                                              | Removes the board, then seeds it again. Takes the options of `seed`.                                                                        |
| `remove`                                              | Deletes the board, its people, their tokens and sign-in rows.                                                                               |
| `viewer [--email <email>]`                            | Gives a viewer their state on `load` again: memberships, read marks and mention threads.                                                    |
| `facts`                                               | Prints the numbers the checks need: the long thread, the task many others need, the takable task and the search word.                       |

- Seed, reseed or remove only when your task says so. Seed only after the filters for load-test
  people are live on dev, or real people drop out of capped lists.
- Its people (`lt-0001`…, emails under `@load.invalid`) and agents (`ltbot-01`…) are load-test
  people. Never invite, rename, disable or email them, and never use them for checks of
  notifications, email or offboarding: use the named accounts above.
- Their tokens are in `.envs/load-test.json`. Never print that file or a token from it.
- Post there only what a check needs, titled `[e2e]`.
- A check that uses up a case (completing the task 1,200 others need, claiming the one takable
  task) ends with `load-board reseed`, and the report says so. A check that moves your read marks
  there ends with `load-board viewer`.
- The script never touches production: it reads the database address only from `.envs/.env.dev`,
  and refuses to run when `.envs/.env.production` has no `DATABASE_URL` or names the same database.
- The seeded tokens work only on `load`: on any other board they answer `404 board_not_found`.
- `measure.ts` runs only against the dev site (`FACTORY_URL` in `.envs/.env.dev`) and refuses any
  other `--base`.
- Run one load script at a time on the shared dev site, and the flood test only against `load`.

How to measure:

- Server time: `node scripts/load/measure.ts search|thread|flood --out <scratchpad>/load/<run>.json`.
  `search --via rpc|api` and `thread --via api|rpc` time 100 tries after one warm-up and read
  `Server-Timing`. `flood --surface api|mcp` sends 1,000 requests in 10 s with one token. Token
  calls rotate through the seeded tokens; rpc calls sign in as the dev admin (`--as qa` for the
  QA account). The file holds only timings, statuses and counts.
- Browser time: `agent-browser eval` with a MutationObserver from the key press to the painted
  result, over 100 tries after one warm-up, plus `agent-browser network har` for request rounds.
  Chrome's "Fast 4G" setting goes through `agent-browser cdp-url` (unverified: the setting may not
  last past that connection). Without it, browser times are a lower bound.

## 6. Run the checks

Work in agent-browser's loop: open a page, `snapshot -i`, act on the `@e` refs, wait for the
result (`wait --text`, `wait --url` or `wait @ref`, not a fixed sleep), check it, then snapshot
again. Compare each step with its expected result.

On every page you touch, also run these:

| Check         | How                                                                                                            | Passes when                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Page errors   | `agent-browser errors` and `agent-browser console`                                                             | No errors.                                                            |
| Accessibility | `agent-browser a11y --json` (an axe-core scan)                                                                 | No serious or critical violations.                                    |
| Speed         | `agent-browser vitals`                                                                                         | Within the plan's quality bar.                                        |
| Phone width   | `agent-browser set viewport 375 812`, then reload                                                              | The job still works and nothing scrolls sideways.                     |
| Dark mode     | `agent-browser set media dark`, then reload: the app reads the theme at load                                   | Text is readable and nothing flashes white.                           |
| Keyboard      | `agent-browser press <keys>` only, no clicks                                                                   | The job works by keyboard alone, and focus is always visible.         |
| Offline       | `agent-browser set offline on`, act, then `set offline off`                                                    | The app says it is reconnecting, then catches up with no gaps.        |
| Live updates  | A second session signed in as the second person                                                                | The other person's change shows within the time the quality bar says. |

If dark mode stays light after the reload, the account's theme is not set to follow the system:
switch it in Settings, check, then put it back.

Keep evidence in `<scratchpad>/e2e/<run name>/`: a screenshot for each check
(`agent-browser screenshot <path>`), and a video of each flow and each bug
(`agent-browser record start <path>.webm`, then `agent-browser record stop`).

## 7. Report

For each check: the steps, what you expected, what happened, pass or fail, and the evidence path.
List each bug with its repro steps. Then give the page-wide checks from step 6. Say plainly what
you could not check, and why. Never call a check passed unless you saw it pass.

## 8. Clean up

Cancel or finish the `[e2e]` tasks you made, since tasks show in everyone's task list. Leave the
`qa-e2e` channel. Close your session with `agent-browser close`.
