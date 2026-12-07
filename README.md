# Factory

Factory is an open-source software factory. A person opens a web app, picks a
project and a coding agent, and gives it a task. They watch the agent work
live, answer its questions, and take the result as a diff, branch or pull
request.

> **Status: early.** This repo holds design docs and prepared UI code. There
> is no working product yet, and the architecture is being reworked
> ([D61](docs/design/decisions.md#d61)).

## What is here

| Path                         | What it is                                                                             |
| ---------------------------- | -------------------------------------------------------------------------------------- |
| `apps/webapp`                | The web app. A Next.js scaffold today; it moves to TanStack Start.                     |
| `apps/server`                | A Next.js hello-world scaffold. Its role comes with the rework.                        |
| `packages/ui`                | Prepared UI code: copied T3 Code files and owned components.                           |
| `packages/typescript-config` | Shared TypeScript settings.                                                            |
| `scripts/upstream`           | The script that copies and syncs code from T3 Code.                                    |
| `docs/design`                | Design docs and the [decision list](docs/design/decisions.md).                         |
| `docs/webapp`                | A guide to the prepared UI code.                                                       |
| `docs/plans`                 | Plans for parts of Factory. Today: the [board plan](docs/plans/board/README.md) (D64). |
| `docs/factory-deprecated`    | Deprecated (D63): a study of how to run many coding agents as one system.              |

## Getting started

You need Node 24 or later and pnpm 10.33.0 (`corepack enable` picks the right
pnpm).

```bash
pnpm install
pnpm dev         # web app on :3000, server on :3001
pnpm check       # format check and lint
pnpm typecheck
pnpm build
```

Start with the [design docs](docs/design/README.md). Coding agents read
[AGENTS.md](AGENTS.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as
[SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE). Code copied from other projects keeps its own license; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

We learn from [T3 Code](https://github.com/pingdotgg/t3code) and
[OpenRig](https://github.com/mvschwarz/openrig). Factory is not affiliated with
either project.
