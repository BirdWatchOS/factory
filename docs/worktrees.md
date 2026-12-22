# Worktrees

A git worktree is another folder with its own branch checked out. All worktrees share one
`.git`, so you can work on several branches at once. Factory keeps each worktree beside the
main checkout, the folder git cloned into (the first entry of `git worktree list`):

```text
projects/
├── factory/            the main checkout
├── factory-chat-fix/   a worktree on feat/chat-fix
└── factory-<name>/
```

**Decided ([D125](./design/decisions.md#d125)).** Factory has Birdwatch's worktree setup,
adapted to pnpm and to Factory's `dev` and `main` branches.

## Create a worktree

```bash
pnpm worktree                          # asks for each value
pnpm worktree --name chat-fix --yes    # no questions: the defaults below
```

`scripts/create-worktree.sh` takes four values as flags. In a terminal, it asks for each one
you did not pass, with a default you accept by pressing Enter. Then it shows what it will make
and asks once to go ahead. Outside a terminal (an agent or a script), or with `--yes`, it asks
nothing: a missing flag takes its default, and `--name` is required.

| Flag       | Default                      | Notes                                                                                                                                                                                                                                      |
| ---------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--name`   | none                         | Lowercase letters, digits and hyphens, starting with a letter, at most 31 characters.                                                                                                                                                      |
| `--branch` | `feat/<name>`                | An existing branch is checked out. Otherwise a new branch is made.                                                                                                                                                                         |
| `--base`   | `origin/main`, fetched first | Only for a new branch. A branch goes into `dev` and then into `main` by pull request, so it starts from `main` and carries none of `dev`'s merge commits. A branch name you pass starts from origin's copy. The new branch tracks nothing. |
| `--dir`    | `../factory-<name>`          | Beside the main checkout. A relative folder is read from the folder you ran the command in. A folder on tmpfs (RAM, like `/tmp` on the dev box) is refused.                                                                                |

Then it runs `scripts/setup-worktree.sh` inside the new folder. A branch older than that script
is set up with the copy in the checkout you ran the command from.

## Set up a worktree

`pnpm worktree:setup` (`scripts/setup-worktree.sh`) sets up the checkout it runs in:

1. **Copies** every `.env` and `.env.*` file from the main checkout. Each worktree owns its
   copies.
2. **Copies** `.vercel/project.json`, the link to the Vercel project, so `vercel deploy` works
   from the worktree.
3. **Links** these git-ignored paths to the main checkout's, so a change in one worktree is seen
   in all of them:
   - `.envs/`: credentials in `.env.dev` for the dev site and `.env.production` for the rest
     ([D71](./design/decisions.md#d71), [D162](./design/decisions.md#d162)).
   - `_references/`: the read-only T3 Code clone.
   - `.claude/settings.local.json`: Claude Code's permission allowlist, so an approval given in
     one checkout holds in all of them. If the main checkout has none, an empty one is made
     there. A different copy already in the worktree is kept as
     `settings.local.json.local-backup`.
4. **Installs** with `pnpm install --frozen-lockfile`. pnpm links packages from its shared
   store, so this is quick.
5. **Checks the tools**, one `ok` or `missing` line each: Node 24.15 or later, the pinned pnpm,
   `gh auth status` and `vercel whoami`. A `missing` line says what to run. It stops nothing.

Running it again is safe. In the main checkout it only installs and checks.

A worktree made any other way, such as a plain `git worktree add` or one Claude Code makes under
`.claude/worktrees/`, has no `node_modules`, no env files and no links. Run
`bash scripts/setup-worktree.sh` in it first. If its branch is older than the script, run the
main checkout's copy from inside it.

## Remove a worktree

```bash
pnpm worktree:remove             # pick from a list
pnpm worktree:remove --merged    # the worktrees whose branches are merged
```

`scripts/remove-worktree.sh` lists every worktree except the main checkout. Pick one or several:
`3`, `1 4 7`, `1,4,7`, `2-5` or `all`. It shows what it will remove and asks once.

It handles the cases where `git worktree remove` fails on its own:

- **Uncommitted changes**: the question says how many, and the worktree is removed with
  `--force`.
- **A locked worktree**: it is unlocked first.
- **A worktree nested inside a pick**: the pick is skipped, unless you picked the nested one too.
- **A folder already deleted**: the git registration is cleaned up.
- **The folder you are in**: that pick is skipped.

`--merged` picks every worktree whose branch `origin/dev` or `origin/main` merged (fetched
first). It keeps, and says why, a worktree with uncommitted changes, a locked one, one whose
folder is missing, and one whose branch has no commit of its own yet.

Then it offers to delete the removed worktrees' local branches. For a branch that
`git branch -d` refuses, it asks once more about `git branch -D`. `main` and `dev` are never
offered.

Removing a worktree deletes its links, never the main checkout's files they point to.
