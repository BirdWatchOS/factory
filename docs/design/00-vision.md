# 00 · Vision and principles

## What Factory is

The goal is to run coding agents for you in the cloud. You open a web
page, pick a project and a coding agent, and give it a task. You watch it work,
answer its questions, approve its actions, and take the result (a diff, a branch
or a pull request).

**Decided (D8, D69, D123).** The board is the first version. Running coding
agents is built only as a simple chat at `/chat`, which runs Claude Code in a
sandbox. The harness provider has its own package (D116).

## T3 Code as a reference

T3 Code uses a long-lived local Node server to manage harness processes,
the Git checkout, a SQLite database and a WebSocket. Relays and tunnels
provide remote access. See the [T3 Code study](./03-t3code-study.md).

**Decided (D1, D115).** Factory's design and the
[harness provider](../../packages/harness-provider/README.md) are our own. The board uses
copied T3 Code UI. We use T3 Code as a reference for the rest of Factory.

**Decided (D119, D123, D131, D135).** Each session runs its harness on one
[host](./02-glossary.md#harnesses): its own Vercel Sandbox, or a
[machine](./02-glossary.md#harnesses), a real computer that runs its owner's
sessions, many at once. Vercel Workflow runs each
[chat turn](./02-glossary.md#harnesses), and Upstash Redis carries the events.
See [16](./16-harness-sandbox.md) and [17](./17-harness-machines.md).

## Goals

1. **Web app first (Decided, D2, D14).** The web app uses TanStack Start.
   Mobile and desktop come later. The web app renders on the server and is
   hosted on Vercel (Proposed, P85, P89).
   See the [web app design](./09-webapp.md#how-we-use-start-proposed).
2. **Live output.** People see text, tool calls and diffs as they happen,
   and can reconnect without losing anything. **(Proposed)**

## Non-goals

- Running agents through a local server on the user's own computer, as T3 Code
  does. Every session runs on a host and is driven through the web app: a
  dedicated sandbox, or a machine. A machine can later be the person's own
  hardware, with the supervisor on it (Decided, D119, D131, D135, D137).
- **Proposed.** The current scope leaves out a terminal emulator, a built-in
  browser, voice input and device mirroring. We may add some later.

## Principles

These come partly from T3 Code's own `AGENTS.md`, which we agree with.

1. **The smallest model that makes correct behavior obvious.** Do not keep
   machinery because it exists in T3 Code. Do not add machinery because it
   looks impressive.
2. **Copy from upstream on purpose.** Code we take from T3 Code is copied by a
   script, pinned to a commit, and diffable later. **(Decided, D7.)** See
   [upstream vendoring](./11-upstream-vendoring.md).
3. **Own branding (Decided, D73).** The board uses T3 Code's look and feel.
   The web app uses the Factory name, logos and icons.

## Who uses it

- **First:** our own organization, as an internal tool. **(Proposed)**
- **Later:** possibly other organizations. That raises the bar on auth,
  charging for use, quotas and abuse controls. **(Open, O10)**
