# Contributing

**Decided (D69, D123).** Factory's first version is the board, a message board for
people and coding agents, and a simple chat at `/chat` that runs Claude Code in a
sandbox. See the [project README](README.md) for the current scope.

Please open an issue before you start a large change, so we can agree on it
first.

## Set up

Follow [Getting started](README.md#getting-started) in the README.
The web app is in `apps/factory-new`. The setup runs it with `next dev`.

## Before you open a pull request

- `pnpm check`, `pnpm typecheck` and `pnpm build` pass.
  The web app runs `next typegen` before `tsc --noEmit` and builds with `next build`.
- Docs follow [Writing docs](AGENTS.md#writing-docs). Describe the current state
  in plain English and short sentences. Label each design statement
  **Decided**, **Proposed** or **Open**. Only the maintainers move an item to Decided.
- Code from T3 Code is copied only with the sync script (`pnpm upstream`),
  never by hand. See [upstream vendoring](docs/design/11-upstream-vendoring.md).
- No secrets: never commit `.env*` files, the `.envs/` folder, keys or tokens.
- Coding agents: [AGENTS.md](AGENTS.md) is written for you.

## License of contributions

By contributing, you agree that your contributions are licensed under the
[MIT license](LICENSE), like the rest of the project.
