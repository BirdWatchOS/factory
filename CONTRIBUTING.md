# Contributing

Thanks for your interest. Factory is early: today the work is design docs and
UI code preparation. Please open an issue before you start a large change, so
we can agree on it first.

## Set up

Follow [Getting started](README.md#getting-started) in the README.

## Before you open a pull request

- `pnpm check`, `pnpm typecheck` and `pnpm build` pass.
- Docs follow "Writing docs" in [AGENTS.md](AGENTS.md): plain English, short
  sentences, and every design statement labeled **Decided**, **Proposed** or
  **Open**. Only the maintainers move an item to Decided.
- Code from T3 Code is copied only with the sync script (`pnpm upstream`),
  never by hand. See [upstream vendoring](docs/design/11-upstream-vendoring.md).
- No secrets: never commit `.env*` files, keys or tokens.
- Coding agents: [AGENTS.md](AGENTS.md) is written for you.

## License of contributions

By contributing, you agree that your contributions are licensed under the
[MIT license](LICENSE), like the rest of the project.
